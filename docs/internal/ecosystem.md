# Stack global instalado (ecosistema de orquestación)

Este documento versiona, a nivel de componentes y versiones declaradas,
el stack **global de usuario** con el que se opera Scopegrain en la
instalación inventariada: host OpenCode, sus plugins, los servidores
MCP declarados en su configuración global y las piezas locales que lo
acompañan. Es la parte pública y reproducible de un conocimiento que
hasta aquí vivía solo en notas locales de investigación no versionadas
(informe de ecosistema, tareas de investigación 430 y 433, citado por
nombre porque ese material no forma parte del repositorio público).

El inventario usado es una foto fechada —**inventario medido al
2026-12-12**—, no una promesa de estado actual: las piezas flotantes
señaladas abajo pueden haber cambiado de versión resuelta desde esa
fecha. Este documento no contiene valores de configuración, secretos,
URL con credenciales ni rutas absolutas de usuario; todo lo
machine-local se describe por su forma (`~/.config/...`, rutas
generadas por máquina) y se regenera en cada máquina.

## 1. Alcance y límites

- **Qué cubre:** componentes globales, pins y flotantes declarados,
  capas de configuración que existen hoy, procedimiento resumido de
  sincronización global↔proyecto y rollback.
- **Qué no cubre:** el contenido de ninguna configuración real, los
  valores de proveedores ni de servidores MCP, el volcado del PATH, ni
  las salidas literales de los comandos de inventario. Todo eso queda
  fuera del repo por diseño (ver §7).
- **Reproducir desde cero:** este documento más una plantilla
  sanitizada (nunca el fichero global crudo) reproducen el stack
  pinneado; los secretos se inyectan desde el entorno o un gestor en
  el momento del bootstrap, jamás desde git. Una pieza local queda
  deliberadamente fuera de esa reproducción hasta fijar su procedencia
  (§2.4).
- Nada de esto lo instala Scopegrain: ningún comando del harness lee
  ni escribe la configuración global del host. La sincronización es un
  procedimiento manual del operador (§5), no un efecto de `init`,
  `update` ni de la activación de hosts (que es siempre proyecto-local;
  ver [proyecciones de hosts nativos](../native-hosts.md) y
  [ciclo de vida del producto](../lifecycle.md)).

## 2. Inventario fijado

Versiones declaradas en la instalación inventariada
(inventario medido al 2026-12-12). «Declarado» es lo que dice la
configuración o el paquete; la versión *resuelta* de una pieza
flotante es solo la de esa fecha.

### 2.1 Host y runtime

| Pieza | Declarado en el inventario |
| --- | --- |
| OpenCode (host) | v2.3.2, mantenido por decisión del owner; sin upgrade en esta instalación |
| `@opencode/cli` global | 2.3.2 (misma línea que el host) |
| `opencode-ai` global | 1.18.32, línea V1 latente en la misma máquina; no es el host en uso y comparte nombre de binario, riesgo ya registrado en el informe |
| Node / npm / bun | Node v26.8.1; npm 11.6.0; bun 1.3.14 (el repo exige Node >=22) |
| Scopegrain global | 0.2.0 como enlace al checkout local del repo, no como copia instalada |

El binario de bun real (no el shim de npm) y el directorio local de
binarios del usuario deben estar en el PATH de **usuario** persistido:
los procesos ya abiertos conservan el PATH con el que nacieron, así
que una terminal o un servicio en segundo plano abiertos antes de
persistir el cambio no lo ven hasta reiniciarse (divergencia D8, §4).

### 2.2 Plugins de OpenCode

Leídos por nombre, versión declarada y origen; sin valores.

