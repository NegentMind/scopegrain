# Trabajar con agentes - guía adaptada de los documentos de workflow de ECC

Fuente: `COMMANDS-QUICK-REF.md`, `the-shortform-guide.md` y
`the-longform-guide.md` de ECC en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), tarea 581 de la
cadena `ecc-integration`. Adaptado para Scopegrain: se conservan las técnicas
durables y se reorientan a las superficies de Scopegrain; los slash commands,
plugins, instaladores, JSON de hooks y nombres de modelo de ECC no se
reproducen, y ningún ejemplo de aquí está pensado para ejecutarse. Esto es
documentación, no un programa.

## La unidad durable es el workflow, no el atajo

La guía corta de ECC hace un punto que sobrevive a su lista de comandos: las
entradas slash son cómodas, pero la unidad durable es el workflow que hay
detrás - el prompt reutilizable, la estructura y los ficheros de apoyo. Su
propia política dice después que `skills/` es canónico y `commands/` un shim
heredado.

En Scopegrain un comando es un packet del catálogo que resuelve sus skills,
reglas y referencias (ver `references/workflow-profiles`); no existe un tier
heredado. El hábito transferible: cuando un atajo y su workflow discrepan,
arregla el workflow una vez en lugar de mantener dos puntos de entrada.

## La automatización vive en límites de ciclo de vida, con consentimiento

Los hooks de ECC se disparan en llamadas a herramientas y eventos del ciclo
de vida - antes de una herramienta, después, al enviar un prompt, al parar,
antes de compactar, en notificaciones - y la guía aconseja crearlos
conversacionalmente en vez de escribir el JSON a mano.

La posición de Scopegrain es más estrecha y está en
`templates/project-instructions.md`: los hooks nativos del host se proyectan
como artefactos revisables, se listan en un plan de activación y solo se
instalan con consentimiento explícito
(`scopegrain host activate --project . --host NAME --gate-only --apply`);
evalúan herramientas de clase edición y —donde una superficie de host está
cableada— de clase ejecución mediante `scopegrain task gate` y son
control de workflow, no un sandbox. La lección conservada: la automatización
en un límite del ciclo de vida solo es útil cuando el límite está declarado,
es revisable y es revocable - y un hook nunca es un control de seguridad.

## Subagentes: primero el alcance, después las herramientas

ECC delega en subagentes con alcances limitados, opcionalmente aislados a
herramientas concretas, y advierte que el orquestador tiene contexto
semántico que el subagente no tiene. El arreglo de la guía larga es el bucle
de recuperación iterativa: evalúa cada retorno, haz preguntas de seguimiento,
deja que el subagente vuelva a la fuente, y detente en un límite pequeño de
ciclos - pasando contexto objetivo, no solo la consulta literal.

Scopegrain ya lo porta en `references/orchestration-patterns` y
`references/parallel-scope-guard`: un rol se briefa con su entrada, su
frontera y su contrato de salida (`prompts/plan-brief`,
`prompts/plan-execution`, `prompts/iteration-loop`), el trabajo independiente
puede correr en paralelo solo cuando los alcances no se solapan, y un
resultado delegado es evidencia que se juzga - no una autoridad.

El patrón de fases secuenciales también se transfiere tal cual: una entrada
clara y una salida clara por fase, la salida de cada fase alimenta la
siguiente, nunca se salta una fase, y los resultados intermedios se guardan en
ficheros en vez de en el contexto.

## Reglas y memoria: modulares, estrechas, desechables

ECC mantiene la guía de cumplimiento permanente como ficheros de reglas
modulares por preocupación y advierte que la memoria es útil y también
gasolina - un payload puede plantarse, esperar y ensamblarse después.

Scopegrain: las reglas del catálogo son la capa permanente
(`rules/safety`, `rules/workflow`, `rules/evidence`, ...), y el store de
memoria bajo la ruta de estado configurada es la capa de sesión. Mantén la
memoria estrecha (`rules/memory-budget`): sin secretos en ficheros de
memoria, memoria de proyecto separada de la global del usuario, resetea o rota
tras corridas con contenido no confiable, y desactiva la memoria de larga vida
para trabajo de alto riesgo.

