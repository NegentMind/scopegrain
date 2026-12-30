# Posicionamiento: capa host-neutral de contrato, evidencia y continuidad

Documento de posicionamiento de producto (revision 2026-12-30, sin acceso a
red: sintetiza solo documentos existentes del repositorio). No sustituye al
[contrato del producto](product-contract.md) ni al [MVP](mvp.md); fija la
frase de posicionamiento y sus limites.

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

- **Local-first y operador unico.** El estado vive en `.scopegrain/` y no
  viaja en un clon por defecto; no hay servidor multiusuario ni identidad
  autenticada. Los hashes vinculan registros y evidencia declarada, no prueban
  ejecucion real ni identidad.
- **No hay claim de mejora de outcome.** El benchmark pareado no discrimina
  hoy; el valor demostrable es proceso, evidencia y continuidad.
- **OpenCode como foco actual.** La evidencia viva mas reciente es OpenCode V2
  (piloto 2026-11-23 con `opencode v2.3.2`; revalidacion 2026-12-29 con
  `opencode v2.6.7`). Otros anfitriones no se prometen.
- **La guia de operador es la fuente unica** del camino de primera tarea
  ([OpenCode](opencode-quickstart.md), [quickstart](quickstart.md)).

## Revision de landscape (solo documentos existentes)

Sin acceso web en esta revision, el contraste se limita a lo ya registrado en
el repositorio: [investigaciones](research.md), [evaluaciones](mcp-http-eval.md),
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

Cualquier decision estrategica basada en comparativa externa requiere repetir
el landscape con acceso web aprobado y fechar la evidencia (ver
[public claims](public-claims-evidence.md)); esta nota es una sintesis interna
fechada, no una comparativa de mercado verificada.

## Revision periodica de evidencia

- Las afirmaciones publicas se revisan contra evidencia registrada; una
  afirmacion sin evidencia se etiqueta pendiente
  ([public claims](public-claims-evidence.md)).
- El posicionamiento se revisa cuando cambie el anfitrion soportado, el tier
  de un host o la evidencia de pilotos; la revision se fecha y se registra
  bajo `.scopegrain/` (no en este documento como historial).
