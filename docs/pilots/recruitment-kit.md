# Kit de reclutamiento — piloto externo Scopegrain v1

Documento para candidatos. No es material comercial: Scopegrain aún no tiene
evidencia externa; el piloto comprueba si la hipótesis se sostiene o se refuta.

## Qué es Scopegrain en 5 líneas

1. Scopegrain es un harness de ingeniería para agentes de codificación.
2. No es un agente ni un sandbox: opera sobre el host y el modelo que ya uses.
3. Aporta CLI, servidor MCP y visor local para tareas, evidencia y continuidad.
4. Su estado de proyecto vive en `.scopegrain/`, con mutaciones explícitas.
5. Su valor práctico es una hipótesis abierta, no una promesa demostrada.

## Qué mide el piloto y por qué

El diseño completo está pre-registrado en
[`validation-criteria.md`](validation-criteria.md), fijado antes de observar
resultados. Hay dos estudios independientes:

- **E1 — benchmark pareado:** 30 escenarios, cada uno con y sin harness. La
  métrica primaria es `M14`, éxito verificado por el runner; no depende de la
  opinión del participante. Normalmente lo ejecuta el owner porque consume
  credenciales y gasto de agente.
- **E2 — piloto de campo:** personas externas resuelven dos tareas comparables,
  una con Scopegrain y otra sin él. Las métricas primarias son `M05`
  (intervenciones humanas) y `M02` (tiempo hasta el primer `CLOSE`), medidas con
  marcas de tiempo del observador.

Los umbrales de éxito están en §5.1 del protocolo. Las condiciones de refutación
están en §5.3: por ejemplo, ayuda del owner durante el quickstart (`M16=true`),
incidentes de seguridad o pérdida de datos atribuibles al flujo (`M12`),
reducción insuficiente de `M05` o crecimiento excesivo de `M02`. La refutación
es evidencia útil, no un fracaso del participante.

## Requisitos de participación

- Node.js **22 o posterior** (`node --version`).
- Un proyecto real y acotado, con autorización para usarlo en el piloto y trabajo
  suficiente para **≥ 2 semanas o ≥ 10 tareas**.
- Dos tareas comparables declaradas **antes** de empezar; misma persona, host y
  modelo en ambos brazos.
- Antes de `init`, acuerda cómo se aísla el brazo sin harness (copia o worktree);
  un `.scopegrain/` residual contaminaría el baseline.
- Disponibilidad para dos sesiones de medición y para registrar fricción en el
  proyecto durante el período acordado.
- Un observador que pueda contar `M05` sin intervenir. Consultar documentación no
  cuenta como intervención; corregir prompts, reejecutar comandos fallidos o
  editar artefactos del harness a mano sí cuenta.
- Consentimiento explícito antes de compartir cualquier métrica.

Nota de protocolo: el criterio de ≥ 2 semanas o ≥ 10 tareas acota el contexto de
adopción real. La comparación pre-registrada `H2` sigue limitada a las dos tareas
comparables; convertir ese criterio en regla de validez exigiría una enmienda en
§9 antes de ver datos.

## Compromiso de tiempo

| Actividad | Coste esperado |
|---|---|
| Preparación y declaración del par de tareas | ~15 min |
| Instalación y quickstart medidos (`M15`, `M16`) | variable; el objetivo a probar es < 10 min, no una garantía |
| Dos sesiones acotadas de trabajo | variable; se declara y se mide por tarea |
| Cierre, formulario y exportación opt-in | ~15 min |
| Registro longitudinal durante ≥ 2 semanas o ≥ 10 tareas | breves notas al final de cada sesión |

## Instalación y arranque

Si el owner te indica una versión npm publicada:

```powershell
node --version
npm --version
npm install -g scopegrain@<versión-indicada>
scopegrain --version
```

Si trabajas desde una copia fuente indicada por el owner:

```powershell
git clone <url-indicada-por-el-owner>
cd <directorio-del-clon>
node --version
npm --version
npm install
npm link
scopegrain --version
```

