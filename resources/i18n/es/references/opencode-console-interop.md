# Interoperabilidad con OpenCode Console: presupuestos y policies declarados del workspace (experimental)

Estado: **experimental (tarea b1ea69ee), solo referencia y lector de
declaración local**. Esta referencia documenta el consumo mínimo para un
proyecto Scopegrain federado a un workspace de OpenCode Console: un runner
externo lee una instantánea *declarada* localmente del presupuesto del
workspace (topes restantes, policies aplicables, workspace/tenant, procedencia,
fechas) y limita sus propios presupuestos al margen declarado por el cliente.
No se integra con Console por red, no almacena credenciales de Console y no
crea un plano paralelo de billing ni de policies. Ningún host se activa y este
documento no inventa billing.

Debajo aparecen dos clases de afirmaciones, etiquetadas como tales:

- **Observado (ejecutado)** - producido por la suite de tests de este
  repositorio sobre fixtures en `tests/fixtures/console-interop/`, sin red y
  sin credenciales.
- **Declarado (contrato Scopegrain)** - reglas normativas que este proyecto
  impone al lector (`src/core/console-interop.mjs`) y a cualquier runner que lo
  consuma. El comportamiento del lado de Console **NO está verificado** aquí:
  no se contactó ninguna API de Console.

## Qué es y qué no es

- **Es**: un resolvedor de solo lectura sobre un archivo de declaración local
  (`${paths.state}/console/workspace-budget.json`, por defecto
  `.scopegrain/state/console/workspace-budget.json`) que valida un conjunto
  cerrado de campos, rechaza claves con credenciales, refleja identidad y
  fechas declaradas con su procedencia, y devuelve los topes que el runner
  debe respetar; sin declaración degrada a los presupuestos locales declarados
  del proyecto.
- **No es**: un cliente HTTP, una integración OAuth/SSO/SCIM, un almacén de
  credenciales, un escritor remoto, un medidor de tokens/coste ni un libro de
  billing. El workspace de Console sigue siendo la fuente de verdad de lo
  realmente gastado.

## Matriz de campos consumidos

Todos los campos siguientes son el conjunto completo que consumen
`validateConsoleDeclaration` / `resolveConsoleBudget`
(`src/core/console-interop.mjs`); no se lee ningún otro campo de la
declaración. El test `tests/console-interop.test.mjs` fija esta tabla contra la
exportación de código `consoleDeclarationFields()` en ambos idiomas.

| Campo | Tipo | Obligatorio | Consumo y regla |
|---|---|---|---|
| `schemaVersion` | entero | sí | Debe ser `1`; cualquier otro valor falla cerrado (`POLICY_MALFORMED`). |
| `workspace.workspaceId` | string | sí | Etiqueta no vacía (máx. 128 caracteres); se refleja como identidad declarada del workspace, nunca como identidad autenticada. |
| `workspace.tenant` | string | sí | Etiqueta no vacía (máx. 128 caracteres); se refleja como tenant declarado, nunca como identidad autenticada. |
| `capturedAt` | string ISO-8601 UTC | sí | Marca canónica en que se capturaron los valores del cliente; inicio de la ventana de frescura. |
| `expiresAt` | string ISO-8601 UTC | sí | Marca canónica estrictamente posterior a `capturedAt`; fin de la ventana de frescura. Fuera de la ventana la declaración está caduca y se bloquea el dispatch. |
| `provenance.source` | enum | sí | Uno de `console-api`, `console-export`, `operator-declared`; etiqueta cómo se obtuvieron los valores. |
| `provenance.ref` | string de referencia opaca | sí | `scheme://path` sin userinfo, query ni fragmento (máx. 512 caracteres); la referencia al objeto de Console, nunca una credencial. |
| `provenance.recordedBy` | string | sí | Etiqueta no vacía (máx. 128 caracteres) que nombra quién registró la declaración; es una afirmación, no autenticación. |
| `provenance.recordedAt` | string ISO-8601 UTC | sí | Marca canónica en que se registró la declaración. |
| `remaining.maxIterations` | entero no negativo | no | Margen restante declarado por el cliente para esta medida, tratado como techo absoluto en la base de uso del llamante; limita el techo local a `min(localLimit, remaining)`. |
| `remaining.maxRecordedOperations` | entero no negativo | no | Misma regla de límite para operaciones registradas; `0` agota la medida. |
| `remaining.maxSubAgentDispatches` | entero no negativo | no | Misma regla de límite para dispatches de miembros/subagentes. |
| `remaining.maxConsecutiveFails` | entero no negativo | no | Misma regla de límite para fallos consecutivos. |
| `remaining.maxDurationMinutes` | entero no negativo | no | Misma regla de límite para duración transcurrida. |
| `policies[].id` | string | sí | Identificador de policy (`[a-z0-9._-]` en minúsculas, máx. 64 caracteres). Se consume solo como metadato declarado; Scopegrain no evalúa policies de Console. |
| `policies[].applies` | boolean | sí | Bandera de aplicabilidad declarada que se refleja al runner; nunca se interpreta como decisión de enforcement. |
| `policies[].ref` | string de referencia opaca | no | Referencia opcional `scheme://path` al objeto de la policy, misma regla que `provenance.ref`. |

