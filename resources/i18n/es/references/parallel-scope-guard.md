# Guarda de alcance paralelo

## Propósito

Decidir, **antes de la ejecución**, si las tareas pueden correr en la misma
oleada paralela. La guarda es predictiva: en PLAN cada tarea registra las
rutas que espera escribir, y el paralelismo solo se permite cuando esos
alcances de escritura predichos son demostrablemente disjuntos. No introduce
ningún agente nuevo ni ninguna vía de dispatch nueva — el lead/coordinador
sigue siendo dueño de la profundidad de dispatch (≤ 1), y esta referencia
solo restringe qué tareas ya listas pueden compartir una oleada.

La guarda es distinta de sus dos vecinas:

| Artefacto | Cuándo | Qué pregunta responde |
|---|---|---|
| Esta guarda (alcance predicho) | PLAN | "¿Qué rutas probablemente escribirá esta tarea?" |
| TouchSet declarado (`rules/touchset-scope`) | Registro de tarea, consumido en VERIFY | "¿Qué rutas tiene esta tarea *permitido* escribir?" |
| Diff real | VERIFY | "¿Qué rutas escribió esta tarea *en realidad*?" |

## El artefacto de alcance predicho

Para cada tarea que podría compartir una oleada, registra un artefacto de
alcance en el registro del plan/tarea (estilo: el `affect.md` de FlowDeck).
Derívalo inspeccionando el código real que la tarea va a cambiar — nunca solo
desde la prosa del backlog.

```yaml
predictedScope:
  task: <stable key / id / slug>
  writes:                # globs or exact paths, repo-relative, "/" separators
    - references/parallel-scope-guard.md
  reads: []              # context only; read overlap never blocks a wave
  tier: standard         # standard | tier-3 (see below)
  sharedSurfaces: []     # e.g. manifest, lockfile, generated index
  unknowns: []           # non-empty ⇒ not parallel-eligible (fail-closed)
  evidence:              # files/symbols inspected to justify `writes`
    - resources/core/commands/plan-work.md
```

Reglas para el artefacto:

- `writes` cubre objetivos de creación, modificación, borrado y renombre
  (ambos lados de un renombre). Las salidas generadas que la tarea va a
  regenerar cuentan como escrituras.
- Mantén los globs tan estrechos como la inspección permita sostener. Un glob
  comodín total (`**`, `src/**`) es un solape con todo y vuelve la tarea
  secuencial en la práctica — ese es el resultado honesto, no un defecto que
  esquivar estrechando en papel.
- Una ruta predicha por adivinación va en `unknowns`, no en `writes`.
- Re-predice cuando el alcance cambie. Un artefacto obsoleto no es evidencia;
  la decisión de oleada debe usar el artefacto vigente en el momento del
  dispatch.

## La regla de intersección

Para dos tareas candidatas A y B, compara sus alcances de escritura predichos:

- **Intersección vacía ⇒ elegible para paralelismo.** A y B pueden compartir
  una oleada (sujeto a dependencias, entradas asentadas y demás límites del
  coordinador).
- **Intersección no vacía ⇒ secuencial.** Ejecuta una, luego re-predice la
  otra contra el resultado, o mantenlas en oleadas separadas.

El solape se juzga de forma conservadora y fail-closed:

- Compara globs, no solo rutas literales: `resources/core/rules/*.md`
  y `resources/core/rules/evidence.md` se intersectan.
- Si la disjunción no puede *probarse* desde los dos artefactos (álgebra de
  globs poco clara, rutas desconocidas, artefacto ausente), trata el par como
  solapado. Lo secuencial es el default; el paralelismo debe ganarse con
  evidencia.
- Las superficies compartidas son solape por definición: un manifiesto,
  lockfile, índice generado, secuencia de migraciones o cualquier fichero que
  ambas tareas deban editar (aunque sea en líneas distintas) se intersecta.
  Editar regiones distintas del mismo fichero sigue siendo solape — no existe
  paralelismo por línea.
