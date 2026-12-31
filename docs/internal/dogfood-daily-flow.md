# Dogfood del flujo diario: metricas y hallazgos (2026-12-11 a 2026-12-21)

> Informe histórico (2026-12-21). Las cifras de vistas (18 vs 19) quedaron
> superadas por ADR 0010: 18 vistas por defecto y la 19.ª GitHub/Repo
> experimental opt-in. Se conserva el texto original como evidencia.

Informe de uso real interno de Scopegrain durante el desarrollo de este
repositorio. No es un piloto externo ni una validacion independiente de
producto: owner y agentes de codigo usaron el harness en trabajo real de
este proyecto. Las cifras son un corte al 2026-12-21 tomado del estado
local versionado/ignorado del proyecto.

## Alcance y metodo

- **Ventana:** del 2026-12-11 al 2026-12-21 (11 dias calendario; 10 dias con
  al menos una tarea cerrada).
- **Fuente de tareas:** `.scopegrain/tasks/*.json`; se cuentan transiciones
  de historial con `to: "CLOSE"`. El tiempo hasta `CLOSE` es
  `createdAt` a la marca de la transicion e incluye espera en cola, no solo
  trabajo activo.
- **Fuente de contexto:** `eval/benchmarks/context/results.json` (medicion
  B5 con estimador local `utf8-bytes/4`, no el tokenizador del proveedor).
- **Fuente de friccion:** estado de `doctor`, ejecuciones de verificacion y
  hallazgos de revision registrados durante la misma ventana.

## Metricas minimas

Datos registrados en el corte al 2026-12-21:

| Metrica | Valor observado | Lectura |
|---|---|---|
| Tareas reales cerradas en la ventana | **445** (665 en `CLOSE` en todo el store) | 10 dias activos; 117 y 169 cierres el 2026-12-11 y 2026-12-12 incluyen cierre en lote de trabajo acumulado |
| Tareas creadas y cerradas dentro de la ventana | **401** | cohorte sin tareas heredadas de fechas anteriores |
| Tiempo hasta `CLOSE`, todas las cerradas en ventana | mediana **977.5 min** (~16.3 h); p90 **6026.8 min** (~4.2 dias); max **9500 min** (~6.6 dias) | incluye espera en cola |
| Tiempo hasta `CLOSE`, cohorte creada en ventana | mediana **784.3 min** (~13.1 h); p90 **5039.3 min** (~3.5 dias) | mas representativo del ciclo diario |
| Plan `daily-flow-2026-12` | **32 de 36** tareas en `CLOSE`; mediana **1025.3 min** (~17.1 h); p90 **1872.7 min** (~31.2 h); max **2079.7 min** (~34.7 h) | tareas de la planificacion del flujo diario, creadas el 2026-12-20 y cerradas entre el 2026-12-20 (19) y el 2026-12-21 (13) |
| `estTok` del paquete de contexto por sesion | **6116** (minimal) / **6161** (core) / **6227** (full) estTok en este repositorio | techo declarado en el corte: 5000 superado; revisado despues a 7000 estTok (ver verification); proxy del paquete de contexto, no tokens del proveedor |

No se encontraron contadores de consumo real de tokens por sesion en el
store de sesiones local (registros antiguos con `used: 0` y sin campo de
consumo); por eso `estTok` por sesion se reporta con la medicion del
paquete de contexto como proxy explicito, nunca como tokens facturados.

## Hallazgos priorizados