## MCPs y el presupuesto de contexto

La regla práctica de ECC: mantén muchos servidores MCP configurados pero
desactiva todo lo que no uses - «menos de 10 activos, menos de 80
herramientas» - porque cada definición de herramienta consume la ventana de
contexto antes de empezar el trabajo. También sugiere sustituir un wrapper
MCP fino por una skill o comando sobre la CLI propia de la plataforma cuando
sale más barato.

Scopegrain trata los descriptores MCP como entradas de catálogo proyectadas
por host como propuestas revisables: nada se auto-activa ni se auto-registra,
y un servidor externo es una decisión del operador con su propio transporte y
credenciales. La regla transferible es la disciplina de presupuesto: activa
solo los servidores que el trabajo actual necesita, y prefiere una superficie
local gobernada a una herramienta remota parlanchina cuando ambas sirven.

## Plugins y extensiones

ECC instala plugins desde marketplaces. El equivalente de Scopegrain es la
distribución gobernada: extensiones, presets y bundles se registran
explícitamente desde un catálogo `file://`
(`scopegrain dist extension-register`, `scopegrain dist preset-register`,
`scopegrain dist bundle-install`), con topes de ficheros y tamaño, y los
catálogos remotos se rechazan. No hay marketplace ni descarga implícita:
adoptar contenido de terceros es un acto explícito y revisado.

## Gestión de contexto y memoria

Las técnicas de la guía larga, conservadas en sustancia:

- Al final de una sesión, escribe un fichero resumen: qué funcionó (con
  evidencia), qué se intentó y falló, qué queda. Revísalo, edítalo, y empieza
  la siguiente sesión desde él en vez de desde un contexto contaminado.
- Limpia el contexto estratégicamente: con el plan asentado, trabaja desde el
  plan y no desde la exploración acumulada.
- Inyecta contexto a propósito (un flag del host o un fichero acotado) en vez
  de cargarlo todo en cada sesión; prefiere añadir a reemplazar el system
  prompt del host.
- Persiste memoria en eventos del ciclo de vida (antes de compactar, al
  parar, al iniciar sesión) si el host lo soporta.

Equivalentes en Scopegrain: `skills/session-handoff`, `scopegrain context`
(el packet de sesión de solo lectura), `scopegrain session record` y
`scopegrain session resume`, y los planes como estado durable. La sustancia:
un registro de continuación explícito vence a confiar en que el contexto no
se pudra.

## Aprendizaje continuo: una repetición es evidencia, no una escritura

El consejo de ECC: si tuviste que repetir un prompt, el patrón pertenece a una
skill. Scopegrain conserva la observación y añade una puerta: las
correcciones repetidas son evidencia para una captura o una propuesta de
regla (`scopegrain capture create`, `scopegrain capture review --apply`),
revisadas por el propietario - nunca una escritura automática en el catálogo.

## Economía de tokens

Los puntos de ECC: delega en el modelo más barato que sea suficiente, mantén
los ficheros modulares porque los pequeños son más baratos de leer y más
fáciles de acertar, y prefiere la búsqueda precisa al volcado amplio.

Scopegrain no elige modelos - eso es decisión del host y del propietario
(`references/model-routing-categories` declara las categorías). Lo que se
transfiere: lecturas estrechas, tareas enfocadas, ficheros pequeños, y
delegar la exploración en vez de arrastrar un árbol entero al contexto
principal.

## Bucles de verificación y evals

- Estilos de eval: por checkpoints (verificar contra criterios definidos antes
  de avanzar) y continuos (suite completa más lint tras cambios mayores).
- pass@k - al menos uno de k intentos acierta - responde «¿puede funcionar?».
  pass^k - los k intentos aciertan - responde «¿funciona siempre?». Elige
  según si la pregunta es posibilidad o fiabilidad.
