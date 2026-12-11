# Contrato de puerta de revisión — Revisión humana de planes (estilo Crit)

Contrato de evidencia JSON archivable para una puerta de revisión humana
sobre un artefacto de plan. Un adaptador de host (visor de planes, UI de
anotación) puede recoger comentarios interactivamente, pero la evidencia que
puerta el ciclo de vida es esta forma JSON, archivada bajo el estado de
informes/decisiones configurado — nunca el estado de sesión de la UI del
host. Este fichero define solo el contrato; no impone ninguna UI de host ni
ejecuta nada.

## Forma del archivo

```json
{
  "reviewSessionId": "review-<stable-id>",
  "round": 1,
  "planDigest": "<digest of the plan artifact this round reviewed>",
  "planRef": "<path or id of the plan artifact>",
  "approved": false,
  "waiver": null,
  "comments": [
    {
      "id": "c1",
      "scope": "line",
      "quote": "<exact anchored text>",
      "anchor": { "path": "plan.md", "start_line": 12, "end_line": 14 },
      "author": "<declared author label>",
      "body": "<comment body>",
      "replies": [
        { "id": "r1", "author": "<declared author label>", "body": "<reply>" }
      ],
      "resolved": false,
      "drifted": false
    }
  ]
}
```

Campos:

- `reviewSessionId` — id estable de toda la sesión de revisión entre
  rondas; `round` — entero ≥ 1, incrementado por ronda REVIEW dentro de la
  sesión. Los `id` de comentario son estables dentro de la sesión y nunca se
  reutilizan para un `quote` distinto.
- `planDigest` — digest del contenido del artefacto de plan al que la ronda
  se vincula, registrado cuando la ronda se abre. `planRef` nombra ese
  artefacto.
- `approved` — decisión humana booleana para la ronda; `approved: true`
  corresponde al vocabulario de veredicto `approve` de la aceptación de
  `policy/workflow.json` (`approve | reject | changes-requested`).
- `waiver` — `null`, o el waiver del propietario registrado
  `{owner, reference, reason}` (los `waiverRequiredFields` de
  `policy/workflow.json`; ver `rules/review.md` regla 3). Un waiver registra
  un riesgo asumido; nunca lo concede un agente a sí mismo.
- `comments[]` — una entrada por comentario:
  - `id` — id de comentario estable; los agentes responden **por id** (ver
    Respuestas).
  - `scope` — `review` (todo el plan), `file` (un fichero de artefacto) o
    `line` (un tramo anclado).
  - `quote` — el extracto exacto al que el comentario se ancla; requerido
    para scope `line`, y para scope `file`/`review` cuando el comentario
    apunta a texto específico (en caso contrario, la cadena vacía).
  - `anchor` — objeto localizador: `path` (ruta del artefacto, `null` para
    scope `review`), `start_line` y `end_line` (enteros para scope `line`,
    `null` en caso contrario).
  - `author` — etiqueta de autor declarada. Las etiquetas son atestaciones,
    no identidad autenticada (`rules/evidence.md` regla 4).
  - `body` — el texto del comentario.
  - `replies[]` — respuestas añadidas por id; cada una lleva su propio `id`,
    `author` declarado y `body`.
  - `resolved` — booleano. **Solo el humano pone `resolved: true`.**
  - `drifted` — booleano calculado en EVALUATE (ver más abajo).

## Mapeo del ciclo de vida

Las transiciones siguen `policy/workflow.json`
(`EVALUATE → REVIEW → ACCEPT`, con `REVIEW → ACT` para retrabajo).

- **REVIEW abre la ronda y bloquea vía el adaptador.** Entrar en REVIEW
  congela la entrada de la ronda: el adaptador registra
  `reviewSessionId`, el nuevo número de `round` y `planDigest` sobre el
  artefacto de plan tal como se presentó. Mientras la ronda está abierta, el
  adaptador de host bloquea la progresión más allá de la puerta (sin ACCEPT,
  sin merge-step) hasta que la ronda se cierre; el JSON archivado es la
  evidencia que comprueban el adaptador y el harness — el estado de la UI por
  sí solo nunca puerta.
