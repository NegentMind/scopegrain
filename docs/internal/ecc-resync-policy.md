# Política y procedimiento de re-pin/sync de ECC

> Documento interno de mantenimiento (tarea
> `7abeed09-8ddf-4653-96fc-f27e2f2978db`). Traducción inglesa:
> [en/ecc-resync-policy.md](en/ecc-resync-policy.md); prevalece el texto
> español si divergen.

- **Pin activo:** `provenance/ecc-pin.json` (hoy
  `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, `autoUpdate: false`).
- **Tooling:** `scripts/ecc-resync.mjs` (CLI) y
  `src/core/provenance-ecc-sync.mjs` (lógica pura y staging).
- **Ficha operativa existente:** `provenance/ecc-resync-policy.md`.
- **CHANGELOG de la integración:** `provenance/ecc-resync-changelog.md`.
- **Registros relacionados:** `resources/bundles/ecc-integration.json`,
  `resources/provenance.json`, `resources/manifest.json`,
  `docs/ecc-agents-skills-inventory.json`.

## Política

- **Sin autoupdate remoto por defecto.** La actualización del snapshot ECC es
  una acción explícita y revisada del operador; respeta
  `decision-npm-remote-distribution` y no hay descarga, fetch ni activación de
  hosts automática. El pin declara `autoUpdate: false`.
- **Sin red y sin ejecución de contenido ECC.** El tooling solo lee dos
  snapshots locales de solo lectura; nunca ejecuta scripts, instaladores,
  hooks, MCPs ni código del snapshot, y no importa módulos de red ni de
  proceso.
- **Entrada fijada por SHA.** Cada sync compara dos commits mediante pins
  completos de 40 hex (`--old-pin`, `--new-pin`). Pins iguales se rechazan;
  pins con formato inválido fallan cerrado. Los snapshots se tratan como dato
  no confiable y quedan fuera de la raíz del repositorio.
- **Diff SHA-a-SHA.** El plan inventaria ambos árboles por sha256 de fichero
  (límite de 20 000 ficheros y 1 MiB por fichero; los symlinks se omiten y se
  reportan) y produce las listas `added`, `changed` y `removed`.
- **Re-auditoría solo sobre lo cambiado.** Antes de aplicar se auditan las
  rutas añadidas o modificadas:
  - **Licencias (lista cerrada 558):** `excluida` es bloqueante;
    `incluida-condicionada-NOTICE` es warning y exige fila NOTICE adjudicada
    antes de importar la pieza.
  - **Secretos (puerta compartida 616):** patrón detectado es bloqueante; se
    reporta solo el tag y la ruta, nunca el valor.
  - **Supply-chain y frontera declarativa:** extensión ejecutable o sensible
    (`.js`, `.mjs`, `.ts`, `.py`, `.sh`, `.ps1`, `.exe`, `.so`, `.dll`,
    `.jar`, etc.) es bloqueante; shebang en el contenido es bloqueante; una
    pieza `.md`/`.json` que no clasifica como declarativa es bloqueante.
    Placeholders `{{` sin resolver en lo cambiado son warning.
- **Re-ejecución del converter.** El plan re-ejecuta `convertEccSnapshot`
  sobre el pin viejo y el nuevo y reporta el diff de entradas convertidas
  (`added`/`removed`/`changed` por `kind/id`), sin confiar en el resultado
  anterior.
- **Bump de packs con rollback al pin anterior.** El plan calcula los packs de
  ambos pins con `planEccPacks` (`--pack-version` nuevo y
  `--previous-pack-version` anterior) y expone el diff de packs
  (`added`/`removed`/`changed`, versiones y pin). `--apply` escribe en el
  target desechable `state/pin.json`, `state/last-sync.json` y
  `state/packs.json` (pin nuevo, versión nueva, versión y pin previos), y
  conserva copia exacta del estado anterior en `backup/`. `--rollback`
  restaura esos bytes exactos y verifica el digest; en el repositorio real el
  rollback es revertir el commit revisado que cambió `provenance/ecc-pin.json`,
  `resources/bundles/ecc-integration.json`, `resources/provenance.json`,
  `resources/manifest.json` y los recursos afectados. Nunca se edita el pin
  activo sin los bytes correspondientes del catálogo.
- **Target y salida acotados.** `--target` debe ser un directorio real (se
  rechazan symlinks y ficheros); el `--apply` sobre un estado existente exige
  que su pin activo sea igual a `--old-pin` (si no, `CONFLICT`). La salida
  humana imprime como máximo 20 findings y resume el resto; `--json` conserva
  el informe completo para revisión. Los errores de dominio salen con código y
  mensaje (`ecc-resync: CODE: mensaje`), sin stack trace.
- **CHANGELOG de la integración.** Cada sync aceptado añade una entrada
  append-only a `provenance/ecc-resync-changelog.md` con pin viejo y nuevo,
  resumen del diff, resultado de la auditoría, diff de entradas y packs,
  versión de packs, evidencia de tests y quién lo revisó.
- **Cadencia y responsable.** No hay cadencia periódica automática habilitada.
  El **propietario del repositorio** decide cuándo re-pinear (disparadores
  candidatos: release de upstream necesaria para una tarea del owner,
  aviso de seguridad que afecte a piezas importadas, o revisión periódica de
  candidatos) y aprueba el cambio. El **ejecutor designado en una tarea
  autorizada** ejecuta plan, ensayo y cambio revisado; una **revisión
  independiente** revisa el diff; el owner cierra. Cualquier bloqueo detiene
  el procedimiento.

## Procedimiento

1. Confirmar tarea autorizada y decisión del owner; obtener dos snapshots
   locales de solo lectura y sus commits (viejo y nuevo) fuera del repositorio.
2. Ensayo integrado sobre fixture desechable (sin snapshots externos):
   `node scripts/ecc-resync.mjs --rehearse` (o `--json`; `--keep` conserva el
   fixture temporal para inspección).
3. Plan en seco (no escribe nada):
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --json`
4. Revisar `diff`, `audit.findings`, `entries.diff` y `packs.diff`. Parar ante
   cualquier `blocker` (código de salida 1).
5. Aplicar en un target desechable con la versión de packs elegida:
   `node scripts/ecc-resync.mjs --old-snapshot OLD --new-snapshot NEW --old-pin OLDSHA --new-pin NEWSHA --pack-version X.Y.Z --previous-pack-version X.Y.W --target TARGET --apply`
6. Verificar rollback al pin anterior:
   `node scripts/ecc-resync.mjs --rollback --target TARGET --json`
   (el digest restaurado debe igualar el del backup y `restoredPin` debe ser
   `OLDSHA`).
7. Si el resultado se acepta, preparar el cambio revisado del repositorio:
   actualizar `provenance/ecc-pin.json` (historial y rollback),
   `resources/bundles/ecc-integration.json`, `resources/provenance.json`,
   `resources/manifest.json` (bump de versión), los recursos bajo
   `resources/advanced/`, el inventario y el CHANGELOG; si se empaquetan packs,
   usar `packEccSnapshot` con la versión nueva.
8. Verificar antes de commit:
   `node --test tests/ecc-bundle-resync.test.mjs`,
   `node scripts/provenance-audit.mjs`,
   `npm run lint:core`, `npm run typecheck:core`,
   `node scripts/generate-docs.mjs --check`,
   `node scripts/check-doc-claims.mjs`.
9. Commit local revisado en la rama autorizada; `push` solo con autorización
   explícita del owner.

## Evidencia de aceptación

- `node scripts/ecc-resync.mjs --rehearse` ejecuta un sync completo entre dos
  pins sintéticos (`aaaa…` y `bbbb…`) en un fixture temporal desechable:
  diff `+1 ~1 -0`, auditoría sin findings, re-conversión a 3 entradas, bump de
  packs `0.1.0` → `0.1.1`, `--apply` y `--rollback` verificado con pin
  restaurado y `packs.json` retirado.
- `tests/ecc-bundle-resync.test.mjs` cubre plan/diff/auditoría changed-only,
  converter, diff y bump de packs, apply/rollback con dígitos verificados,
  rechazo de blockers y de pin de target desalineado, CLI plan/apply/rollback,
  salida humana acotada, errores de uso, `--keep` y ausencia de imports de red
  o proceso (sin ejecutar payload ECC).
- El ensayo no demuestra un sync real: requiere que el owner aporte los dos
  snapshots fijados y revise el diff del converter y de packs.

## Límites

- El ensayo con fixture valida la mecánica del procedimiento y el rollback,
  no la bondad del contenido upstream ni una aprobación de licencia.
- El tooling no modifica el pin real ni los recursos del catálogo; el bump
  efectivo de pin/catálogo/packs es un cambio revisado separado.
- La política no habilita red, autoupdate, instalación ni activación de hosts.
