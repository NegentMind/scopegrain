# Benchmark pareado por host — soporte mecánico (688)

Soporte mínimo del protocolo versionado
[`docs/pilots/paired-benchmark-protocol.md`](../../../docs/pilots/paired-benchmark-protocol.md):
dos tareas fijas (`m01-clamp-range`, simple, del corpus mini de la 432;
`p08-path-traversal`, alto riesgo, del corpus v1), dos brazos por host
(`baseline` / `harness`) y el vocabulario de medición ya existente
(`M01`–`M16`, executor simulado declarado, tokens reales
`null`/`unavailable` nunca fingidos).

- `report.template.json` — informe vacío honesto: `executionStatus:
  "not-executed"`, toda métrica `null`/`unavailable`. No es un resultado.
- `results.schema.json` — espejo declarativo de la forma del informe.
- `validate-report.mjs` — autoridad ejecutable: comprueba campos del
  protocolo y consistencia de posturas entre campos (un `unavailable`
  se queda `null`; `real` exige fuente `runner`/`provider`; ACU solo en
  Devin; `rework = attempts - 1`; `success` exige aceptación en verde y
  protegidos intactos). Para un informe `completed` exige además un
  `executorKind` declarado del enum cerrado (`runner-executor` /
  `host-session`); `null`, strings libres y `deterministic-simulated` lo
  invalidan. Eso es consistencia declarada, no prueba de procedencia
  (§7 del protocolo). No ejecuta hosts ni modelos.

```bash
node eval/benchmarks/paired/validate-report.mjs eval/benchmarks/paired/report.template.json
node --test tests/eval/paired-protocol.test.mjs
```

La ejecución real con modelo/host reales es la tarea externa 689; esta
tarea (688) entrega solo el protocolo listo para ejecutar, sin cifras.
