# Politica de deprecacion y congelacion de superficie (pre-1.0)

Decision del owner (2026-12-31, tarea `53259281`): antes de 1.0 la
superficie publicada entra en **congelacion de funciones** y las retiradas
siguen una politica de deprecacion con ventana y evidencia. Esta pagina es
el resumen operativo corto; la decision queda registrada en
[ADR 0014](adr/0014-deprecation-policy-and-feature-freeze.md) y el detalle
de compatibilidad por superficie vive en el
[contrato del producto](internal/product-contract.md#politica-publica-de-compatibilidad-y-deprecacion).
En caso de conflicto sobre promesas de compatibilidad manda el contrato del
producto; esta pagina fija la congelacion, la ventana aprobada y los
criterios de salida a 1.0.

## Alcance de la congelacion

La congelacion es de **superficie**, no de mantenimiento: se permiten
correcciones, seguridad, documentacion, tests, refactors sin cambio de
comportamiento y retiradas que sigan esta politica. No se anaden funciones
nuevas a la superficie publicada sin decision explicita del owner
registrada en una tarea o ADR antes de implementar. La congelacion aplica a
todas las superficies publicas, con el alcance siguiente:

- **CLI:** no se anaden verbos ni familias nuevas; los verbos documentados
  en la referencia CLI conservan forma de invocacion, claves JSON de salida
  y contrato de exit code. Los verbos no documentados son experimentales.
- **MCP:** no se anaden tools nuevas ni perfiles nuevos. Las tools
  `scopegrain_*` registradas conservan nombre y clase; retirar, renombrar o
  reclasificar una tool sigue el procedimiento de deprecacion.
- **API local:** no se anaden rutas nuevas salvo las necesarias para
  sostener una funcion ya existente o una correccion; la API local y el
  visor no se declaran estables en el contrato del producto y sus cambios
  incompatibles se anuncian en `CHANGELOG.md`.
- **Visor:** se mantienen las 18 vistas por defecto y no se anaden vistas
  nuevas; las correcciones de datos, accesibilidad, idioma y tema siguen
  permitidas. La vista GitHub/Repo (19.ª) es experimental y opt-in, no
  cuenta para la navegacion por defecto y no amplia el producto prometido.
- **Recursos y catalogo:** no se anaden tipos de recurso, packs, presets ni
  plantillas nuevos; la replicacion de contenido ECC permanece pausada. Los
  `id` publicados en los tiers `core` y `advanced` no se retiran ni
  renombran sin el procedimiento; el tier `experimental` puede cambiar sin
  el. Toda modificacion bajo `resources/` mantiene su bump de catalogo
  independiente del paquete.

## Excepciones

Solo se admite trabajo fuera de la congelacion cuando es una de estas
excepciones, con el mismo ciclo de tarea, verificacion y revision:

- correccion de defectos y regresiones;
- seguridad, integridad del journal y contencion de rutas;
- correccion de contradicciones, enlaces o claims documentales;
- tests y endurecimiento de verificacion sin ampliar la superficie;
- compatibilidad de plataforma o de runtime ya declarada;
- actualizacion de dependencias por seguridad o mantenimiento;
- ejecucion de una deprecacion o retirada prevista por esta politica.

Una excepcion no autoriza a colar una funcion nueva ni a tocar otra
superficie; el owner puede ampliar o rechazar el alcance en la tarea.

## Procedimiento de deprecacion

### Anuncio

La primera release que depreca anota el cambio en la seccion *Deprecated* de
`CHANGELOG.md` y marca la superficie como deprecada en su documento hogar
(`cli-reference.md`, `capability-map.md` o el contrato del producto), nombra
el sustituto, la migracion y la version prevista de retirada.

### Ventana, alias y compatibilidad

La ventana aprobada por el owner es de **al menos una release minor** entre
el anuncio y la retirada para la superficie estable: anunciada en una minor,
no se retira antes de la minor siguiente. La superficie obsoleta sigue
funcionando durante la ventana, con un alias o camino compatible explicito
cuando aplique; si la salida es JSON, puede declarar `deprecation` con el
nombre canonico del sustituto (precedente: `report save` y
`artifact add report`, alias deprecados de `outcome create`, ADR 0010). El
aviso viaja por el canal de diagnostico de la superficie sin convertir un
exito en fallo.

Para superficies experimentales basta el anuncio en la misma release y no
hay ventana minima. Las retiradas urgentes por seguridad o integridad pueden
saltarse la ventana con anuncio simultaneo. No hay todavia ventana de
soporte declarada para releases anteriores del paquete (parches retroactivos
o LTS); fijarla queda pendiente de una decision del owner.

### Migracion y version de retirada

El anuncio incluye los pasos concretos para pasar al sustituto (comando,
flag o ajuste de configuracion) y la version de retirada prevista. Un alias
no recibe funciones nuevas; su retirada no puede llegar antes de la version
anunciada ni en un parche silencioso.

### Retirada y evidencia

La release que retira anota el cambio en la seccion *Removed* de
`CHANGELOG.md` con el bump que exige el versionado; si afecta a lectura de
registros, se trata ademas como cambio de formato de su `schemaVersion`. La
tarea de retirada deja evidencia: anuncio enlazado, ventana cumplida, tests
que fijaban el alias o comportamiento retirado actualizados, docs hogar y
`capability-map` regenerados, y resultados de verificacion registrados.

## Superficies experimentales y opcionales

Estas superficies existen o estan declaradas, pero no forman parte de la
promesa estable ni obtienen ventana de deprecacion por defecto:

- **Hosts:** OpenCode V2 es el unico host soportado; `generic` es un
  adaptador minimo opcional experimental; los otros 15 hosts conocidos son
  legado experimental sin soporte ni mantenimiento prometido (ADR 0013).
- **Visor:** la vista GitHub/Repo (19.ª) es experimental y solo se habilita
  con `experimental.viewer.repo: true`; la API local y el visor quedan
  fuera de la promesa de estabilidad del contrato.
- **ECC:** replicacion y resincronizacion pausadas; los recursos importados
  ya presentes en `advanced` se conservan, pero no se amplia su contenido
  durante la congelacion.
- **VantaDB:** integracion opcional y congelada hasta que ese proyecto
  madure; sus verbos y tools opt-in no se amplian ni se prometen como
  nucleo estable.
- **OpenCode Console:** plan o modulo aparcado/experimental sin promesa de
  producto; no entra en 1.0 mientras no haya adopcion medida y decision del
  owner.
- **Otros restos experimentales:** tier `experimental` del catalogo,
  perfiles MCP no-core sin uso real, funciones empresariales del journal
  (export SIEM, retencion legal), stores owned sin superficie CLI/MCP y el
  adaptador Crit (ADR 0009).

## Criterios de salida a 1.0

1.0 no tiene fecha decidida; la decide el owner cuando se cumplan, como
minimo, estas puertas verificables:

- **Superficie congelada y documentada:** todo verbo, tool e `id` estable
  esta documentado y la comprobacion de drift documental (`docs-cli-drift`)
  queda verde; no hay funciones nuevas abiertas para la superficie estable.
- **Deprecaciones en regla:** toda superficie deprecada tiene anuncio,
  ventana cumplida o retirada justificada, sustituto declarado y evidencia
  en `CHANGELOG.md` y en la tarea correspondiente; no hay cambios
  incompatibles fuera del procedimiento.
- **Evidencia ejecutada:** suite completa en verde, typecheck y lint sin
  fallos, `doctor` sin fallos, `scripts/generate-docs.mjs --check` y
  `scripts/check-doc-claims.mjs` en verde, e instalacion npm verificada en
  un entorno limpio (tarea abierta del backlog; no se da por hecha).
- **Host soportado acotado:** OpenCode V2 tiene piloto en sesion real con
  version de host registrada; cualquier claim de plataforma se limita a la
  evidencia registrada (hoy Windows) o se amplia con un piloto nuevo.
- **Alcance y verdad documental:** matriz 1 + opcional reflejada en docs,
  config y doctor; tareas del backlog que contradicen el foco dispuestas;
  sin contradicciones conocidas en docs publicas.
- **Versionado y release:** version de paquete, catalogo y `schemaVersion`
  coherentes con la politica de versionado y el runbook de release; el
  release candidates respeta estas puertas.

## Aplicacion a hosts

| Host o tier | Congelacion | Ventana de deprecacion | Soporte |
| --- | --- | --- | --- |
| OpenCode V2 (`supported`) | Sin nuevas proyecciones ni funciones fuera de correcciones | Si: superficie estable con al menos una release minor | Unico host soportado; evidencia acotada a Windows hasta piloto off-Windows |
| `generic` (`experimental`, opcional) | Sin ampliacion; solo correcciones | No: puede cambiar o retirarse en la misma release con anuncio | Adaptador minimo no certificado |
| 15 hosts legacy (`experimental`) | Sin pilotos, adaptadores ni mantenimiento nuevos | No: sin compromiso de compatibilidad | Proyecciones conservadas por compatibilidad; sin soporte prometido |

Ver [proyecciones de hosts nativos](native-hosts.md) y
[compatibilidad](compatibility.md) para formatos y limites por anfitrion.
