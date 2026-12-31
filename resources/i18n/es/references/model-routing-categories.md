# Categorías de routing de modelo

Una categoría de trabajo es una intención declarada registrada en una
tarea en el momento del brief. Guía qué `agentRole` y tier de modelo
abstracto (`fast`, `standard` o `reasoning` — los tiers de
`policy/agent-routing.json` y el campo `modelTier` del registro de tarea,
ver `references/backlog-format`) debería proponer el orquestador. El host
posee la selección real del modelo y su coste; esta referencia no nombra
ningún proveedor ni modelo, y ni la categoría ni el tier autorizan,
despachan ni ejecutan nada.

Procedencia: la idea de categoría se parafrasea aquí con redacción
original. La licencia de la taxonomía de origen (SUL-1.0) prohíbe copiar
sus textos o prompts, así que solo se reutiliza la idea — no se toma de
ella ninguna redacción, prompt ni código.

## Regla de clasificación

Clasifica el trabajo por su incertidumbre dominante y su carga de juicio,
no por palabras clave del título ni por quién esté disponible. Cuando una
tarea ya declara `agentRole`/`modelTier`, preserva la declaración; una
categoría solo aporta la propuesta cuando la declaración está ausente, o
cuando el lead reclasifica el trabajo y registra el motivo. Infraclasificar
trabajo profundo como `quick` es el error caro: aflora más tarde como fallo
repetido en lugar de como escalado explícito.

## Categorías

| Categoría | Trabajo típico | `agentRole` | `modelTier` |
|---|---|---|---|
| `quick` | Trabajo asentado, acotado y de bajo riesgo: ediciones mecánicas, búsquedas, arreglos de formato, una sola comprobación de verificación | `implementer` (o `verification-engineer` cuando el entregable es solo una comprobación registrada) | `fast` |
| `deep-low` | Implementación o depuración sustancial cuyo alcance puede asentarse por adelantado: features multi-fichero, un defecto reproducido con ruta de investigación conocida | `implementer` | `standard` |
| `deep-high` | Trabajo con forma de decisión o de alta incertidumbre: consecuencias de arquitectura, evidencia contradictoria, llamadas irreversibles o sensibles para la seguridad | `implementer` (el mismo delegado, continuado en el tier superior; `architect` cuando la pregunta abierta es en sí misma una decisión de diseño) | `reasoning` |
| `visual-engineering` | Trabajo de interfaz cuya aceptación depende de la salida renderizada: layout, comportamiento responsive, estados visuales | `implementer` | `standard` |
| `writing` | Entregables en prosa: documentación, informes, notas de release, explicaciones estructuradas | `documentation` | `standard` |
| `unspecified` | La categoría no puede asentarse en el momento del brief | `lead` (default del orquestador; preserva cualquier rol declarado) | — (sin tier de categoría: `task.modelTier`, en su defecto el `defaultModelTier` de la política) |

Notas por categoría:

- El trabajo `quick` que deja de ser mecánico (una pregunta de diseño
  inesperada, una comprobación que falla sin causa conocida) ya no es
  `quick`: reclasifica explícitamente en lugar de insistir en `fast`.
- La aceptación de `visual-engineering` no se cumple solo con texto
  cuando el host puede renderizar: la evidencia debería incluir el
  resultado renderizado (por ejemplo capturas de pantalla en los viewports
  declarados), no solo el diff de código.
- `writing` en `standard` es la base para la prosa con juicio; las
  ediciones de texto puramente mecánicas pertenecen a `quick`.
- `unspecified` nunca inventa una persona: una correspondencia ausente
  preserva el rol declarado de la tarea o el default del orquestador (la
  misma regla de fallback que usa la tabla de routing).

## Escalado deep-high: el delegado pide, nunca redelega

Se entra en `deep-high` por escalado, no creando un segundo delegado:

1. El delegado que trabaja se detiene y devuelve una solicitud de
   escalado al lead/orquestador con sus hallazgos: qué se intentó, qué
   muestra la evidencia y la pregunta abierta precisa que necesita el
   tier superior. El progreso parcial verificado se preserva y se
   reporta, no se rehace.
2. El lead decide: continuar con el mismo delegado en `reasoning`,
   re-hacer el brief con el paquete de hallazgos, reclasificar la tarea o
   llevar la decisión al propietario. Las personas no invocan personas
   (`references/orchestration-patterns`): un delegado nunca encarga a otro
   delegado el trabajo escalado.
3. Si el tier superior ya está en uso y la pregunta sigue abierta, el
   escalado va al propietario como solicitud de decisión — nunca a un
   bucle de reintentos silencioso.

Este escalado impulsado por el juicio es distinto del escalado impulsado
por fallos de la política: `policy/agent-routing.json` (`modelEscalation`)
aconseja un paso de tier tras fallos repetidos con el mismo error,
subiendo `fast` → `standard` → `reasoning` antes de recomendar el escalado
a un humano. Ambos son evidencia de routing consultiva para el host;
ninguno muta el estado de la tarea ni salta las puertas del propietario.

## Relación con `policy/agent-routing.json`

La política distribuida no cambia intencionalmente por esta referencia:

- La base de capacidades tier → capacidad ya es dato en la política (una
  regla por tier). Lo que añade una categoría es un juicio humano —
  aplicado cuando el orquestador clasifica el trabajo y fija el
  `agentRole`/`modelTier` declarado — sobre el que el esquema actual de la
  política no puede hacer match: sus reglas solo hacen match por prefijo
  de clave, backlog y tier declarado, y las claves desconocidas fallan
  cerradas. Expresar "categoría" como campo de match requeriría una
  extensión de esquema, una decisión de compatibilidad hacia atrás
  separada.
- El consumo permanece donde ya vive: `coordinate-plan` resuelve el rol
  del delegado desde la resolución de routing del paquete de workflow, y
  `prompts/task-brief` fija el brief; esta referencia se cita desde
  `coordinate-plan` como la entrada de clasificación de esos pasos.
- Una regla de política que hace match (por prefijo de clave/backlog) sigue
  aportando rol y capacidades aditivas exactamente igual que antes; una
  propuesta de categoría nunca sobrescribe en silencio una declaración
  explícita de la tarea ni una regla que haya hecho match.
