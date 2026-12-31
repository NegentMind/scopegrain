# Scopegrain — Producto

Scopegrain es un harness de ingeniería **local-first para operador único**
que trabaja con agentes de código (foco actual: OpenCode V2): registra tareas
con su ciclo completo de verificación y revisión, mantiene memoria operativa
(diario, lecciones, reglas propuestas) y organiza recursos por dominio. El
estado vive bajo `.scopegrain/`; no hay sincronización multiusuario ni
identidad autenticada. Sobre los 17 hosts conocidos, la matriz de soporte
es 1 + opcional: OpenCode V2 es el único anfitrión `supported` y `generic`
es el adaptador MCP mínimo opcional; los otros 15 hosts son proyecciones
experimentales/legado sin soporte ni mantenimiento prometido (ver
[ADR 0013](docs/adr/0013-opencode-only-host-scope.md)).

## North star (decisión owner 2026-12-31)

**CLOSEs verificados por operador y semana**: CLOSEs con `outcome: ok` y al
menos un `verifyRun` en el worklog de progreso, agregados por semana sobre el
estado local. Retirada la versión anterior de "equipo": Scopegrain no
sincroniza trabajo entre personas. Métricas de apoyo: ratio de CLOSE ok sobre
el total y mediana de tiempo hasta un CLOSE verificado.

Compartir evidencia es **export opt-in de solo lectura** (formato en
[evidence-export](docs/evidence-export.md), decisión en
[ADR 0011](docs/adr/0011-local-first-and-evidence-export.md)); no promete
sync, merge ni colaboración multiusuario.

## Superficie: Viewer

El viewer es la interfaz local (web) del proyecto. Su usuario principal es el
propietario-operador que trabaja a diario con el sistema, en español primero.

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

Supuestos declarados (entrevista 2026-12-16, ampliados 2026-12-18): rediseño
completo del viewer en modo *Operate* (completar tareas), dirección «pro
oscuro refinado», aterrizaje en el Resumen del día, español por defecto,
densidad compacta, conmutador de tema claro/oscuro/sistema y glosario
canónico aplicado a las etiquetas.

La navegación por defecto tiene **18 vistas**. La vista GitHub/Repo (la 19.ª)
es **experimental**, depende del CLI externo `gh` y permanece oculta salvo que
el proyecto habilite `experimental.viewer.repo: true` en
`.scopegrain/config.json` (ver [DESIGN.md](DESIGN.md) y
[ADR 0010](docs/adr/0010-product-simplifications.md)); no forma parte del
producto prometido por defecto.
