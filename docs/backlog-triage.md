# Triaje del backlog

## Cómo entra trabajo
`intake.mode` (en `.scopegrain/config.json`) decide qué ocurre con cada petición del owner: `off` (no registra), `capture` (solo captura), `suggest` (sugiere) o `auto` (registra tarea o plan según el tamaño). Un registro en PLAN no autoriza a implementar: es bookkeeping.

## La regla de tres condiciones (adoptada 2026-12-16)
Un PLAN nuevo debe tener:
1. **dueño**,
2. **decisión tomada o fecha**,
3. **criterio de aceptación falsable**.

Sin las tres, nace con disposición terminal (ABANDON) o no se crea. Aplica a registros nuevos; los existentes se trian con el mismo criterio sin reescribir su historia.

## Cubos del triaje
- **Ahora**: ejecutable hoy (dueño, decisión y criterio cumplidos).
- **Bloqueada**: espera una decisión, un plan, un externo (credencial, host, persona) o una tarea previa. Se marca `deferred` con la razón.
- **Terminal**: duplicada, superada o sin dueño/decisión/criterio. Se enlaza (`duplicateOf`/`supersedes` si aplica), se dispone (`discarded`/`cancelled`) y se transiciona a ABANDON.

Disposiciones: `deferred`, `icebox`, `future`, `discarded`, `cancelled` (`active` las limpia). Diferir es reversible; ABANDON es terminal y conserva el registro con su razón.

## Procedimiento repetible
1. Radiografía: `scopegrain task list --project .` y un conteo por estado; el paquete de contexto ya resume listas y bloqueos.
2. Agrupa por tema/plan y por estado de sus dependencias (una tarea con todas sus deps cerradas es candidata a «ahora»).
3. Aplica la regla de tres condiciones a cada una y asigna cubo.
4. Ejecuta las disposiciones (`scopegrain task disposition … --apply`) y, para terminales, el ABANDON con su razón.
5. Documenta el lote (informe bajo `.scopegrain/research/` o nota en la tarea de triaje) con el efecto: cuántas quedan por cubo.
6. Repite cuando el intake crezca o cambie una decisión grande.

## Congelación de creación de backlog (2026-12-16)
La creación queda congelada hasta que el total de PLAN baje de 25 (decisión del owner: se mide sobre el total). Una petición expresa del owner puede crear trabajo igualmente; se declara como excepción.

## Ejemplo real
El triaje del 2026-12-16/17: 42 disposiciones `deferred` (replicación ECC pausada, hosts congelados, runner, pilotos, VantaDB), 4 duplicadas enlazadas y abandonadas, 16 decisiones cerradas por lifecycle y una propuesta de disposiciones por cubo. Registro: `.scopegrain/decisions/2026-12-16-audit-consolidated-decisions.md` y `.scopegrain/research/audit-2026-12-16/08-dispositions-proposal.md`.

## Límites
- Diferir no reduce el conteo total de PLAN; solo ABANDON o CLOSE lo hacen.
- Los espejos de plan pueden listar miembros ya abandonados: revisa el plan antes de asumir que su miembro sigue vivo.
- La skill `triage-work` y `resources/core/references/backlog-format.md` completan el detalle del formato de backlog.
