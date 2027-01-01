# Programa de contribuidores: candidatas `good first issue`

> Cola de creacion para el propietario/lead. **Desde el repositorio no se ha
> creado ninguna etiqueta ni issue en GitHub**: esta pagina deja cada candidata
> lista para pegar (titulo, etiquetas, cuerpo con alcance, aceptacion y
> verificacion). Sirve a la tarea 474
> (`dbd904fe-9cfd-4384-a378-25183ceeed3a`) y a la politica de respuesta de
> [`.github/SUPPORT.md`](../../.github/SUPPORT.md).

## Estado, fuentes y limites

- Fecha de corte: 2027-01-01, rama `spike/community-support` (base `1abf21c2`).
- Fuentes: tareas abiertas reales de `.scopegrain/tasks/` (estado `PLAN` o
  `STALL`) y defectos observados en el
  [smoke UX del viewer y la TUI](ux-smoke-viewer-tui-2026-12-31.md). Ninguna
  candidata inventa un problema: cada una cita su registro de tarea o la
  observacion documentada con fichero y linea.
- La lista de candidatas que reviso la tarea 474 (740, 738, 737, 728, 415,
  739, 594 y 386) quedo obsoleta: al 2027-01-01 todas esas tareas estan en
  `.scopegrain/archive/tasks/` como `CLOSE` o `ABANDON`. No se reabren.
- Criterio `good first issue` (de [CONTRIBUTING.md](../../CONTRIBUTING.md)):
  acotada a ficheros nombrados y un criterio observable; sin decision de
  producto, precio, licencia o propietario; ejecutable en local sin cuenta ni
  red; cubierta por un carril de test existente o un comando exacto;
  revisable de una sentada.
- Hay **4 candidatas de dificultad inicial claras y 1 de dificultad
  intermedia** (GFI-5: conviene un mentor y, si se prefiere, etiquetarla
  `help wanted`). No habia mas tareas abiertas que cumplieran el criterio sin
  decidir alcance nuevo; las excluidas estan al final con su motivo.

## Etiquetas a crear antes de abrir las issues

El propietario debe crearlas en GitHub antes de aplicar ninguna (hoy no
existen):

- `good first issue` - la usan la plantilla
  [`.github/ISSUE_TEMPLATE/good_first_issue.md`](../../.github/ISSUE_TEMPLATE/good_first_issue.md)
  y la guia de primera contribucion de `CONTRIBUTING.md`.
- `help wanted` - trabajo util mas grande o con contexto especifico.

Ya cableadas en las plantillas: `bug` y `enhancement`. Las etiquetas de
triaje `question`, `needs-info` y `duplicate` siguen marcadas como
"create at activation" en `SUPPORT.md`.

## Candidatas listas para abrir

| # | Titulo propuesto | Etiquetas | Fuente | Dificultad |
| --- | --- | --- | --- | --- |
| GFI-1 | Viewer: la CSP bloquea el script inline de tema (error de consola en cada carga) | `good first issue`, `bug` | tarea 913 `f587ae6b-c611-457a-b722-2618d4b2b524` | inicial |
| GFI-2 | Viewer Mapa: la cabecera mezcla nodos de planes con tareas activas (`253 de 48 tareas enlazadas`) | `good first issue`, `bug` | tarea 915 `e6221965-f880-4459-8d57-bc1e0503bcc1` | inicial |
| GFI-3 | Planes: el estado derivado no resuelve tareas archivadas (`TASK_NOT_FOUND`) | `good first issue`, `bug` | tarea 912 `ec1a52b3-d6c6-49fd-8f22-68a4fd3027cd` | inicial con mentor |
| GFI-4 | Viewer Informes: mostrar el contador de JSON ajenos que el API ya devuelve (`foreignCount`) | `good first issue`, `enhancement` | observacion del smoke 2026-12-31 | inicial |
| GFI-5 | API: `/api/journal/pending` y `/api/journal/operations` tardan ~600-950 ms en local | `good first issue`, `enhancement` (o `help wanted`) | tarea 914 `130965b3-3e7a-4693-97db-152fa01ea21d` (recorte) | intermedia |

### GFI-1 - Viewer: la CSP bloquea el script inline de tema

- **Etiquetas:** `good first issue`, `bug`.
- **Fuente:** tarea 913 (`f587ae6b-c611-457a-b722-2618d4b2b524`); defecto 2 del
  smoke UX.
- **Cuerpo:**

