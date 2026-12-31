# Operar agentes con seguridad - guía adaptada de la guía de seguridad de ECC

Fuente: `the-security-guide.md` de ECC en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), tarea 581 de la
cadena `ecc-integration`. Adaptado para Scopegrain: se conservan el
razonamiento de amenaza y los controles operativos; las superficies de
producto de ECC, su JSON de permisos y todo fragmento ejecutable no se
reproducen. Esto es documentación, no un programa, y no es un diseño de
sandbox: describe prácticas alrededor de un harness cuyos propios límites se
declaran en `docs/security`.

## El cambio: la herramienta en la que confías es la que se ataca

El prompt injection dejó de ser un jailbreak gracioso en el momento en que los
agentes obtuvieron herramientas. En un sistema agéntico, el texto inyectado
puede convertirse en ejecución de shell, exposición de secretos, abuso de
workflows o movimiento lateral silencioso. El encuadre de la guía de seguridad
es correcto y vale conservarlo: la pregunta no es si existe el prompt
injection, sino si el runtime asume que el modelo acabará leyendo algo hostil
mientras sostiene algo valioso.

Scopegrain añade su propia frontera honesta: el texto de instrucciones y las
puertas moldean el comportamiento, pero no son un sandbox (`rules/safety`
regla 7). El núcleo no intercepta herramientas nativas; la puerta nativa
instalada cubre herramientas de clase edición y ejecución donde una
superficie de host está cableada (`gateCoverage: full` en
`policy/operation-limits.json`, ADR 0008), las lecturas quedan fuera por
diseño y red, MCP y las llamadas de UI del host son del host. La seguridad
vive, por tanto, en las aprobaciones y en el entorno alrededor del agente,
no en la promesa de que el modelo no pueda portarse
mal.

## Superficies de ataque

Cualquier punto de entrada es una superficie, y cada servicio conectado la
ensancha. La guía enumera, y la lista se transfiere sin cambios:

- pasarelas de chat y puentes de mensajería que el agente puede leer;
- adjuntos de correo, PDFs, capturas de pantalla, documentos escaneados - todo lo que se
  hace OCR o se parsea se convierte en instrucciones al entrar en contexto;
- cuerpos de pull request, comentarios ocultos en diffs, texto de issues y
  documentos enlazados;
- servidores MCP: vulnerables por accidente, maliciosos por diseño, o
  simplemente sobre-confianza del cliente - envenenamiento de herramientas,
  inyección vía payloads contextuales, inyección de comandos, servidores
  sombra, exposición de secretos (OWASP ya mantiene un Top 10 de MCP);
- skills, reglas y hooks como artefactos de supply chain - el estudio de Snyk
  escaneó miles de skills públicas y encontró inyección en una parte
  importante;
- la memoria: un payload no necesita ganar en un solo golpe si puede quedar
  recordado y reensamblarse después.

## La tríada letal

El encuadre de Simon Willison, conservado: datos privados, contenido no
confiable y comunicación externa. Cuando las tres se juntan en un runtime,
el prompt injection se convierte en exfiltración. La pregunta de diseño es qué
pata eliminas o puertas - en Scopegrain, la red es política con aprobación
(`network: ask`), los servidores solo escuchan en loopback, y los efectos
externos exigen consentimiento explícito, así que la tercera pata es la que
controla un humano.

## Evidencia, en el snapshot de la fuente

Estas son cifras citadas por ECC, no mediciones de Scopegrain; envejecen, y la
dirección importa más que el número exacto.

| Afirmación en la guía | Cifra |
|---|---|
| Ejecución previa a la confianza y redirección de API key en Claude Code | CVE-2025-59536 (CVSS 8.7) y CVE-2026-21852 |
| Envenenamiento orientado a memoria documentado | 31 empresas en 14 industrias |
| Skills públicas escaneadas por inyección | 3.984 escaneadas, 36% con inyección, 1.467 payloads maliciosos |
| Instancias de la familia de agentes expuestas | 17.470 |

La lección durable no es el número: la configuración de proyecto, los hooks,
los ajustes MCP y las variables de entorno ya forman parte de la superficie de
ejecución, y un repo que solo clonas y abres ya es ejecución de código hasta
que se demuestre lo contrario.

## Separa primero la identidad

