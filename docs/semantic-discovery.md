# Investigacion semantica acotada

`src/discovery/semantic.mjs` amplia el descubrimiento de manifiestos con
una capa semantica de solo lectura. No escribe, no ejecuta, no usa la red
y no modifica el proyecto. Toda deteccion proviene de evidencia
permitida; lo no determinado se reporta como desconocido explicito y
nunca se inventan stacks, frameworks ni comandos.

## API

```text
investigateProject(projectRoot, {config?})   -> investigacion tipada
suggestAnswers(investigation)                -> propuestas de init
diffInvestigation(config, investigation)     -> decisiones obsoletas
buildResearchRecord(investigation, {timestamp?})
                                             -> {record, suggestedPath}
validateResearchRecord(record)               -> record o RESEARCH_INVALID_RECORD
```

Distincion de comandos: `inspect` es la instantanea acotada de
manifiestos que `init` persiste como `discovery.json` (stacks, comandos
propuestos, fingerprint, warnings) mas el resumen de proyecto persistido
(`projectSummary`, abajo); `inspect --save` previsualiza su re-pin y
`--apply` la escribe. `investigate` ejecuta esta capa semantica completa
— topologia, plataformas, pruebas, anfitriones, i18n — y ademas imprime
las propuestas de `suggestAnswers`; con `--save` persiste el registro de
investigacion.
`init --defaults` consume `suggestAnswers` como primera fuente de
respuestas no interactivas cuando existe investigacion guardada; sin
ella, la seleccion por defecto es estrecha (hosts senalados en el repo,
config global del usuario o CLIs detectados, con minimo `generic`; el
conjunto amplio de 17 hosts requiere `--all-hosts`).

### investigateProject

Compone `inspectProject` (no lo reimplementa) y agrega senales:

- **Topologia:** `monorepo` (campos `workspaces`, turbo/nx/lerna/
  pnpm-workspace/rush, `[workspace]` de Cargo, `settings.gradle`, o
  manifiestos en dos o mas directorios), `single-package`,
  `unstructured` (layout sin manifiesto) o `empty`.
- **Stacks extra** (`detectedBy:'semantic'`): `dart`/`flutter`
  (pubspec.yaml), `gradle`, `swift`, `python` por requirements.txt/
  setup.py. Los de `inspectProject` conservan `detectedBy:'manifest'`.
- **Plataformas:** `mobile` (android/, ios/), `desktop` (src-tauri/,
  tauri.conf.json, electron-builder, dependencias electron/tauri),
  `web` (configs y dependencias web), `cli` (bin de package.json,
  `[[bin]]` de Cargo, src/main.rs con stack rust).
- **Pruebas:** frameworks por configuracion permitida (vitest, jest,
  playwright, cypress, karma, mocha, pytest, phpunit, cargo-nextest) o
  por dependencias declaradas; `cargo-test`, `dotnet-test`, `xunit`,
  `nunit`, `mstest`, `flutter_test`, `go-test` segun manifiesto.
- **Sondas por miembro:** las sondas de framework de pruebas y de CI se
  repiten una vez por cada `memberRoots` descubierto por los manifiestos
  (maximo 8 raices, sin recorrer el arbol), para no emitir
  `INVESTIGATION_NO_TEST_FRAMEWORK`/`..._NO_CI` falsos en monorepos.
- **Docs:** archivos de instrucciones (AGENTS.md, CLAUDE.md, README
  variantes) por existencia y directorios docs/ o doc/.
- **CI:** `.github/workflows` listado solo por nombres `*.yml`/`*.yaml`
  (<=64 entradas, sin contenido); otros proveedores por existencia
  (GitLab, Azure, Jenkins, Travis, CircleCI, Bitbucket, Woodpecker).
- **Anfitriones:** senales de existencia (.claude/, .codex/, .opencode/,
  .devin/, .antigravity/, .agents/, .agent/, opencode.json, CLAUDE.md,
  AGENTS.md, GEMINI.md). Una
  senal de directorio nunca lista su contenido.
- **i18n:** directorios locales/i18n/l10n, i18next.config.* y
  dependencias de internacionalizacion.

