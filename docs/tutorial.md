# Tutorial: de cero a un proyecto funcionando

Recorrido completo y verificado. Cada comando se ejecutó en un
directorio temporal con un `package.json` mínimo (Node.js >= 22). El camino
de primera tarea (instalación, init, workspace, visor y cierre con
evidencia) tiene su fuente única en [quickstart](quickstart.md); este
tutorial prepara el proyecto y enlaza a esa fuente sin duplicarla.

## 0. Requisitos

```powershell
node --version   # >= 22
npm install      # en el checkout de Scopegrain
npm link         # deja `scopegrain` en el PATH
```

Sin `npm link`, usa `node ./bin/scopegrain.mjs` desde la raíz del repo.

## 1. Inspeccionar (read-only, no escribe nada)

```powershell
scopegrain inspect --project "C:\path\demo"
```

Devuelve el snapshot de manifests detectados (stack `node`, lockfiles...).
No ejecuta los comandos que descubre.

## 2. Inicializar

```powershell
scopegrain init --project "C:\path\demo" --defaults --apply
```

Crea `.scopegrain/config.json`, instructions, discovery y los fragmentos de
host. Sin `--apply` solo muestra el plan. `--defaults` evita el asistente
interactivo. Si ya existen archivos con otro contenido, falla con
`PLAN_CONFLICT` y **no** sobrescribe: reconcilia a mano.

## 3. Enrolar el workspace

`context` funciona sin workspace (la seccion `workspace` es un marcador declarado con `fix`), pero enrollarlo una vez habilita registros owned, savepoints y operaciones de journal:

```powershell
scopegrain workspace init --project "C:\path\demo" --apply
```

Sin `--apply` muestra el descriptor que crearía (dry-run).

## 4. Comprobar la salud

```powershell
scopegrain doctor --project "C:\path\demo"
```

Recién inicializado: `status: ready`, 0 avisos, 0 fallos. Es read-only y
nunca repara solo: cada check fallido trae su `fix`.

## 5. Paquete de arranque de sesión

```powershell
scopegrain context --project "C:\path\demo"
```

Un único paquete acotado: instructions, workspace, distribución de tareas,
ready work, progreso reciente, goals abiertos, journal pendiente, sesiones,
`structure`, `vantadb` y `tokenEstimate`. Añade `--token-budget N` para que
recorte carga de bajo valor y declare lo descartado; `--explain` para la
procedencia por sección.

## 6. Flujo de trabajo

Ejecuta estos comandos desde la raíz del proyecto de ejemplo:
`--input task.json` se resuelve contra el directorio actual, no contra
`--project`. Ese `task.json` tampoco es un objeto mínimo: con la
metodología por defecto que crea el paso 2 (`organic-sdd`), un
`{title, contract, authorContext, scope}` sin más falla al crear con
`METHODOLOGY_REQUIRED`, porque hace falta la evaluación `methodology`.
El ejemplo completo y ejecutable —`task.json` con su bloque
`methodology` y `evidence.json` hasta `CLOSE`— está en el
[quickstart](quickstart.md) («Primera tarea cerrada»); cópialo de ahí
en vez de inventar campos, y no lo duplicamos aquí.

```powershell
scopegrain task create   --project "C:\path\demo" --input task.json   # preview
scopegrain task create   --project "C:\path\demo" --input task.json --apply
scopegrain task list     --project "C:\path\demo"
scopegrain task transition <id> ACT --revision 0 --project "C:\path\demo" --apply
```

Toda mutación previsualiza por defecto y requiere `--apply`. Los gates de
metodología (`organic-sdd`) se revalidan en cada transición. El `<id>` de
la transición es el que devuelve `--apply` (la vista previa no reserva
id). Para completar el recorrido hasta `CLOSE` con evidencia
verificable, sigue los pasos `VERIFY` → `CLOSE` del mismo
[quickstart](quickstart.md).

## 7. Opcional: servidor MCP

```powershell
scopegrain mcp --project "C:\path\demo"          # stdio (por defecto)
scopegrain mcp --project "C:\path\demo" --http    # HTTP en 127.0.0.1:7732
```

El HTTP es opt-in y solo loopback: rechaza con `421 MISDIRECTED_REQUEST`
un `Host` no-loopback o un `Origin` ajeno (misma guarda anti-rebinding que
el servidor `view`; un `Origin` loopback pasa). Sobre HTTP, las tools de
escritura nacen deshabilitadas (`WRITE_DISABLED`): solo se invocan si el
arranque trae el opt-in explícito, p. ej.
`scopegrain mcp --project "C:\path\demo" --http --allow-write`. Las tools
de lectura funcionan sin el opt-in y el transporte stdio (por defecto) no
cambia: allí las escrituras siguen disponibles sin flag adicional.

## Errores comunes

- `PLAN_CONFLICT`: ya hay archivos con otro contenido; no se sobrescribe.
- `WORKSPACE_NOT_FOUND`: lo devuelven los registros owned, savepoints y operaciones de journal sin workspace enrolado (`workspace init --apply`, paso 3); `context` ya no falla por ello: declara el marcador.
- `INVALID_ARGS` (exit 2): flag desconocido o positional de más.
