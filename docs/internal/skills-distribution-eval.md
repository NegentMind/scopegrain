# Evaluación: distribución del catálogo de skills vía skills.sh / `npx skills add`

> Evaluación de la auditoría 2026-11-24. Objetivo: decidir si merece la
> pena publicar `resources/skills/` como paquete consumible por el
> ecosistema Agent Skills (skills.sh, CLI `vercel-labs/skills`).

## 1. Estado real verificado

| Hecho | Valor | Referencia |
|---|---|---|
| Skills | **44 directorios** `resources/skills/<id>/SKILL.md` (corte al 2026-11-24) | `resources/skills/` |
| Frontmatter | Sólo `name` + `description` en los 44 (verificado; ningún campo extra). `name` coincide con el directorio en los 44; `description` máx. ~173 chars — dentro de spec | `resources/skills/*/SKILL.md` |
| Espejo i18n | **44 mirrors ES** en `resources/i18n/es/skills/<id>/SKILL.md` con los **mismos nombres** | `resources/i18n/es/skills/` |
| Catálogo harness | `resources/manifest.json` indexa skills como `{kind:"skill", id, path, description}` + aliases `kind:"skill"` (p. ej. `using-agent-skills`→`select-capabilities`) | `resources/manifest.json` |
| Acoplamiento | **14/44 skills referencian** `resources/references\|rules\|commands` o la CLI `scopegrain`; 2-3 citan `task gate`/`scopegrain_*`. El resto es metodología genérica | grep sobre `resources/skills/` |

## 2. Qué exige el estándar Agent Skills (agentskills.io/specification)

- Directorio `<skill-name>/` con `SKILL.md` obligatorio; opcionales
  `scripts/`, `references/`, `assets/`.
- Frontmatter YAML: `name` (1-64, minúsculas+guiones, **debe coincidir
  con el directorio**) y `description` (≤1024) obligatorios;
  `license`/`compatibility`/`metadata`/`allowed-tools` opcionales.
- `npx skills add` (vercel-labs/skills, lanzado 2026-01-20) instala
  desde shorthand GitHub `owner/repo`, URLs GitHub/GitLab/Azure/git y
  rutas locales; `--skill <id>` (de `npx skills add`) selecciona una; se admiten rutas
  directas a un skill dentro del repo
  (`.../tree/main/<ruta>/<id>`). Instala a los directorios de skills de
  ~75 agentes. Telemetría anónima por defecto
  (`DISABLE_TELEMETRY=1` para salirse).

## 3. Compatibilidad

| Criterio | Estado | Evaluación |
|---|---|---|
| Layout `dir/SKILL.md` | ✅ Cumple al 100% | El árbol ya ES el formato estándar |
| Frontmatter mínimo | ✅ Cumple (name==dir, description ≤1024) | Verificado en los 44 |
| Raíz estándar `skills/` | ⚠️ Parcial | Las skills viven en `resources/skills/`, no `skills/`. El CLI acepta rutas directas `tree/main/resources/skills/<id>`, pero el auto-descubrimiento de `npx skills add owner/repo` en raíces no convencionales **no está verificado empíricamente** — hay que probarlo antes de prometerlo |
| Nombres duplicados (i18n) | ⚠️ Riesgo | `resources/i18n/es/skills/` duplica los 44 `name`. Si el discovery escanea recursivo, encontrará 88 ficheros SKILL.md con 44 nombres duplicados → ambigüedad previsible o picks arbitrarios. Confirmación pendiente |
| Aliases del manifest | n/a | Los alias `kind:"skill"` son concepto del harness; el ecosistema no los entiende (irrelevante, no bloqueo) |
| Independencia funcional | ⚠️ Parcial | 14/44 citan recursos del harness que no viajarían (references/rules) — el skill funcionaría pero con referencias colgadas. El resto es portable |

## 4. Opciones