Las cinco medidas `remaining.*` son exactamente las medidas operativas de
`BUDGET_LIMIT_KEYS` (`maxIterations`, `maxRecordedOperations`,
`maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes`); un
nombre de medida desconocido se rechaza. `policies` admite como máximo 64
entradas. Las claves superiores desconocidas se rechazan, de modo que la
declaración no puede crecer una superficie sin validar.

## Reglas de resolución (Declarado)

`resolveConsoleBudget({ ctx, task, plan, usage, now })` devuelve uno de tres
modos, todos de solo lectura:

1. **`local-declared`** (`status: 'not-federated'`, `degraded: true`) - no
   existe archivo de declaración. El resultado lleva los techos locales
   declarados por `effectiveBudgetLimits` (presupuestos de tarea/plan y
   `budgetDefaults` de política, mínimo más restrictivo, autoelevación todavía
   rechazada), `workspace`, `provenance`, `remaining` y `policies` son `null`,
   y `allowed` sigue la comprobación de agotamiento local.
2. **`workspace-declared` / `fresh`** - la declaración existe, valida, y `now`
   cae dentro de `[capturedAt, expiresAt]`. Para cada medida `remaining`
   declarada el techo efectivo pasa a ser `min(localLimit, remaining)`: el
   valor declarado se trata como techo absoluto en la misma base de uso que el
   llamante pasa como `usage` (el runner pasa su uso registrado; incluir
   trabajo anterior a la captura es conservador y solo detiene antes). Nunca
   amplía un tope local. Una medida con `remaining: 0` está agotada.
   `workspace`, `provenance`, `capturedAt`, `expiresAt`, `remaining` y
   `policies` se reflejan como valores declarados.
3. **`workspace-declared` / `stale`** - la declaración existe y valida pero
   `now` está fuera de la ventana de frescura (incluida una captura en el
   futuro). El resultado fija `allowed: false` y conserva `limits` locales
   solo para reporte: el runner detiene el dispatch en vez de degradar en
   silencio a techos locales que podrían exceder el tope del cliente.

`allowed` es `true` solo cuando el modo es `local-declared` o fresh y
`exhausted` está vacío. El resultado nunca escribe archivos, nunca registra en
el journal un consumo y nunca decrementa los valores restantes del cliente:
Console (o el workspace del cliente) es dueño de la contabilidad real, y el
runner solo se detiene antes si el margen declarado o el presupuesto local se
agotan.

## Sin credenciales en registros (Declarado)

- La declaración se limita a referencias y valores declarados con procedencia.
  Cualquier clave de objeto que coincida con `secret`, `token`, `password`,
  `passwd`, `api-key`/`apiKey`, `authorization`, `cookie`, `credential`,
  `bearer` o `private-key`, a cualquier profundidad, se rechaza con
  `POLICY_MALFORMED` antes de interpretar el conjunto de campos, y el valor
  ofensor nunca se incluye en el mensaje de error.
