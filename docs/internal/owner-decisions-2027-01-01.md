# Decisiones del owner (2027-01-01)

Registro de las decisiones tomadas sobre los pendientes abiertos de la tarea
`1d7c3ee8` (buzón de decisiones del owner). El estado operativo de la tarea
vive en el store del checkout principal y **no** se modificó desde este
frente; este documento es la fuente escrita de la decisión y sus límites.

Contexto de entrada: triage 399 (2026-12-11/29), reorganización de backlog
2026-12-29 y los informes internos de revisión profunda citados en cada
punto. Las decisiones se resolvieron una a una, no como bloque.

## Resumen

| Punto | Decisión | Efecto en este frente |
|---|---|---|
| Standing grants ejecutables en approvals | **Diferir** y documentar el límite | Sin cambio de código ni esquema |
| `1b8c1fa2` driver de continuación | **Ya resuelto/cerrado** | Nada que hacer; no se reabre |
| Outcome V2 obligatorio para light bajo `closeContract` | **Hacer obligatorio ahora** | Implementado con tests, esquema y docs |
| 85 tareas `ABANDON` (`75de3c62`) | **Revisar caso a caso** | Informe de solo lectura; store principal intacto |
| Proyección híbrida `9dd442a8` | **Otro frente** | No se toca |
| Code-splitting del viewer | **Diferir** y documentar | Sin cambio |
| Índice de membresías plan-tarea | **Diferir** y documentar | Sin cambio |
| Tags/blastRadius en vistas secundarias | **Diferir** y documentar | Sin cambio |
| Ruta de intake ligera con assessment diferido | **Diferir** y documentar | Sin cambio |

## Detalle por decisión

### 1. Standing grants ejecutables en approvals: diferido con límite declarado

**Decisión.** No se introducen concesiones permanentes ejecutables (standing
grants) en el registro de aprobaciones. El registro actual sigue siendo un
checkpoint de decisión ligado por contenido: cada aprobación apunta a un
target/digest/scope exacto y no autoriza objetivos futuros por identidad ni
por tiempo.

**Consecuencias.** Aprobar una vez no delega en el aprobador para targets
posteriores; cualquier cambio de bytes, alcance o plan exige una aprobación
nueva, y una aprobación no es autenticación de identidad (`actor` es
declarado). Los campos `standingAuthorizations` de un plan siguen siendo
referencias declarativas de auditoría, no permisos ejecutables.

**Límite.** Si en el futuro se diseña una delegación ejecutable, tendrá que
ser una primitiva nueva con vinculo content-bound explícito y su propio
contrato; no se simulará extendiendo `approvals` en silencio.

### 2. `1b8c1fa2` (driver de continuación): ya resuelto

**Decisión.** La tarea `1b8c1fa2` está en `CLOSE` en `.scopegrain/tasks/`;
no se reabre ni se duplica. Se deja constancia para cerrar el punto del
buzón sin trabajo adicional. La evidencia de completitud es el propio
registro de tarea y el verbo `plan continue` ya documentado en
`docs/cli-reference.md`; este frente no re-auditó su implementación.

### 3. Outcome V2 obligatorio para tareas light bajo `closeContract`: implementado

**Decisión.** Cuando un plan declara `closeContract.outcome: "required"`,
sus miembros light también deben cerrar con evidencia Outcome V2 tipada,
content-bound y aprobada, en lugar de quedar exentos o de aceptar un report
V1/meramente existente. Se resuelve el problema abierto de que la fábrica de
outcome solo aceptaba tareas formales y el validador exigía campos de
spec/design no nulos.

**Implementación.**

- `src/core/outcomes.mjs`: `prepareOutcomeEvidence` acepta una tarea light
  (V2/V3 sin `specId` ni `designId`) solo si pertenece a un plan con
  `closeContract.outcome: "required"`. Genera el mismo report V2 con los
  nueve campos; `specId`, `specDigest`, `designDigest` y `planDigest` quedan
  en `null` y se vinculan `taskId`, `taskRevision`, `taskDigest` y
  `verificationDigest`. Las referencias incluyen la tarea y el JSON del plan
  que impone el contrato. Sin ese closeContract falla con `OUTCOME_INVALID`.
- `src/core/outcome-data.mjs` y `schemas/outcome-data.schema.json`: los tres
  campos spec/design admiten `null` como conjunto completo (light) o como
  trío tipado (formal); una mezcla parcial falla con
  `OUTCOME_DATA_MALFORMED`.
- `src/core/methodology.mjs`: `checkOutcomeTaskBinding` exige que un report
  light tenga `specId`/`specDigest`/`designDigest`/`planDigest` en `null`
  (un report light que finja bindings formales falla con
  `OUTCOME_BINDING_MISMATCH`/`CLOSE_CONTRACT_OUTCOME_INVALID`). El resultado
  de `evaluateMethodology` propaga los claims de closeContract
  (`outcomeEnforced`, `outcomeNotEnforced`, `requirementsEnforced`) cuando hay
  contratos aplicables.
