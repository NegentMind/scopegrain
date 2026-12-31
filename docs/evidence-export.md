# Exportación opt-in de evidencia

Decisión del owner (2026-12-31): Scopegrain es **local-first y de operador
único**. El estado operativo vive en `.scopegrain/` y no se sincroniza entre
personas ni viaja en un clon por defecto. Compartir evidencia es una acción
explícita de solo lectura mediante un **export opt-in**; no existe
sincronización multiusuario, servidor compartido ni identidad autenticada.

Este documento fija el diseño mínimo y el esquema del bundle portable. El
comando de export se especifica como tarea hija concreta (ver abajo) para no
ampliar la superficie CLI sin su propia revisión; el formato descrito es el
contrato que ese comando y cualquier importador deben respetar.

## Qué exporta

Solo registros ya persistidos bajo los paths configurados del proyecto:

- `tasks`: tareas cerradas o seleccionadas explícitamente (metadatos y
  `history`, sin cuerpos libres no relacionados).
- `verifyRuns`: corridas de verificación registradas con su comando aprobado y
  su salida acotada tal como quedó en el journal.
- `outcomes`: reportes V2 (`outcome create` / report V2) y su vínculo a tarea,
  spec, diseño y verificación.
- `worklog`: entradas de progreso relacionadas con las tareas exportadas.
- `journal`: referencias a operaciones/checkpoints exportadas (ids, digests y
  hashes), nunca claves privadas ni secretos.

El export **excluye** por defecto: `.scopegrain/state` completo, tokens de
escritura, configuraciones globales, claves de firma, credenciales, cuerpos
marcados como sensibles y cualquier ruta fuera de los stores declarados. La
salida es JSON UTF-8 determinista (claves ordenadas, `\n` final) y puede
guardarse fuera del proyecto solo con un destino explícito.

## Esquema mínimo (v1)

```json
{
  "format": "scopegrain-evidence-export",
  "schemaVersion": 1,
  "exportedAt": "2026-12-31T00:00:00.000Z",
  "source": {
    "projectName": "example",
    "toolVersion": "0.2.1",
    "workspaceId": null,
    "repositoryId": null,
    "localOnly": true
  },
  "selection": {
    "taskIds": ["00000000-0000-0000-0000-000000000000"],
    "includeJournalRefs": true
  },
  "records": {
    "tasks": [],
    "verifyRuns": [],
    "outcomes": [],
    "worklog": [],
    "journalRefs": []
  },
  "integrity": {
    "algorithm": "sha256",
    "recordsDigest": "0000000000000000000000000000000000000000000000000000000000000000",
    "authenticated": false
  },
  "trust": {
    "identity": "declared-not-authenticated",
    "provenance": "local-export-only",
    "note": "Hashes bind exported bytes; they do not authenticate the exporter or prove execution."
  }
}
```

Reglas del esquema:

- `format` y `schemaVersion` son obligatorios y exactos; un importador rechaza
  versiones desconocidas en vez de adivinar.
- `selection.taskIds` es explícita; un export vacío es válido y declara
  `records` vacíos.
- `integrity.recordsDigest` es el SHA-256 del JSON canónico de `records`;
  `authenticated: false` es obligatorio en v1 (no hay firma ni identidad
  verificada).
- `trust.identity` es siempre `declared-not-authenticated`: los hashes y
  nombres de autor son declaraciones, no identidad autenticada.
- Los ids de journal referenciados deben existir en el origen; el export no
  copia snapshots completos salvo que el operador los incluya con una opción
  explícita futura.

## Modelo de confianza y límites

- El bundle es evidencia **declarada** de una máquina; no es certificación
  portable ni prueba de que la verificación se ejecutó en otro entorno.
- No hay merge, sincronización ni aplicación de escritura a partir del bundle:
  un consumidor lo lee, lo audita y decide por sí mismo.
- Un bundle puede contener datos sensibles aunque el export excluya secretos
  conocidos: revísalo antes de compartirlo.
- La ausencia de sincronización multiusuario es deliberada. Cualquier
  colaboración futura requiere una decisión y un ADR nuevos.

## Tarea hija propuesta (comando read-only)

Una orden futura de exportación de evidencia (lectura sobre el proyecto,
preview por defecto, escritura solo del archivo de destino con `--apply`, sin
red) queda como tarea hija concreta porque añade un verbo CLI nuevo y su
superficie de ayuda/contratos, fuera del alcance de la ola de simplificación.
Criterios de aceptación de esa tarea: valida el esquema anterior, produce
bytes deterministas, no escribe dentro de `.scopegrain/`, rechaza destinos
dentro de stores operativos, no incluye secretos y tiene tests de round-trip
JSON (export → parse → digest estable). Hasta entonces este documento es la
especificación y no se anuncia ningún comando implementado. La mencionada
`--apply` ya existe como convención global de la CLI; no se introduce ninguna
opción nueva de export en esta ola.
