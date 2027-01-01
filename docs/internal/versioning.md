# Política de versionado

Política única de versionado del repo `scopegrain`, verificada contra el
estado real a 2026-12-11. El proceso operativo de release vive en
[release-runbook.md](release-runbook.md) y no se duplica aquí: este
documento fija **qué** se versiona y **dónde** vive cada versión; el
runbook fija **cómo** se publica.

## 1. Versión de paquete (release)

La versión del paquete es un semver de release con una sola fuente:
`package.json` (`version`). En cada release se espeja, en el mismo
commit de release, en:

- `server.json`: `version` y `packages[].version` (es lo que publica el
  MCP Registry).
- `viewer/package.json`: `version` (paquete `private:true`; se mantiene
  sincronizado por higiene aunque no se publique, porque `viewer/dist`
  viaja en el tarball).

Verificado a 2026-12-30: las tres están en `0.2.1`, sincronizadas. El
bump coordinado de las tres ocurre solo al preparar una release
(ver §2.1 del runbook); entre releases no se toca.
`node scripts/check-release-versions.mjs --check` verifica la alineación
(incluido `package-lock.json`) y `--write` la sincroniza desde `package.json`
sin tocar `package.json`; `verify.yml` ejecuta el check y `release.yml` lo
ejecuta con `--tag`.

## 2. Versión de catálogo (manifest)

`resources/manifest.json` lleva su propia `version`, **independiente**
de la versión de paquete. No hay lockstep: que el paquete vaya en
`0.2.1` y el catálogo en `0.2.6` (verificado a 2026-12-30) es el
diseño correcto, no una inconsistencia.

La versión de catálogo solo sube cuando cambia el contenido de
`resources/`. La guarda `scripts/check-manifest-version.mjs` lo
garantiza en CI: todo diff bajo `resources/` exige un bump semver
estrictamente mayor de `resources/manifest.json`, y un PR que toque
recursos sin bump falla la lane de verificación. Un release de paquete
que no toca `resources/` no sube la versión de catálogo.

## 3. Qué se versiona en git y qué sigue local

| Superficie | Versionada en git | Motivo |
|---|---|---|
| `package.json`, `server.json`, `viewer/package.json` | Sí | Fuentes de la versión de paquete (§1) |
| `resources/**` + `resources/manifest.json` | Sí | Catálogo canónico; su versión se rige por §2 |
| `docs/*.md`, `docs/en/*.md`, `CHANGELOG.md` | Sí | Documentación operativa del repo, incluida esta política |
| `.opencode/agents/`, `.opencode/commands/`, `.opencode/skills/` | Sí | Proyección de hosts revisable y trackeada (verificable con `git ls-files .opencode/`) |
| `.scopegrain/` (config, tasks, journal, reports, state…) | **No** | Estado operativo local: `.gitignore` excluye `.scopegrain/` y `versioning` es `false` para todas sus rutas en `.scopegrain/config.json`. Verificado a 2026-12-11: `git ls-files .scopegrain/` devuelve 0 ficheros |
| Config de host machine-local (`opencode.jsonc`, `opencode.json`, `.mcp.json`, `.codex/config.toml`, `.agents/mcp_config.json`, `.devin/config.json`) | **No** | Llevan rutas absolutas de la máquina; se regeneran por máquina con `scopegrain host activate`. Excluidos en `.gitignore` por contrato |
| Artefactos del hook de gate (`.opencode/scopegrain-gate-bridge.mjs`, `.opencode/plugins/scopegrain-gate.js`, bridges y hooks equivalentes) | **No** | Incrustan rutas absolutas de proyecto/runtime; machine-local por contrato, excluidos en `.gitignore` |

Regla práctica: si un artefacto incrusta una ruta absoluta o es estado
operativo de una máquina, no se versiona; si es contenido revisable que
un clon debe reproducir (código, catálogo, docs, proyección de hosts),
sí.

## 4. Proceso de release

El proceso completo — bump coordinado de §1, bump de catálogo solo si
el release toca `resources/` (§2), gates locales y CI, tag y publish —
es el de [release-runbook.md](release-runbook.md). Esta política no lo
repite ni lo sustituye; en caso de conflicto sobre *qué versiones
existen y dónde*, manda este documento, y sobre *cómo publicar*, el
runbook.