| Prioridad | Hallazgo | Evidencia y recomendacion |
|---|---|---|
| P1 | Dependencias de un clon limpio poco reproducibles | El `node_modules` del repo esta vacio y las dependencias runtime de MCP (`zod`, `@modelcontextprotocol/sdk`) se resolvieron desde un `node_modules` ancestro del entorno del mantenedor. Un clon limpio necesita `npm ci` o esas dependencias instaladas; declararlo como requisito verificado y no depender del entorno del mantenedor. |
| P1 | La suite completa excede el timeout de `verify run` | `npm test` termino con 3589 tests / 3587 pass / 0 fail / 2 skipped y `duration_ms` ~1790812 (~29.8 min) frente al maximo operativo de 600000 ms (10 min) usado en `verify run`. La evidencia de la corrida completa quedo como log adjunto y no como verify-run directo; conviene dividir por carriles verificables o permitir un timeout explicito y acotado por comando. |
| P1 | Paquete de contexto por encima del techo en el repo real | 6116 / 6161 / 6227 estTok frente a techo 5000 (la seccion `activity` domina el perfil minimal con 3306 estTok). Revisar recortes de actividad/tareas o revisar el techo para repositorios con historia larga; el resultado debe declararse, no ocultarse. Actualizacion posterior: el owner reviso el techo a 7000 estTok el 2026-12-21 y la medicion del corte queda dentro; se conserva el hallazgo historico. |
| P2 | Ruido residual de `doctor` y `update --reconcile` incompleto | Al cierre (fuente: `docs/internal/verification.md`, corte al 2026-12-21): 48 ok / 9 warnings / 0 failures. Quedan 4 checks warning (`rule-lint` con 27 advisories, `agentshield-diagnostic` informativo, `verification-evidence` 167 legacy y `review-independence` 94 legacy) y 5 avisos de discovery/stale (`SCAN_TRUNCATED`, `SCAN_PARTIAL_DEPTH`, huella de manifest cambiada, decisiones stale `discovery.fingerprint` y `verification.commands`). `update --reconcile` no re-pinea discovery. Separar lo accionable de lo informativo o permitir re-pin explicito. Actualizacion posterior: `init --repin --apply` limpio 3 avisos discovery/stale y dejo 48 ok / 6 warnings / 0 failures (ver verification); la tarea 804 implemento la clasificacion informativa y el re-pin de discovery en `update --reconcile`. |
| P2 | Deriva documental fuera del alcance del gate | `docs-cli-drift` escanea 64 documentos de 124 candidatos (60 fuera del cap declarado; 122/58 antes de anadir este informe). La revision R1 de `f6-docs` encontro filas del glosario corruptas, enlaces ausentes en el indice y una cifra de `doctor` obsoleta en el runbook; el gate solo detecto parte. Ademas `PRODUCT.md` sigue diciendo 18 vistas frente a las 19 reales. Subir cobertura o anadir comprobaciones estructurales de indice/tablas y corregir `PRODUCT.md` en una tarea de docs. Actualizacion posterior: cap subido a 128 y gate corregido para enumerar resources completos; escanea 126/126 sin derivas y 0 fuera del cap, y `PRODUCT.md` ya declara 19 vistas (ver verification). |
| P2 | Flakes y acoplamiento al entorno en pruebas | En la ventana se estabilizaron `api-scan-cache` (reloj inyectado), `gate-bridge-hardening` (seam con deadline) y `task-registry-coherence` (sondeo de ctime con deadline), y los PBT dejaron de depender de `fast-check` con `tests/pbt-support.mjs`; `fast-check` sigue declarado en `devDependencies` aunque ya no se use. Mantener regresiones y limpiar dependencias o justificar su permanencia. |
| P3 | Contrato y documentacion de producto desalineados con el codigo | El contrato de `f6-docs` decia 18 vistas y el codigo real tiene 19 (`viewer/src/App.tsx`); la documentacion se alineo a 19 pero el contrato y `PRODUCT.md` quedaron en 18. Revisar metadatos de tarea y docs de producto al cerrar el vocabulario de vistas. |
| P3 | Costo de mantener 58 pares bilingues (57 antes de este informe) | La decision 672 deja ingles canonico y espanol solo del nucleo de usuario, pero el gate de paridad sigue exigiendo espejos espanoles declarados. La cobertura bilingue es costosa de sostener; revisar el alcance del gate cuando el owner lo decida. |

## Lectura general

- El flujo diario se uso de forma sostenida: 445 tareas reales cerradas en
  11 dias, 401 creadas y cerradas dentro de la ventana, y el plan del flujo
  diario cerro 32 de 36 tareas con tiempo mediano de ~17 h desde su creacion.
- La friccion dominante no fue el ciclo de vida de tareas sino la
  reproducibilidad del entorno, el costo de la suite completa, el tamano del
  paquete de contexto en un repositorio con historia y la cobertura parcial
  del gate documental.
- Los hallazgos son de uso interno y de un solo proyecto; no sustituyen el
  piloto externo con design partners ni una medicion de tokens del proveedor.
