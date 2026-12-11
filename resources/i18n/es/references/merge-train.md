# Tren de merge

Las tareas de un plan aterrizan una a una en una única rama de integración.
Cada aterrizaje es un paso pequeño y supervisado — *merge, test, conservar o
rollback* — adaptado aquí de la semántica de tren de merge de Mission Control
(parafraseada con redacción original; no se toma ningún texto ni código de esa
fuente). El tren nunca corre solo: un lead o el propietario invoca cada paso
explícitamente, lee la vista previa y lo aplica. Los checkpoints
copiloto/supervisor son la norma; el autopilot está prohibido para esta
superficie.

## Posición en el ciclo de vida

`plan merge-step` se sitúa estrictamente **después** de REVIEW y nunca lo
sustituye:

1. La tarea se implementa en su propia rama/worktree (tarea 357,
   `worktree create --task <uuid>` registra la asociación).
2. La tarea recorre el ciclo de vida registrado. Solo una revisión almacenada
   con el veredicto de aprobación de la política (`acceptance.reviewVerdict`)
   en estado REVIEW, ACCEPT o CLOSE hace que la tarea sea mergeable. El
   comando re-lee el estado y la revisión desde el núcleo de tareas en cada
   invocación — la afirmación de un llamante de que "la revisión pasó" no es
   evidencia.
3. El lead/propietario previsualiza el paso y luego lo aplica. El merge
   aterriza en la rama de integración, la verificación de la tarea re-corre
   sobre el árbol mergeado y el fallo hace rollback del merge con evidencia.

Un test post-merge en verde **no** es una revisión: prueba que el árbol
mergeado pasa las comprobaciones declaradas, nada sobre alcance,
corrección o independencia. A la inversa, un rollback tampoco es un
veredicto de changes-requested; solo dice que el tren rechazó este
aterrizaje. La revisión sigue siendo la puerta humana/de proceso antes del
tren; el tren sigue siendo la puerta mecánica después.

## Rama de integración

- Una por plan, llamada `integration/<planKey>` salvo que
  `--integration-branch NAME` diga otra cosa.
- Creada en el primer uso desde el merge-base de la rama del checkout
  canónico y la rama fuente — donde la tarea divergió de la línea principal a
  la que finalmente se unirá. Los pasos posteriores reutilizan la rama
  existente; su head antes del paso es el punto de rollback.
- La rama debe estar libre (no checkout en ningún sitio): el paso crea un
  worktree desechable para ella, mergea ahí, testea ahí y lo retira. El
  checkout canónico nunca se cambia de rama ni se ensucia por un merge-step.
- La rama fuente es explícita (`--branch NAME`) o se resuelve desde la
  asociación a worktree de la tarea. Un worktree fuente sucio se rechaza:
  el trabajo sin commitear no está en la rama y se omitiría en silencio.

## El paso: merge -> test -> rollback

1. **Merge.** `merge --no-ff` de la rama fuente en la rama de integración
   dentro del worktree desechable. Un conflicto aborta el merge
   (`merge --abort`), restaura el estado pre-paso y reporta el resultado
   `conflict` con la salida en conflicto como evidencia — un humano resuelve
   los conflictos; el tren nunca auto-resuelve.
2. **Test.** Los comandos de verificación corren sobre el árbol mergeado, en
   el worktree desechable:
   - primera opción: los comandos declarados en el registro de la tarea
     (`verification.checks`);
   - fallback: comandos aprobados del almacén de verificación supervisado.
   Si no existe ninguno, el paso se niega **antes** de mergear — el trabajo
   sin testear nunca entra en el tren.
   Los comandos son argv literal (el mismo contrato sin shell del almacén de
   verificación): la sintaxis de shell en un comando declarado se rechaza, la
   salida y el runtime están acotados y solo un entorno allowlisted llega al
   hijo.
3. **Conservar o rollback.** Todos los pasos pasan -> el commit de merge se
   queda y el resultado es `merged`. Cualquier paso falla (salida no cero,
   error de spawn o timeout) -> el worktree de integración se resetea duro al
   head exacto pre-merge, resultado `rolled-back`, código de salida 1. Si este
   paso creó la rama de integración, la rama se borra para que el repositorio
   vuelva a su estado pre-paso. El commit de merge descartado, ambos heads y
   cada resultado de verificación (comando, cwd, estado, código de salida,
   salida acotada) se registran en el resultado del paso.

Re-ejecutar un paso ya aterrizado es seguro: una fuente ya contenida en la
rama de integración reporta `already-up-to-date` sin un nuevo merge.

## Checkpoints, push y PR

- La vista previa es el default: sin `--apply` el comando reporta el plan,
  la tarea, las ramas, los heads y los pasos de verificación resueltos y no
  escribe nada — sin merge, sin worktree, sin lock, sin red.
- `--apply` es el checkpoint del supervisor donde ocurren los efectos. No
  hay modo de cola, bucle ni autopilot: una tarea por invocación, por acción
  explícita del lead/propietario.
- merge-step **nunca hace push**. `--pr` por sí solo no cambia eso: con el flag
  puesto, el comando abre un PR vía `gh` solo cuando `gh` está disponible *y*
  la rama de integración ya existe en `origin` (pusheada antes por el
  supervisor). En cualquier otro caso el merge local es el resultado y el
  informe declara el checkpoint restante (p. ej. la línea exacta
  `git push -u origin <branch>`) en lugar de ejecutarlo.

## Límites

- Solo argv literal: los comandos de verificación que necesiten pipes,
  redirecciones, sustituciones o un shell están fuera de contrato
  (regístralos en cambio en los términos del almacén de verificación, donde la
  aprobación gobierna la ejecución).
- El lock de merge-step serializa los merge-steps entre sí; no se coordina con
  la actividad git externa en el mismo repo.
- Windows necesita `git.exe` en PATH (la misma degradación que la superficie
  de worktree); el worktree desechable vive bajo el directorio temporal del SO.
