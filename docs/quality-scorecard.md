# Scorecard de calidad y linea base reproducible

> Medido 2026-12-31 sobre este worktree (Windows, Node v26.8.1) con
> `scripts/quality-scorecard.mjs`, `scripts/context-cost.mjs` y
> `scripts/strong-checks.mjs`. La copia cruda esta en
> `docs/quality-scorecard.baseline.json`; este documento no inventa cifras y
> separa lo medido de lo no medido.

## Linea base reproducible

El informe crudo se regenera con:

```text
node scripts/quality-scorecard.mjs --project . --with-doctor --with-task-list --out docs/quality-scorecard.baseline.json
node scripts/context-cost.mjs --project . --no-index
node scripts/strong-checks.mjs
```

| Metrica | Valor medido | Base |
| --- | --- | --- |
| Paquete de contexto por defecto | 39 728 bytes / 9 932 estTok / 1 468 ms / 3 avisos | `assembleContextPacket` en proceso, `noVantadb: true` |
| Indice de catalogo minimo / core | 1 421 / 13 743 estTok | techo por defecto 16 000, ambos dentro |
| Indice de catalogo full | 62 969 estTok sin recortar; 15 856 recortado | supera el techo por defecto y emite aviso |
| Help CLI | 64 908 bytes / 16 227 estTok / 211 ms | `scopegrain --help` |
| Listado de tareas | 6 318 509 bytes / 1 199 ms | `scopegrain task list --project .` |
| Doctor | 13 577 ms; 61 checks; resumen 51 ok / 10 warnings / 4 failures; 14 warnings; 0 failures listados | `scopegrain doctor --project .` |
| Outbox pendiente | 137 proyecciones; indice mas antiguo 2026-12-04T20:07:40.721Z | `.scopegrain/state/journal/outbox` |
| Archivos de test | 390 de nivel superior + 5 en `tests/eval`; 4 fixtures | conteo de `tests/` |
| Modulos de `src/` | 229 | conteo de `src/**/*.mjs` |
| Cobertura | no medida en esta corrida | requiere `npm run test:coverage:gate` |
| Revision y defect escape | 702 tareas aceptadas, 0 `ACCEPT -> ACT` (tasa 0) | proxy de retrabajo post-aceptacion |
| Brazos de revision | 19 `fresh-registered`, 621 `fresh-declared`, 62 `waived` | `defectEscapeReport` sobre las tareas |
| Aprobaciones | 52 totales; 51 aprobadas, 1 rechazada; 52 respuestas, 0 re-respuestas | libro `decisions/approvals` |
| Latencia de aprobaciones | primera respuesta p50 8 492 ms, p95 59 099 355 ms, max 71 884 921 ms; pendientes 0 | `approvalTelemetry` agregado |
| Checks fuertes | 7/7 mutantes asesinados, 0 falsos pases, 0.256 s | `scripts/strong-checks.mjs` (13 JSON de politica, 143 modulos core escaneados, 80 casos de fuzz, 60 diferenciales) |

Notas de honestidad:

- `estimatedTokens` es `utf8-bytes/4`, nunca el tokenizador del anfitrion.
- La cobertura de `src/**` no se ejecuto aqui porque la suite completa de
  cobertura ronda decenas de minutos; el script la deja como no medida y el
  comando exacto queda arriba.
- El arbol de trabajo se midio mientras otros cambios estaban en curso; dos
  corridas consecutivas del paquete difirieron en bytes por ese estado. El
  JSON crudo es el artefacto de referencia de esta fecha.
- El defect escape es `ACCEPT -> ACT` sobre el registro; no hay etiquetas
  semanticas de defecto en Scopegrain y por tanto no es un conteo de defectos.
- La compresion opt-in de colas de worklog se valida en codigo y en un A/B
  determinista de fixture (menos `estTok`, ultima entrada conservada); no se
  ejecuto un A/B con modelo real, asi que la mejora de calidad percibida por
  un modelo queda pendiente.
- `scripts/context-cost.mjs` acepta una linea base JSON para comparar
  antes/despues; la comparacion de esta fecha es contra el propio JSON crudo.

## Brecha frente a objetivos

| Objetivo | Medido | Estado |
| --- | --- | --- |
| `doctor` < 5 000 ms | 13 577 ms | brecha; tarea c358c131 y familia de rendimiento |
| `context` < 1 000 ms | 1 468 ms | brecha; tarea c358c131 |
| `task list` < 100 KB | 6 318 509 B | brecha; tarea 97e0e148 |
| Help acotado por presupuesto | 16 227 estTok | brecha; tareas 4f9bdead y e6fd1d54 |
| Outbox pendiente 0 o retiro aprobado | 137 | brecha; tarea 85e6d370 y comando `vantadb sync` o `journal compact --retire-pending` |
| Cobertura `src/**` con suelos | no medida | brecha de evidencia; tarea 3588f1df |
| Revision independiente real | brazos v1/v2 declarados; 0 escapes observados | protocolo y fixture listos; faltan corridas reales (58ecf626) |

## Scorecard y tareas concretas

Las notas cualitativas de la revision profunda del 2026-12-29 siguen siendo la
referencia: Core 7/10, Seguridad 7.5/10, OpenCode 6/10, Verificacion 6.5/10,
Rendimiento 5/10, CLI/MCP 5.5/10, Viewer 6/10, Docs 6/10, Producto 4.5/10.
Esta ola no re-puntua dimensiones: aporta medicion reproducible y los
mecanismos que faltan para poder subirlas con evidencia.

Tareas concretas de cierre de brecha ya registradas:

- Rendimiento de `doctor`/`context`: c358c131.
- Payload de `task list` y filtros: 97e0e148.
- Help breve por defecto: 4f9bdead y e6fd1d54.
- Deuda operativa de doctor/context (outbox, indice, docs derivados):
  85e6d370.
- Cobertura completa con suelos: 3588f1df.
- Revision independiente real y defect escape: 58ecf626.
- Contexto/memoria y compresion opt-in: 9e465b01.
- Checkpoints de aprobacion y telemetria: c926ff54.
- Reloj y entrega tardia en recursos: b61257a5.
- Evidencia de OpenCode fuera de Windows: cdeb8fec; smoke vivo de OpenCode:
  762721ec.

## Limites

- El reporte es una medicion local de una maquina y un worktree; no es un
  benchmark de CI ni una promesa de rendimiento en otra maquina.
- Los scripts no descargan, instalan ni escriben estado del proyecto; solo
  leen archivos y, con `--out`, escriben el JSON indicado.
- Ninguna metrica sustituye la revision humana ni prueba identidad
  autenticada; las fronteras de confianza siguen las de methodology y
  security.
- `scripts/strong-checks.mjs` es seguro para local o CI (sin red ni
  escrituras); cuesta ~0.25 s por corrida y cubre dos modulos puros, no el
  codigo completo. Puede ejecutarse como paso informativo o gate propio.
