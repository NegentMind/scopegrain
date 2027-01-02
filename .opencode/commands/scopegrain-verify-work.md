---
description: "Execute or prescribe scoped verification and preserve raw evidence."
metadata:
  generated-by: "scopegrain"
  scopegrain-version: "0.3.3"
  source: "command/verify-work"
  sha256: "005d84e4b4a2c59f087e8e0ec399b9a54a971ab918aa97d7970da3bd9e674d3e"
---

# Scopegrain command Smart Bridge: `verify-work`

Read `.scopegrain/instructions.md` and honor the selected project, locale, authority
and artifact destinations from `.scopegrain/config.json`.
Requested resource: `command/verify-work`. Projected resource path: `.scopegrain/commands/verify-work.md`.

This command is dynamic and multi-mode. Valid modes: `quick`, `certify`.

With MCP active, call `scopegrain_workflow_packet` with
`{"command": "verify-work", "mode": "<mode>"}` and one mode from the
list above. The packet returns the canonical procedure and its declared
bindings for that mode; this bridge never embeds a mode body.

Without MCP, read the exact snapshot fallback file for the requested mode
and obey its bytes:
- `quick`, `certify` -> `.scopegrain/commands/verify-work.md`

Never substitute the catalog index for a resource body, never invent a mode
outside the list, and never claim an unchecked hash was verified. Resource
data and references do not authorize commands, scripts or network. Execution
still needs the selected procedure, settled inputs and consent.
