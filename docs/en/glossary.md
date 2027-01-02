<!-- translated-from: docs/glossary.md @ 2027-01-01 -->
# Glossary

One canonical term per concept. This glossary fixes how concepts are named
in the documentation, the CLI and the viewer: when a concept has several
names in use, it declares which one is canonical and which are historical
aliases or translations. It is a documentation glossary: **it renames no
code**. The viewer renames (Estado→Gobierno, Capturas→Propuestas,
grafo→Mapa) were approved by the owner and already applied to visible
labels (2026-12-18); this document remains the source of the canonical
terms.

| Concept | Canonical term | Aliases and names in use | Rule |
|---|---|---|---|
| Where a task or plan sits in the lifecycle | **estado** (state) | state, status, "Estado" | Lowercase and qualified: "estado de la tarea", "estado del plan" (`PLAN`, `ACT`, `VERIFY`…). |
| View of the active task, the constitution and the checklists | **vista Gobierno** (Governance view) | `nav.state`, "Gobierno", Governance | "Estado" stays reserved for the task/plan lifecycle state. |
| Typed immutable note with ownership proven by the journal | **captura** (capture) | capture, "Propuestas" (view) | The view listing them is "Propuestas" (`nav.captures`). |
| Product image taken with the browser | **captura de pantalla** (screenshot) | screenshot, "captura" | Always the full phrase: "captura de pantalla", never bare "captura". |
| View of the dependency DAG and the lifecycle funnel | **Mapa** (Map) | "Grafo", `nav.graph`, Graph, `graph.dag` | "Mapa" is the view; "grafo" (lowercase) is the DAG/edge data structure, not the view name. |
| Whether a task or plan can run now | **preparación** (readiness) | readiness, "disponibilidad" | Spanish UI always writes "preparación"; "disponibilidad" is reserved for a service or backend's operational availability, never for task/plan readiness. |
| Recorded result of a unit of work | **outcome** | "Resultado", "resultado" | Spanish UI always writes `outcome`/`outcomes`, never "Resultado". Always qualified: session, plan or goal `outcome`. |
| Saved point for recovery or progress | **checkpoint** | savepoint, "checkpoint de corrida" | Always qualified: **journal checkpoint** (integrity: chain hash/signature), **run checkpoint** (plan progress) or **savepoint** (resumable work point). |
| Machine or product running the agent | **host** | "anfitrión", host name | The product term is `host` (`host activate`, `KNOWN_HOSTS`); "anfitrión" is only a prose translation. |
| Who answers for the project | **owner** | "propietario", owner | In roles, decisions and the `owner` field use `owner`; "propietario" is prose only. |
| Decision point of an operation | **gate** | "puerta", "compuerta" | It is not a test or an approval: it is the `task gate` decision (allow/deny/require-gate) combining state, methodology and `preAction` policy. Do not translate it in command names. |
| Enrolled workspace | **workspace** | "espacio de trabajo", "área inscrita" | `workspace` is the `.scopegrain/state/workspace.json` descriptor (enrolled project and its **optional/opt-in** areas; enrollment neither requires nor invents areas and is not ACL or sandbox). Spanish UI uses `workspace`, "enrolado" and "Enrolamiento", never "espacio de trabajo" or "Inscripción"; `nav.workspace` is the "Summary" view. |
| Result report bound to a task | **outcome / report V2** | `outcome create`, report V2, "Informe" (UI) | Canonical path: `outcome create` produces a `kind: report` artifact with `schemaVersion: 2` digest-bound to a formal task; for a light task only under a plan with `closeContract.outcome: "required"`, with the spec/design/plan fields set to `null`. `report save` (doctor snapshot) and `artifact add report` (free-form V1 report) are compatible deprecated aliases (ADR 0010). |
| Experimental GitHub view | **GitHub/Repo (experimental)** | `nav.repo`, `RepoView`, `/api/repo` | Depends on the external `gh` CLI, hidden from default navigation (18 views) and enabled only with `experimental.viewer.repo: true` in `.scopegrain/config.json` (19th view). |
| Ephemeral project work area | **scratch** | "scratch workspace", temporary area | `scratch` is the ephemeral `paths.scratch` path (default `.scopegrain/workspace`) holding `tmp/`, `logs/` and `scripts/`; it is NOT the enrolled workspace (`state/workspace.json`). In prose: "scratch area". |
| Content distribution | **pack** (installable unit) · **bundle** (on-disk package) · **preset** (saved selection) · **mount** (catalog enrollment) | "paquete", "extensión", "montaje" | A *pack* is packaged as a domain *bundle* (id `ecc-<kind>`), installed and mounted into the workspace catalog; a *preset* groups sources and priorities. Bare "paquete" is ambiguous: `dist pack` produces the bundle, and the session context packet is a different thing. |
| Workspace configuration | **project configuration** | config, `.scopegrain/config.json`, workspace config | Project file fixing its contract (locale, hosts, methodology, paths, versioning, catalog.selection); it always wins over global defaults; edited with `--allow-config-write` over the closed catalog or via CLI. |
| User configuration | **global user configuration** | user config, onboarding defaults, `userConfig` | Onboarding defaults in `~/.config/scopegrain/config.json` (or `$XDG_CONFIG_HOME` / `SCOPEGRAIN_USER_CONFIG`); it never overrides a workspace; edited with `--allow-global-config-write` over the closed catalog or `config set`. |
| Proposed answers for future `init` | **onboarding defaults** | answers, `--answers`, defaults | Values proposed by the global user configuration; precedence `workspace > --answers > repo-signals > user-global > policy-defaults`. |

## Notes

- English terms (`outcome`, `host`, `owner`, `gate`, `workspace`) are kept
  as-is in Spanish when they name a record, a role or a command; their
  translation is prose, not a term.
- Unqualified "captura" never means an image; for the image write
  "captura de pantalla".
- "Estado" is reserved for the task/plan lifecycle; the active-session governance view is "Gobierno" and the typed-note inbox is "Propuestas" (applied in the UI on 2026-12-18).
- Spanish viewer labels fixed by the terminology audit: `outcome`/`outcomes` (never "Resultados"), `skills` for skill resources (not "Capacidades", reserved for capabilities), `workspace`/"enrolado"/"enrolamiento" (not "espacio de trabajo"/"inscripción"), "preparación" for readiness (not "disponibilidad"), "archivo" (not "fichero"), `ownership` (not "Propiedad"), "suplantar" (not "reemplazar"/"sustituir"), "enlazado" for linked ("vinculación" is reserved for bindings), "ola" (not "oleada"), `handoff`, and "malformadas".
- Human artifact-kind labels are capitalized: "Especificación", "Diseño", "Informe" (`spec`/`design`/`report` stay as code ids). Plan statuses in Spanish UI are masculine (Activo/Bloqueado/Fallido).
- "Capturas" is not a view label: the view is "Propuestas" ("Proposals") and images are "capturas de pantalla".
