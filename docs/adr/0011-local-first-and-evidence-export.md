# ADR 0011: posicionamiento local-first y export opt-in de evidencia

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (owner decision on task 404a8fa9, deep review 2026-12-29)

## Contexto

PRODUCT.md proponía como north star "Outcomes verificados por equipo y
semana", mientras el estado operativo vive en `.scopegrain/` (ignorado por
`.gitignore`), `versioning.*` es `false` por defecto, no existe sincronización
ni autenticación y `docs/internal/architecture.md` declara que workspace no implementa
autorización MCP ni sincronización. Un equipo no puede compartir tareas,
journal ni evidencia por Git por defecto.

## Decisión

El owner elige **local-first + export opt-in**:

1. Scopegrain se posiciona como capa local de contrato, evidencia y
   continuidad para un **operador único**; se retiran las promesas de trabajo
   en equipo y de sincronización multiusuario.
2. El north star medible es **CLOSEs con `outcome: ok` y `verifyRun` asociado
   por semana**, agregados sobre el estado local; sin agregación por equipo.
3. Compartir evidencia es un **export opt-in de solo lectura**, con formato
   documentado en [evidence-export](../evidence-export.md): bundle JSON con
   tareas cerradas, verifyRuns, outcomes y referencias de journal, digests
   SHA-256 y `authenticated: false`.
4. No se promete sync, merge, servidor multiusuario ni identidad autenticada.
   El comando de export se deja como tarea hija concreta con criterios de
   aceptación en el documento del formato; esta ola no añade el verbo CLI.

## Consecuencias

- README ES/EN, PRODUCT.md, docs de posicionamiento y MVP alinean el alcance
  con lo que el producto hace hoy; las menciones a "equipo" se retiran o se
  marcan como no soportadas.
- Quien necesite compartir evidencia dispone de un esquema estable y honesto
  sobre identidad declarativa, sin falsa autoridad de sincronización.
- Cualquier colaboración multiusuario futura requerirá decisión propia, ADR y
  evidencia de seguridad (auth, resolución de conflictos, transporte).

## Evidencia

- `docs/evidence-export.md` y `docs/en/evidence-export.md`.
- `PRODUCT.md`, `README.md`, `README.en.md`, `docs/mvp.md`,
  `docs/internal/product-positioning.md` y su par EN.
- `docs/internal/architecture.md` (límites de workspace sin sync ni ACL).