Con `{config}` se sondea ademas la existencia de las catorce rutas
declaradas (`harness.artifactDirs`: las siete originales, las seis de
workspace f2-folders y scratch, con sus defaults aplicados en lectura); la config
nunca se muta ni debilita los limites. Las opciones son objetos cerrados:
claves desconocidas producen `INVESTIGATION_INVALID_OPTIONS` y una
config no objeto `INVESTIGATION_INVALID_CONFIG`.

### suggestAnswers

Cada propuesta es `{value, confidence:'detected'|'default', evidence:[]}`:

| Campo | Base detectada | Respaldo |
| --- | --- | --- |
| `name` | `name` de manifiesto raiz | basename del directorio (`default`) |
| `hosts` | senales de anfitrion existentes | `[]` + `unanswered` |
| `paths` (7) | — | propuestas de `policy/onboarding-defaults.json` (`default`) |
| `verification` | comandos ya propuestos por inspectProject, `approved:false` | `manual` + `[]` |
| `versioning` | — | las ocho categorias en `false` |

Solo se sugieren anfitriones con senal detectada y solo comandos que
`inspectProject` ya extrajo de scripts declarados en manifiestos.
`unanswered` lista campos sin base detectada (hoy solo `hosts`).

### diffInvestigation

Comparacion pura y de solo lectura entre una config persistida y una
investigacion nueva. La config se clona antes de validarla (entradas
congeladas no se mutan). Reporta:

- `fingerprint` esperado vs actual; `manifests.added/removed/retained`
  y `lockfiles.added/removed` por evidencia almacenada.
- `contentIndeterminate:true` cuando el conjunto de manifiestos es
  identico pero el fingerprint difiere: la evidencia guardada no puede
  nombrar el archivo que cambio (honesto, no adivina).
- `stacks`, `commands` (persistidos vs propuestos) y `hosts.newSignals`
  (senales de anfitrion no configuradas).
- `staleDecisions`: decisiones persistidas potencialmente obsoletas.

### Registro de investigacion

`buildResearchRecord` devuelve `{record, suggestedPath}` donde
`suggestedPath` es el segmento `semantic-<fingerprint16>.json` para
guardar bajo `paths.research`. El registro es JSON plano:

```json
{
  "schemaVersion": 1,
  "fingerprint": "<sha256>",
  "stacks": [],
  "topology": {},
  "evidence": [],
  "suggestions": {},
  "unknowns": [],
  "timestamp": "<opcional, solo si el llamador lo entrega>"
}
```

Sin `timestamp` la salida es determinista. La escritura del archivo no
pertenece a esta capa. `validateResearchRecord` impone la forma cerrada
(claves exactas, fingerprint sha256, enums de topologia/evidencia,
propuestas bien formadas) y lanza `RESEARCH_INVALID_RECORD`.

### Resumen de proyecto persistido (`projectSummary`)

`inspectProject` anade al registro de descubrimiento una seccion aditiva
`projectSummary` (la `schemaVersion` sigue siendo 1: un `discovery.json`
antiguo sin la seccion sigue cargando). `scopegrain context` la incluye
como seccion acotada `discovery`; un documento viejo degrada a
`available:false` con motivo explicito, nunca rompe el packet.

```json
{
  "schemaVersion": 1,
  "goal": { "text": "...", "source": "README.md", "confidence": "declared" },
  "languages": [
    { "name": "javascript", "files": 372, "loc": 100034, "main": true }
  ],
  "mainLanguage": "javascript",
  "languageSource": "structure-index",
  "modules": {
    "areas": [{ "path": "src", "files": 121, "role": "code" }],
    "sections": [{ "path": "src/core", "files": 80, "role": "code" }],
    "areasOmitted": 0,
    "sectionsOmitted": 0,
    "truncated": false
  },
  "truncated": false,
  "partialDepth": false,
  "warnings": []
}
```

- **Lenguajes:** cada lenguaje detectado lleva `files` y `loc` (lineas de
  codigo) y exactamente UNA entrada lleva `main:true`: la de mayor `loc`;
  en empate gana el nombre en orden alfabetico de unidades de codigo
  (determinista, independiente de locale). `languageSource` declara el
  origen: `structure-index` cuando el llamador aporta el indice
  estructural persistido, `bounded-walk` cuando se reutiliza el mismo
  recorrido acotado del indice con los limites `discoveryScan`.