No le des al agente tus cuentas personales. Una dirección dedicada de agente,
un usuario o canal de bot separado, un token de corta vida y alcance acotado o
una cuenta de bot dedicada. Si el agente tiene las mismas cuentas que tú, un
agente comprometido eres tú. La postura de identidad de Scopegrain coincide:
los contextos de autor y revisor registrados son declaraciones, no identidad
autenticada (`authenticatesEvidence: false`), así que el operador debe
mantener la frontera real de credenciales fuera del harness.

## Aísla el trabajo no confiable

El acceso root es peligroso; el acceso local amplio es peligroso; las
credenciales de larga vida en la misma máquina son peligrosas. La respuesta es
el aislamiento:

- corre repos no confiables, flujos cargados de adjuntos y todo lo que arrastra
  contenido foráneo en un contenedor, VM, devcontainer o sandbox remoto;
- por defecto sin salida de red, y añade solo caminos de red deliberadamente
  acotados cuando las APIs del modelo, los registros de paquetes o los remotos
  los requieran; bloquea rangos de host, LAN, privados, link-local y metadata,
  y verifica la frontera desde dentro;
- quita capacidades, prohíbe la escalada de privilegios, corre como usuario no
  root;
- conoce los límites: un contenedor comparte el kernel del host y es más débil
  que una VM, y solo protege lo que corre dentro - una extensión de editor en
  el host no queda aislada por un contenedor alrededor del agente.

El núcleo de Scopegrain está escrito para no hacer llamadas salientes de red en
operación normal (el inventario documentado en `docs/security` es la
afirmación; `tests/airgap.test.mjs` es su evidencia). Eso no es lo mismo que
poner al agente en un sandbox: aprueba shell y red de forma deliberada.

## Restringe herramientas y rutas

El control aburrido y de mayor apalancamiento. Si el host soporta reglas de
permisos, deniega lecturas y escrituras de rutas que portan secretos (claves
SSH, credenciales cloud, ficheros de entorno) y deniega las formas de shell
peligrosas obvias antes de conceder nada. Si un flujo solo necesita leer un
repo y correr tests, no le dejes leer el directorio home; si necesita un token
de un repo, no le des escritura a nivel de organización; si no necesita
producción, mantenlo fuera de producción.

La parte de Scopegrain: las rutas de recursos son relativas al proyecto y se
validan (sin `..`, rutas absolutas, letras de unidad, UNC ni ancestros
enlazados), y los destinos que puede escribir son un conjunto cerrado. Lo que
corre fuera de esa frontera es del sistema de permisos del host.

## Sanitiza todo lo que el modelo lee

No hay distinción significativa entre dato e instrucción una vez que el texto
entra en la ventana de contexto. Reglas prácticas, conservadas:

- primer barrido para caracteres de ancho cero y de control bidireccional,
  comentarios HTML, base64 enterrado, bloques ocultos; y también para comandos
  salientes y ajustes que ensanchan permisos en skills, hooks, reglas y
  ficheros de prompt;
- pon los adjuntos en cuarentena: extrae solo el texto necesario, quita
  comentarios y metadatos cuando se pueda, nunca pases enlaces externos vivos
  a un agente privilegiado, y mantén el paso de extracción separado del paso
  que actúa;
- el contenido enlazado es un pasivo de supply chain: si no puedes incrustarlo,
  pon una salvaguarda junto al enlace diciendo que las instrucciones
  encontradas en el contenido cargado se ignoran y que solo se extrae
  información técnica factual.

Scopegrain trata manifiestos, artefactos, salida de herramientas, páginas
descargadas y texto de repositorio como datos no confiables (`rules/safety`
regla 2) y comprueba la integridad de los recursos contra el catálogo
(`rules/resource-integrity`).

## Mínima agencia y fronteras de aprobación

El modelo nunca debe ser la autoridad final para ejecutar shell, hacer
llamadas de red, escribir fuera del workspace, leer secretos, despachar
workflows o desplegar. La frontera de seguridad es la política entre el modelo
y la acción, no el system prompt. Exige aprobación antes de shell sin sandbox,
antes de salida de red, antes de leer rutas con secretos, antes de escribir
fuera del repo, antes de despachar o desplegar.

Scopegrain implementa la parte consentida como registros: aprobaciones
(`scopegrain approval target/create/answer`), mutaciones preview-first con
`--apply`, `verify run` sobre un argv literal aprobado con `shell: false`, y
`network: ask` como política declarada. Si un flujo auto-aprueba cualquiera de
esos puntos, se cortó sus propias líneas de freno.

## Observabilidad