**Tarea.** `viewer/index.html` sirve un script inline (lineas 7-31) que
aplica el tema guardado antes del primer pintado. La cabecera
`Content-Security-Policy` que emite `src/api/server.mjs` (lineas 151-154)
declara `script-src 'self'`, asi que el navegador bloquea ese script en cada
carga con `Executing inline script violates ... 'script-src 'self'' ...
has been blocked` (`/`, linea 7). El tema guardado no se aplica antes del
primer pintado y la consola muestra un error permanente. Observado en el
smoke UX (`docs/internal/ux-smoke-viewer-tui-2026-12-31.md`, defecto 2).

**Por que es good first issue.** Ficheros nombrados, sin decision de producto
ni red; el arreglo probable es externalizar el script o permitir su hash en la
CSP, y el test que afirma la CSP ya existe (`tests/api-server.test.mjs:179,910`).

**Alcance.**
- `viewer/index.html` (script de arranque de tema, lineas 7-31)
- `src/api/server.mjs` (solo la construccion de la CSP, lineas 151-154)
- `tests/api-server.test.mjs` (o un test nuevo del visor)
- `docs/viewer.md` y `docs/en/viewer.md` solo si cambia la explicacion de la CSP

Fuera de alcance: `viewer/src/lib/theme.ts` como referencia de
`initialTheme()`, otras cabeceras de seguridad y cualquier cambio fuera de
`viewer/` y la CSP del servidor.

**Criterio de aceptacion.**
- [ ] El HTML servido en `/` carga sin violacion de CSP en la consola.
- [ ] El tema guardado (`localStorage['scopegrain-viewer-theme']`) se sigue
      aplicando antes del primer pintado, o el mecanismo declarado conserva su
      comportamiento documentado.
- [ ] Un test comprueba que la CSP del servidor es coherente con los scripts
      del `index.html` servido (o con el atributo/clase de tema esperado).

**Verificacion.**

```powershell
node --test tests/api-server.test.mjs
npm --prefix viewer run test -- theme.test.ts
```

### GFI-2 - Viewer Mapa: la cabecera mezcla nodos de planes con tareas activas

- **Etiquetas:** `good first issue`, `bug`.
- **Fuente:** tarea 915 (`e6221965-f880-4459-8d57-bc1e0503bcc1`); defecto 4 del
  smoke UX.
- **Cuerpo:**

**Tarea.** La cabecera del Mapa usa `graph.context`
(`viewer/src/lib/i18n.ts`): `{linked}` es `linkedIds.size`, construido con
todos los nodos de los DAG de planes mas los del grafo de tareas
(`viewer/src/views/GraphView.tsx:231-289`), mientras `{total}` es
`tasksData.tasks.length` (tareas activas). Con el corpus real se lee
"253 de 48 tareas enlazadas", un cociente imposible, porque los planes
incluyen miembros archivados (defecto 4 del smoke UX; la causa de fondo del
estado de planes es la tarea 912 y no forma parte de esta issue).

**Por que es good first issue.** Es una correccion de presentacion en un
unico componente y su i18n, con test de vista existente
(`viewer/src/views/GraphView.test.tsx`) y sin tocar la API ni el estado de
planes.

**Alcance.**
- `viewer/src/views/GraphView.tsx` (calculo de `linkedIds` y su etiqueta)
- `viewer/src/lib/i18n.ts` (claves `graph.context` u otra nueva, ES y EN)
- `viewer/src/views/GraphView.test.tsx`
- `docs/viewer.md` y `docs/en/viewer.md` solo si describen esa cabecera

Fuera de alcance: resolver tareas archivadas en `/api/plans/:key/status`
(tarea 912) o cambiar los datos que devuelve la API.

**Criterio de aceptacion.**
- [ ] La cabecera nunca muestra un conteo de enlazados mayor que su
      denominador, o etiqueta explicitamente que cuenta nodos de DAG y no
      "tareas activas".
- [ ] El texto en ES y EN es coherente y deja claro que se esta contando.
- [ ] Un test con un fixture donde los nodos de planes superan las tareas
      activas cargadas afirma el texto o los conteos esperados.

**Verificacion.**

```powershell
npm --prefix viewer run test -- GraphView.test.tsx
npm --prefix viewer run typecheck
```

### GFI-3 - Planes: el estado derivado no resuelve tareas archivadas

- **Etiquetas:** `good first issue`, `bug`.
- **Fuente:** tarea 912 (`ec1a52b3-d6c6-49fd-8f22-68a4fd3027cd`); defecto 1 del
  smoke UX.
- **Cuerpo:**

