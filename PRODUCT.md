# Scopegrain — Producto

Scopegrain es un harness de ingeniería para desarrollar software con agentes de IA: registra tareas con su ciclo completo de verificación y revisión, mantiene memoria operativa (diario, lecciones, reglas propuestas), monta paquetes de contenido por dominio y se adapta a 17 herramientas de IA.

## North star (propuesto 2026-12-20, pendiente de confirmación del owner)

**Outcomes verificados por equipo y semana**: CLOSEs con `outcome: ok` y al
menos un `verifyRun` en el worklog de progreso, agregados por semana. Es la
métrica que el marco mínimo de medición (decisión 2026-12-16) ya deja medir:
cada CLOSE archiva su outcome y las corridas que lo respaldan, y el plan puede
componer los `ok/fail` por miembro. Métricas de apoyo: ratio de CLOSE ok sobre
el total y mediana de tiempo hasta un CLOSE verificado. El owner confirma,
cambia o retira esta definición.

## Superficie: Viewer

El viewer es la interfaz local (web) del proyecto. Su usuario principal es el propietario-operador que trabaja a diario con el sistema, en español primero.

Trabajos del usuario:
1. Al abrir: ver el estado del día de un vistazo (abiertas, bloqueadas, esperando aprobación, salud).
2. Triar trabajo: tareas, tablero, planes, metas y aprobaciones pendientes.
3. Consultar el registro: diario de operaciones, memoria, capturas, informes y estado del proyecto.
4. Inspeccionar el sistema: grafo, métricas, catálogo de recursos y ajustes.

Principios:
- Nombres humanos en español («Tareas» no «Work items», «Diario» no «Journal»); el selector ES/EN se conserva.
- Densidad compacta profesional: mucha información escaneable sin ruido.
- Honestidad de datos: todo contador visible sale de la API real; estados vacíos, de carga y de error se declaran, nunca se inventan cifras.
- El viewer nunca escribe fuera de lo que la API permite; la confirmación de acciones está en la propia tarea.

Supuestos declarados (entrevista 2026-12-16, ampliados 2026-12-18): rediseño completo del viewer (hoy 19 vistas) en modo *Operate* (completar tareas), dirección «pro oscuro refinado», aterrizaje en el Resumen del día, español por defecto, densidad compacta, conmutador de tema claro/oscuro/sistema y glosario canónico aplicado a las etiquetas.
