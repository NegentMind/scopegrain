# Guion de demo de 10 minutos (pilotos)

Para el owner o el observador que presente Scopegrain a un design partner. No es material comercial: es un guion reproducible con comandos reales. Requiere un proyecto de prueba desechable y el modelo/host que el participante ya use.

## 0. Preparación (antes de la llamada, 2 min)
- Proyecto desechable con código y un bug pequeño o una feature corta.
- `scopegrain --version` y `scopegrain doctor --project .` en verde (o con los avisos esperados declarados).
- Viewer levantado: `scopegrain view --project .` (anota la URL).

## 1. Qué es en 60 segundos
1. «No soy un agente ni un sandbox: trabajo sobre el agente y el modelo que ya usas.»
2. «Aporto el expediente del trabajo: tarea, contrato, alcance, estado, evidencia, revisión y cierre.»
3. «Todo vive en `.scopegrain/` del proyecto; nada sale a un servidor.»
4. «Hoy el valor demostrable es proceso y auditoría; el benchmark con modelo real quedó saturado (sin claim de mejora).»

## 2. Arranque (2 min)
```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain context --project .          # paquete de sesión: instrucciones, tareas, metas, journal
scopegrain workspace init --project . --apply   # opcional: owned records, savepoints, journal
```
Muestra que `context` funciona aunque no se haya enrolado el workspace (marcador declarado con su `fix`).

## 3. Una tarea de punta a punta (5 min)
```powershell
scopegrain task create --project . --input task.json --apply     # contrato y alcance autorizado
scopegrain task transition --project . <id> ACT --revision 1 --apply
# el agente trabaja y registra la verificación
scopegrain verify add --project . --command "node --test tests/" --apply
scopegrain verify run <id> --project .                          # evidencia ejecutada, no prosa
scopegrain task transition --project . <id> VERIFY --revision N --evidence evidence.json --apply
scopegrain task transition --project . <id> REVIEW --revision N --apply
scopegrain task transition --project . <id> ACCEPT --revision N --review review.json --apply
scopegrain task transition --project . <id> CLOSE --revision N --apply
```
Puntos a destacar: nada se cierra sin evidencia; el gate decide con estado + metodología + políticas; el journal es íntegro y recuperable.

## 4. El viewer (1 min)
Abre la URL: Resumen del día (abiertas, bloqueadas, aprobaciones, salud), navegación en español, Diario con las operaciones de la demo, Memoria, Catálogo. Enseña que es solo lectura y local.

## 5. Qué queremos del participante (1 min)
- Si resuelve dos tareas comparables (con/sin Scopegrain) durante 2 semanas o 10 tareas, con métricas del kit (`telemetry-form.md`).
- Qué le estorbó y qué le faltó: la fricción se registra tal cual.
- Consentimiento explícito antes de compartir métricas.

## Reglas de honestidad
- No prometas mejora de outcomes ni ahorro: la hipótesis está abierta.
- Si preguntan por precio: núcleo gratuito hoy, Pro (Team y auditoría) reservado sin precio público (`docs/internal/core-vs-pro.md`).
- No ejecutes el brazo baseline en un proyecto con `.scopegrain/` residual.