| Plugin | Estado en el inventario |
| --- | --- |
| Ensemble | Pinneado: `@hueyexe/opencode-ensemble@0.21.5`. Incluye su panel local en loopback (puerto 4747 en esta instalación, configurable; el puerto cero lo desactiva) |
| Telemetría | `opencode-telemetry@0.3.4` instalado global por npm y activado por entrada machine-local a ese `node_modules` global (en la lista de plugins aparece como local); su base de datos es local a la máquina |
| Quota | **Flotante:** spec sin versión; resuelto 6.2.1 en el inventario. Una instalación fresca posterior resolvió otra versión: la flotación está demostrada, no es una hipótesis |
| Crit | Plugin local (directorio copiado bajo el `plugins/` global del usuario), sin versión declarada en config; binario aparte, v0.25.1, en el directorio local de binarios del usuario |
| Ecosystem loop | Plugin local (fichero único autodetectado), sin versión declarada |

Observación de la instalación: el configurador de plugins de la línea
V2 falla en Windows al invocar npm sin shell, por lo que la entrada de
telemetría quedó como ruta generada a la raíz npm global de esa
máquina. Esa ruta **no** es portable: cada máquina la genera según su
propio `$HOME`/raíz global (§5, paso 4).

### 2.3 Servidores MCP declarados

Solo nombre, tipo, estado habilitado y versión declarada en el
comando. No se reproducen URL, entornos, cabeceras ni secretos.

| Servidor MCP | Tipo / habilitado en el inventario | Versión declarada |
| --- | --- | --- |
| `playwright` | local / sí | `@latest` (**flota**; el paquete global instalado era `@playwright/mcp@0.0.76`, que no es lo que la config pide) |
| `chrome-devtools` | local / sí | `@latest` (**flota**) |
| `metasearch` | local / sí | Sin versión declarada |
| `websearch` | local / sí | Sin versión en el comando (paquete global del perímetro: `open-websearch@2.1.11`) |
| `argus` | local / sí | Sin versión declarada |
| `notion` | remoto / sí | No aplica en config local |
| `todoist` | remoto / sí | No aplica en config local |
| `github` | remoto / no | No aplica en config local |

Que un servidor declare `@latest` significa que su versión efectiva
es la que resuelva cada descarga: el inventario fija la *declaración*,
no la versión servida.

### 2.4 Piezas locales sin versión

Tres ficheros autodetectados bajo el `plugins/` global del usuario no
declaran versión en la configuración: el directorio de Crit, el
informe de subagentes (`subagent-reporter`) y el loop. De Crit y del
informe de subagentes se conoce su origen y su receta de uso (para el
informe: variables de entorno de activación y de destino, opt-in y
silencioso sin ellas, al lanzar el host en modo standalone). La
**procedencia y versión del loop local no están fijadas** en el
inventario: no aparece en la tabla de instalación inicial ni declara
origen en su cabecera. Hasta capturarla en una tarea propia, el
bootstrap de §5 no debe depender de ese fichero.

## 3. Qué es pinneado y qué flota

- **Pinneado (reproducible):** OpenCode y `@opencode/cli` en la línea
  2.3.2 por decisión; Ensemble en 0.21.5; telemetría en 0.3.4 como
  paquete global (su entrada en config es machine-local, ver §2.2).
- **Flotante (vigilar):** quota sin pin en el spec; los MCP
  `playwright` y `chrome-devtools` con `@latest`. Ninguna
  sincronización mueve un pin: moverlo sigue el proceso de revisión
  (§8) con matriz de compatibilidad y decisión del owner, en tarea
  separada.
- **Local sin versión:** Crit (binario 0.25.1 aparte), informe de
  subagentes y loop; se reproducen copiando desde su origen, no por
  versión declarada.

## 4. Capas de configuración (resumen)

Las capas que existen hoy y cómo se relacionan (detalle evidenciado
en la investigación 433, no reproducido aquí):

- **L0 · Runtime global del usuario:** paquetes/binarios globales y
  PATH de usuario persistido. Es donde viven los pins de §2.1.
- **L1 · Global de usuario del host:** la configuración global de
  OpenCode, su directorio de plugins autodetectado y su base de datos
  local. El fichero crudo **no es commiteable**: contiene, por nombre
  de clave, valores de proveedor y claves MCP capaces de llevar
  secretos, además de rutas de usuario. Solo puede subir al repo una
  plantilla sanitizada (§5).
