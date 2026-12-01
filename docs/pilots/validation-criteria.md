# Criterios de validación y refutación (piloto v1)

La decisión se toma con datos reales de 1–3 participantes. Sin datos, el
resultado es **inconcluso**, no validado.

## Hipótesis

1. Un usuario nuevo completa el quickstart y su primera tarea en
   `CLOSE` con evidencia en **menos de 10 minutos** de trabajo activo,
   sin ayuda del owner.
2. El flujo `init --install-hooks` no requiere configuración manual de
   hooks y no instala MCP/skills no consentidos.
3. Las métricas de outcome (`transiciones`, `reworks`, `intervenciones`,
   `tokens` con postura) son suficientes para explicar el resultado sin
   leer contenido sensible.

## Validación

El piloto se considera **validado** si, con al menos 2 participantes
válidos:

- ambos completan una tarea en `CLOSE` con evidencia verificable;
- al menos uno lo hace en menos de 10 minutos de trabajo activo;
- `doctor` termina con 0 failures;
- no hay incidentes de seguridad ni pérdida de datos;
- la telemetría opt-in está completa en al menos el 80% de los campos
  aplicables (los `unavailable` declarados cuentan como completos).

## Refutación

Se considera **refutado** si ocurre cualquiera de estos:

- 2 o más participantes no logran cerrar la primera tarea;
- un participante sufre pérdida de datos o un incidente de seguridad
  atribuible al flujo;
- el quickstart exige ayuda manual del owner para completarse;
- las métricas no permiten distinguir éxito de fracaso sin contenido
  sensible.

## Inconcluso

Si no hay 2 participantes válidos, o faltan datos en más del 20% de los
campos aplicables, el resultado es **inconcluso**. No se extrapola.

## Registro de la decisión

| Campo | Valor |
|---|---|
| Participantes válidos | `__` |
| Tareas cerradas con evidencia | `__` |
| Mejor tiempo hasta CLOSE (min) | `__` |
| `doctor` failures | `__` |
| Incidentes de seguridad | `__` |
| Decisión | `validado / refutado / inconcluso` |
| Evidencia | `________________` |

Firma del owner: `________________` · Fecha: `________________`