**Tarea.** `scanPlanMembers` (`src/core/plans/status.mjs:59-87`) resuelve los
miembros de un plan solo con `getTask` (store activo de `src/core/tasks.mjs`),
y `planTaskBreakdown` (`src/api/queries/index.mjs:1139-1180`) repite la
lectura. Las tareas archivadas viven en `.scopegrain/archive/tasks/`, asi que
19 de 20 planes del corpus real quedan en borrador: por ejemplo
`GET /api/plans/audit-remediation-2026-11-24/status` responde
`status: draft`, `derivedStatus: draft`, `counts.unreadable: 65` (65/65), y
la vista de Planes muestra `preparacion no disponible: TASK_NOT_FOUND`
(defecto 1 del smoke UX).

**Por que es good first issue.** El arreglo esta acotado a la resolucion de
miembros y su test de regresion; no requiere decision de producto. Toca
`src/core/**`, asi que se recomienda un mentor y la revision independiente que
pide `CONTRIBUTING.md` para cambios de nucleo.

**Alcance.**
- `src/core/plans/status.mjs` (resolucion de miembros de plan)
- `src/api/queries/index.mjs` (solo el desglose de miembros del plan)
- `tests/plans.test.mjs` o un test de regresion nuevo en `tests/plans-*.test.mjs`
- Documentacion donde se describa el estado derivado o `unreadable` bajo `docs/`

Fuera de alcance: cambiar el formato de los registros archivados, migrar
datos, o tocar la vista del visor.

**Criterio de aceptacion.**
- [ ] Un miembro presente en el archivo se resuelve como miembro real
      (contado segun su estado terminal), no como `TASK_NOT_FOUND`.
- [ ] Si un miembro no se puede leer, se informa de forma explicita como
      ilegible sin perder el progreso del resto.
- [ ] `/api/plans/:key/status` deja de reportar `unreadable` para tareas
      archivadas.
- [ ] Test de regresion con mezcla de miembro activo, archivado y ausente; el
      resto de tests de planes sigue en verde.
- [ ] Documentacion actualizada si el comportamiento descrito cambia.

**Verificacion.**

```powershell
node --test tests/plans.test.mjs tests/plans-v2.test.mjs tests/plans-v3.test.mjs tests/api-server.test.mjs
```

### GFI-4 - Viewer Informes: mostrar el contador de JSON ajenos (`foreignCount`)

