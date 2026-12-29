# Manifiesto multi-ruta de skills

La familia CLI `skills` descubre las skills disponibles en raíces de
proyecto, raíces globales de usuario y raíces personalizadas declaradas, y
las expone como un manifiesto determinista de solo lectura. El núcleo no ejecuta ni
importa skills, no lee archivos de soporte distintos de `SKILL.md` y no llama
modelos. Por la decisión de alcance vigente, el manifiesto solo consulta,
filtra y busca: no existe sugerencia automática ni asignación de skills a
tareas; la selección sigue siendo explícita del agente o del operador.

## Raíces y precedencia

Las raíces de proyecto integradas son `.opencode/skills`, `.agents/skills`,
`.github/skills`, `.claude/skills`, `.devin/skills`, `.cursor/skills`,
`.cline/skills`, `.roo/skills`, `.kilo/skills`, `.gemini/skills`,
`.windsurf/skills` y `.agent/skills`. Las raíces globales integradas son
`~/.config/opencode/skills`, `~/.agents/skills`, `~/.claude/skills`,
`~/.codex/skills` y `~/.hermes/skills`.

Las raíces personalizadas se declaran en dos archivos dedicados:

- proyecto: `<configDir>/skills-roots.json` (por defecto
  `.scopegrain/skills-roots.json`);
- usuario: `~/.config/scopegrain/skills-roots.json` (o el hermano de
  `SCOPEGRAIN_USER_CONFIG`, o `$XDG_CONFIG_HOME/scopegrain/skills-roots.json`).

El esquema es cerrado (`schemaVersion: 1`); cada entrada de `roots` acepta
`id`, `path`, `scope` (`project`, `global` o `custom`), `enabled` y
`priority` (entero de 0 a 1000). Los overrides de categorías, tags y
disparadores viven en el mismo archivo bajo `overrides`.

```json
{
  "schemaVersion": 1,
  "roots": [
    { "id": "team-skills", "path": "shared/skills", "scope": "project", "priority": 950 },
    { "id": "extra", "path": "~/extra-skills", "scope": "custom", "enabled": true }
  ],
  "overrides": {
    "some-skill": { "categories": ["testing"], "tags": ["local"] }
  }
}
```

Las rutas relativas solo son válidas en el archivo de proyecto y deben quedar
contenidas en él. Las rutas absolutas o con `~/` son explícitas y de solo
lectura; nunca se aceptan con `scope: "project"`. La precedencia por defecto
es: raíces de proyecto integradas, raíces declaradas de proyecto, raíces
declaradas de usuario y raíces globales integradas. Un `priority` mayor gana;
los empates conservan el rango de origen y el orden de declaración. La primera
entrada válida para un `id` gana y las demás quedan visibles con estado
`shadowed` y `shadowedBy`, nunca ocultas. Las raíces duplicadas se marcan como
`duplicate` y los enlaces simbólicos o junctions que escapan de la raíz
autorizada se rechazan con un aviso de la raíz.

## Categorías

La taxonomía es fija: `architecture`, `backend`, `code-quality`, `data`,
`design`, `devops`, `documentation`, `frontend`, `general`, `integration`,
`memory`, `planning`, `product`, `research`, `security`, `testing` y
`workflow`. Para cada skill, la categoría se resuelve con esta prioridad:
frontmatter de `SKILL.md`, luego override explícito de usuario o proyecto,
luego inferencia léxica determinista sobre id, nombre, descripción, tags y
disparadores. Cada categoría conserva su origen (`frontmatter`, `override` o
`inferred`) y una confianza entre 0 y 1. Los tags y disparadores siguen la
misma prioridad; una lista vacía en frontmatter no impide el override.

## Índice derivado y estado

`scopegrain skills index --project PATH` construye y muestra el manifiesto en
modo vista previa; solo `--apply` escribe el índice derivado en
`<paths.state>/skills-index.json`. El índice es una caché regenerable, no la
fuente de verdad: no contiene timestamps y su `fingerprint` SHA-256 es
reproducible mientras las raíces y los archivos no cambien. Una segunda
aplicación sin cambios no reescribe el archivo.

`scopegrain skills status --project PATH` escanea las raíces vivas y compara
su manifiesto con el índice almacenado. Informa `indexState` (`missing`,
`fresh` o `stale`), el comando recomendado y el drift: entradas añadidas,
eliminadas o cambiadas (incluido `sha256`), y raíces añadidas, eliminadas o
cambiadas. Un índice corrupto falla con `SKILLS_INDEX_MALFORMED` en `status`,
pero `list`, `show` y `search` siguen funcionando porque calculan sobre las
raíces vivas y nunca escriben. Las consultas tampoco escriben el índice.

## Superficie CLI y MCP

```text
scopegrain skills index --project PATH [--config REL] [--apply]
scopegrain skills status --project PATH [--config REL]
scopegrain skills list --project PATH [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--query Q] [--limit N]
scopegrain skills show --project PATH ID
scopegrain skills search --project PATH --query Q [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--limit N]
```

`list` devuelve todas las entradas por defecto, incluidas las sombreadas e
inválidas; `--status ok` pide solo las activas. `search` exige `--query` y
ordena por coincidencias deterministas de id, nombre, descripción, tags,
disparadores y categorías. `show` devuelve la entrada principal, su raíz y las
sombras con el mismo `id`. Todas las consultas devuelven el `fingerprint` vivo
y los metadatos de raíces y categorías.

El servidor MCP expone la misma lectura con `scopegrain_skills_status`,
`scopegrain_skills_list`, `scopegrain_skills_show` y
`scopegrain_skills_search`. Las cuatro herramientas son `READ_ONLY`
(`readOnlyHint: true`, `openWorldHint: false`, `destructiveHint: false`,
`idempotentHint: true`), aceptan solo argumentos declarados y marcan el
payload como no confiable (`trust: "untrusted"`, `source: "skills-manifest"`)
porque descripciones y metadatos provienen de archivos de terceros.

## Seguridad y límites

El manifiesto nunca ejecuta ni importa el contenido de una skill. Solo se lee
`SKILL.md` con el límite de documento vigente; los archivos de soporte, `.env`
y credenciales no se abren. Las raíces de proyecto integradas deben resolver
dentro del proyecto real; las raíces absolutas o `~/` son de solo lectura y
explícitas; las raíces demasiado amplias (la raíz del sistema o el home
completo) se rechazan. Cada raíz tiene un tope de entradas y el manifiesto un
tope global (`policy/operation-limits.json`), con avisos visibles si se
alcanzan. El frontmatter se analiza con un subconjunto YAML acotado y falla en
cerrado solo cuando el bloque presente está mal formado; una skill inválida se
conserva con `status: "invalid"` e `issues` para diagnóstico.
