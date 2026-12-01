# Quickstart: de cero a primera tarea cerrada

Objetivo medible: **menos de 10 minutos** desde la instalación hasta una
primera tarea en `CLOSE` con evidencia verificable.

## Los 3 pasos

### 1. Instalar

```powershell
npm install
npm link
scopegrain --version
```

Sin `npm link`, usa `node .\bin\scopegrain.mjs` en todos los comandos.

### 2. Inicializar con consentimiento de hooks

```powershell
scopegrain init --project . --defaults --install-hooks --apply
```

- `--defaults` acepta las respuestas propuestas; `--apply` autoriza las
  escrituras del proyecto.
- `--install-hooks` es el consentimiento explícito para proyectar los
  artefactos de gate de los hosts configurados. Sin `--apply` solo
  previsualiza; con `--apply` instala **solo** los archivos de hook-gate,
  nunca MCP, skills ni configuración global del host.
- Los hosts que no exponen un gate utilizable se reportan en
  `nativeGateInstall.hosts` con su razón; no se simula una instalación.

Comprueba el estado:

```powershell
scopegrain doctor --project .
```

### 3. Abrir el visor

```powershell
scopegrain view --project .
```

Abre la API local y el visor; `Ctrl+C` lo detiene. El visor es de solo
lectura salvo que se pase `--allow-write`.

## Primera tarea cerrada (métrica de éxito)

Crea `task.json`:

```json
{
  "title": "Primera tarea del quickstart",
  "contract": "La tarea se cierra con verificacion y review aprobados",
  "authorContext": "quickstart",
  "scope": ["docs/quickstart.md"],
  "methodology": {
    "schemaVersion": 1,
    "request": "Primera tarea del quickstart",
    "intent": "change",
    "authorization": {
      "status": "authorized",
      "actor": "owner",
      "reference": "quickstart"
    },
    "understanding": "sufficient",
    "uncertainty": "resolved",
    "risk": "contained",
    "riskCategories": [],
    "continuity": "diff-sufficient",
    "evidence": ["docs/quickstart.md"],
    "preferredRoute": "auto"
  }
}
```

```powershell
scopegrain task create --project . --input task.json --apply
scopegrain task transition --project . <UUID> ACT --revision 0 --apply
scopegrain task transition --project . <UUID> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <UUID> EVALUATE --revision 2 --apply
scopegrain task transition --project . <UUID> REVIEW --revision 3 --apply
scopegrain task transition --project . <UUID> ACCEPT --revision 4 --apply
scopegrain task transition --project . <UUID> CLOSE --revision 5 --apply
```

`evidence.json` debe contener `verification.checks` no vacíos con
`status:"pass"` y un `review.verdict:"approve"` (modo `fresh` o
`waived`). Sin esa evidencia `ACCEPT` falla cerrado.

La métrica no es “init terminó”: es **la primera tarea en `CLOSE` con
evidencia**. El resultado medido del E2E de esta versión está en
`.scopegrain/reports/2026-11-30-quickstart-e2e.json`. Esa ruta es evidencia local de la máquina de mantenimiento y está ignorada por Git; no forma parte del artefacto reproducible desde un clon.

## Si algo falla

```powershell
scopegrain doctor --project .
```

Cada check que falla incluye un `fix`. No ejecutes `--force` ni `--yes`:
no existen como bypass. Los conflictos de archivos generados se revisan
con `update --reconcile` y siguen siendo una decisión explícita.
