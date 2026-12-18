# Scopegrain — Producto

Scopegrain es un harness de ingeniería para desarrollar software con agentes de IA: registra tareas con su ciclo completo de verificación y revisión, mantiene memoria operativa (diario, lecciones, reglas propuestas), monta paquetes de contenido por dominio y se adapta a 17 herramientas de IA.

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

Supuestos declarados (entrevista 2026-12-16, ampliados 2026-12-18): rediseño completo del viewer (hoy 18 vistas) en modo *Operate* (completar tareas), dirección «pro oscuro refinado», aterrizaje en el Resumen del día, español por defecto, densidad compacta, conmutador de tema claro/oscuro/sistema y glosario canónico aplicado a las etiquetas.