- **L1b · Global de usuario de Scopegrain:** defaults opcionales de
  onboarding a nivel de usuario, declarados por el código del harness.
  En la máquina inventariada la capa no estaba instanciada.
- **L2 · Proyecto:** configuración del proyecto (hosts, locale,
  metodología, verificación, versioning). La prevalencia es del
  proyecto sobre los defaults de usuario.
- **L3 · Snapshot del catálogo:** copia generada desde el manifiesto
  canónico del repo. No declara versión propia: su frescura se prueba
  por hash y chequeo, no por igualdad numérica con el manifiesto.
- **L4 · Proyecciones:** copias generadas en el proyecto y en las
  raíces de host. Las versionadas viajan en git; las machine-local
  están gitignored por doctrina y se regeneran por máquina (ver
  [ciclo de vida](../lifecycle.md)).
- **L5 · Backup de ecosistema:** copia fechada de la configuración
  global previa a la instalación del stack, guardada fuera del repo.
  Es la línea base pre-instalación, **no** una foto del estado actual.

Divergencias registradas por la investigación 433, resumidas:

- **D1:** no existe mecanismo de sincronización en ninguna dirección
  entre la capa global y las de proyecto; todo sync presente es manual.
- **D2:** dentro de lo global conviven piezas pinneadas, flotantes
  (quota y los dos MCP `@latest`) y machine-locales por construcción
  (ruta de telemetría, plugins locales sin versión).
- **D3:** el backup L5 no reproduce el stack actual a secas: le falta
  exactamente el delta de la instalación inicial (Ensemble pinneado,
  telemetría, Crit, informe de subagentes, regla de permisos).
- **D4:** el snapshot L3 está sincronizado por hash, sin pin legible:
  la versión vive solo en el manifiesto canónico.
- **D5:** la discovery del proyecto quedó desactualizada en
  *sugerencias* no adoptadas (comandos detectados y no incorporados);
  no es divergencia de validez.
- **D6:** el diagnóstico del proyecto puede quedar en
  `needs-attention` sin fallos por deuda heredada del corpus de
  tareas; no pertenece a la capa global.
- **D7:** un fichero de referencias proyectado en disco carece de
  entrada en el catálogo; divergencia menor disco↔snapshot.
- **D8:** el PATH de usuario persistido puede diferir del heredado por
  el proceso actual (terminales y servicios abiertos antes del cambio).

## 5. Procedimiento de sincronización (resumen)

Prescrito por la investigación 433; aquí va solo el orden fijo y las
reglas permanentes. Ningún paso escribe por sí solo: cada escritura
sigue siendo un acto manual autorizado, paso a paso.

1. **Inventario en seco de ambas capas.** Proyecto: chequeo de
   catálogo, diagnóstico y reconciliación en seco, sin aplicar.
   Global: lectura sanitizada (nombres, tipos y versiones declaradas)
   y lista de plugins del host.
2. **Backup primero, en dos planos independientes:** el estado del
   proyecto con el mecanismo de backup del harness (con su drill de
   restore) y la capa global con copia fechada **fuera** del repo,
   incluyendo configuración, CLI y el directorio de plugins completo.
3. **Proyecto solo con comandos del harness:** la reconciliación solo
   reescribe generados divergidos; la configuración y los destinos de
   merge manual quedan siempre en conflicto. Los destinos de host
   nuevos nacen solo de una activación explícita por host.
4. **Global solo desde plantilla sanitizada + delta.** La plantilla
   versionable contiene únicamente: specs de plugins **con pin**,
   servidores MCP por nombre/tipo/habilitado/comando sin secretos, la
   forma de la regla de permisos y la lista de ficheros locales a
   copiar desde su origen. Nunca contiene valores de proveedor, ni
   claves MCP sensibles, ni URL con credenciales, ni base de datos de
   sesiones, ni rutas absolutas de usuario o del checkout. En la
   máquina destino se **genera** lo machine-local: ruta npm global de
   telemetría, copia de los plugins locales desde su origen, entradas
   del PATH de usuario y el patrón de la regla de worktree bajo ese
   `$HOME`. Los secretos se inyectan desde el entorno o un gestor en
   ese momento, jamás desde git.
