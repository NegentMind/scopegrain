# Piloto externo v1

Estado: **paquete listo; ejecución bloqueada por humanos externos**.

Este directorio no contiene resultados de piloto. Contiene el material
para que 1–3 usuarios reales completen un proyecto acotado y para
registrar métricas de campo opt-in sin fingir datos.

## Los 3 pasos del piloto

1. **Preparar (15 min, owner + participante)**
   - El participante instala Scopegrain desde el clon.
   - Ejecuta el [quickstart](../quickstart.md): `init --defaults
     --install-hooks --apply`, `doctor`, `view`.
   - Acuerda un proyecto acotado (una tarea pequeña, no un producto
     completo) y el criterio de éxito verificable.

2. **Trabajar (una sesión acotada)**
   - El participante crea la primera tarea con contrato y scope.
   - Recorre `PLAN -> ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT ->
     CLOSE` con evidencia real.
   - Registra bloqueos, intervenciones humanas y cualquier resultado
     inesperado.

3. **Cerrar y medir (15 min)**
   - Exporta el outcome de la tarea y el `doctor` final.
   - Rellena el [formulario de telemetría opt-in](telemetry-form.md).
   - Aplica los [criterios de validación o refutación](validation-criteria.md).
   - Archiva el informe en este directorio solo si hay datos reales; si
     no, deja el estado bloqueado.

## Reglas del piloto

- Opt-in explícito: nada se envía ni se comparte sin que el participante
  marque la casilla y firme la referencia.
- Nada de contenido sensible: no se recogen títulos, contratos, rutas,
  prompts, código ni credenciales. Solo métricas agregadas.
- Un piloto no es una demo: si el participante no puede completar la
  tarea, se registra como refutación, no se “arregla” el resultado.
- El owner no ejecuta el piloto por el participante. Este paquete no
  sustituye la decisión humana de participar.

## Evidencia esperada

- `quickstart` medido y repetible.
- Una tarea real cerrada con evidencia verificable.
- Formulario opt-in completo o motivo de no participación.
- Informe final con decisión: validado, refutado o inconcluso.
