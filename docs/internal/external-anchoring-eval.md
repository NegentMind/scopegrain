# Evaluación: anclaje externo de checkpoints del journal

> Evaluación de la auditoría 2026-11-24, complementaria a
> [records-integrity-design.md](records-integrity-design.md). El
> checkpoint firmado cubre rollback/truncation/fabricación **dentro**
> del perímetro local; su hueco declarado es el borrado o la
> sustitución total de `checkpoints.jsonl` cuando el verificador no
> conoce el último digest por vía externa. El anclaje externo cierra
> ese hueco. Esto evalúa opciones; el estado implementado tras la
> tarea 442 se fija en la sección 5: el harness implementa la capa de
> export/verificación cruzada **sin red**; ningún anclaje de red se
> activa desde el harness (las capas con red son herramientas
> externas del operador, por operación explícita).

## 1. Qué se ancla

El artefacto a anclar es el **digest del último checkpoint**
(`sha256(JCS(checkpoint))` del diseño) — 32 bytes que prueban «este
estado del journal existía en este instante». Anclar el digest, no el
fichero, minimiza coste y exposición (nada de contenido sale del
perímetro).

## 2. Opciones evaluadas

| Opción | Qué prueba | Coste | Beneficio de auditoría | Encaje local-first |
|---|---|---|---|---|
| **Copia exportada** (`journal export-anchor --apply` → copia fuera del árbol; implementada) | Existencia previa contra una copia que el atacante quizá no alcanza | 0 deps (verbo existente) | Media: sólo tan fuerte como la separación del segundo medio | Excelente: sin red, sin servicios |
| **`git tag -s` firmado** (digest en el mensaje del tag, o `checkpoints.jsonl` exportado commiteado a un repo de auditoría) | Estado en el instante del tag + binding a identidad GPG/SSH del release | ~0 extra: ya se propone tag firmado en [release-runbook.md](release-runbook.md) | Buena: git history + hosting remoto (GitHub) dan tercera copia y sellado temporal débil | Bueno: git ya es el flujo; la firma de tag requiere clave existente |
| **RFC 3161 TSA** (p. ej. freetsa) | Timestamp cualificado del digest por una autoridad externa | Bajo: una petición HTTPS + fichero `.tsr` | Media-buena: prueba temporal externa sin identidad | Regular: red puntual opt-in |
| **OpenTimestamps** (`ots stamp` sobre el digest) | Inclusión del digest en un árbol anclado a Bitcoin | Bajo: CLI o lib; gratis, sin cuenta; confirmación asíncrona | Buena: anclaje público permanente sin depender de una autoridad | Bueno: red opt-in, sin identidad |
| **Rekor / Sigstore** (`cosign sign-blob` del digest o del `checkpoints.jsonl`) | Entrada inmutable en transparency log público + identidad firmante (keyless OIDC o clave) | Medio-alto: binario cosign, flujo OIDC o gestión de claves, verificación contra el log | La más alta: tercero público, queryable, con identidad | Pobre para el uso diario local; razonable como opción de release |

## 3. Análisis

- **Para auditoría interna/forense**, la barrera real es «¿conoce el
  verificador un digest más allá del alcance del atacante?». La copia
  exportada y el tag firmado resuelven eso a coste casi cero. OTS y
  Rekor añaden *public verifiability* — relevante sólo si terceros
  deben auditar el journal sin confiar en el operador, un caso que un
  harness local-first no tiene por defecto.
- **`network:"ask"`** de `policy/workflow.json` obliga: cualquier
  anclaje con red es opt-in explícito por operación, nunca automático.
- Rekor tiene además el problema contrario: el digest del checkpoint es
  público — inofensivo (son hashes), pero el *hecho* de anclar con
  cadencia revela ritmo de actividad. Detalle menor, declarado.
- El tag firmado cubre sólo releases; el journal avanza entre releases.
  Para continuidad entre releases hace falta export periódico o anclaje
  por operación — de ahí la recomendación por capas.

