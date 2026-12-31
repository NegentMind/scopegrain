# Guías heredadas de ECC (adaptadas)

Esta página reúne las guías de trabajo que Scopegrain adaptó de los documentos
raíz del proyecto ECC. La fuente está fijada por SHA en
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (licencia MIT de ECC; familia
declarada `MIT-ECC-AFFAAN`) y se leyó como dato no confiable, sin ejecutar
nada de ella. La adaptación corresponde a la tarea 581 de la cadena
`ecc-integration`.

Las guías son recursos del catálogo, no ficheros de primer nivel: se leen desde
el snapshot del proyecto tras `scopegrain init` o `scopegrain update`, y su
texto canónico está en inglés con espejo en español bajo `resources/i18n/es/`.
La versión en inglés de esta página es
[`docs/internal/en/ecc-guides.md`](en/ecc-guides.md).

## Qué se portó

| Documento de ECC | Recurso de Scopegrain |
|---|---|
| `AGENTS.md`, `CLAUDE.md`, `SOUL.md`, `agent.yaml` | [agent-instruction-files](../../resources/core/references/agent-instruction-files.md) - defensa de prompts, principios mapeados, delegación sin elenco copiado, manifiesto portable |
| `COMMANDS-QUICK-REF.md`, `the-shortform-guide.md`, `the-longform-guide.md` | [agentic-workflow-guide](../../resources/core/references/agentic-workflow-guide.md) - contexto y memoria, subagentes, MCPs, sesiones en paralelo, evals, mapa de comandos |
| `the-security-guide.md` | [agentic-security-guide](../../resources/core/references/agentic-security-guide.md) - superficies de ataque, aislamiento, sanitización, mínima agencia, observabilidad, interruptores de parada |

## Cómo se adaptaron

- Se conserva la sustancia conductual: cada afirmación de la fuente que
  cambia cómo trabaja un agente sobrevive, adaptada al vocabulario de
  Scopegrain.
- Las rutas y comandos se reorientan a superficies reales de Scopegrain
  (`rules/`, `skills/`, `commands/`, `references/`, `scopegrain ...`); no se
  citan rutas del checkout de ECC como si existieran aquí.
- No se copia contenido ejecutable: ni fragmentos de shell, ni JSON de hooks,
  ni configuraciones de permisos. Las guías describen la práctica en prosa.
- No se importan reglas de otro producto: el elenco de agentes, los slash
  commands, el marketplace de plugins, los hooks y los ids de modelo de ECC
  quedan fuera y cada guía lo declara.

## Aviso: no apilar instaladores

Nunca ejecutes el instalador de ECC encima de una raíz de host que
Scopegrain ya gestiona, ni al revés. Un escritor por superficie: Scopegrain
es el único escritor de sus ficheros gestionados (dentro de las secciones que
administra); un segundo instalador sobre la misma superficie deja la
propiedad ambigua y produce diffs irrevisables. El contenido de ECC se lee
como fuente en un checkout de solo lectura, o se prueba en un sandbox
separado y desechable. Ningún instalador, dependencia o hook se ejecuta solo
porque una guía lo sugiera: Scopegrain pregunta antes de acceder a la red,
instalar o cambiar raíces de host.

## Cómo usarlas

- Léelas como referencia de criterio, no como política del proyecto: la
  autoridad operativa sigue en las reglas del catálogo y en la tarea
  autorizada.
- Si una guía y una regla de Scopegrain discrepan, la regla manda y la
  discrepancia se reporta en vez de resolverse en silencio.
- El texto canónico es el inglés del catálogo; el espejo en español existe
  para lectura y sufre la misma comprobación de paridad que el resto de
  traducciones.

## Qué no se portó

Los agentes con nombre de ECC y su namespace, sus slash commands, su
marketplace de plugins, su flujo de hooks, sus ids de modelo y su mandato de
cobertura como regla universal. Scopegrain fija su piso de calidad en la
referencia `quality-floor` del catálogo y en los criterios de aceptación de
cada tarea.
