# ADR 0014: política de deprecación y congelación de funciones antes de 1.0

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (decisión owner sobre tarea 53259281)
- Relacionado: ADR 0010 (informes unificados y alias deprecados), ADR 0011
  (local-first y export opt-in), ADR 0013 (alcance de hosts 1 + opcional);
  contrato del producto (`docs/internal/product-contract.md`, sección
  «Política pública de compatibilidad y deprecación»)

## Contexto

La superficie publicada creció por encima de lo que un producto pre-1.0
puede sostener: cientos de verbos CLI, decenas de tools MCP, rutas locales,
vistas del visor y cientos de recursos de catálogo (ver
`docs/capability-map.md`, cifras informativas). La revisión profunda
2026-12-29 (hallazgos A-06, A-07 y A-11) señaló que esa superficie se
congeló como «estable» antes de 1.0, que convivían varias capas de
personalización y tres formas de informe, y que la política de deprecación
del contrato del producto tenía una ventana todavía **pendiente de
aprobación del owner**.

La tarea 53259281 pidió fijar una política de congelación de funciones y de
deprecación antes de ampliar la superficie. El owner decidió el 2026-12-31
un documento corto ES/EN más este ADR, sin cambiar código ni versión.

## Decision

1. **Congelación de superficie pre-1.0.** Hasta 1.0 no se añaden funciones
   nuevas a la superficie publicada sin decisión explícita del owner
   registrada en una tarea o ADR antes de implementar. La congelación cubre
   CLI, MCP, API local, visor y recursos/catálogo. Se permiten correcciones,
   seguridad, documentación, tests, refactors sin cambio de comportamiento
   y retiradas que sigan esta política. El resumen operativo ES/EN vive en
   `docs/deprecation-policy.md` y `docs/en/deprecation-policy.md`.
2. **Excepciones acotadas.** Solo fixes, seguridad/integridad, corrección
   de claims documentales, tests, compatibilidad ya declarada, dependencias
   por seguridad y ejecución de deprecaciones; todas con el ciclo de tarea,
   verificación y revisión vigente. Una excepción no amplía superficie.
3. **Ventana de deprecación aprobada.** Se aprueba la propuesta que el
   contrato del producto dejó pendiente: mínimo **una release minor** entre
   anuncio y retirada para la superficie estable (anunciada en una minor, no
   se retira antes de la minor siguiente); anuncio en la misma release para
   la experimental; retiradas urgentes por seguridad o integridad sin
   ventana pero con anuncio simultáneo. El procedimiento mantiene anuncio en
   `CHANGELOG.md` y documento hogar, alias o camino compatible con aviso por
   canal de diagnóstico (JSON puede declarar `deprecation` con el nombre
   canónico), migración y versión de retirada anunciadas, y retirada con
   evidencia en `Removed`, tests y docs regeneradas. No se declara todavía
   ventana de soporte (backports/LTS) para releases anteriores.
4. **Superficies experimentales explícitas.** No obtienen ventana por
   defecto: hosts fuera de OpenCode V2 (`generic` opcional y 15 hosts
   legacy), vista GitHub/Repo del visor y API/visor fuera de la promesa
   estable, replicación ECC pausada, integración VantaDB congelada/opcional,
   OpenCode Console aparcado/experimental, tier `experimental` del catálogo,
   perfiles MCP no-core sin uso real, funciones empresariales del journal,
   stores owned sin superficie y adaptador Crit (ADR 0009).
5. **Criterios de salida a 1.0.** La fecha de 1.0 la decide el owner; como
   mínimo: superficie congelada y documentada con `docs-cli-drift` verde;
   deprecaciones con anuncio, ventana y evidencia; suite, typecheck, lint,
   `doctor`, generación y claims documentales en verde más instalación npm
   en entorno limpio verificada; OpenCode V2 con piloto en sesión real y
   claim de plataforma acotado a la evidencia (hoy Windows); matriz 1 +
   opcional y verdad documental sin contradicciones; versionado coherente
   con la política y el runbook de release.
6. **Aplicación a hosts.** OpenCode V2 (`supported`) es superficie estable
   sujeta a esta ventana; `generic` (`experimental` opcional) y los 15 hosts
   legacy (`experimental`) pueden cambiar o retirarse sin ventana; los
   legacy no reciben pilotos, adaptadores ni mantenimiento nuevos (ADR 0013).

## No-goals

- No cambia código, configuración, política máquina (`policy/`) ni versión
  de paquete/catálogo en esta decisión.
- No retira ahora ningún verbo, tool, ruta, vista, recurso ni alias
  existente.
- No reabre el alcance de hosts del ADR 0013, ni la decisión VantaDB
  congelada/opcional, ni ECC pausada/opcional.
- No fija fecha de 1.0 ni ventana de soporte LTS/backports.
- No crea un archivo de configuración de freeze ni un gate automático
  nuevo; la política es documental y se apoya en los gates existentes.

## Consecuencias

- Cualquier propuesta de nueva función de superficie requiere decisión del
  owner y queda bloqueada por defecto; correcciones y deprecaciones siguen
  el ciclo normal.
- El contrato del producto deja de declarar la ventana como propuesta
  pendiente y enlaza esta decisión y el resumen operativo; la CLI referencia
  el resumen corto sin duplicar el detalle.
- Las superficies experimentales quedan declaradas sin ventana, por lo que
  no hay promesa de permanencia sobre ellas; los hosts legacy mantienen su
  estatus sin soporte.
- Deuda residual: la ventana de soporte de releases anteriores y la fecha
  de 1.0 siguen pendientes de decisión del owner; el código legacy de hosts
  no se retira en esta tarea (ADR 0013, fase 2).

## Evidencia

- Contrato de tarea `53259281` (TITLE «Política de deprecación y feature
  freeze antes de 1.0», notas de revisión profunda A-06/A-07/A-11) y
  decisión owner 2026-12-31.
- Revisión profunda 2026-12-29:
  `.scopegrain/reviews/2026-12-29-deep-review-producto-opencode.md`
  (hallazgos A-06, A-07, A-11; propuesta P3 sobre OpenCode Console).
- Política previa: `docs/internal/product-contract.md` sección «Política
  pública de compatibilidad y deprecación» (tarea 471) y espejo EN.
- Documento operativo: `docs/deprecation-policy.md` y
  `docs/en/deprecation-policy.md`.
- Alineaciones: `docs/adr/README.md` (índice), `docs/cli-reference.md` y
  `docs/en/cli-reference.md`, `docs/native-hosts.md` y espejo,
  `docs/compatibility.md` y espejo, `docs/index.md` y espejo, `README.md` y
  `README.en.md`, contrato del producto ES/EN; test
  `tests/deprecation-policy-docs.test.mjs`.