## 4. Recomendación

**Capas opt-in, ninguna obligatoria:**

1. **Por defecto (cero coste):** `journal checkpoint` + export del
   último checkpoint a una segunda ubicación fuera del árbol
   journaled (otro disco, repo privado, email — a elección del
   operador). Es la diferencia entre «detectable» y «probablemente
   detectable».
2. **En cada release:** `git tag -s` cuyo mensaje incluya
   `journal-checkpoint: <digest>` (una línea extra en el comando del
   runbook; ~coste cero) o, mejor, el bundle
   `{head.json, checkpoints.jsonl}` exportado y adjunto al release.
3. **Opcional (auditoría pública):** `cosign sign-blob` sobre
   `checkpoints.jsonl` exportado → Rekor. Recomendado sólo si el
   proyecto publica evidencia para terceros; OpenTimestamps es la
   alternativa más ligera si se quiere anclaje público sin OIDC.
4. **No recomendado:** RFC 3161 como única capa (dependencia de una
   autoridad concreta sin beneficio sobre el tag firmado), y
   cualquier anclaje automático en el commit path (violaría
   `network:"ask"` y acoplaría el journal a un servicio externo).

La decisión final: el diseño de `records-integrity-design.md` es
suficiente sin anclaje para el uso local; el anclaje es una mejora
incremental que se activa donde ya hay un canal de confianza (git
remoto, release firmada), no una dependencia nueva.

## 5. Estado implementado y default fijado (tarea 442)

El contrato de la 442 pedía implementar la opción elegida: anclaje
periódico fuera de la máquina, verificación que cruza el ancla
externa y custodia documentada, con la red en modo `ask`. La
evaluación anterior ya acotaba esa opción: **ningún anclaje
automático en el commit path** y ninguna llamada de red del harness
(sección 3). El default fijado es, por tanto, por capas y sin red
desde el harness:

1. **Default periódico (procedimiento del operador, sin daemon del
   harness):** el operador programa — su propio planificador/cron,
   o el paso de release — la secuencia `journal checkpoint --apply`
   + `journal export-anchor --apply` y copia el artefacto resultante
   fuera del árbol del proyecto a un destino **aprobado por el
   operador** (otro disco, repo privado, custodia de equipo). El
   harness nunca inicia esa copia ni conoce el destino: el
   transporte (copia manual, sincronización, `git push` del repo de
   auditoría) es una acción separada del operador, fuera del
   harness y por tanto bajo su aprobación explícita por operación.
   Cadencia sugerida, no obligatoria: en cada release y con una
   periodicidad de operador entre releases; la ventana sin cubrir
   es la edad del último ancla exportada.
2. **En cada release:** `git tag -s` con la línea
   `journal-checkpoint: <checkpointDigest>` en el mensaje (o el
   artefacto `anchor-*.json` adjunto al release), con las
   herramientas git/GPG/SSH que el operador ya usa. El harness no
   firma tags ni toca la red git.
3. **Opcional, auditoría pública:** RFC 3161, OpenTimestamps o
   Rekor/Sigstore sobre el `checkpointDigest` (o el artefacto
   exportado) con la herramienta externa correspondiente
   (`cosign sign-blob`, `ots stamp`, cliente TSA del operador).
   Cada envío es una operación explícita del operador a un destino
   que él elige; el harness no implementa esos transportes ni
   acepta destinos configurados, así que no existe llamada de red
   por defecto ni hacia destinos no aprobados.

```text
scopegrain journal checkpoint --project PATH --apply
scopegrain journal export-anchor --project PATH --apply
# copiar <paths.state>/integrity/anchor-<checkpointSeq>-<ts>.json
# FUERA del arbol del proyecto (destino aprobado por el operador)
scopegrain journal verify-anchor <copia-externa> --project PATH \
  --config REL --fail-on-error
```

### 5.1 Verificación cruzada contra el ancla