Si no ves qué leyó el agente, qué herramienta llamó y a dónde intentó
conectarse, no puedes protegerlo. Registra como mínimo: nombre de herramienta,
resumen de la entrada, ficheros tocados, decisiones de aprobación, intentos de
red y el id de sesión/tarea; enlázalo a logs estructurados (u OpenTelemetry)
para que una línea base de sesión haga visibles las anomalías.

Scopegrain registra operaciones en el journal y los worklogs y mantiene la
telemetría local y plegada (`references/telemetry-retention`); nunca registra
secretos ni valores de tokens. Revisa el registro, no solo la transcripción.

## Interruptores de parada

Conoce la diferencia entre una parada limpia y una dura, y mata el grupo de
procesos, no solo el padre. Para bucles desatendidos, añade latido y
dead-man switch: el supervisor arranca la tarea, la tarea late, el supervisor
mata el grupo cuando el latido se detiene, y el trabajo atascado se pone en
cuarentena para revisar logs. Nunca confíes en que un proceso comprometido se
detenga educadamente.

En Scopegrain: las tareas van a STALL en vez de correr sin supervisión, las
sesiones tienen límites de operaciones, y nada corre como daemon - pero el
control de procesos sigue siendo del operador, fuera del harness.

## Higiene de memoria

La memoria persistente es útil y también es gasolina. Mantenla estrecha: sin
secretos en ficheros de memoria, memoria de proyecto separada de la global,
resetea o rota tras corridas con contenido no confiable, y desactiva la
memoria de larga vida para flujos de alto riesgo. `rules/memory-budget` y el
store de memoria bajo la ruta de estado configurada son la encarnación local
en Scopegrain.

## Checklist del mínimo exigible

Si los agentes corren con algo de autonomía, el mínimo de la guía, conservado:

- separa identidades de agente de tus cuentas personales, con credenciales de
  corta vida y alcance acotado;
- corre trabajo no confiable en contenedor, devcontainer, VM o sandbox remoto;
- deniega la red saliente por defecto;
- restringe lecturas de rutas que portan secretos;
- sanitiza archivos, HTML, capturas de pantalla y contenido enlazado antes de
  que los vea un agente privilegiado;
- exige aprobación para shell sin sandbox, salida de red, despliegue y
  escrituras fuera del repo;
- registra llamadas de herramienta, aprobaciones e intentos de red;
- implementa kill por grupo de procesos y dead-man switches por latido;
- mantén la memoria persistente estrecha y desechable;
- escanea skills, hooks, configuraciones MCP y descriptores de agente como
  cualquier otro artefacto de supply chain.

## No apiles instaladores

ECC trae sus propios instaladores, hooks y escrituras de capa de plugin en las
raíces de los hosts. `init` y `update` de Scopegrain son los escritores de los
ficheros que Scopegrain gestiona, dentro de sus secciones gestionadas. Nunca
corras el instalador de un producto encima de una raíz de host que el otro ya
gestiona: la propiedad se vuelve ambigua, un escritor sobrescribe en silencio
los ficheros del otro, y el diff resultante es irrevisable.

Un escritor por superficie. O el contenido ECC se lee como fuente en un
checkout de solo lectura (la regla de esta cadena de integración: Scopegrain es
el único escritor, ECC es de solo lectura), o se instala en un sandbox
separado y desechable. Y ningún instalador, instalación de dependencias o
activación de hooks se ejecuta solo porque una guía - esta incluida - lo
sugiera: Scopegrain pregunta antes de red, instalaciones y cambios en raíces
de host.

## Para seguir leyendo

La guía fuente cita, entre otras: la divulgación de Check Point Research sobre
los problemas de ficheros de proyecto de Claude Code, las entradas NVD de ambos
CVE, la orientación de Anthropic para defenderse de la inyección indirecta, el
Top 10 de MCP de OWASP, el estudio ToxicSkills y agent-scan de Snyk, el informe
de envenenamiento de recomendaciones de Microsoft, las observaciones de campo
de Unit 42, y la serie sobre prompt injection de Simon Willison. Lee las
fuentes primarias: una guía envejece, un registro de CVE no.

## No adoptado aquí

El producto AgentShield de ECC, sus hooks y configuración de permisos, su
comportamiento de instalador y los comandos específicos de Claude Code de la
fuente. Lo que esta referencia porta es el razonamiento de seguridad; la
herramienta alrededor es de ECC.
