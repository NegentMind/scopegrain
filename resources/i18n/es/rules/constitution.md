# Constitución del proyecto — Reglas

> **Ámbito:** el documento único de principios gobernantes propiedad
> del proyecto (la constitution del proyecto) del que cuelgan las
> reglas de catálogo aplicables: cómo lo adopta un proyecto, cómo los
> principios se mapean a reglas sin duplicar autoridad, cómo se
> versiona y enmienda, y qué ocurre cuando una tarea lo contradice.
> **No aquí:** el contenido operativo de ninguna regla del catálogo
> (cada regla permanece autoridad única de su área), la mecánica de
> preguntas y consentimiento (`human-decisions.md`), la mecánica de
> waivers (`review.md`), las opciones de desviación (`deviation.md`),
> la proporcionalidad de modos (`methodology.md`).
> **Estado:** Active
> **Fuentes:** redactado para este catálogo (patrón adaptado; ningún
> texto de plantilla de terceros copiado). Las decisiones de adopción
> y enmienda se registran en la ruta de decisiones configurada.

Un proyecto puede declarar sus principios gobernantes una sola vez, en
un único documento, en lugar de repetirlos tarea a tarea. La
constitution es ese documento. Vive en el directorio de configuración
del proyecto como `constitution.md` (por defecto
`.scopegrain/constitution.md`), instanciado desde
`templates/project-constitution.md`. Las reglas del catálogo cuelgan
de sus principios: un principio nombra el área; la regla mapeada
aporta las restricciones operativas. Ninguna copia lleva la autoridad
de la otra.

## Reglas

### 1 — Adoptar explícitamente; no inventar nada para un proyecto sin constitution

- **Debe:** adoptar una constitution solo mediante una decisión
  explícita del owner registrada en la ruta de decisiones configurada
  (`→ ver human-decisions.md` reglas 2–3): copiar la plantilla,
  enunciar cada principio como afirmación falsable con su motivo,
  fijar la versión inicial y registrar la adopción. Tratar un proyecto
  sin constitution adoptada como no constreñido por esta regla: la
  ausencia no es una violación ni consentimiento para inventar
  principios en su nombre.
- **No debe:** fabricar principios, una decisión de adopción ni una
  enmienda en nombre del proyecto, ni sobrescribir un
  `constitution.md` existente en silencio; proponer el cambio y
  mantener recuperable la versión anterior.
- **Por qué:** una constitution que nadie adoptó a propósito no gobierna
  nada; los principios inventados lavan la preferencia del agente como
  ley del proyecto.

### 2 — Los principios gobiernan, las reglas operan; mapear, nunca duplicar

- **Debe:** mapear cada regla de catálogo aplicable al(los) principio(s)
  que implementa (ver el mapeo siguiente); citar la regla como
  autoridad única del detalle operativo y la constitution solo por el
  principio al que sirve (`→ ver methodology.md` regla 5 para la
  precedencia cuando los textos entran en conflicto: prevalecen las
  instrucciones del host/proyecto y las puertas de runtime, y el
  conflicto se expone, nunca se resuelve en silencio).
- **No debe:** restar las restricciones operativas de una regla dentro
  de la constitution, ni dejar que un principio anule en silencio una
  regla del catálogo, una instrucción del host o una puerta de
  runtime. Un principio que necesita fuerza operativa nueva necesita
  su propia regla o una enmienda según la regla 3, no prosa en dos
  lugares.
- **Por qué:** la autoridad duplicada deriva: la copia y la regla
  divergen en un ciclo de edición y ningún lector puede saber cuál
  gobierna.

### 3 — Versionar deliberadamente; enmendar por decisión registrada

- **Debe:** llevar una versión y un registro de enmiendas en la
  constitution. Una enmienda material (un principio añadido, retirado
  o debilitado) es una decisión del owner registrada en la ruta de
  decisiones configurada antes de entrar en vigor, sube la versión y
  entra en el registro con su referencia de decisión. Las
  especificaciones y tareas citan la versión de la constitution bajo
  la que fueron aprobadas; una enmienda no re-aprueba retroactivamente
  trabajo vinculado a una versión anterior.
- **No debe:** editar un principio en el acto durante una tarea para
  hacer que esa tarea encaje, ni tratar una edición no registrada como
  enmienda.
- **Por qué:** el versionado es lo que hace comprobable «gobernado por
  la constitution»; una edición en el acto convierte la gobernanza en
  decoración (`→ ver workflow.md` regla 12).

### 4 — Una tarea que contradice se detiene; solo reanuda por la vía de waiver existente

- **Debe:** cuando una tarea, plan o especificación contradice un
  principio adoptado, detener el trabajo afectado y escalar según la
  desviación 4 (`→ ver deviation.md` regla 4; la tarea pasa a STALL
  para una decisión del owner/lead). El trabajo reanuda solo mediante
  una enmienda gobernada (regla 3) o un waiver explícito, acotado y
  registrado del owner que nombre al owner, la referencia del cambio
  y el motivo (`→ ver review.md` regla 3): consentimiento vinculado a
  las entradas revisadas, nunca el silencio (`→ ver human-decisions.md`
  regla 3). Preservar los resultados parciales válidos.
- **No debe:** auto-conceder un waiver, avanzar con un waiver implícito
  o general, ni reinterpretar un principio con laxitud para disolver
  la contradicción.
- **Por qué:** la constitution demuestra su valor exactamente en este
  momento —cuando hacer el trabajo es más fácil que sostener el
  principio—. Una contradicción disuelta por interpretación nunca
  estuvo gobernada.

### 5 — Citar la versión adoptada o declarar que no hay ninguna adoptada

- **Debe:** los registros de especificación y plan
  (`commands/specify-change`, `commands/amend-spec`, `commands/plan-work`)
  citan la constitution adoptada y su versión cuando existe, y declaran
  «sin constitution adoptada» cuando no. Una enmienda a una
  especificación bloqueada sigue la vía de enmienda existente y cita la
  versión de la constitution a la que pasa.
- **No debe:** afirmar alineación con una constitution que no existe,
  citar una versión cuyo texto no se leyó, ni dejar que una cita
  sustituya la comprobación de contradicción de la regla 4.
- **Por qué:** un principio sin citar no se puede comprobar, y una cita
  fabricada es peor que ninguna: fabrica cumplimiento.

## Mapeo principio-regla (áreas canónicas)

| Área de principio | Regla gobernante (autoridad única) |
|---|---|
| Trabajo proporcionado bajo autoridad real | `methodology.md` |
| Consentimiento del owner, alcance y límites de efectos | `human-decisions.md`, `safety.md` |
| Evidencia honesta; nada no ejecutado se declara hecho | `evidence.md` |
| Workflow registrado, revisiones y recuperación | `workflow.md` |
| Revisión independiente o waiver registrado del owner | `review.md` |
| Divergencia en ejecución: corregir, añadir, desbloquear o parar-y-preguntar | `deviation.md` |
| Contratos públicos documentados y probados tal como son | `api-contract.md` |
| Confianza en recursos, integridad y exposición de deriva | `resource-integrity.md` |

La constitution de un proyecto enuncia sus propios principios con sus
propias palabras; esta tabla mapea las áreas del catálogo para que un
proyecto adoptante parta de las autoridades existentes en lugar de
repetirlas. Las reglas del tier avanzado (por ejemplo `frontend-web.md`,
`durability.md`) se mapean igual cuando un proyecto las adopta: una
fila por principio, una regla gobernante por área.
