# Glosario

Un término canónico por concepto. Este glosario fija cómo se nombran los
conceptos en la documentación, el CLI y el viewer: cuando un concepto
tiene varios nombres en uso, aquí se declara cuál es canónico y cuáles
son alias históricos o traducciones. Es un glosario documental: **no
renombra código**. Los renombres del viewer (Estado→Gobierno,
Capturas→Propuestas, grafo→Mapa) fueron aprobados por el owner y ya se
aplicaron a las etiquetas visibles (2026-12-18); este documento sigue
siendo la fuente que fija los términos canónicos.

| Concepto | Término canónico | Alias y nombres en uso | Regla |
|---|---|---|---|
| Situación de una tarea o plan en el ciclo de vida | **estado** | state, status, «Estado» | Minúscula y cualificado: «estado de la tarea», «estado del plan» (`PLAN`, `ACT`, `VERIFY`…). |
| Vista de la tarea activa, la constitución y los checklists | **vista Gobierno** | `nav.state`, «Gobierno», Governance | «Estado» queda reservado para el estado del ciclo de vida de tarea/plan. |
| Nota tipada e inmutable con ownership probado por el journal | **captura** | capture, «Propuestas» (vista) | La vista que las lista es «Propuestas» (`nav.captures`). |
| Imagen del producto tomada con el navegador | **captura de pantalla** | screenshot, «captura» | Siempre completo: «captura de pantalla», nunca «captura» a secas. |
| Vista del DAG de dependencias y el embudo de ciclo de vida | **Mapa** | «Grafo», `nav.graph`, Graph, `graph.dag` | «Mapa» es la vista; «grafo» (minúscula) es la estructura de datos DAG/aristas, no el nombre de la vista. |
| Si una tarea o plan puede ejecutarse ya | **preparación** | readiness, «disponibilidad» | En la UI ES se escribe «preparación»; «disponibilidad» se reserva para la disponibilidad operativa de un servicio o backend, nunca para readiness de tareas o planes. |
| Resultado registrado de una unidad de trabajo | **outcome** | «Resultado», «resultado» | En la UI ES se escribe `outcome`/`outcomes`, nunca «Resultado». Se cualifica siempre: `outcome` de sesión, de plan, de meta. |
| Punto guardado para recuperación o progreso | **checkpoint** | savepoint, «checkpoint de corrida» | Se cualifica: **checkpoint de journal** (integridad: hash/firma de la cadena), **checkpoint de corrida** (progreso de un plan) o **savepoint** (punto de reanudación del trabajo). |
| Máquina o producto que ejecuta al agente | **host** | «anfitrión», host name | El término del producto es `host` (`host activate`, `KNOWN_HOSTS`); «anfitrión» solo como traducción en prosa. |
| Quién responde por el proyecto | **owner** | «propietario», owner | En roles, decisiones y el campo `owner`, usar `owner`; «propietario» solo en prosa. |
| Punto de decisión de una operación | **gate** | «puerta», «compuerta» | No es un test ni una aprobación: es la decisión de `task gate` (permitir/denegar/requiere-gate) que combina estado, metodología y política `preAction`. No traducir en nombres de comando. |
| Workspace enrolado | **workspace** | «espacio de trabajo», «área inscrita» | `workspace` es el descriptor `.scopegrain/state/workspace.json` (proyecto enrolado y sus áreas, que son **opcionales/opt-in**; el enrolamiento no exige ni inventa áreas y no es ACL ni sandbox). En la UI ES se usa `workspace`, «enrolado» y «Enrolamiento»; no «espacio de trabajo» ni «Inscripción». `nav.workspace` es la vista «Resumen». |
| Informe de resultado ligado a una tarea | **outcome / report V2** | `outcome create`, report V2, «Informe» (UI) | Camino canónico: `outcome create` produce un artefacto `kind: report` con `schemaVersion: 2` ligado por digests a una tarea formal; en una tarea light solo bajo un plan con `closeContract.outcome: "required"`, con los campos spec/design/plan en `null`. `report save` (snapshot del doctor) y `artifact add report` (informe libre V1) son alias compatibles deprecados (ADR 0010). |
| Vista experimental de GitHub | **GitHub/Repo (experimental)** | `nav.repo`, `RepoView`, `/api/repo` | Depende del CLI externo `gh`, está oculta de la navegación por defecto (18 vistas) y solo se habilita con `experimental.viewer.repo: true` en `.scopegrain/config.json` (19.ª vista). |
| Área de trabajo efímera del proyecto | **scratch** | «workspace de scratch», área temporal | `scratch` es la ruta efímera de `paths.scratch` (default `.scopegrain/workspace`) con `tmp/`, `logs/` y `scripts/`; NO es el workspace enrolado (`state/workspace.json`). En prosa: «área scratch». |
| Distribución de contenido | **pack** (unidad instalable) · **bundle** (paquete en disco) · **preset** (selección guardada) · **mount** (alta en el catálogo) | «paquete», «extensión», «montaje» | Un *pack* se empaqueta como *bundle* de un dominio (id `ecc-<kind>`), se instala (install) y se monta (mount) en el catálogo del workspace; un *preset* agrupa fuentes y prioridades. «Paquete» a secas es ambiguo: en la CLI `dist pack` produce el bundle, y el paquete de contexto de sesión es otra cosa. |
| Configuración del workspace | **configuración del proyecto** | config, `.scopegrain/config.json`, workspace config | Archivo del proyecto que fija su contrato (locale, hosts, methodology, paths, versioning, catalog.selection); prevalece siempre sobre los defaults globales; se edita con `--allow-config-write` sobre el catálogo cerrado o por CLI. |
| Configuración del usuario | **configuración global** | user config, defaults de onboarding, `userConfig` | Defaults de onboarding en `~/.config/scopegrain/config.json` (o `$XDG_CONFIG_HOME` / `SCOPEGRAIN_USER_CONFIG`); nunca sobreescribe un workspace; se edita con `--allow-global-config-write` sobre catálogo cerrado o `config set`. |
| Respuestas propuestas para futuros `init` | **defaults de onboarding** | answers, `--answers`, defaults | Valores propuestos por la configuración global; precedencia `workspace > --answers > repo-signals > user-global > policy-defaults`. |