- **El agente responde por id, sin resolver.** Por cada comentario el agente
  añade una entrada en `replies[]` dirigida a ese `id` de comentario
  (aceptando, refutando con evidencia o declarando el arreglo planificado).
  El agente nunca debe poner `resolved: true` — ni siquiera tras implementar
  el arreglo. La resolución es acto solo del humano; un `resolved` puesto por
  un agente es evidencia inválida, no una resolución.
- **EVALUATE re-ingiere y re-valida.** Antes de cualquier ACCEPT (y antes de
  una nueva ronda REVIEW), EVALUATE relee el JSON archivado: recoge cada
  comentario con `resolved != true` y, para cada uno, contrasta `anchor` +
  `quote` contra el artefacto del plan **actual** y re-verifica `planDigest`:
  - Si el texto anclado ya no se encuentra en el anchor (movido, editado o
    borrado), el comentario es `drifted: true` — la deriva significa
    **revalidar**: el humano re-ancla, reemplaza o resuelve contra el plan
    actual (nueva ronda si el texto cambió materialmente). El estado previo
    de un comentario a la deriva no arrastra ninguna aprobación.
  - Si el digest recomputado difiere del `planDigest` de la ronda, la ronda
    se vincula solo al contenido antiguo; las comprobaciones de deriva corren
    para cada comentario y ningún `approved` previo se transfiere.
- **ACCEPT requiere todo lo siguiente:** `approved: true` para la ronda,
  cero comentarios sin resolver (`resolved != true`) — o un `waiver`
  registrado que los cubra —, cero comentarios con deriva sin revalidar y el
  digest congelado: el digest actual del plan iguala al digest registrado en
  la aprobación. Un waiver cubre solo comentarios sin resolver; no hace waiver
  de un mismatch de digest ni fabrica aprobación.
- **Cualquier edición posterior invalida la aceptación.** Editar el plan tras
  ACCEPT cambia su digest y anula la aceptación (`rules/review.md` regla 5:
  el trabajo nuevo invalida la aprobación previa); la tarea vuelve vía
  `ACCEPT → ACT`/`REVIEW → ACT` y necesita una nueva ronda contra el nuevo
  digest. Nunca presentes una aprobación reemplazada como vigente.

## Las herramientas UX del lado del host no son el contrato

Las herramientas de la clase Plannotator / open-plan-annotator permanecen
**solo UX del lado del host** y no se adoptan como contrato. Motivo: una
puerta cuya evidencia valga algo debe ser archivable y re-verificable tras
terminar la sesión del host — ids de comentario estables, un anchor/quote
explícito por comentario, `resolved` solo-humano, detección de deriva contra
el plan actual y un digest que vincula la aprobación al contenido exacto. El
formato nativo de sesión/UI de un anotador de host no garantiza por sí mismo
esa forma estable y re-comprobable, así que adoptarlo como contrato vincularía
la evidencia de aceptación al estado interno de una herramienta en lugar de a
un artefacto archivado que el harness puede re-ingerir en EVALUATE. Tales
herramientas pueden renderizar el plan y recoger comentarios
interactivamente, pero el adaptador debe exportar/traducirlos a la forma JSON
anterior —con `resolved` puesto solo por el humano— antes de que la ronda
pueda puertar nada.

## Límites

- Este contrato registra etiquetas y decisiones declaradas; no autentica a
  nadie y no prueba ninguna identidad (`rules/human-decisions.md` regla 4,
  `rules/evidence.md` regla 4).
- No añade ninguna ejecución: la autoridad de verificación/revisión y las
  reglas de transición quedan en `policy/workflow.json` y en
  `commands/review-change.md` / `prompts/review-request.md`, que citan esta
  referencia.
