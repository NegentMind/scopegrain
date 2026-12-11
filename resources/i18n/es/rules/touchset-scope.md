# Alcance TouchSet — Reglas

> **Ámbito:** la declaración por tarea de las rutas que una tarea puede
> tocar, y cómo VERIFY contrasta el diff real con esa declaración.
> **No aquí:** predecir el alcance en PLAN para formar oleadas paralelas
> (`references/parallel-scope-guard.md`), los estándares generales de
> evidencia (`evidence.md`), el registro de workflow (`workflow.md`).
> **Estado:** Active

## Declaración

### 1 — Toda tarea declara su TouchSet como globs de ruta

- **Debe:** registrar, en el registro de la tarea antes de ACT, el conjunto
  de globs que la tarea puede escribir (`touchset`: rutas relativas al repo
  con separadores `/`, que cubren creaciones, modificaciones, borrados y
  ambos lados de renombres). El alcance predicho en PLAN
  (`references/parallel-scope-guard`) es la fuente habitual de esta
  declaración; el TouchSet es el conjunto permitido normativo, la predicción
  no lo es.
- **No debe:** dejar el TouchSet implícito, declarar un comodín total
  (`**`, todo el repo) sin una justificación registrada ni ampliarlo
  retroactivamente para cubrir un diff ya escrito, salvo por la vía del
  waiver de la regla 4.
- **Por qué:** un alcance no declarado o comodín total no puede comprobarse;
  un alcance ampliado a posteriori no comprueba nada.

### 2 — Sin TouchSet no hay pase silencioso

- **Debe:** tratar un TouchSet ausente o malformado como una laguna de
  evidencia en VERIFY: reportarlo como hallazgo y valorar el veredicto de
  alcance como indeterminado — nunca como "en alcance".
- **No debe:** inferir el conjunto permitido desde el propio diff, desde el
  commit ni desde la declaración de una tarea vecina.
- **Por qué:** inferir permiso desde lo que se hizo vuelve tautológica la
  comprobación.

## Verificación

### 3 — VERIFY contrasta el diff con la base usando los globs declarados

- **Debe:** en VERIFY, tomar el diff contra la base registrada (la revisión
  base de la tarea; sin base registrada, el diff de trabajo, o el diff del
  último commit cuando el diff de trabajo está vacío — y decir cuál),
  incluidos los ficheros sin trackear que un `git diff` plain perdería, y
  probar cada ruta cambiada contra los globs declarados. Registrar como
  evidencia en el registro de verificación de la tarea: la referencia base,
  el comando exacto y su listado de rutas, los globs declarados verbatim, el
  resultado de match por ruta y cualquier hallazgo resultante.
- **No debe:** comprobar solo modificaciones trackeadas, solo adiciones ni
  solo las rutas que el implementador listó en un resumen.
- **Por qué:** el diff es el hecho observado; las listas de ficheros
  auto-reportadas son afirmaciones (`→ ver evidence.md`).

### 4 — Una violación es un hallazgo de VERIFY; nadie la auto-corrige

- **Debe:** registrar cada ruta fuera del TouchSet como hallazgo con
  evidencia (ruta, conjunto de globs que no hizo match, referencia al diff).
  El hallazgo se cierra con exactamente una disposición registrada:
  - **waive** — un waiver explícito y acotado registrado en el registro de la
    tarea (tarea, rutas exactas, motivo, autorizador) acepta esas rutas solo
    para esta tarea; un waiver no es precedente ni amplía el TouchSet de
    ninguna otra tarea;
  - **correct** — el implementador devuelve el cambio dentro de los globs
    declarados y VERIFY re-corre contra la nueva revisión con evidencia
    fresca;
  - **relaunch** — la tarea se re-despacha con un brief, alcance o TouchSet
    corregidos, preservando la evidencia de la violación que forzó el
    relanzamiento.
- **No debe:** auto-corregir una violación — VERIFY no revierte, borra ni
  reescribe rutas fuera de alcance, no expande los globs declarados para que
  hagan match ni hace waiver en nombre del implementador. Aceptar trabajo
  fuera de alcance en silencio es un waiver que nadie registró.
- **Por qué:** el valor de la comprobación es la decisión registrada sobre
  el trabajo fuera de alcance; un arreglo invisible destruye tanto la
  evidencia como la responsabilidad por el cambio de alcance.

## Límites

### 5 — Solo comprobación declarativa; sin nueva enforcement en runtime

- **Debe:** aplicar esta regla como comprobación declarativa de VERIFY sobre
  evidencia registrada.
- **No debe:** introducir enforcement en runtime en el core (bloqueo de
  escrituras, hooks o cambios de dispatch) apoyándose en esta regla.
- **Por qué:** el TouchSet rige el juicio de revisión; meter enforcement de
  contrabando en el core cambiaría el comportamiento del host para cada
  proyecto sin una decisión del propietario.