- Las cadenas de referencia (`provenance.ref`, `policies[].ref`) deben ser
  referencias opacas `scheme://path`: se rechazan userinfo, query strings,
  fragmentos y espacios para que una referencia con forma de URL no pueda
  colar un token o un secreto.
- Los registros bajo `.scopegrain/` (journal, worklog, tareas, evidencia)
  guardan solo valores escalares declarados y referencias de esta matriz.
  Ninguna API key, cookie, cabecera Authorization ni URL firmada se persiste.

## Degradación sin federación (Declarado)

Sin declaración -el proyecto no está federado a un workspace de Console, o no
se ha escrito ninguna instantánea- el runner degrada a los presupuestos locales
declarados con la semántica histórica: `budgetDefaults` de
`operation-limits.json` del proyecto, overrides de `policy/personal.json` del
proyecto, `budget` de tarea y de plan resueltos al valor más restrictivo, y el
uso del libro journalizado. Esta funcionalidad no cambia la ruta de
presupuestos locales, el formato del libro ni los códigos de error `BUDGET_*`.
La degradación se reporta de forma explícita (`mode: 'local-declared'`,
`degraded: true`, `degradedReason: 'not-federated'`) para que la evidencia
distinga ambas situaciones.

## Límites de confianza (Declarado)

- **Declarado, no autenticado.** Workspace, tenant, procedencia, policies y
  valores restantes son afirmaciones registradas localmente. Scopegrain no las
  verifica contra Console, no autentica al registrador y no prueba que el
  llamante tenga permiso para escribir la declaración. El acceso de escritura
  al archivo de declaración es una frontera local de permisos, no de identidad.
- **El metadato de policy no es enforcement.** `policies[]` se expone para que
  un runner y la evidencia muestren qué policies del cliente se declararon
  aplicables. Scopegrain no las evalúa y su lectura nunca sustituye sus propios
  gates de workflow, requisitos de revisión o reglas de aprobación; estos
  siguen siendo aditivos.
- **No es un plano de billing.** Los valores restantes son indicios enteros de
  margen en las mismas cinco medidas operativas que el harness puede contar
  honestamente. El conteo de tokens/coste, el precio del proveedor, la
  facturación y la conciliación de gasto quedan fuera de este contrato.
- **Sin frescura más allá de la ventana declarada.** La frescura es exactamente
  `capturedAt <= now <= expiresAt`; en este cambio no hay revalidación por red
  ni refresco en segundo plano.

## Qué NO se implementa

- Ningún cliente HTTP/GraphQL de la API de Console, ninguna gestión de
  credenciales o tokens, ningún flujo OAuth/SSO/SCIM, ninguna obtención ni
  refresco automático de la declaración.
- Ninguna escritura remota de ningún tipo: ni decremento de presupuesto, ni
  actualización de policies, ni empuje de informes de uso a Console.
- Ningún libro paralelo de billing, contabilidad de tokens ni proyección de
  coste.
- Ningún verbo CLI, tool MCP, ruta de API ni hook de host nuevos; ningún
  enforcement dentro de un host en ejecución. El módulo es una superficie de
  librería acotada para un runner externo y para armar evidencia.
- Ningún motor de evaluación de policies de Console ni resolución automática
  de conflictos entre policies de Console y gates de Scopegrain.

## Evidencia y reapertura

- Los tests (`tests/console-interop.test.mjs`) ejecutan el lector sobre las
  fixtures de `tests/fixtures/console-interop/` (fresh, remaining cero, stale,
  con campo de credenciales, clave desconocida, referencia inválida): sin red,
  sin credenciales y con marcas deterministas pasadas como `now`.
- Se reabre la integración real con Console solo con una tarea autorizada por
  el owner que nombre la superficie exacta de API, la frontera de
  almacenamiento de credenciales y el alcance de escritura. Hasta entonces, el
  archivo de declaración lo escribe el operador o la tooling del cliente fuera
  de Scopegrain y este módulo solo lo lee.
