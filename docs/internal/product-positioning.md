# Posicionamiento: capa host-neutral de contrato, evidencia y continuidad

Documento de posicionamiento de producto (revisión 2026-12-31, alineada con
las decisiones del owner del 2026-12-31: local-first de operador único +
export opt-in, áreas opcionales, vista GitHub/Repo experimental oculta,
informes unificados en report V2 y política solo máquina). Sin acceso a red
en esta revisión: sintetiza solo documentos existentes del repositorio. No
sustituye al [contrato del producto](product-contract.md) ni al [MVP](../mvp.md);
fija la frase de posicionamiento y sus límites.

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
  experimental sin promesa de soporte.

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

## Revision de landscape (solo documentos existentes)

Sin acceso web en esta revision, el contraste se limita a lo ya registrado en
el repositorio: [investigaciones](../research.md), [evaluaciones](mcp-http-eval.md),
[distribucion de skills](skills-distribution-eval.md),
[anclaje externo](external-anchoring-eval.md) y [ecosistema](ecosystem.md).
La lectura coincide con el posicionamiento:

| Categoria vecina | Donde compite | Relacion con Scopegrain |
|---|---|---|
| Agentes de codigo (OpenCode y similares) | Ejecutar trabajo en el repositorio | Scopegrain es una capa encima; el agente sigue siendo el host |
| Protocolo MCP | Exponer tools y recursos | Scopegrain expone su propio servidor MCP; no compite con el protocolo |
| Memoria / RAG | Recordar y recuperar | Scopegrain guarda estado operativo contractual y continuidad; la memoria hibrida es opcional y esta congelada |
| Orquestadores multi-agente | Repartir tareas entre agentes | Scopegrain fija planificador unico por defecto y justifica subagentes; no es un orquestador de modelos |
| Gateways / proxy de modelos | Enrutar llamadas | Fuera de alcance: Scopegrain no llama modelos |

Cualquier decisión estratégica basada en comparativa externa requiere repetir
el landscape con acceso web aprobado y fechar la evidencia (ver
[public claims](public-claims-evidence.md)); esta nota es una síntesis interna
fechada, **no una comparativa de mercado verificada**. Limitación declarada
de esta revisión (2026-12-31): no hubo acceso a red, por lo que no se añadió
ninguna comparativa nueva ni cifras de mercado; la tabla anterior solo
contrasta categorías vecinas según documentos internos ya existentes.

Criterio y fecha de la próxima revisión externa: **antes de 2027-03-31** o
antes si cambia el anfitrión soportado, el tier de un host, la evidencia de
pilotos o el posicionamiento local-first/export. La revisión debe registrar
bajo `.scopegrain/` (no como historial en este documento):

- fecha y autor de la revisión, ventana de acceso web aprobada y consultas
  ejecutadas;
- fuentes primarias citadas por URL y fecha de consulta para cada afirmación
  de comparativa (al menos: agentes de código, MCP, memoria/RAG,
  orquestadores, gateways de modelos);
- qué afirmaciones de esta tabla se confirman, se corrigen o se retiran, y
  evidencia enlazada en [public claims](public-claims-evidence.md);
- checklist de verificación: sin comparativa inventada, cada fila con fuente
  verificable, y enlaces internos/ES-EN revisados.

## Revisión periódica de evidencia

- Las afirmaciones públicas se revisan contra evidencia registrada; una
  afirmación sin evidencia se etiqueta pendiente
  ([public claims](public-claims-evidence.md)).
- El posicionamiento se revisa cuando cambie el anfitrión soportado, el tier
  de un host o la evidencia de pilotos, y al menos una vez por trimestre; la
  revisión se fecha y se registra bajo `.scopegrain/` (no en este documento
  como historial). Próxima revisión externa objetivo: 2027-03-31 o antes si
  cambia un supuesto.
