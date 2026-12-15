# Workflows nativos de ECC (piloto) - réplica declarativa

Fuente: ECC `workflows/README.md` en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), tarea 580 de la
cadena `ecc-integration`. Esto es documentación, no un programa: nada de lo
que aquí se describe se ejecuta, y el script de workflow de ECC al que se
refiere nunca se importa ni se ejecuta.

## Qué son los workflows nativos de ECC

Los scripts del directorio `workflows/` de ECC son scripts de la herramienta
**Workflow** de Claude Code - orquestación multiagente determinista que se
ejecuta en segundo plano y se ramifica a subagentes.

ECC lo etiqueta como **piloto**: su orquestación (`orch-*`, `multi-*`, bucles
GAN/Santa) está montada a mano sobre la herramienta Task/Agent, y estos
scripts portan los segmentos autónomos de gran fan-out al motor nativo para
obtener pipelining sin barreras, limitación automática de concurrencia,
validación de salida estructurada y reanudabilidad.

## `orch-review.workflow.js`

Un port nativo de **orch-pipeline Fase 5 (Review)**.

El bucle externo con puertas (Gate 1 tras Plan, Gate 2 antes de Commit)
permanece en la conversación principal: los workflows nativos corren de forma
autónoma en segundo plano y no pueden pausarse para una aprobación
interactiva. El script posee solo el segmento entre las puertas:

1. **Review** - un agente revisor por dimensión, en paralelo:
   - `ecc:code-reviewer` (corrección y calidad) - siempre;
   - el `ecc:<lenguaje>-reviewer` correspondiente - cuando `args.language`
     mapea a uno;
   - `ecc:security-reviewer` - solo cuando el trigger de seguridad de
     orch-pipeline coincide con el diff o las rutas.
2. **Dedup** - los revisores independientes suelen marcar la misma línea, así
   que los hallazgos se fusionan entre dimensiones con clave en el snippet
   normalizado de `evidence` (los títulos y números de línea varían por
   revisor; el código infractor no). Cada hallazgo superviviente registra qué
   `dimensions` lo reportaron y conserva la severidad más estricta.
3. **Verify** - cada hallazgo único `CRITICAL`/`HIGH` pasa a un verificador
   adversarial independiente que por defecto *no refuta* ante la
   incertidumbre. `MEDIUM`/`LOW` pasan como advisory.

La barrera Review-Verify es deliberada: deduplicar antes de verificar evita
que el verificador corra N veces sobre el mismo bug (ECC reporta 11 hallazgos
crudos colapsando a 4 únicos en pruebas locales, aproximadamente la mitad del
coste del verificador).

### Contrato de invocación (ECC)

El bucle principal calcula el diff y luego llama a la herramienta Workflow con
`scriptPath: "workflows/orch-review.workflow.js"` y `args`:

| Arg | Tipo | Regla |
|---|---|---|
| `diff` | string | Obligatorio; texto de diff unificado no vacío |
| `language` | string | Opcional; selecciona un revisor de lenguaje |
| `changedFiles` | string[] | Opcional; alimenta el trigger de seguridad |

Una entrada inválida lanza error (la puerta falla cerrada): un `diff`
ausente o vacío, args JSON malformados, un `changedFiles` que no es array o
con entradas que no son strings se rechazan en lugar de aprobar en silencio un
payload sin revisar.

### Retornos (ECC)

| Campo | Significado |
|---|---|
| `verdict` | `APPROVE` o `CHANGES_REQUESTED` (este último si hay algún bloqueante o una dimensión falló) |
| `incomplete` | true cuando una o más dimensiones de revisión no llegaron a correr |
| `failedDimensions` | `{ dimension, error }` con una etiqueta de error acotada, nunca el texto crudo del subagente |
| `blocking` | CRITICAL/HIGH confirmados más los no verificables e inciertos - deben despejarse antes de Gate 2 |
| `advisory` | MEDIUM/LOW más los hallazgos refutados adversarialmente |
| `stats` | `{ dimensions, failed, raw, unique, confirmed, unverified, uncertain, refuted }` |

El bucle principal presenta `blocking` en Gate 2; el humano sigue aprobando el
commit. La puerta falla cerrada en cada etapa: un revisor caído registra su
dimensión en `failedDimensions` (el veredicto nunca es un `APPROVE` limpio), y
un verificador caído o nulo mantiene el bloqueante en `blocking` etiquetado
"could not be verified" en vez de degradarlo a advisory.

## Mapeo a Scopegrain (esta réplica)

| Elemento ECC | Recurso Scopegrain |
|---|---|
| `workflows/README.md` | esta referencia (`workflows-readme`) |
| `workflows/orch-review.workflow.js` | comando `orch-review` - la semántica como packet de comando declarativo; el JS se clasifica no convertible y nunca se importa |
| agentes revisores (`ecc:code-reviewer`, `ecc:<lenguaje>-reviewer`, `ecc:security-reviewer`) | `agent/reviewer` briefado por dimensión con `prompts/review-request`; no se inventa ningún agente Scopegrain por lenguaje |
| verificador adversarial | verificador de contexto fresco briefado solo con el hallazgo y el diff |
| Gate 2 | la puerta humana; reparto `blocking`/`advisory` según `references/review-gate-contract` |
| `stats` | contadores en el bloque RESULT según `prompts/session-recitation` |

## No adoptado aquí

ECC lista en el mismo README varios seguimientos (espejos i18n de
`/orch-review`, conexión a la fase Review de orch-pipeline, cableado de
instalador y manifest, port de los segmentos Research y Plan judge-panel).
Ninguno forma parte de esta réplica; necesitarían sus propios registros.