- Una tarea de integración en solitario que posea la superficie compartida
  (p. ej. registrar nuevos artefactos en el manifiesto) es el remedio: corre
  secuencialmente tras la oleada paralela, en lugar de que cada carril edite
  el fichero compartido concurretemente.

## Rutas Tier-3: siempre secuenciales, fail-closed

Una tarea cuyos writes predichos incluyen una ruta Tier-3 **nunca** es
elegible para paralelismo, aunque su intersección con la oleada sea vacía.
Tier-3 significa material de frontera de confianza y sus equivalentes, por
ejemplo rutas cuyos nombres o contenido inspeccionado conciernen a:

- autenticación, autorización, sesiones, permisos o ACLs;
- controles de seguridad, sanitización, sandboxing o comprobaciones de firma;
- criptografía, manejo de claves, firma o implementaciones de hashing;
- secretos, credenciales, tokens o material de configuración privada.

La clasificación es fail-closed en ambas direcciones:

- Si una ruta predicha *podría* hacer match con Tier-3 (nombre sensible,
  contenido poco claro, import de frontera de confianza), clasifícala Tier-3.
  Refutar Tier-3 requiere evidencia de inspección registrada en el artefacto.
- Una tarea Tier-3 corre sola, secuencialmente, con sus puertas habituales de
  revisión y del propietario intactas. La guarda nunca las debilita; solo
  retira la tarea de las oleadas.

## Patrón scaffold (Mission Control)

Cuando una feature naturalmente quiere paralelismo pero las tareas chocarían
en fronteras que aún no existen, crea primero las fronteras:

1. **Tarea scaffold (secuencial, en solitario).** Crea las fronteras de
   fichero: layout de directorios, ficheros stub/interfaz con las formas
   públicas exactas que cada carril rellenará y cualquier registro de
   superficie compartida que los carriles no deban tocar. Las escrituras del
   propio scaffold se registran como las de cualquier tarea; si toca rutas
   Tier-3, es Tier-3 en sí misma.
2. **Re-predice.** El alcance predicho de cada carril es ahora un conjunto
   disjunto de ficheros scaffolded. Verifica que las intersecciones están
   vacías contra los artefactos — no asumas que el scaffold consiguió la
   disjunción.
3. **Carriles paralelos.** Cada carril rellena solo sus propios ficheros
   scaffolded. Las nuevas necesidades compartidas descubiertas a mitad de
   carril *no* se improvisan en el fichero de un vecino; vuelven al lead como
   cambio de alcance.

**Anti-patrón — paralelismo forzado.** No fabriques disjunción para llenar
una oleada: dividir un fichero lógico en fragmentos por carril solo para
afirmar intersección vacía, correr carriles que ambos editan un fichero
compartido "en lugares distintos" o declarar alcances predichos estrechos que
la inspección no sostiene. Si los alcances predichos honestos se solapan, el
resultado correcto es una oleada secuencial o un paso de scaffold — nunca un
solape reetiquetado. La comprobación TouchSet en VERIFY
(`rules/touchset-scope`) es la red de respaldo: un carril que permaneció
paralelo escribiendo fuera de su alcance declarado es un hallazgo allí, no un
éxito aquí.

## Checklist del coordinador (antes de formar una oleada)

1. Toda tarea candidata tiene un artefacto de alcance predicho vigente.
   Artefacto ausente ⇒ secuencial.
2. Ninguna candidata es Tier-3 y ningún artefacto lista unknowns. Cualquiera
   de los dos ⇒ secuencial (fail-closed).
3. Las intersecciones de escritura por pares son demostrablemente vacías,
   incluidas superficies compartidas y salidas generadas.
4. Las dependencias y los requisitos de entradas asentadas siguen cumpliéndose
   — la intersección vacía es necesaria, nunca suficiente.

El fallo de cualquier ítem retira la tarea (o el par) de la oleada; no bloquea
el resto del plan.
