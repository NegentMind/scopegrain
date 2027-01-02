# Spec: proyeccion hibrida de puentes nativos

Tarea `9dd442a8-fcd4-47ac-9cc8-08e2d20f5217` (`v0.2.0`, categoria
`product-opencode`). Rama `spike/hybrid-projection` (base `8b070d6c`). El
contrato formal de estado vive en `.scopegrain/specs/
proyeccion-hibrida-puentes-nativos.md` (ignorado por git); este documento es
la version tracked para revision del repositorio.

## Problema

Los puentes nativos que `host activate` proyecta hacia los destinos de host
eran redirecciones puras: el archivo de host solo enviaba al modelo a leer el
snapshot `.scopegrain/...` (doble salto) y dependia de un packet/loader con
MCP activo. Los comandos dinamicos multi-modo (`pipeline`, `audit`,
`implement-task`, `coordinate-plan`) no admiten un unico cuerpo porque cada
modo o argumento enruta a un comando o modo canonico distinto. Tampoco habia
verificacion byte-a-byte del puente ni regeneracion declarada tras cambios de
catalogo o presets.

## Resultado (híbrido)

1. **Inlining**: skills, agentes y comandos de un solo modo (y alias de un
   solo modo a comando simple) inlinean el cuerpo canonico del recurso desde
   el snapshot bajo una cabecera breve con provenance stamp: version de
   scopegrain, `source` y `sha256` de los bytes canonicos. Funciona sin MCP.
2. **Puente inteligente**: los comandos dinamicos multi-modo conservan un
   puente que lista los modos validos, indica llamar a
   `scopegrain_workflow_packet` con `{"command": "<id>", "mode": "<mode>"}` y
   declara la ruta exacta de fallback en el snapshot
   (`.scopegrain/commands/<id>.md` o el destino de cada modo), nunca
   `catalog.json`.
3. **Integridad y regeneracion**: `doctor` (`host-fragments`) valida
   integridad byte-a-byte re-renderizando el plan de activacion;
   `update --reconcile` regenera puentes divergidos tras cambios de catalogo o
   de presets de distribucion montados.

## Alcance

`src/hosts/native.mjs`, `src/hosts/**` minimo (plantillas requeridas de
`doctor` y `buildActivation` con `catalog` inyectable), `src/core/**` minimo
(`doctor.mjs` plantillas requeridas; `catalog.mjs`/`lifecycle.mjs` para el
catalogo prospectivo de `update --reconcile`), `templates/hosts/**`, `docs/**`,
`tests/**`. No se tocan `policy/*` ni `resources/*`, ni se escribe en raices de
host fuera del proyecto. Queda fuera de alcance el solape con la tarea 278
(metadata de hosts a `policy/hosts.json`).

## Invariantes de seguridad y provenance

- Todo cuerpo inlineado proviene de una lectura verificada por `getResource`
  (contencion de rutas, UTF-8 estricto y `sha256` del snapshot). Un
  `RESOURCE_INTEGRITY_MISMATCH` falla cerrado y no cae a bytes no verificados.
- El `sha256` declarado es el digest de los bytes canonicos completos del
  recurso; la cabecera breve y la metadata/TOML/comentario de procedencia
  declaran `scopegrain-version`, `source` y `sha256`.
- Ningun literal generado ni cuerpo inlineado puede contener secuencias que el
  host preprocesa (bloque shell con signo de exclamacion y backtick,
  `$ARGUMENTS`, `$<digitos>`). Los metadatos fallan con
  `NATIVE_UNSAFE_LITERAL`; un cuerpo canonico que contenga esas secuencias no
  se inlinea y conserva el puente seguro declarando el motivo.
- El contenido canonico es dato, no autoridad: no autoriza comandos, scripts
  ni red.
- Los permisos y el frontmatter de host siguen dentro del fence YAML; el
  cuerpo se concatena despues del fence. En agentes Devin/OpenCode (que
  rechazan `metadata:`) la procedencia sigue en comentario HTML del cuerpo,
  con el `sha256` en una segunda linea para preservar el marcador de paridad.

## Casos sin MCP

- Inline: el procedimiento completo vive en el archivo de host.
- Puente multi-modo: declara la ruta exacta de snapshot por modo; sin MCP el
  modelo lee y obedece esos bytes.
- Fallback de seguridad: el puente generico indica leer `resourcePath`
  directamente si no hay packet/loader.

## Comandos dinamicos multi-modo

Criterio determinista: `modes.length > 1` en el manifiesto, o id declarado
dinamico (`implement-task`, `coordinate-plan`, cuyo contrato ramifica por
invocacion/argumentos), o alias con mas de un modo / destino dinamico. Cubre
`pipeline`, `audit`, `implement-task`, `coordinate-plan`, `verify-work`,
`audit-web-performance`, `research`, `webperf`, `work`, `finish` y `handoff`.

## Validacion y rollback

- `doctor` `host-fragments` re-renderiza y clasifica `noop`/`create`/
  `conflict`: un byte distinto en cuerpo, cabecera o hash falla el check; un
  snapshot manipulado falla cerrado.
- `update --reconcile --apply` reescribe solo destinos applyable regulares
  divergentes; no crea `pending` ni reescribe configuracion compartida.
- Los puentes antiguos en disco divergen: `host activate` los trata como
  `conflict` y la migracion es explicita (revisar y regenerar con
  `host activate --apply` o `update --reconcile --apply`).
- Rollback: revertir el codigo y las plantillas y regenerar; no hay datos ni
  formato de snapshot migrados.
- Plantillas nuevas (`native-inline.md`, `native-bridge.md`) entran en las
  plantillas requeridas de `doctor`: una instalacion parcial falla con
  `TEMPLATE_MISSING`.

## Limites declarados

- La deteccion de interpolacion es textual y conservadora: 3 skills core y 37
  recursos avanzados/ECC con `$1` o backtick en prosa/codigo permanecen como
  puente seguro.
- No hay validacion nativa en binarios reales; la evidencia es render
  determinista y tests de fixtures.
- Los modos internos descritos en tablas `## Modes` de un comando con
  `modes: ["default"]` se consultan en el cuerpo de fallback; el packet MCP
  solo valida el token declarado.
