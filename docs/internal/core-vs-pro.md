# Núcleo gratuito y Pro: la frontera

> Estado: 2026-12-18. Precios no publicados. Este documento fija QUÉ es gratuito, QUÉ se reserva a Pro y QUÉ no se promete; las cifras se publicarán solo tras validación con usuarios reales (decisión del owner, 2026-12-16).

## Núcleo gratuito (todo lo que existe hoy)

La licencia es Apache-2.0 y **todo lo construido hasta hoy queda en el núcleo gratuito**: CLI completa, servidor MCP con sus perfiles, viewer, catálogo y perfiles, packs y montaje, adaptadores de host, integridad del journal, memoria y aprendizaje con aprobación humana, guardas de metodología y gate, wizard guiado, benchmarks y documentación. No hay recortes retroactivos: nada de esto se moverá a Pro.

El núcleo local no necesita cuenta, servidor ni conexión. VantaDB es una memoria externa **opcional** (congelada hasta que ese proyecto madure) y no es requisito de ninguna función gratuita.

## Pro (reservado, aún no implementado)

Pro será **Team y auditoría** (decisión 698, 2026-12-16):

- dashboard de equipo compartido;
- export firmado de auditoría;
- SSO y roles;
- políticas de organización.

Se implementará cuando haya demanda validada. Hoy **no existe** nada de esto y no se vende nada.
La decisión de producto 2026-12-31 (ADR 0011) confirma que el producto actual
es local-first de operador único y que compartir evidencia es solo un
[export opt-in de solo lectura](../evidence-export.md); no hay sincronización
multiusuario prometida ni en el núcleo ni en Pro.

## Lo que no se promete

- No hay precio público ni fecha de Pro; las anclas internas son hipótesis (Team 199-499 USD/mes, Enterprise 15-50k/año, servicios 5-25k), no oferta.
- Pro no incluye «un modelo más potente»: Scopegrain no ejecuta modelos.
- La GitHub App alojada de ECC Pro, si se usa, es coexistencia externa: no forma parte de Scopegrain ni de su Pro.
- No hay SLA contractual en esta fase; el canal de seguridad es security@negentmind.com con respuesta best-effort a 5 días hábiles.

## Para quién

Agencias y equipos que usan varios agentes de IA y necesitan trazabilidad, evidencia y continuidad sin atarse a un proveedor. Los pilotos con design partners definirán qué parte de Pro vale dinero de verdad.
