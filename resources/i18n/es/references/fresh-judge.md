# Juez fresco — primitiva compartida

El núcleo común de todo mecanismo de juicio en contexto fresco de
Scopegrain (revisión independiente, verificación independiente, consejos
y protocolos de comparación ciega). Cada mecanismo instancia esta
primitiva; ninguno la redefine. Enunciar el núcleo una sola vez evita
que las copias deriven en lo que significan "fresco", "evidencia" y
"veredicto".

## Los cuatro elementos

1. **Sesión fresca.** El contexto del juez no implementó, no redactó ni
   participó en el trabajo juzgado. La frescura se declara con las
   referencias reales de contexto del autor y del juez — reetiquetar un
   rol dentro del contexto del autor no es frescura, y una valoración en
   contexto compartido se declara degradada, nunca se presenta como
   independiente.
2. **Evidencia acotada.** El juez recibe un paquete acotado: el artefacto
   (diff, plan, registro de tarea), el contrato verificable declarado y
   la evidencia de verificación que cita el autor. La narrativa del
   autor es una afirmación, no una prueba; el paquete se verifica por
   muestreo contra el propio artefacto, no se re-deriva por completo.
3. **Veredicto tipado por comprobación.** El veredicto se reporta por
   comprobación del contrato — pass, fail o not-exercised, con evidencia
   (ruta, línea, comando) — más hallazgos con severidad y un mecanismo
   de fallo concreto. No existe un estado "aprobado con dudas": una duda
   sin resolver es un hallazgo o una laguna de verificación explícita.
4. **Decisión determinista externa.** El juez propone; la política del
   harness dispone. El veredicto es una entrada de puerta registrada por
   el workflow — la decisión de iterar, aceptar, mergear o escalar la
   toma fuera del contexto del juez la política declarada (orquestador,
   lead o waiver del propietario), nunca el propio juez. Un waiver es
   una decisión explícita del propietario con sus propios campos, no
   una salida del juez.

## Límites

- Un veredicto del juez es una atestación de la evidencia vista, no una
  identidad autenticada, no una prueba de que todas las acciones del
  host fueron observadas y no una garantía de sandbox ni de aislamiento.
- La frescura del contexto no crea autoridad: el juez no puede aprobar
  su propia participación, implementar arreglos ni autorizar merge,
  push o publicación apoyándose en un veredicto.
- La evidencia acotada acota la afirmación: las superficies que el
  paquete no cubrió se listan como no ejercidas, nunca se dan por
  cubiertas implícitamente.

## Instanciaciones

- `independent-review` — el protocolo de segunda opinión sobre planes,
  ficheros de tarea, changesets y PRs.
- Consejo — la instanciación multi-asiento en `independent-review`.
- Futuros protocolos en contexto fresco (verificador independiente,
  comparación ciega) referencian estos cuatro elementos como núcleo
  compartido y añaden encima solo sus secciones específicas del
  mecanismo.
