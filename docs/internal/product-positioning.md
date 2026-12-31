# Posicionamiento: capa host-neutral de contrato, evidencia y continuidad

Documento de posicionamiento de producto (revisión 2026-12-31, alineada con
las decisiones del owner del 2026-12-31: local-first de operador único +
export opt-in, áreas opcionales, vista GitHub/Repo experimental oculta,
informes unificados en report V2 y política solo máquina). Incluye revision
de landscape con acceso web publico autorizado el 2026-12-31 (fuentes citadas
abajo). No sustituye al [contrato del producto](product-contract.md) ni al
[MVP](../mvp.md); fija la frase de posicionamiento y sus límites.

## Frase

**Scopegrain es una capa local, host-neutral, de contrato, evidencia y
continuidad para el trabajo de agentes de codigo.** No es un agente, ni un
modelo, ni un ejecutor de agentes, ni un sandbox. El agente anfitrion
investiga y ejecuta; Scopegrain registra que se pidio, que se autorizo, que se
verifico y donde se quedo, de forma que otra sesion u otro anfitrion pueda
continuar sin depender de la memoria de una conversacion.

## Que integra y que no compite

- **Integra** lo que el ecosistema ya usa: `AGENTS.md`/`CLAUDE.md` como
  entrada, skills y comandos como proyecciones, MCP como superficie de tools.
  Scopegrain no pide un formato propietario de agente ni sustituye al host.
- **No compite como agente** ni como motor de modelos: no ejecuta modelos, no
  elige proveedor, no vende inferencia. Esa capa es del anfitrion y del
  propietario.
- **Evita features commoditizadas**: no persigue un chat, un IDE, un almacen
  vectorial general ni un orquestador de agentes. Lo diferencial es el
  registro auditable: contrato, alcance, estado, verificacion declarada,
  revision y journal recuperable bajo `.scopegrain/`.
- **Host-neutral por diseno**: el nucleo (`src/core/`) no importa APIs de
  agentes; los anfitriones reciben proyecciones delgadas y declaradas
  (`src/hosts/`). La postura vigente es OpenCode V2 como anfitrion soportado
  principal, `generic` como adaptador minimo opcional y el resto como legado
  experimental sin promesa de soporte ([ADR 0013](../adr/0013-opencode-only-host-scope.md)).

## Honestidad de alcance

- **Local-first y operador único.** El estado vive en `.scopegrain/` y no
  viaja en un clon por defecto; no hay servidor multiusuario, sincronización
  ni identidad autenticada. Compartir evidencia es un
  [export opt-in de solo lectura](../evidence-export.md) (ADR 0011); no se
  promete colaboración multiusuario. Los hashes vinculan registros y evidencia
  declarada, no prueban ejecución real ni identidad.
- **Simplificaciones de producto vigentes (ADR 0010).** Las áreas de
  workspace son opcionales/opt-in (el enrolamiento no exige áreas); la vista
  GitHub/Repo es experimental y queda oculta de la navegación por defecto (18
  vistas, 19 con `experimental.viewer.repo: true`); el informe canónico es
  `outcome create` (report V2) con `report save` / `artifact add report` como
  alias compatibles deprecados; `policy/workflow.json` es solo máquina y la
  narrativa vive en ADRs/docs.
- **No hay claim de mejora de outcome.** El benchmark pareado no discrimina
  hoy; el valor demostrable es proceso, evidencia y continuidad.
- **OpenCode como foco actual.** La evidencia viva mas reciente es OpenCode V2
  (piloto 2026-11-23 con `opencode v2.3.2`; revalidacion 2026-12-29 con
  `opencode v2.6.7`). Otros anfitriones no se prometen.
- **La guia de operador es la fuente unica** del camino de primera tarea
  ([OpenCode](../opencode-quickstart.md), [quickstart](../quickstart.md)).

## Revision de landscape (con acceso web, consultado 2026-12-31)

Revision realizada con lectura web publica aprobada por el owner (sin login ni
escritura externa). Fuentes consultadas el 2026-12-31 y afirmaciones que
sostienen el posicionamiento:

- **Code execution with MCP** (Anthropic Engineering, 2025-11-04):
  https://www.anthropic.com/engineering/code-execution-with-mcp . Confirma que
  exponer muchas tools MCP como definiciones nativas consume contexto y que
  ejecutar codigo contra MCP reduce el overhead de contexto (el articulo cita
  hasta 98,7%). Scopegrain usa Code Mode de OpenCode por defecto, perfiles MCP
  core/full y descubrimiento progresivo; no compite con el protocolo.
