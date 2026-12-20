# Investigaciones: registrar, ejecutar y archivar

## Dónde viven
Las investigaciones se guardan bajo el path configurado `research` (por defecto `.scopegrain/research/`), una carpeta por tema: `.scopegrain/research/<tema>/`. Como `.scopegrain/` está ignorado por Git, son estado local: no acompañan un clon salvo que se copien explícitamente.

Ejemplos reales archivados en este proyecto: `audit-2026-12-16/` (auditoría de cuatro frentes), `benchmark-program-2026-12-18/` (landscape externo y diseño del programa de medición), `ecc-integration/` (evidencia por tarea de la integración ECC), `viewer-redesign-2026-12-16/` (capturas antes/después).

## Registrar un tema
1. Elige un slug corto y estable: `<tema>`. La fecha siempre va en la cabecera del informe; si la investigación es un evento fechado (auditoría, rediseño), la carpeta puede llevarla también, como en los ejemplos existentes.
2. Si es una idea para investigar luego, captúrala primero como nota (`note create`) o captura: el inbox no es una investigación.
3. Si el sistema puede aportar contexto del proyecto, ejecuta `scopegrain investigate --project . [--save] [--diff]`: investiga semánticamente el repo y, con `--save`, escribe un registro JSON bajo la carpeta de research configurada; `--diff` muestra qué cambiaría.

## Ejecutar y archivar el informe
Cuando un agente produce la investigación, se archiva **íntegra y literal** en `<tema>/<nombre>.md`:

- Cabecera de procedencia (convención de este proyecto): agente y sesión que la produjeron, o la tarea que la originó, más fecha y fuentes consultadas.
- Cuerpo completo de la respuesta del agente: sin resumir, recortar ni reordenar.
- Si hay fuentes externas: URLs con fecha de consulta; si no hubo web, se declara.
- Un documento por hallazgo o un índice `README.md` en la carpeta si hay varios.

El resumen para humanos va en el chat o en un `README.md` de la carpeta, nunca sustituyendo al informe archivado.

## Qué NO es una investigación
- Una decisión (`decisions/`), una regla (`rules/`) o una memoria (`memory/`): tienen sus propios registros y formatos.
- Un reporte de tarea (`reports/`): la investigación es material de estudio, no el resultado de una corrida.

## Límites
- Sin Git por defecto: si quieres compartir una investigación, cópiala fuera de `.scopegrain/` o pásala por nota/artefacto.
- La calidad depende del agente que la produce; el archivo preserva procedencia y fuentes, no la certifica.
