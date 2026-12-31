# ADR 0009: Skew residual de toolchain entre raiz y viewer

- Status: accepted
- Rationale: documented
- Date: 2026-12-31

## Context

`package.json` raiz fija `typescript 7.0.2`, `eslint 10.15.0` y
`@types/node 22.20.5`, y declara `engines.node >=22`. El paquete separado
`viewer/` fija `typescript 6.0.3`, `eslint ^9.39.0` (lock `9.39.5`) y
`@types/node 26.6.6`, con su propio `package-lock.json` y toolchain.

La tarea 4bdbe022 pidio alinear todo el toolchain donde fuera compatible,
actualizar package.json/locks coherentes y verificar typecheck/lint/viewer;
si algo no se puede alinear sin red/cache, dejar evidencia y este ADR con el
skew residual minimo. En la maquina de trabajo no hay red y la cache npm
solo contiene los tarballs ya instalados del viewer (`typescript-6.0.3`,
`eslint-9.39.5`, `@types/node` 26 y su `undici-types`).

## Decision

Mantener sin cambios `package.json`, `package-lock.json`,
`viewer/package.json` y `viewer/package-lock.json` en esta ronda, y tratar el
skew como residual deliberado y acotado con la siguiente politica:

- **TypeScript (`7.0.2` raiz / `6.0.3` viewer):** no se puede subir el
  viewer porque `typescript-eslint@8.73.0` declara peer
  `typescript >=4.8.4 <6.1.0`; un `npm install typescript@7.0.2` en viewer
  avisa `ERESOLVE overriding peer dependency` y no hay tarball en cache. No se
  puede bajar la raiz a `6.0.3` sin cambiar codigo: `viewer/node_modules/typescript/bin/tsc
  -p tsconfig.core.json` reporta errores `TS2339` en
  `src/discovery/structure.mjs` (61 lineas de salida), mientras `tsc 7.0.2`
  pasa `typecheck:core`.
- **ESLint (`10.15.0` raiz / `^9.39.0`, lock `9.39.5` viewer):** no se puede
  subir el viewer porque `eslint-plugin-react-hooks@5.2.0` y
  `eslint-plugin-jsx-a11y@6.10.2` declaran peer `eslint` hasta `^9` y
  `@eslint/js` es `^9.39.0`; `npm install eslint@10.15.0` en viewer avisa
  `ERESOLVE` y no hay tarball en cache. Bajar la raiz a `9.39.5` tampoco se
  puede verificar sin red: la cache no tiene el packument de `eslint`
  (`ENOTCACHED`).
- **`@types/node` (`22.20.5` raiz / `26.6.6` viewer):** el objetivo correcto
  para `engines.node >=22` es 22.x en ambos; el viewer no puede resolver
  `@types/node@22.20.5` sin red porque falta el packument/tarball de
  `undici-types` (`npm install --offline --dry-run` falla `ENOTCACHED`). No se
  editan lockfiles a mano ni se apunta el proyecto a Node 26 para justificar
  el 26 del viewer.

Hasta que una tarea con red pueda ejecutar la alineacion, el skew se audita
como dos superficies independientes: `audit:ci` y el job `audit` de
`verify.yml` ya ejecutan `npm audit` en raiz y `npm --prefix viewer audit`;
`prepack` sigue construyendo el viewer con su propio lock; el core conserva
cero dependencias nuevas y el viewer sigue siendo un paquete separado.
Cuando exista red o cache:

1. Mover `@types/node` del viewer a `22.20.5` y actualizar su lock con
   `npm --prefix viewer install --save-dev @types/node@22.20.5`; verificar
   `npm --prefix viewer run typecheck` y `lint`.
2. Revisar `typescript-eslint`, `eslint-plugin-react-hooks`,
   `eslint-plugin-jsx-a11y` y `@eslint/js` cuando declaren soporte para
   TypeScript 7 y ESLint 10; absorber tambien los 61 errores TS6 si se opta
   por bajar la raiz en lugar de subir el viewer.
3. No introducir dependencias de red nuevas para forzar la alineacion.

## Consequences

- Positivo: no se rompen `build:viewer`, `prepack`, `typecheck:core`, el lint
  de ningun paquete ni la independencia del viewer; los locks siguen siendo
  coherentes con lo instalado y con CI.
- Negativo: persisten dos majors de TypeScript/ESLint y `@types/node` 26 en
  el viewer frente a Node >=22 declarado; el typecheck del viewer podria
  aceptar APIs de Node 26 que no existen en Node 22. Es deuda declarada, no
  silenciosa.
- Verificacion: `npm run typecheck:core`, `npm --prefix viewer run typecheck`,
  `npm --prefix viewer run lint` y `npm --prefix viewer run build` ejecutados
  en esta ronda; `audit:ci` queda condicionado a red y documentado como
  verificacion del owner (igual que en la tarea 4bdbe022).

## Evidence

- `package.json` — `devDependencies` raiz (`typescript 7.0.2`,
  `eslint 10.15.0`, `@types/node 22.20.5`) y `engines.node >=22`.
- `viewer/package.json` — `devDependencies` del viewer (`typescript 6.0.3`,
  `eslint ^9.39.0`, `@types/node 26.6.6`, `typescript-eslint ^8.46.0`,
  `eslint-plugin-react-hooks ^5.2.0`, `eslint-plugin-jsx-a11y 6.10.2`).
- `package-lock.json` y `viewer/package-lock.json` — versiones bloqueadas
  `7.0.2`/`10.15.0`/`22.20.5` y `6.0.3`/`9.39.5`/`26.6.6`.
- Metadata instalada: `viewer/node_modules/typescript-eslint/package.json`
  peer `typescript >=4.8.4 <6.1.0`;
  `viewer/node_modules/eslint-plugin-react-hooks/package.json` y
  `viewer/node_modules/eslint-plugin-jsx-a11y/package.json` peer `eslint`
  hasta `^9`.
- Comandos de solo lectura ejecutados el 2026-12-31:
  `npm install --prefix viewer --offline --dry-run --ignore-scripts --no-save ...`
  (`ERESOLVE` y `ENOTCACHED` para TS 7 / ESLint 10 / `@types/node` 22),
  `node viewer/node_modules/typescript/bin/tsc -p tsconfig.core.json`
  (errores TS2339) y `npm cache ls` (solo tarballs del viewer).
- `docs/internal/architecture.md` — el visor se declara paquete separado con toolchain
  propio.