- **A Gated Spec-Driven Workflow: An Audit-Trail Study of Coding-Agent Work**
  (arXiv:2611.05094, 2026-11-03): https://arxiv.org/abs/2611.05094 . Estudia un
  flujo SDD con aprobacion por etapa y reviewer/executor subagents, y senala
  que casi todos los controles son instrucciones ejecutadas por el mismo
  modelo que restringen. Refuerza el diferencial de Scopegrain: estado y
  evidencia fuera del modelo, gates deterministas y journal auditable.
- **6 Best Spec-Driven Development Tools for AI Coding in 2026** (Augment Code):
  https://www.augmentcode.com/tools/best-spec-driven-development-tools .
  Compara Augment Cosmos, Amazon Kiro, GitHub Spec Kit, OpenSpec, BMAD-METHOD y
  Cursor rules; concluye que las specs estaticas derivan de la implementacion y
  que la diferencia esta en el ciclo de vida y la orquestacion. Scopegrain no
  es una herramienta SDD de un solo host: es la capa host-neutral de contrato,
  evidencia y continuidad que esas herramientas no cubren por si solas.
- **Best Memory Tooling for AI Coding Agents: A Developer Guide (2026)**
  (Cognee, actualizado 2026-09-03):
  https://www.cognee.ai/memory-tooling-ai-coding-agents . Describe memoria via
  servidor MCP nativo (cognee, Mem0, Zep, Pieces) para contexto conversacional
  y de codigo. Scopegrain guarda estado operativo contractual (tareas, gates,
  evidencia, journal) y deja la memoria hibrida como opcional/congelada; no es
  un almacen vectorial general.

| Categoria vecina | Donde compite | Relacion con Scopegrain | Fuente |
|---|---|---|---|
| Agentes de codigo (OpenCode, Claude Code, Cursor y similares) | Ejecutar trabajo en el repositorio | Scopegrain es una capa encima; el agente sigue siendo el host | Revision 2026-12-31 y documentos internos |
| Herramientas SDD (Spec Kit, Kiro, OpenSpec, BMAD, Cursor rules) | Convertir specs en plan/tareas | Scopegrain aporta gate, evidencia, journal y continuidad host-neutral; no fija un formato propietario de agente | Augment Code 2026; arXiv:2611.05094 |
| Protocolo MCP / eficiencia de contexto | Exponer tools y recursos | Scopegrain expone su propio servidor MCP y usa Code Mode/perfiles; no compite con el protocolo | Anthropic Engineering 2025-11-04 |
| Memoria / RAG | Recordar y recuperar contexto | Scopegrain guarda estado operativo contractual y continuidad; la memoria hibrida es opcional y esta congelada | Cognee 2026 |
| Orquestadores multi-agente | Repartir tareas entre agentes | Scopegrain fija planificador unico por defecto, justifica subagentes y mantiene el contrato fuera del modelo | arXiv:2611.05094 |
| Gateways / proxy de modelos | Enrutar llamadas | Fuera de alcance: Scopegrain no llama modelos | - |

Esta comparativa es una sintesis cualitativa de fuentes publicas consultadas
el 2026-12-31; no incluye cifras de mercado ni afirmaciones de superioridad no
demostradas. Las afirmaciones publicas se contrastan con evidencia en
[public claims](public-claims-evidence.md). Proxima revision externa:
**antes de 2027-03-31** o antes si cambia el anfitrion soportado, su tier, la
evidencia de pilotos o el posicionamiento local-first/export;

Checklist de verificación: sin comparativa inventada; cada fila con fuente verificable; enlaces internos ES/EN revisados.

## Revisión periódica de evidencia

- Las afirmaciones públicas se revisan contra evidencia registrada; una
  afirmación sin evidencia se etiqueta pendiente
  ([public claims](public-claims-evidence.md)).
- El posicionamiento se revisa cuando cambie el anfitrión soportado, el tier
  de un host o la evidencia de pilotos, y al menos una vez por trimestre; la
  revisión se fecha y se registra bajo `.scopegrain/` (no en este documento
  como historial). Próxima revisión externa objetivo: 2027-03-31 o antes si
  cambia un supuesto.
