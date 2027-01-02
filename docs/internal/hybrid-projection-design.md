# Design: proyeccion hibrida de puentes nativos

Documento tracked de la fase (tarea `9dd442a8-fcd4-47ac-9cc8-08e2d20f5217`).
El contrato de estado y la spec formal viven en `.scopegrain/specs/` y
`.scopegrain/design/` (ignorados por git); la spec tracked esta en
[hybrid-projection-spec.md](hybrid-projection-spec.md).

## Clasificacion de superficies

| Superficie | Criterio | Render |
| --- | --- | --- |
| `skill` | cuerpo seguro | inline (`native-inline.md` + cuerpo) |
| `skill` | cuerpo con secuencia de interpolacion | puente generico + nota de motivo |
| `agent` | cuerpo seguro | inline (`native-agent.md` + cuerpo) |
| `agent` | cuerpo con secuencia de interpolacion | puente generico + nota |
| `command` | dinamico multi-modo | puente inteligente (`native-bridge.md`) |
| `command` | no dinamico y cuerpo seguro | inline |
| `command` | no dinamico y cuerpo con interpolacion | puente generico + nota |
| `command-alias` | multi-modo o destino dinamico | puente inteligente con tabla modo -> fallback |
| `command-alias` | un solo modo y destino simple seguro | inline del cuerpo destino |
| `prompt` | superficie Copilot | puente generico (sin cambio de superficie) |

Dinamico multi-modo = `e.modes.length > 1`, o id en `{implement-task,
coordinate-plan}`, o alias con mas de un modo o cuyo comando destino es
dinamico.

## Flujo en `src/hosts/native.mjs`

1. **Cache de contenido canonico** (`canonicalContentFor(e)`): una lectura
   `getResource` por recurso y render (compartida con el pre-gate de
   descripciones y entre hosts/variantes), `decodeUtf8Strict`,
   `sha256(bytes)`, extraccion del cuerpo (`resourceInlineBody`: quita BOM y
   fence frontmatter inicial, conserva el resto byte-a-byte) y
   `unsafe = UNSAFE_LITERAL.test(body)`. La comparacion
   manifiesto/frontmatter (`CATALOG_DESCRIPTION_MISMATCH`) se conserva.
2. **Provenance**: frontmatter `metadata` con `generated-by`,
   `scopegrain-version`, `source` y `sha256`; en TOML lineas `# generated-by`,
   `# source:`, `# sha256:`; en agentes Devin/OpenCode comentario HTML
   `<!-- generated-by: ... -->` mas `<!-- scopegrain-source-sha256: "..."
   -->`. La primera linea del comentario no cambia para no romper
   `fileSource`/paridad.
3. **Cabecera breve**: `native-inline.md` y `native-agent.md` renderizan
   titulo, `resourcePath`, `source`, version, `sha256`, rutas de proyecto y
   avisos de datos/archivo generado. El cuerpo canonico se concatena fuera de
   `renderTemplate` para no interpretar `{{...}}` propios del recurso (caso
   `skill/unified-review`).
4. **Puente inteligente**: `native-bridge.md` lista modos, indica
   `scopegrain_workflow_packet` y agrupa por ruta de snapshot las entradas
   modo -> `.scopegrain/commands/<target>.md`. Nunca usa `catalog.json` como
   fallback.
5. **Puente generico** (`native-resource.md`): punteros de proyecto,
   `Projected resource path`, resolucion de alias/modos y reglas de no
   inventar herramientas/hashes; `{{bridgeNote}}` declara el motivo cuando no
   hay inline.
6. **Literales seguros**: toda variable de plantilla y `bridgeNote` pasan por
   `assertSafeLiteral`; los cuerpos inlineados ya estan filtrados por
   `unsafe`.

## Activacion, doctor y reconciliacion

- `buildActivation` renderiza desde `loadWorkspaceCatalog` (snapshot con
  `sha256` verificado por `getResource`); el inlineado hereda la verificacion
  de integridad.
- `doctor` `host-fragments` no cambia de algoritmo: re-renderiza con
  `prepareActivation` y cualquier byte distinto es `conflict`/divergente.
  `hosts/native-inline.md` y `hosts/native-bridge.md` se añaden a
  `REQUIRED_TEMPLATES`.
- `update --reconcile`: `hostBridgePlan` re-renderiza superficies applyable y
  compara bytes; un cambio de cuerpo canonico en el snapshot (con `sha256`
  actualizado en `catalog.json`) vuelve divergente el puente y `applyUpdate`
  lo reescribe con unlink + escritura exclusiva. Como los puentes inlinean
  cuerpos, `hostBridgePlan` recibe el plan generado y construye un catalogo
  prospectivo: `loadCatalog`/`loadWorkspaceCatalog` aceptan `virtualFiles`
  (mapa rel -> bytes del plan) para leer manifiesto y recursos del snapshot
  entrante sin tocarse el disco; `buildActivation` acepta `catalog` inyectado.
  Asi el puente se renderiza contra el snapshot que el update va a escribir y
  no queda divergente tras el apply.

## Fases y estado de implementacion

- F0 spec + design (estado y tracked ES/EN): completada.
- F1 nucleo inline + cache/hash + cabeceras + plantillas: completada.
- F2 puente inteligente multi-modo + fallback seguro: completada.
- F3 validacion doctor byte-a-byte y regeneracion reconcile con tests:
  completada.
- F4 docs publicas ES/EN + evidencia + commit local en rama spike: completada.

## Pruebas previstas

- `tests/native-adapters.test.mjs`: inline skill/agente/comando con `sha256`
  del recurso; alias simple inline; puente inteligente de `pipeline`,
  `audit`, `implement-task`, `coordinate-plan` y multi-modo de manifiesto;
  fallback sin `catalog.json`; fallback de seguridad; ausencia de secuencias de
  interpolacion en todo output.
- `tests/host-activation.test.mjs`: activacion con cuerpos inlineados y
  deteccion doctor de un byte alterado.
- `tests/host-reconcile.test.mjs`: `update --reconcile` regenera tras cambio
  de cuerpo canonico del snapshot.
- Suite representativa de hosts/activacion/parity/doctor/rendimiento.

## Riesgos y mitigaciones

- Bytes sin verificar inlineados: `getResource` + verificacion `sha256`
  fail-closed.
- Interpolacion de host en cuerpo canonico: deteccion textual conservadora y
  fallback declarado.
- `{{...}}` en cuerpo: concatenacion fuera de `renderTemplate`; test permite
  `{{` solo en cuerpo canonico.
- Deriva documental: `docs:generate --check`, `docs:claims` y tests de docs.

## Rollback

Revertir `src/hosts/native.mjs`, `src/hosts/activation.mjs`,
`src/core/catalog.mjs`, `src/core/lifecycle.mjs`, la lista de plantillas de
`doctor.mjs`, las plantillas y docs; regenerar con `host activate --apply`.
No hay cambios de datos ni de formato de snapshot. Los puentes de la version
hibrida son divergentes para la version previa (create-only) y requieren
revision o `update --reconcile` desde la version previa.