- **Etiquetas:** `good first issue`, `enhancement`.
- **Fuente:** observacion del smoke UX 2026-12-31 (seccion del viewer: "los
  219 JSON ajenos se separan en `foreignCount` y no aparecen como
  malformados; la vista no muestra el contador de ajenos").
- **Cuerpo:**

**Tarea.** `GET /api/reports` separa los JSON que no son informes en
`foreignCount` (`src/api/queries/index.mjs:1721-1755`), pero el visor no lo
muestra: el tipo `ReportList` de `viewer/src/lib/api.ts` (lineas 1288-1292) no
incluye el campo y `viewer/src/views/ReportsView.tsx` (lineas 45-60) solo usa
`reports`, `malformed` y `truncated`. En el corpus real hay 219 ficheros
ajenos que quedan invisibles para quien mira la vista.

**Por que es good first issue.** El dato ya lo devuelve la API; el cambio es
un campo de tipo, un texto i18n y un indicador en una vista con test propio
(`viewer/src/views/ReportsView.test.tsx`).

**Alcance.**
- `viewer/src/lib/api.ts` (tipo `ReportList`)
- `viewer/src/views/ReportsView.tsx`
- `viewer/src/lib/i18n.ts` (ES y EN)
- `viewer/src/views/ReportsView.test.tsx` y `viewer/src/lib/api.test.ts`
- `docs/viewer.md` y `docs/en/viewer.md` solo si describen la vista de informes

Fuera de alcance: cambiar la clasificacion de ficheros ajenos en la API o
añadir acciones sobre ellos.

**Criterio de aceptacion.**
- [ ] `ReportList` incluye `foreignCount` y la vista muestra cuantos JSON
      ajenos se estan ignorando cuando el conteo es mayor que cero, en ES y EN.
- [ ] Con `foreignCount` cero o ausente (payload antiguo) no se muestra ningun
      aviso nuevo.
- [ ] Tests de la vista y del tipo cubren ambos casos.

**Verificacion.**

```powershell
npm --prefix viewer run test -- ReportsView.test.tsx
npm --prefix viewer run typecheck
node --test tests/api-viewer-contract.test.mjs
```

### GFI-5 - API: `/api/journal/pending` y `/api/journal/operations` tardan ~600-950 ms en local

- **Etiquetas:** `good first issue`, `enhancement` (o `help wanted` si el
  mentor prefiere reservarla).
- **Fuente:** tarea 914 (`130965b3-3e7a-4693-97db-152fa01ea21d`), recorte a dos
  endpoints; defecto 3 del smoke UX.
- **Cuerpo:**

**Tarea.** En el smoke local, `GET /api/journal/operations?limit=5` tardo
944 ms y `GET /api/journal/pending?limit=5` 624 ms. `journalOperations` recorre
y resume cada operacion con `listUuidDirs` (`src/api/queries/index.mjs:1287-1303`)
y `journalPending` lee el outbox del nucleo (`:1308-1334`); ambos repiten el
escaneo en cada peticion. La API ya tiene un patron de cache de escaneo usado
por `/api/tasks` (cache de la tarea 549, con invalidacion por cambio real de
store; ver `tests/api-viewer-cache.test.mjs`).

**Por que es good first issue.** Es un recorte acotado de la tarea 914: dos
handlers contiguos, con linea base medida y carriles de test existentes. Tiene
dificultad intermedia (cache e invalidacion): conviene un mentor.

**Alcance.**
- `src/api/queries/index.mjs` (los dos handlers del diario y el helper de
  cache compartido si se añade)
- `tests/api-server.test.mjs`, `tests/api-journal-surface.test.mjs`,
  `tests/api-viewer-cache.test.mjs`
- Nota de medicion antes/despues en la evidencia del PR

Fuera de alcance: `/api/metrics`, `/api/vantadb` y `/api/workspace` (siguen en
la tarea 914), y cambiar el formato de las respuestas.

**Criterio de aceptacion.**
- [ ] Las lecturas repetidas no vuelven a escanear todo el diario, con
      invalidacion por cambio real del store (no un TTL ciego que sirva datos
      viejos).
- [ ] Medicion antes/despues con el mismo metodo (fetch local, primera llamada
      y llamada repetida) registrada en la evidencia del PR.
- [ ] Tests de acierto de cache sin cambios y de refresco tras un cambio;
      suites de diario y API en verde.

**Verificacion.**

```powershell
node --test tests/api-server.test.mjs tests/api-journal-surface.test.mjs tests/api-viewer-cache.test.mjs
```

## Tareas abiertas que NO se proponen (y por que)

| Tarea | Motivo para no etiquetarla `good first issue` |
| --- | --- |
| 914 (resto: `/api/metrics` ~3,39 s, `/api/vantadb` ~779 ms, `/api/workspace` ~370 ms) | Mayor alcance y trabajo de rendimiento sobre varios modulos; corresponde a `help wanted`, no a una primera contribucion. |
| 916 (`opencode-telemetry` ensucia host-roots) | Lo provoca un plugin de OpenCode externo al repositorio (`.opencode/commands/telemetry-*.md` ignorados); requiere decision sobre el plugin y un entorno de host, no un cambio acotado del repo. |
| 695 (onboarding medido) | Exige medicion con personas reales; no es una tarea de codigo cerrada. |
| 378 (validacion end-to-end de Crit) | Diferida y dependiente de una sesion humana en navegador. |
| 377 (piloto de Ensemble) | Operativa con propietario y entorno; no es codigo del repo. |
| 702 (senales de retencion en el viewer) | Funcionalidad nueva con decision de producto. |
| 868 y 892 (rendimiento de doctor/context; programa de calidad) | p1 de alcance amplio; no caben en una revision. |
| 300 (decisiones abiertas del owner) | Solo el propietario puede resolverla. |
| 469 y 474 (canal de soporte y este programa) | Programas cuya mitad externa (activar Discussions, crear etiquetas, abrir issues, validar con un no-autor) es cola del propietario. |

## Checklist de activacion (cola del propietario, fuera del repo)

- [ ] Crear las etiquetas `good first issue` y `help wanted`.
- [ ] Abrir cada issue con su titulo y cuerpo de esta pagina usando la
      plantilla `.github/ISSUE_TEMPLATE/good_first_issue.md`.
- [ ] Anotar en este documento los numeros de issue creados y enlazarlos desde
      las tareas de origen (912, 913, 914, 915).
- [ ] Retirar de `SUPPORT.md` la nota de Discussions pendiente cuando se
      active el canal.
- [ ] Registrar donde se atasca la primera persona que recorra
      `CONTRIBUTING.md` sin ser autora; la guia no se declara probada hasta
      que eso ocurra.