| Opción | Esfuerzo | Pros | Contras |
|---|---|---|---|
| **A. Publicar el repo tal cual** (`npx skills add NegentMind/scopegrain --skill <id>` o rutas `tree/`) | ~0 (documentar) | Zero trabajo; funciona ya vía ruta directa | Discovery ambiguo (raíz no estándar + duplicados i18n); acoplamiento 14/44; `skills.sh` listing poco limpio |
| **B. Repo espejo dedicado** `NegentMind/scopegrain-skills` con `skills/` poblado desde `resources/skills/` en release | S-M (script de sync + CI) | Discovery limpio, raíz convencional, sin duplicados; se puede curar el subset portable | Segundo repo que mantener; riesgo de drift entre `resources/skills` y el espejo (mitigable con el mismo patrón `check-manifest-version`) |
| **C. No publicar; el binario ya las instala** | 0 | `scopegrain init`/`host activate` ya proyecta skills a cada host vía el catálogo + manifiesto — el canal nativo existe | Cero visibilidad en skills.sh; no aprovecha el ecosistema |

## 5. Recomendación

**C a corto plazo; B si se quiere presencia en el ecosistema.** A es
gratis pero mediocre (discovery ambiguo + referencias colgadas en 1/3
del catálogo).

Argumentos honestos:

- El canal de distribución real de estas skills **ya existe y es
  superior para su propósito**: `resources/manifest.json` + proyección
  por host (`native.mjs`) las instala donde cada agente las lee,
  preservando la coherencia comando↔skill↔rule↔reference que define al
  harness. `npx skills add` rompería esa coherencia: instalaría skills
  sueltas sin las references/rules que 14 de ellas citan.
- El valor standalone del catálogo es **parcial**: ~2/3 son metodología
  genérica exportable (TDD, debugging, reviews), pero ese nicho está
  saturado en skills.sh; el diferencial de Scopegrain es el *sistema*,
  no skills sueltas.
- Si se opta por B: curar un subset portable (sin referencias a
  `resources/*`), añadir `license: Apache-2.0` al frontmatter, y
  verificar empíricamente el discovery del CLI antes de publicitar el
  comando de instalación.

Pendiente de verificación empírica (no comprobable sin ejecutar el CLI
externo): si `npx skills add owner/repo` auto-descubre `resources/skills/`
y cómo trata los 44 nombres duplicados del mirror i18n.

## 6. Estado verificado 2026-12-31

Las cifras de las secciones 1-4 son la foto historica del 2026-11-24 y se
conservan como contexto; el estado actual del repo es distinto:

| Hecho | Valor vigente (2026-12-31) | Referencia |
|---|---|---|
| Layout | Ya no existe `resources/skills/`: las skills viven por tiers en `resources/core/skills/` (29) y `resources/advanced/skills/` (287), total 316 entradas `kind:"skill"` en el manifiesto | `resources/manifest.json` |
| Espejo i18n | `resources/i18n/es/skills/` conserva 44 traducciones ES con los mismos nombres; el acoplamiento de nombres duplicados sigue siendo un riesgo a validar | `resources/i18n/es/skills/` |
| Acoplamiento al harness | En el tier core, 14 de 29 skills mencionan `scopegrain`, `.scopegrain`, `scopegrain_` o `resources/*`; 15 son metodologia portable sin acoplamiento | `resources/core/skills/` |
| Artefacto preparado | `scripts/build-skills-mirror.mjs` genera en local un arbol listo para el repo espejo (opcion B): 15 skills core portables con `license: Apache-2.0`, README, LICENSE/NOTICE/AUTHORS, validador y CI; no publica ni requiere red | `scripts/build-skills-mirror.mjs`, `tests/skills-mirror.test.mjs` |
| Exclusions | Las 287 skills advanced (importacion ECC) y las 14 core acopladas quedan fuera del espejo; ampliar curaduria exige revisar procedencia/licencias | `docs/internal/distribution-runbook.md` |
| Decision B/C | No hay decision literal registrada; el owner (2026-12-31) pidio preparar la distribucion con la release 0.3.0 y publicar al confirmar credenciales/remoto. El runbook prepara B sin ejecutarla y mantiene C como valida | `docs/internal/distribution-runbook.md` |
| Verificacion externa | `npx skills add`, el listado de skills.sh y el discovery del espejo no se han ejecutado; siguen pendientes de comprobacion empirica | — |