Sin `npm link`, invoca `node ./bin/scopegrain.mjs` en lugar de `scopegrain`.
Después, desde la raíz del proyecto piloto:

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
scopegrain view --project .
```

`view` sirve el visor local hasta que pulses `Ctrl+C`. `--install-hooks` es el
consentimiento explícito para instalar solo artefactos hook-gate; no instala MCP,
skills ni configuración global del host. Para `M15` el protocolo mide solo
`init`+`doctor`+`view`; la primera tarea del [quickstart](../quickstart.md) es
evidencia operativa adicional y no debe mezclarse con esa duración sin enmienda.

## Aislamiento operativo del brazo baseline

El aislamiento soportado es trabajar con **dos raíces de proyecto separadas**;
todos los comandos de Scopegrain aceptan `--project PATH`, por lo que no hace
falta compartir `.scopegrain/` ni cambiar la configuración global.

1. Antes de la primera sesión crea dos copias o worktrees independientes del
   mismo punto de partida, por ejemplo `pilot-baseline/` y `pilot-harness/`.
   Deben estar fuera de cualquier directorio padre ya inicializado con
   Scopegrain: la detección por defecto sube ancestros y un `.scopegrain/`
   del padre contaminaría el baseline.
2. Si el punto de partida ya contiene `.scopegrain/config.json`, no sirve como
   baseline del piloto: usa una copia previa a la adopción o declara el diseño
   no válido antes de medir. No borres estado existente para "fabricar" un
   baseline.
3. Inicializa **solo** `pilot-harness/`:

   ```powershell
   scopegrain init --project .\pilot-harness --defaults --install-hooks --apply
   scopegrain doctor --project .\pilot-harness
   ```

4. Verifica la separación antes de trabajar:

   ```powershell
   Test-Path .\pilot-harness\.scopegrain\config.json   # debe ser True
   Test-Path .\pilot-baseline\.scopegrain\config.json  # debe ser False
   ```

5. Durante el brazo con harness ejecuta los comandos con
   `--project .\pilot-harness` o desde esa raíz. Durante el baseline no uses
   comandos de Scopegrain contra esa copia; ni siquiera una lectura accidental
   debe convertirse en adopción.
6. Al cerrar, exporta telemetría solo del brazo con harness:

   ```powershell
   scopegrain journal export-telemetry --project .\pilot-harness
   ```

Si cualquiera de estas comprobaciones falla, detén la sesión y declara el par
como contaminado según `validation-criteria.md` §6; no lo repares después de
ver resultados.

## Qué datos se recogen si aceptas el opt-in

- Identidad mínima seudonimizada, host, modelo, orden del diseño cruzado y las
  dos tareas declaradas como comparables.
- Por tarea: `M01`–`M05`, `M10`–`M12` (estado, tiempos, transiciones, reworks,
  intervenciones, duración, fallos de `doctor` e incidentes).
- Consumo `M06`–`M09` solo con postura `real / estimated / unavailable`; nunca se
  convierte ACU en tokens ni al revés.
- Puesta en marcha `M15`–`M16`.
- `M13`–`M14` solo si se ejecuta el benchmark E1 con el runner pre-registrado.
- Notas de fricción y citas revisadas, sin datos sensibles; ver
  [`participant-log-template.md`](participant-log-template.md).

## Qué NO se recoge

No debes enviar código, contenido de archivos, prompts, secretos, credenciales,
títulos de tareas, contratos, rutas ni nombres de clientes. Tampoco se acepta un
volcado bruto de `.scopegrain/` ni un bundle de backup. El piloto no tiene un
canal de subida automática: la exportación es local, explícita y revisable con
`scopegrain journal export-telemetry`; sigue
[`telemetry-export.md`](telemetry-export.md).

Precisión importante: `.scopegrain/` sí puede contener localmente títulos, rutas
o texto operativo que tú o el agente registréis, porque el producto los necesita
para trabajar. La regla de privacidad se aplica a lo que compartes: los artefactos
de Scopegrain permanecen locales salvo exportación o integración explícita.
Puedes inspeccionar cada archivo bajo `.scopegrain/` antes de decidir.

## Términos de privacidad propuestos

- Usa un seudónimo (`p-____`); no incluyas datos personales ni comerciales. La
  seudonimización reduce la identificación directa, pero no garantiza anonimato.
- No actives `vantadb sync`, `vantadb sync-memory` ni `vantadb sync-persona`
  durante el piloto salvo acuerdo escrito separado: son integraciones opt-in y
  no forman parte de la telemetría del piloto.
- El host del agente (Devin, Claude, Codex, etc.) tiene sus propios términos y
  puede procesar prompts/código fuera del control de Scopegrain; el piloto no
  recoge esos contenidos, pero tampoco puede limitar lo que el proveedor del host
  procese.
- El owner usará lo recibido solo para el análisis pre-registrado, sin atribución
  pública. Antes de la agregación final puedes retirar tus datos identificables;
  los agregados ya publicados no podrán desagregarse, pero no deberían permitir
  tu identificación.

## Para aceptar

Responde al owner con tu seudónimo, tipo de proyecto (sin nombre comercial),
host y modelo previstos, ventana de participación y cualquier restricción de
privacidad. No envíes datos todavía: primero se declara el diseño, después se
mide y solo al final se exporta lo que apruebes.