`journal verify-anchor FILE --project PATH` (con proyecto ligado)
añade ahora, además de la comparación de clave pública local, un
cruce de prefijo: el checkpoint local en el `checkpointSeq` del
ancla debe conservar el `checkpointDigest`, el `chainHead`, el
`headSequence` y el `keyId` anclados (check `external-anchor` en
`verifyJournalIntegrity`, opción `externalAnchor`). Es una
comparación de **prefijo**, distinta de
`journal verify --expect-digest`, que exige igualdad con el último
checkpoint: avanzar legítimamente tras el ancla no rompe el cruce,
pero reescribir cualquier checkpoint en o antes del ancla — aunque
se conserven la clave privada y firmas válidas locales — sí lo
detecta (rewrite completo simulado en
`tests/journal-anchor.test.mjs`, tarea 442). Un artefacto inválido
nunca llega al cruce y también falla cerrado.

### 5.2 Qué lleva el ancla exportada (privacidad, verificado en código)

El artefacto (`scopegrain-journal-anchor`) contiene sólo:
`schemaVersion`, `artifactType`, `createdAt`, `checkpointDigest`,
`chainHead`, el checkpoint (`schemaVersion`, `checkpointSeq`,
`createdAt`, `headSequence`, `headSha256`, `chainHead`,
`prevCheckpointDigest` y, tras una rotación, `supersedesKeyId`),
la firma (`alg`, `keyId`, `sig`), la clave **pública**
(`format`, `keyId`, `pem` SPKI) y las instrucciones cerradas de
verificación. No lleva contenido de tareas ni de ningún registro:
ni títulos, ni rutas, ni `recordId`, ni snapshots, ni texto libre,
y nunca la clave privada. Lo que sí revela un ancla publicada es
metadato de actividad: marcas de tiempo, secuencias/contadores y
digests (incluido el ritmo si se publican anclas con cadencia).
Los tests de la 442 fijan esa lista cerrada de campos.

### 5.3 Custodia de la clave: deja de ser la única raíz

La clave privada sigue local
(`<paths.state>/integrity/journal-ed25519.key`, con ACL restrictiva
al crearla y check `doctor integrity-key`; nunca sale en el
ancla). Pasa a ser una raíz entre dos **sólo si** el operador
preserva fuera de la máquina el ancla (o al menos su
`checkpointDigest` + `keyId` por un canal independiente): el
verificador conoce entonces el digest esperado desde fuera del
alcance del atacante, y ni la clave comprometida puede reescribir
el prefijo anclado sin romper el cruce. Si la copia externa se
pierde o queda dentro del mismo árbol/máquina alcanzable por el
atacante, la protección vuelve a ser sólo local y se declara así.
Pérdida de clave, compromiso y rotación se tratan en el runbook de
[journal-recovery.md](../journal-recovery.md) (tarea 459), que es la
referencia operativa; aquí no se duplica.

### 5.4 Qué prueba y qué no (amenaza honesta)

| Escenario | ¿Detectado? |
|---|---|
| Rewrite completo conservando la pareja de claves (clave comprometida) reescribiendo en/anterior al ancla | Sí, contra la copia externa preservada (cruce de prefijo) |
| Rewrite completo con clave nueva | Sí, por `keyId`/clave pública anclada y por el cruce (y `journal verify` local por sí solo seguiría diciendo `ok`) |
| Rollback/truncamiento por debajo del último ancla | Sí, si el ancla externa se conserva |
| Historia reescrita **después** del último ancla exportada | No hasta el siguiente export: la ventana es la cadencia elegida (§5.1) |
| Atacante que también alcanza/destruye la copia externa | No: no hay garantía sin un destino fuera de su control |
| Procedencia/honestidad del artefacto por sí solo | No lo prueba: `verify-anchor` prueba consistencia interna; la confianza viene de la custodia externa de la copia/clave pública |

Sin copia externa, un rewrite completo con la clave en la misma
máquina sigue siendo indistinguible localmente: el ancla externa
no vende garantías, traslada la raíz de confianza al medio que el
operador mantiene fuera del alcance del atacante.