- Mide una skill bifurcando la misma petición con y sin ella y comparando la
  salida registrada.

Equivalentes en Scopegrain: `commands/verify-work`, la regla de evidencia
(`rules/evidence`: nunca afirmes que un check no ejecutado pasó) y
`scopegrain eval replay` para escenarios grabados. Un bucle de verificación
vale lo que valga la honestidad de su registro.

## Sesiones en paralelo

El consejo de paralelización de ECC: bifurca conversaciones para trabajo sin
solape, usa worktrees de git para el trabajo que se solapa, define bien el
alcance de cada instancia, y añade una terminal solo por necesidad real - el
objetivo es la paralelización mínima viable. El método cascada: abre tareas a
la derecha, barre de izquierda a derecha, enfócate en tres o cuatro a la vez, y
nombra cada chat.

Scopegrain: `scopegrain worktree` y `references/parallel-scope-guard` dan la
misma disciplina dentro del harness - una tarea por worktree, alcance
declarado, sin commit ni push sin autorización, y un lead que es dueño del
registro.

## Trabajo de base que compone

El patrón de arranque de ECC - una instancia montando el andamiaje, otra
investigando, y luego patrones reutilizables (subagentes, skills, comandos,
patrones de planificación, herramientas MCP, patrones de ingeniería de
contexto) que componen con el tiempo - se mapea a la postura de incorporación
de Scopegrain: `skills/project-onboarding`, `scopegrain init` y
`scopegrain doctor` investigan primero y proponen, y el propietario aprueba
antes de que se escriba nada. Construye el patrón reutilizable una vez, en el
catálogo.

## Familias de comandos, mapeadas

La referencia rápida de ECC agrupa unos 94 slash commands y una CLI de
memoria. La tabla siguiente mapea las familias a superficies existentes de
Scopegrain. Es un mapa, no una promesa: una fila sin equivalente lo dice.

| Familia ECC | Ejemplos en la fuente | Superficie Scopegrain |
|---|---|---|
| Planificación | `/plan`, `/multi-plan`, `/plan-prd` | `commands/plan-work`, `commands/specify-change`, `skills/writing-plans` |
| Revisión | `/code-review`, `/review-pr`, `/quality-gate`, `/santa-loop` | `commands/review-change`, `skills/unified-review`, `skills/independent-review`, `references/review-gate-contract` |
| Revisión orquestada | `/orch-review` | `commands/orch-review` (réplica declarativa, tarea 580) |
| Build y depuración | `/build-fix`, resolutores de build por lenguaje | `skills/systematic-debugging`, `skills/debugging-and-error-recovery` |
| Testing | `/test-coverage`, `/test` por lenguaje | `skills/test-driven-development`, `references/test-suite`, `references/testing-patterns` |
| Gestión de sesión | `/save-session`, `/resume-session`, `/checkpoint` | `skills/session-handoff`, `scopegrain session record/resume` |
| Aprendizaje | `/learn`, `/learn-eval`, `/evolve`, instintos | `scopegrain capture create/review`, `scopegrain memory add` |
| Montaje del proyecto | `/project-init`, `/auto-update`, `/setup-pm` | `skills/project-onboarding`, `scopegrain init`, `scopegrain update` |
| Auditoría del harness | `/harness-audit`, `/security-scan` | `commands/audit-harness`, `commands/audit-project`, `skills/security-and-hardening` |
| Coste y uso | `/cost-report`, `/token-card` | Sin equivalente directo: Scopegrain registra operaciones de sesión autodeclaradas y pliega telemetría local (`references/telemetry-retention`); no pone precio a modelos |
| Marketing y contenido | `/marketing-campaign` | Sin equivalente en el catálogo |

## No adoptado aquí

El conjunto de slash commands de ECC, su marketplace de plugins, el flujo
hookify, sus nombres de modelo y el mandato de 80% de cobertura como regla
universal. El piso de calidad de Scopegrain lo fijan
`references/quality-floor` y los criterios de aceptación de cada tarea, no la
importación del umbral de otro producto.