- **Objetivo:** `goal` es la primera linea de texto declarada de la lista
  de fuentes (README.md, PRODUCT.md, AGENTS.md, CLAUDE.md y
  `<configDir>/instructions.md` cuando se conoce la ruta de config), con
  `source` de procedencia y `confidence`: `declared` para una frase,
  `derived` cuando solo hay titulo. Sin texto legible es `null`; nunca se
  inventa.
- **Modulos:** `areas` (primer nivel) y `sections` (segundo nivel, p. ej.
  `src/core`) con conteo de ficheros y `role` derivado (`code`, `docs`,
  `tests`, `data` por segmentos de ruta y lenguaje dominante). Listas
  acotadas (24 areas / 40 secciones) con `areasOmitted`/`sectionsOmitted`.
- **Truncamiento:** si el recorrido agota el presupuesto de entradas o la
  profundidad, `truncated`/`partialDepth` se declaran y se anaden
  `SCAN_TRUNCATED`/`SCAN_PARTIAL_DEPTH` a los warnings de discovery; solo
  cuando el escaneo subyacente lo declaro, nunca por suposicion.

Persistencia: `init` siembra la seccion en `discovery.json`;
`inspect --project . --save` previsualiza la re-pin y `--save --apply`
escribe `discovery.json` y el bloque `discovery` de la config (la misma
ruta quirurgica que `init --repin`). La lectura es tolerante: secciones
desconocidas o malformadas se descartan y las listas se recortan a sus
topes.

## Limites ampliados respecto a inspectProject

`inspectProject`, las sondas de esta capa y el indice estructural
(`scanStructure`) respetan el `.gitignore` de la raiz del proyecto: las
rutas ignoradas (por ejemplo un directorio local de simulacion) quedan
fuera de manifiestos, evidencia, comandos propuestos, resumen de
proyecto, fingerprint e indice, y un cambio en ellas no altera la huella.
El alcance es acotado y determinista: solo se lee el `.gitignore` de la
raiz (nunca anidados, `.git/info/exclude` ni excludes globales), no se
ejecuta git, no se siguen symlinks y un archivo ausente, ilegible,
sobresalido o invalido degrada a las exclusiones estaticas del
recorrido. Se soportan comentarios, lineas en blanco, negacion (`!`,
gana la ultima regla), patrones solo-directorio, anclaje por `/` y globs
`*`, `?`, `[...]` y `**`. Un directorio ignorado oculta tambien a sus
descendientes (las sondas anidadas comprueban los ancestros), y cada
patron tiene tope de longitud y comodines para no compilar regex
patologicas. Un indice de estructura persistido y obsoleto puede seguir
mostrando contenido ignorado hasta ejecutar `structure refresh --apply`.

No hay un segundo recorrido del arbol. El trabajo nuevo es:

- ~90 sondas `lstat` fijas (existencia; un enlace cuenta como ausente),
- como maximo un listado acotado de `.github/workflows` (64 nombres),
- relecturas acotadas (<=128 KiB) de nombres de manifiesto permitidos ya
  descubiertos por el scanner o por la lista de sondas.

Los contenidos leidos se limitan a package.json, Cargo.toml,
pyproject.toml, pubspec.yaml y *.csproj. Como las lecturas son por
lista permitida y no por lista denegada, `.env*`, `*.pem`, `*.key`,
`credentials*`, `.npmrc`, `.ssh/*` y afines son inalcanzables.
Los directorios de anfitriones se detectan por existencia; su contenido
nunca se lista.

## Errores

`INVESTIGATION_INVALID_OPTIONS`, `INVESTIGATION_INVALID_CONFIG`,
`INVESTIGATION_INVALID_INPUT` (argumentos malformados en funciones
puras), `RESEARCH_INVALID_RECORD`. Los errores de raiz/proyecto
(`INVALID_PROJECT`, `PROJECT_NOT_FOUND`, `SYMLINK_REJECTED`, ...) se
propagan sin envolver desde `resolveProjectRoot`/`inspectProject`.

## Que no hace

No afirma comprender el proyecto: sigue siendo deteccion por senales.
No escribe el registro, no rellena `answers.json` ni ejecuta `init`,
no aprueba comandos (todos `approved:false`), no elige metodologia ni
idoma, y no sustituye la confirmacion del propietario. Las propuestas
son puntos de partida para que el propietario solo confirme.