## Notas

- Los términos en inglés (`outcome`, `host`, `owner`, `gate`, `workspace`)
  se mantienen tal cual en español cuando nombran un registro, un rol o un
  comando; su traducción es prosa, no un término.
- «Captura» sin cualificar nunca significa una imagen; para la imagen se
  escribe «captura de pantalla».
- «Estado» queda para el ciclo de vida de tarea/plan; la vista de gobierno de la sesión activa es «Gobierno» y la bandeja de notas tipadas es «Propuestas» (aplicado en la UI el 2026-12-18).
- Términos de interfaz ES fijados para el viewer: `outcome`/`outcomes` (nunca «Resultados»), `skills` para recursos skill (no «Capacidades», reservado a capabilities), `workspace`/«enrolado»/«enrolamiento» (no «espacio de trabajo»/«inscripción»), «preparación» para readiness (no «disponibilidad»), «archivo» (no «fichero»), `ownership` (no «Propiedad»), «suplantar» (no «reemplazar»/«sustituir»), «enlazado» para linked (la «vinculación» se reserva a bindings), «ola» (no «oleada»), `handoff` y «malformadas».
- Etiquetas humanas de tipo: «Especificación», «Diseño», «Informe» (capitalizadas; los ids `spec`/`design`/`report` quedan para código). Estados de plan en la UI: género masculino (Activo/Bloqueado/Fallido).
- «Capturas» no se usa como etiqueta de vista: la vista es «Propuestas» y las imágenes son «capturas de pantalla».
- En `docs/en/*` los nombres de vista son Summary, Tasks, Workspace→Summary (no «Work items»); «catalog» reemplaza a «catalogue».