- El gate de ACCEPT/CLOSE ya exigía `outcomeEvidenceId` bajo
  `closeContract.outcome: "required"`; ahora la exigencia es satisfacible de
  forma legítima para tareas light y sigue siendo obligatoria.

**No roto.** Las tareas light sin un closeContract que exija outcome
mantienen su comportamiento: no se exige evidencia de outcome, no se permite
crear un outcome light por la fábrica, y si se aporta un locator en ACCEPT se
valida con el mismo subconjunto task-bound con campos formales en `null`.
Los planes con closeContract que solo exigen verificación u otras posturas no
ganan un requisito de outcome no declarado.

**Límites.** El gate closeContract no compara spec/design/plan digests reales
ni cobertura de escenarios para miembros light (no existen tales bindings) y
lo declara en `outcomeNotEnforced`. El cuerpo del report es una declaración
del operador; la aprobación es content-bound, no prueba de verdad ni
identidad autenticada.

### 4. Tareas `ABANDON` (`75de3c62`): revisión caso a caso sin tocar el store

**Decisión.** Se revisó el archivo real del checkout principal en modo solo
lectura. El número histórico de 85 corresponde a la foto del paquete de
contexto del 2026-11-26 (`byState.ABANDON = 85`); a 2027-01-01 el store real
tiene 149 registros en estado `ABANDON` (148 en
`.scopegrain/archive/tasks/` y 1 en `.scopegrain/tasks/`). El resultado y la
lista completa con ID, título, disposición recomendada y evidencia están en
[revisión del archivo ABANDON](abandon-archive-review-2027-01-01.md).

**Consecuencias.** Ninguna tarea del store principal fue modificada ni
restaurada. La revisión concluye que ninguna requiere reapertura inmediata:
las candidatas se clasifican como duplicadas/absorbidas o como archivadas por
decisión, remediación, entrega o fin de alcance.

**Límite.** La revisión es documental (JSON de tarea, disposición, historial
y fuentes enlazadas); no re-ejecutó los trabajos ni revalidó el código
subyacente de cada tarea archivada.

### 5. Proyección híbrida `9dd442a8`: no es de este frente

**Decisión.** La tarea `9dd442a8` (proyección híbrida de puentes nativos)
sigue su propio carril y permanece `PLAN`. Este frente no tocó su contrato,
código ni documentación asociada.

### 6. Code-splitting del viewer: diferido

**Decisión.** No se divide el bundle del viewer en este frente. El `dist`
actual sigue sirviéndose como una sola carga; no se añaden chunks ni cambios
de build.

**Límite.** Queda pendiente para cuando el coste de carga o el tamaño del
bundle lo justifiquen con medición; cualquier cambio futuro debe mantener
los contratos de las vistas y el smoke del viewer.

### 7. Índice de membresías plan-tarea: diferido

**Decisión.** No se persiste un índice inverso plan-task. El lookup actual
(`planMembershipsForTask` / `buildPlanRegistry`) recorre los planes de forma
acotada y fail-closed cuando hay gobernanza ilegible.

**Límite.** El coste crece con el número de planes; si la medición muestra
que domina la lectura de contexto, se abordará como optimización con
invalidation y pruebas de integridad, no como caché silenciosa.

### 8. `tags`/`blastRadius` en vistas secundarias: diferido

**Decisión.** Los campos `tags` y `blastRadius` ya se almacenan y proyectan
en los registros de tarea; no se añaden a vistas secundarias del viewer en
este frente.

**Límite.** La superficie visual queda como está; cualquier extensión futura
deberá respetar los contratos de API/viewer y la paridad ES/EN.

### 9. Ruta de intake ligera con assessment diferido: diferido

**Decisión.** No se implementa una ruta de intake para `PLAN` que difiera el
assessment metodológico. El intake actual mantiene el registro completo y la
evaluación de metodología no se omite.

**Límite.** Diferir el assessment sin un contrato nuevo abriría una ventana
para saltar gates de `ACT`; solo se reconsiderará con una especificación que
preserve el fail-closed y la trazabilidad de la evaluación.

## Relación con ADRs

No se creó un ADR nuevo: las decisiones diferidas no cambian contratos
públicos, `1b8c1fa2` y `9dd442a8` son estados ya registrados, y el cambio de
Outcome V2 light se documenta en la metodología interna y en el esquema
`schemas/outcome-data.schema.json`. Los límites de aprobaciones siguen los
ADRs existentes de producto y evidencia (`docs/adr/0010-product-simplifications.md`,
`docs/adr/0011-local-first-and-evidence-export.md`).
