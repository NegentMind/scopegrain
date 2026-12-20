# Revisión independiente e informes reproducibles

## La revisión

Cada tarea que pasa por ACCEPT lleva una **revisión de contexto distinto** a la del autor: es la regla del workflow (`freshContextsMustDiffer`), no una cortesía. La revisión se registra como evidencia en la transición ACCEPT:

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "el autor almacenado de la tarea",
  "reviewerContext": "quién revisó y desde dónde",
  "verdict": "approve" } }
```

- `authorContext` debe coincidir exactamente con el autor almacenado; `reviewerContext` debe diferir.
- `mode: fresh` es lo normal; `waived` exige owner, referencia y razón explícitos y queda registrado.
- El veredicto es del revisor: el implementador nunca se autoaprueba.

`scopegrain doctor` incluye un check de independencia (`review-independence`): detecta revisiones no registradas o legacy, no si el juicio fue ajeno. Las revisiones previas a la política aparecen como «legacy grandfathered».

Plantilla de petición: `resources/core/prompts/review-request.md`. Ejemplo real de revisión completa: `.scopegrain/reviews/review-full-20261201-200029.md`.

## Los informes

Un informe es una foto fechada del estado, guardada bajo el path `reports` (`.scopegrain/reports/` por defecto):

```powershell
scopegrain report save --project . --apply
scopegrain report list --project . --tail 3
```

`report save` escribe `<timestamp>-status.json` con el estado del doctor (status y resumen ok/warnings/failures). `report list --tail N` lista los `.json` de la carpeta ordenados por nombre inverso: como la carpeta co-aloja otros artefactos con UUID (p. ej. `f4-transition-verify.json`), filtra `*-status.json` si quieres ver solo los informes de estado.

- Son estado local (`.scopegrain/` está ignorado por Git): no acompañan un clon.
- Sirven como evidencia de una corrida concreta, **no como gate**: un informe no bloquea nada.
- Los informes de investigación y auditoría van aparte, en `.scopegrain/research/` con su convención (`docs/research.md`).
- Los informes de resultado de una tarea se enlazan desde su evidencia de verificación (`verify run` y la transición), no se pegan a mano en el registro.

## plantillas comunes

- Petición de revisión: `resources/core/prompts/review-request.md`.
- Recitación de sesión: `resources/core/prompts/session-recitation.md`.
- Handoff de sesión: `resources/core/skills/session-handoff/SKILL.md`.
- Informes de piloto: `docs/pilots/result-report-template.md`.

## Límites

- El check de independencia no puede probar que el revisor sea otra persona o modelo: registra contexto declarado, no identidad autenticada.
- Los informes guardan lo que el doctor midió en esa máquina en ese momento; no son certificación portable.