5. **Verificación cruzada:** lista de plugins del host contra el
   inventario pinneado, versión del host en la línea decidida,
   diagnóstico y chequeo de catálogo sin fallos y reconciliación en
   seco sin conflictos. Reiniciar el servicio del host solo con
   decisión del owner: hereda el entorno de quien lo lanzó.
6. **Rollback en dos planos** (§6).

Reglas permanentes:

- **Del global al repo nunca baja** el fichero crudo: bajaría secretos
  y rutas de usuario. Al repo solo sube una plantilla sanitizada
  revisada.
- **Del repo al global nada sube** sin decisión: la activación de
  hosts es proyecto-local por diseño y un bootstrap global es un acto
  manual autorizado, no un efecto colateral de actualizar el proyecto.
- **Ningún pin se mueve en una sincronización:** sincronizar reproduce
  lo pinneado; mejorarlo es el proceso de §8.

## 6. Rollback

En dos planos, siempre desde el backup del paso 2 y nunca dentro del
repo:

- **Global:** restaurar los ficheros de configuración del host desde
  la copia fechada y reiniciar el servicio solo con decisión del
  owner. Para deshacer la instalación pieza a pieza: retirar los
  ficheros de plugin locales añadidos (directorio de Crit, informe de
  subagentes), desinstalar el paquete global de telemetría y quitar
  su entrada de la lista de plugins, y retirar la entrada de Ensemble
  de la lista de plugins (o desinstalar el plugin). El backup previo a
  la instalación reproduce la línea base, no el stack: el delta
  (§4, D3) es lo que hay que quitar o re-aplicar a mano.
- **Proyecto:** revertir las proyecciones versionadas con git y/o
  restaurar el bundle de backup en un directorio limpio (creación
  create-only). El estado operativo del proyecto no viaja en git: sin
  bundle, su rollback más allá de regenerar es el que da la propia
  actualización del snapshot.

## 7. Qué queda solo en la investigación local

Deliberadamente fuera de este documento y del repo: las salidas
literales de los inventarios (listas de plugins, conteos por capa y
tamaños de backup), el contenido y los valores de la configuración
global (proveedores, claves MCP sensibles, URL), el volcado completo
del PATH de usuario, las transcripciones de smoke (equipo efímero de
prueba, sesión trivial para telemetría, revisión de muestra con
Crit), la matriz de compatibilidad de actualización y cualquier ruta
absoluta de la máquina inventariada. Tampoco se versiona en esta
tarea la plantilla sanitizada como fichero: este documento fija su
contenido permitido (§5, paso 4); crearla es una derivada con su
propio contrato. El origen del loop local (§2.4) sigue pendiente de
captura en esa misma vía.

## 8. Cadencia de revisión

La revisión del stack es trimestral (primera corrida al 2026-12-12;
el día dentro del trimestre lo fija el owner). Cada corrida registra
diff de inventario contra la anterior y deja constancia aunque el
resultado sea «sin mover pins». Disparan una revisión fuera de
calendario: un aviso de seguridad en alguna pieza, una exigencia de
compatibilidad verificada (versión mínima declarada por una pieza que
se quiera adoptar), un fin de soporte anunciado upstream o cualquier
flotante que cambie de versión resuelta entre inventarios. Que exista
una versión más nueva, por sí solo, no mueve ningún pin. Ver también
[compatibilidad y fuentes oficiales](../compatibility.md) y
[seguridad y modelo de confianza](../security.md) para los límites que
este stack no supera: el host sigue siendo el ejecutor, Scopegrain no
ejecuta modelos ni agentes y las puertas nativas cubren la clase edición
y —donde está cableado— la de ejecución.
