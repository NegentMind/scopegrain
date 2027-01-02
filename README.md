# Scopegrain

[![Versión](https://img.shields.io/badge/versi%C3%B3n-0.3.4-1f6feb?style=flat-square)](CHANGELOG.md)
[![Licencia](https://img.shields.io/badge/licencia-Apache--2.0-2da44e?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![OpenCode](https://img.shields.io/badge/host-OpenCode%20V2-6e56cf?style=flat-square)](docs/native-hosts.md)
[![Docs](https://img.shields.io/badge/docs-ES%20%7C%20EN-8250df?style=flat-square)](docs/index.md)

**Harness portable de ingeniería proporcional para agentes de IA.**

**Español** · [English](README.en.md)

> Scopegrain convierte una solicitud en trabajo con contrato, alcance, estado,
> evidencia, revisión y continuidad, guardado localmente bajo `.scopegrain/`.
> El núcleo no ejecuta modelos ni agentes: el agente anfitrión investiga y
> ejecuta el trabajo autorizado, y el propietario decide límites, ubicaciones,
> permisos y excepciones.

**Demo sin audio (subtítulos ES/EN):** [ES](docs/internal/demo/scopegrain-demo-es.webm) ·
[EN](docs/internal/demo/scopegrain-demo-en.webm) (~46 s) — de `init` a una tarea
cerrada. Texto equivalente: [Quickstart](docs/quickstart.md) y
[notas de la demo](docs/internal/demo/README.md).

## Contenido

- [Qué es Scopegrain](#qué-es-scopegrain)
- [Qué hace](#qué-hace)
- [Qué tiene](#qué-tiene)
- [Cómo lo hace](#cómo-lo-hace)
- [Instalación](#instalación)
- [Uso](#uso)
- [Anfitriones y límites de confianza](#anfitriones-y-límites-de-confianza)
- [Verificación](#verificación)
- [Código y licencia](#código-y-licencia)
- [Documentación](#documentación)

## Qué es Scopegrain

Scopegrain es un harness local, neutral respecto del proyecto, para agentes de
código. Separa el contexto y los contratos de trabajo de las convenciones de
cada herramienta, y ofrece una ruta ligera o formal según los hechos y riesgos
declarados. El estado operativo vive en `.scopegrain/` dentro del proyecto;
la configuración canónica es `.scopegrain/config.json`.

- **Para:** operadores individuales que usan agentes de código en varios
  proyectos y sesiones y quieren contratos neutrales respecto del anfitrión,
  estado local y gates explícitos de evidencia y revisión. Scopegrain es
  **local-first y de operador único**: el estado vive en `.scopegrain/` y no
  se sincroniza entre personas; compartir evidencia es un
  [export opt-in de solo lectura](docs/evidence-export.md).
- **No para:** quien espere que Scopegrain ejecute modelos o agentes de forma
  autónoma, actúe como sandbox, o sincronice trabajo de un equipo. No hay
  ejecutor de modelos, no hay servidor multiusuario ni identidad autenticada,
  y ninguna evaluación de producto afirma que Scopegrain mejore los outputs
  de los agentes (ver [límites de confianza](#anfitriones-y-límites-de-confianza)
  y [Verificación](#verificación)).

Ver el [contrato del producto](docs/internal/product-contract.md), el
[MVP](docs/mvp.md) y el [mapa de capacidades](docs/capability-map.md).

## Qué hace

1. **Descubre sin tocar.** Inspecciona manifiestos e instrucciones con límites
   de lectura; los comandos encontrados se presentan como propuestas y nunca
   se ejecutan automáticamente.
2. **Incorpora con consentimiento.** Elige anfitriones, metodología, rutas y
   versionado. Muestra cada archivo antes de escribirlo y solo escribe con
   `--apply` o confirmación explícita.
3. **Da contexto reutilizable.** Construye un paquete de sesión (`context`) con
   reglas, referencias, skills, memoria y tareas; el proyecto conserva un
   snapshot de recursos sin activar agentes.
4. **Gestiona trabajo proporcional.** Registra tareas con contrato, alcance,
   estado y evidencias; organiza planes en DAG; aplica Organic Driven
   Development (ruta ligera) o SDD formal según los hechos declarados.
5. **Exige evidencia y revisión.** Ejecuta solo verificaciones aprobadas con
   salida acotada; registra revisión independiente o waiver; la ruta formal
   vincula especificación, diseño, asignaciones, aprobaciones e informe.
6. **Mantiene continuidad.** Reanuda sesiones registradas, diagnostica
   recursos, conserva journal local con CAS/locks y deja trazas auditables.
7. **Expone superficies para humanos y agentes.** Visor web local de solo
   lectura por defecto, servidor MCP opcional, CLI con vista previa por
   defecto, manifiesto multi-raíz de skills, reglas locales y overlays.

## Qué tiene

| Superficie | Qué aporta | Referencia |
|---|---|---|
| **CLI `scopegrain`** | Verbos con vista previa por defecto y `--apply`: `init`, `doctor`, `context`, `task`, `plan`, `verify`, `review`, `report`, `workspace`, `journal`, `skills`, `host`, `view`, `mcp`, `dist`, `vantadb` y aliases de flujo | [Referencia CLI](docs/cli-reference.md) |
| **Servidor MCP** | Tools `scopegrain_*` de solo lectura y escritura local acotada, sin ejecutar shell; perfiles y descubrimiento progresivo | [MCP](docs/mcp.md) |
| **Visor web local** | Panel de solo lectura por defecto con <!-- GENERATED:readme-viewer-count -->18<!-- /GENERATED:readme-viewer-count --> vistas ES/EN y API JSON localhost; escrituras opt-in gobernadas | [Visor y API](docs/viewer.md) |
| **Manifiesto de skills** | Descubrimiento multi-raíz con categorías, shadows, índice derivado y consultas de solo lectura (`skills index|status|list|show|search`) | [Skills manifest](docs/skills-manifest.md) |
| **Catálogo de recursos** | Procedimientos, roles, skills, reglas y perfiles versionados en tiers `core`, `advanced` y `experimental` | [Informe del sistema](docs/system-report.md) |
| **Integraciones de anfitrión** | Proyecciones nativas, gates edit+exec donde hay superficie cableada y activación explícita por proyecto | [Formatos nativos](docs/native-hosts.md) |
| **Ciclo de vida** | `adopt`, `update`, `backup`, `restore`, `uninstall` y recuperación explícita del journal | [Ciclo de vida](docs/lifecycle.md) · [Recuperación](docs/journal-recovery.md) |
| **Distribución declarativa** | Bundles, extensiones y presets con validación y montaje explícito | [Distribución](docs/internal/distribution.md) |
| **Memoria y contexto** | `context.md` del propietario, memoria operativa, reglas locales y referencias por área | [Onboarding](docs/onboarding.md) |
| **Integración VantaDB** | Enrolamiento opcional para memoria y recuperación híbrida | [VantaDB](docs/vantadb.md) |

<!-- GENERATED:readme-visibility -->
- **Visibilidad inmediata:** un visor web local
  (`scopegrain view`, 18 vistas, ES/EN) y un servidor MCP de 79 tools
  mantienen alineados a operadores y agentes sin salir del repositorio.
<!-- /GENERATED:readme-visibility -->

La navegación por defecto del visor tiene 18 vistas; la vista experimental
GitHub/Repo (19.ª) depende de `gh` y permanece oculta salvo que el proyecto
configure `experimental.viewer.repo: true` en `.scopegrain/config.json`.

## Cómo lo hace

```mermaid
flowchart LR
  A[Solicitud] --> B[Intake y contexto]
  B --> C{Metodología}
  C -->|Ruta ligera| D[Tarea con contrato y alcance]
  C -->|Ruta formal SDD| E[Spec, diseño y plan]
  E --> D
  D --> F[Agente anfitrión ejecuta]
  F --> G[Verificación aprobada]
  G --> H[Revisión independiente o waiver]
  H --> I[Cierre, memoria y continuidad]
```

- **Estado local y autoridad explícita.** Todo vive bajo `.scopegrain/`. Nada
  escribe sin `--apply` o confirmación explícita; no existen `--yes` ni
  `--force`. Los comandos descubiertos en manifiestos nunca se ejecutan.
- **Integridad fail-closed.** Locks, comparación e intercambio atómicos (CAS),
  journal local y hashes vinculan registros y evidencia declarada. No prueban
  ejecución real, identidad ni el contenido completo del worktree.
- **Rigor proporcional (ODD).** La ruta se decide por intención,
  autorización, comprensión, incertidumbre, riesgo y continuidad declarados;
  no por el número de líneas de un diff. Una tarea ligera no inventa
  artefactos formales; una tarea riesgosa exige spec, diseño, aprobaciones y
  reporte vigente.
- **Neutralidad de anfitrión.** Las reglas, tareas y contratos viven en
  Scopegrain; cada anfitrión recibe proyecciones propias con límites
  declarados. Los hooks instalados evalúan tools de edición y ejecución donde
  hay superficie cableada; lectura, red, MCP y UI del anfitrión quedan fuera.
- **Contexto y memoria.** `context` es de solo lectura y entrega el paquete de
  sesión; `context.md` es el archivo de notas persistentes del propietario
  (los agentes lo leen, no lo editan). Los aprendizajes van a la memoria
  operativa, no a un AGENTS inflado.

Detalle: [Arquitectura](docs/internal/architecture.md), [Metodología](docs/internal/methodology.md),
[Flujo de tareas](docs/task-workflow.md), [Seguridad](docs/security.md) y
[Workflows y continuidad](docs/internal/workflows.md).

## Instalación

Requisito: **Node.js 22 o posterior**. El CLI usa módulos nativos; el servidor
MCP opcional requiere las dependencias declaradas en `package.json`.

### Desde npm (release 0.3.4)

```powershell
npm install -g @negent-mind/scopegrain@0.3.4
scopegrain --version
```

En Unix (bash/zsh):

```bash
npm install -g @negent-mind/scopegrain@0.3.4
scopegrain --version
```

### Desde un clon local: origen vs destino

Dos directorios con roles distintos:

- **Origen** = tu clon local del harness. Ahí se instala y enlaza el CLI, una
  sola vez.
- **Destino** = tu proyecto, donde corre `init`. Ahí **no** ejecutes
  `npm install` ni `npm link` en Scopegrain.

```powershell
# Directorio de ORIGEN
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
node --version
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version   # esperado: 0.3.4
```

El build del visor es necesario para que `view` sirva la interfaz (sin él solo
responde la API); el tarball publicado ya lo incluye. Sin enlace global, usa
`node ./bin/scopegrain.mjs ...` desde la raíz del repositorio.

La publicación de releases sigue el
[runbook de release](docs/internal/release-runbook.md).

## Uso

### Inicio rápido en cualquier proyecto (directorio de destino)

```powershell
scopegrain init --project "C:\ruta\mi-proyecto" --defaults --install-hooks --apply
scopegrain doctor --project "C:\ruta\mi-proyecto"
scopegrain workspace init --project "C:\ruta\mi-proyecto" --apply
scopegrain view --project "C:\ruta\mi-proyecto"
```

En Unix (bash/zsh), desde el proyecto de destino:

```bash
scopegrain init --project "path/to/my-project" --defaults --install-hooks --apply
scopegrain doctor --project "path/to/my-project"
scopegrain workspace init --project "path/to/my-project" --apply
scopegrain view --project "path/to/my-project"
```

Resultado esperado en un destino limpio: `scopegrain --version` reporta
`0.3.4` y `doctor` termina con `"status": "ready"` y `"failures": 0`. Con el
tiempo, `doctor` puede reportar `needs-attention` con `"failures": 0` por
warnings legacy; es un estado no bloqueante. Ver
[Verificación](docs/internal/verification.md) y el
[Quickstart](docs/quickstart.md) para la primera tarea cerrada.

`--install-hooks` es consentimiento explícito solo para artefactos
hook-gate del anfitrión; nunca instala MCP, skills ni configuración global.

Con OpenCode V2 como anfitrión, la guía paso a paso de cero a primera tarea
(incluida la configuración project-local `.opencode/opencode.json` con el MCP
activo y la fusión manual opcional en `opencode.jsonc`) está en
[guía OpenCode](docs/opencode-quickstart.md).

### Uso con archivo de respuestas

```powershell
node ./bin/scopegrain.mjs init --project "C:\ruta\mi-proyecto" --answers "C:\ruta\respuestas.json"
```

Sin `--apply` solo presenta el plan; con `--apply` autoriza crear los archivos
propuestos, no ejecutar comandos ni reemplazar contenido existente. Ver el
[ejemplo de respuestas](examples/answers.json) y su
[esquema](schemas/answers.schema.json).

### Comandos que más se usan

| Momento | Comando | Qué hace |
|---|---|---|
| Defaults globales | `config show` / `config set` | Defaults opcionales de onboarding en `~/.config/scopegrain/config.json`; la configuración del workspace siempre prevalece |
| Primera adopción | `init` | Onboarding: detecta stack, pregunta ubicaciones y muestra cada archivo antes de escribir |
| Salud | `doctor` | Diagnostica configuración, archivos generados, journal, stores, hooks, deps MCP e integraciones; solo lectura |
| Contexto | `context` | Paquete de sesión de solo lectura con reglas, referencias, tareas y memoria |
| Tareas | `task list` / `task create` / `task transition` | Contratos, alcance, estados y evidencia |
| Planes | `plan create` / `plan next` | Dependencias en DAG y siguiente trabajo listo |
| Verificación | `verify approve` + `verify run` | Lista blanca y ejecución acotada de comandos aprobados |
| Revisión | `review` / `approval answer` | Revisión independiente, waiver y aprobaciones humanas |
| Skills | `skills status` / `skills list` / `skills search` | Manifiesto multi-raíz de solo lectura; `skills index --apply` escribe la caché derivada |
| Anfitriones | `host activate` / `host parity` | Proyecciones nativas por proyecto y verificación de paridad |
| Visor | `view` | Panel local en inglés o español; lectura por defecto con escrituras opt-in gobernadas |
| Estructura | `structure status` / `structure refresh` | Índice estructural stat-only o reconstrucción explícita |

La superficie completa está en la [referencia CLI](docs/cli-reference.md) y en
el propio `scopegrain --help`. Cada verbo mutante previsualiza por defecto.

### Flujo de trabajo

1. **Descubrimiento de solo lectura** (`inspect`, `investigate`).
2. **Incorporación y aprobación** (`init`, `--answers`, `--apply`).
3. **Contexto y snapshots** (`context`, `catalog`).
4. **Tareas y planes proporcionales** (`task`, `plan`, `pipeline`).
5. **Evidencia, revisión y aceptación** (`verify`, `review`, `report`).
6. **Continuidad y recuperación** (`session`, `journal`, `savepoint`).

Ver [Primeros pasos](docs/getting-started.md),
[Tutorial](docs/tutorial.md), [Flujo diario](docs/daily-task-flow.md) y
[Workflows y continuidad](docs/internal/workflows.md).

### Metodología

| Modo | Uso |
|---|---|
| `manual` | Compatibilidad con tareas V1, sin migración implícita |
| `organic-sdd` | Ruta ligera o formal según los hechos declarados |
| `sdd` | Referencias formales para trabajo de cambio |

Una configuración antigua sin metodología se interpreta como `manual` sin
reescribir sus bytes. Los controles V2 no se desactivan cambiando el modo del
proyecto. Ver [Organic y SDD](docs/internal/methodology.md).

### Intake de solicitudes

`intake.mode` en `.scopegrain/config.json` acepta `off | capture | suggest | auto`:
clasifica cada solicitud y persiste un registro cuando corresponde. Se edita la
clave `"intake"` directamente; no es pregunta del asistente ni llega por
`--answers`.

### Operador humano

Scopegrain está pensado para el agente: el agente consume `context`, las tools
MCP y el CLI internamente. El operador humano solo necesita los verbos de la
tabla anterior. Límites útiles:

- Nada escribe sin `--apply` o confirmación explícita.
- Los comandos descubiertos en manifiestos nunca se ejecutan.
- Red, `git push` y activación de fragmentos de anfitrión requieren
  consentimiento explícito.
- El visor es de solo lectura por defecto; sus únicas escrituras son los
  editores gobernados de configuración del proyecto, defaults globales de
  usuario y datos del proyecto.

### Visor web de solo lectura por defecto

`scopegrain view --project .` inspecciona tareas, planes DAG, olas de
ejecución, metas, sesiones, aprobaciones, artefactos, journal, skills y salud
del sistema en ES/EN. Ver [Visor y API](docs/viewer.md).

> Pendiente de recaptura: las capturas y el video siguientes son anteriores al
> rediseño del visor del 2026-12-16; se conservan como evidencia histórica.

![Visor de Scopegrain - Resumen](docs/assets/viewer-workspace-es.png)

![Visor de Scopegrain - Tareas](docs/assets/viewer-tasks-es.png)

## Anfitriones y límites de confianza

El soporte de anfitriones es más estrecho que la cobertura de proyecciones.
`supported` significa validado en una sesión real (self-run) para la
superficie/versión nombrada; no es certificación independiente, aval del
proveedor ni garantía de equivalencia. `experimental` significa proyecciones
expuestas para evaluación sin piloto nativo en sesión real. `legacy` significa
que la proyección se conserva por compatibilidad pero no se promete soporte ni
mantenimiento activo.

Desde la decisión de alcance del 2026-12-29, **OpenCode V2 es el anfitrión
soportado principal**; `generic` queda como adaptador mínimo opcional; el
resto de hosts conocidos (15) son legado experimental sin compromiso. Ver
[guía OpenCode](docs/opencode-quickstart.md) y
[Formatos nativos](docs/native-hosts.md).

| Anfitrión/superficie | Estado | Evidencia y límite |
|---|---|---|
| OpenCode V2 | `supported` (principal) | Sesión real self-run 2026-11-23 (`opencode v2.3.2`); revalidado 2026-12-29 contra `opencode v2.6.7` en VantaDB; smoke local 2026-12-31 con `opencode v2.7.0` sin red/modelo (config, agentes read-only, MCP, `find_tool`); prueba viva 2026-12-31 con `opencode v2.7.0` y modelo gratuito (hooks, evento mutable, 30 deny MCP efectivos; `setup()` que lanza deja el plugin sin cargar) |
| `generic` MCP scaffold | `experimental` (mínimo opcional) | Solo scaffold local; ningún binario validado |
| Devin Local/CLI | `legacy` (experimental) | Sesion real self-run historica 2026-11-17; sin soporte ni mantenimiento prometido; Devin Cloud no es equivalente |
| Antigravity App/CLI e IDE | `legacy` (experimental) | Sesion real self-run historica 2026-11-19 (App/CLI); sin soporte ni mantenimiento prometido |
| Claude Code, Codex, GitHub Copilot, Cursor, Hermes Agent, Cline, Roo Code, Kilo Code, Gemini CLI, Windsurf, Zed, CodeBuddy, JoyCode | `legacy` (experimental) | Solo proyecciones/propuestas; sin piloto nativo ni soporte prometido |

La clasificación también es machine-readable (`supportTier`) en el plan de
activación nativo y en `doctor`; la matriz de soporte vigente es 1 + opcional
(OpenCode + `generic`) y 15 hosts legacy sin soporte (ADR 0013). Ver
[Formatos nativos](docs/native-hosts.md).

- No hay ejecutor de modelos ni ejecución automática de agentes o SDK de
  anfitriones. Las instrucciones no son un sandbox ni interceptan todas las
  tools nativas.
- Los hook-gates evalúan tools de edición y ejecución donde están cableados
  (hoy OpenCode; Claude como propuesta experimental). Lectura, red, MCP y UI
  del anfitrión no se interceptan.
- El MCP opcional es mayoritariamente de lectura; ejecuta un conjunto acotado
  de mutaciones con journal y no ejecuta shell. Los presupuestos cuentan
  operaciones registradas, no todas las llamadas, tokens o gasto.
- Los hashes vinculan registros y evidencia declarada; no prueban ejecución
  real, identidad de actores o revisores, ni el contenido completo del
  worktree. Una revisión independiente o waiver es una declaración de proceso.
- Rutas y locks no constituyen una transacción serializable entre todos los
  archivos ni aislamiento del sistema operativo. Los cuerpos libres pueden
  contener datos sensibles y deben revisarse antes de persistirse o compartirse.
- Comandos descubiertos, instalaciones, publicaciones y operaciones Git no se
  ejecutan automáticamente. Ver el [modelo de seguridad](docs/security.md).

## Verificación

No existe una evaluación de producto que demuestre que Scopegrain mejora los
outputs de agentes. La evidencia siguiente cubre mecanismos internos del
harness y verificaciones acotadas; no mide calidad de outputs, productividad,
corrección ni resultados para usuarios finales.

La evidencia posterior al roadmap es **evidencia operativa local**, no un
artefacto reproducible distribuido con el repositorio: los originales viven
bajo `.scopegrain/reports/`, ignorado por Git. Las cifras de la suite y del
diagnóstico cambian con cada ejecución y no se fijan en este README; la
última corrida local completa registrada (2026-12-29, post 0.2.1) y su
alcance figuran en [Verificación](docs/internal/verification.md), y los cambios de
cada release en [CHANGELOG](CHANGELOG.md): 3603 tests reportados (3600 pass,
1 fallo en un fixture corregido después y 2 skips de plataforma), frente a la
cifra histórica de 1995 del carril rápido. El benchmark pareado v1 sigue bloqueado
sin resultado empírico y el piloto externo sigue inconcluso: no hay
participantes externos ni métricas de campo. Alcance y resultados históricos
completos en [Verificación](docs/internal/verification.md).

Pilotos nativos self-run historicos: Devin Local (2026-11-17), Antigravity App/CLI
(2026-11-19) y OpenCode V2 (2026-11-23 contra `opencode v2.3.2`: subagentes
`scopegrain-*`, skills deduplicadas, comandos y MCP activos). El 2026-12-29 se
revalidó OpenCode contra `opencode v2.6.7` en un proyecto real (VantaDB):
configuración fusionada raíz + `.opencode/opencode.jsonc`, agentes
`scopegrain-*` y `vanta-*` resueltos, MCP `scopegrain` conectado y una
invocación real de `scopegrain_status` desde `opencode run` con el agente
`scopegrain-reviewer`. El 2026-12-31 se registró una prueba viva acotada con
`opencode v2.7.0` y modelo gratuito en fixtures desechables (Windows):
`permission.evaluate` real, mutabilidad de `event.effect`, `tool.execute.before`,
`session.hook("context")`, `--min-risk` reflejado en el bridge instalado,
denegación efectiva de las 30 tools MCP mutantes en el agente read-only y que
un `setup()` que lanza deja el plugin sin cargar sin bloquear la sesión
([validación interna](docs/internal/opencode-host-harden-validation.md)).
El resto de integraciones queda en legado experimental
sin soporte prometido según la matriz de soporte (OpenCode es el anfitrión
soportado principal; `generic` es el adaptador mínimo opcional). Las pruebas
no validan todos los anfitriones ni una ejecución real del trabajo declarado.

El [workflow de GitHub Actions](.github/workflows/verify.yml) se activa por
despacho manual, por pushes a `develop`/`main` y por PRs hacia `develop`; su
primera ejecución remota completó con éxito el 2026-11-18.

## Código y licencia

Licenciado bajo Apache License, Version 2.0 — ver [LICENSE](LICENSE),
[NOTICE](NOTICE) y [AUTHORS](AUTHORS). `package.json` declara el binario CLI
`scopegrain` y una lista acotada de archivos (`viewer/dist` incluida;
`docs/assets` excluida del tarball npm para mantener el paquete ligero — las
imágenes se renderizan en GitHub, no en npmjs). Cualquier publicación en
registros externos requiere autorización explícita del propietario. La copia
heredada bajo `legacy/opencode/` no está rastreada y queda fuera de la
distribución a la espera de revisión de licencias por pieza (solo están
rastreados los stubs de procedencia `legacy/README.md` y `legacy/provenance/`).

## Documentación

- [Sitio de documentación (GitHub Pages)](https://negentmind.github.io/scopegrain/) —
  versión navegable ES/EN generada desde `docs/`, con `llms.txt` en la raíz
  del sitio; activación en la [guía del sitio](docs/internal/docs-site.md).
- [Índice documental](docs/index.md) — todos los documentos públicos de
  `docs/`, organizados por audiencia.
- [English documentation index](docs/en/index.md) — English translation of the
  index and paired docs.
- [MVP: el mínimo producto usable](docs/mvp.md) — qué está soportado de verdad,
  qué es experimental y qué no se promete.
- [Arquitectura](docs/internal/architecture.md)
- [Mapa de capacidades](docs/capability-map.md)
- [Primeros pasos: tutorial de punta a punta](docs/getting-started.md)
- [Quickstart](docs/quickstart.md)
- [Guía OpenCode: de cero a primera tarea](docs/opencode-quickstart.md)
- [Onboarding y personalización](docs/onboarding.md)
- [Flujo diario de una tarea](docs/daily-task-flow.md)
- [Flujo de tareas y evidencias](docs/task-workflow.md)
- [Organic, SDD y aprobaciones](docs/internal/methodology.md)
- [Workflows y continuidad](docs/internal/workflows.md)
- [Skills manifest multi-raíz](docs/skills-manifest.md)
- [Formatos nativos de anfitrión](docs/native-hosts.md)
- [Servidor MCP](docs/mcp.md)
- [Visor y API](docs/viewer.md)
- [Seguridad y modelo de confianza](docs/security.md)
- [Compatibilidad y fuentes oficiales](docs/compatibility.md)
- [Política de deprecación y congelación de superficie](docs/deprecation-policy.md)
  - congelación pre-1.0, ventana de deprecación y criterios de salida a 1.0 (ADR 0014).
- [Migración y limitaciones conocidas](docs/internal/migration.md)
- [Ciclo de vida: adopt, update, backup, restore, uninstall](docs/lifecycle.md)
- [Recuperación explícita del journal](docs/journal-recovery.md)
- [Capturas selectivas tipadas](docs/internal/captures.md)
- [Creación con ownership probado](docs/internal/record-ownership.md)
- [Investigaciones](docs/research.md)
- [Revisión independiente e informes](docs/internal/review-and-reports.md)
- [Triaje del backlog](docs/internal/backlog-triage.md)
- [Distribución declarativa](docs/internal/distribution.md)
- [Verificación y reproducción](docs/internal/verification.md)
- [Informe completo del sistema](docs/system-report.md)
- [Referencia de la superficie CLI](docs/cli-reference.md)
- [Procedencia y atestación del catálogo](docs/internal/provenance.md)
- [Ecosistema instalado](docs/internal/ecosystem.md)
- [Contribuir](CONTRIBUTING.md) - guía de primera contribución, evidencia exigida y gobernanza de ramas.
- [Soporte y política de respuesta](.github/SUPPORT.md) - canales reales (Discussions, issues, SECURITY) y qué respuesta esperar.
