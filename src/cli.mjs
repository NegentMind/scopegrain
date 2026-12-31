// SPDX-License-Identifier: Apache-2.0
// CLI command surface. All results go to stdout as JSON; failures go to
// stderr as {error:{code,message}} with a non-zero exit code.
import readline from 'node:readline/promises';
import fs from 'node:fs';
import { err, toErrorPayload } from './core/errors.mjs';
import {
  isModuleLoadFailure, moduleLoadError,
} from './cli/module-diagnostics.mjs';
import { resolveContext } from './core/context.mjs';
import { detectProjectRoot } from './core/paths.mjs';
import { COMMAND_SPECS, WORKFLOW_ALIAS_FLAGS, helpResult, familyHelpResult,
  commandHelpResult, intentionHelpResult, isMutatingCommand } from './cli/surface.mjs';
import { projectFlag, readInputFile, readJsonInput, warnInputOutsideProject,
  withAncestorProjectRoot }
  from './cli/args.mjs';
// Command families load on demand: a one-shot invocation only pays for the
// module it actually dispatches to. Every call site is `await cmdX(...)`, so
// the wrappers are transparent. Dynamic import() is cached by the runtime, so
// sharing a module across its exports costs nothing after the first load.
async function importCliModule(spec) {
  try {
    return await import(spec);
  } catch (error) {
    throw moduleLoadError(error, { spec, baseUrl: import.meta.url });
  }
}
const lazyCmd = (spec, name) => async (...args) => (await importCliModule(spec))[name](...args);
const cmdInit = lazyCmd('./cli/init.mjs', 'cmdInit');
const cmdTask = lazyCmd('./cli/task.mjs', 'cmdTask');
const cmdCatalog = lazyCmd('./cli/catalog.mjs', 'cmdCatalog');
const cmdSkills = lazyCmd('./cli/skills.mjs', 'cmdSkills');
const cmdResource = lazyCmd('./cli/resource.mjs', 'cmdResource');
const cmdDist = lazyCmd('./cli/dist.mjs', 'cmdDist');
const cmdWorkflow = lazyCmd('./cli/workflow.mjs', 'cmdWorkflow');
const cmdPlan = lazyCmd('./cli/plan.mjs', 'cmdPlan');
const cmdArtifact = lazyCmd('./cli/artifact.mjs', 'cmdArtifact');
const cmdOwnedSpecification = lazyCmd('./cli/artifact.mjs', 'cmdOwnedSpecification');
const cmdOwnedFormalArtifact = lazyCmd('./cli/artifact.mjs', 'cmdOwnedFormalArtifact');
const cmdTypedArtifact = lazyCmd('./cli/artifact.mjs', 'cmdTypedArtifact');
const cmdConstitution = lazyCmd('./cli/artifact.mjs', 'cmdConstitution');
const cmdApproval = lazyCmd('./cli/artifact.mjs', 'cmdApproval');
const cmdContext = lazyCmd('./cli/context.mjs', 'cmdContext');
const cmdStructure = lazyCmd('./cli/structure.mjs', 'cmdStructure');
const cmdUserConfig = lazyCmd('./cli/config.mjs', 'cmdUserConfig');
const cmdWorkspace = lazyCmd('./cli/workspace.mjs', 'cmdWorkspace');
const cmdCapture = lazyCmd('./cli/capture.mjs', 'cmdCapture');
const cmdNote = lazyCmd('./cli/note.mjs', 'cmdNote');
const cmdReport = lazyCmd('./cli/report.mjs', 'cmdReport');
const cmdMemory = lazyCmd('./cli/memory.mjs', 'cmdMemory');
const cmdMetrics = lazyCmd('./cli/metrics.mjs', 'cmdMetrics');
const cmdActivity = lazyCmd('./cli/activity.mjs', 'cmdActivity');
const cmdHooks = lazyCmd('./cli/hooks.mjs', 'cmdHooks');
const cmdGoal = lazyCmd('./cli/goal.mjs', 'cmdGoal');
const cmdJournal = lazyCmd('./cli/journal.mjs', 'cmdJournal');
const cmdMigration = lazyCmd('./cli/migrations.mjs', 'cmdMigration');
const cmdVantaDB = lazyCmd('./cli/vantadb.mjs', 'cmdVantaDB');
const cmdMethodology = lazyCmd('./cli/methodology.mjs', 'cmdMethodology');
const cmdSession = lazyCmd('./cli/session.mjs', 'cmdSession');
const cmdSavepoint = lazyCmd('./cli/savepoint.mjs', 'cmdSavepoint');
const cmdAdopt = lazyCmd('./cli/lifecycle.mjs', 'cmdAdopt');
const cmdUpdate = lazyCmd('./cli/lifecycle.mjs', 'cmdUpdate');
const cmdBackup = lazyCmd('./cli/lifecycle.mjs', 'cmdBackup');
const cmdRestore = lazyCmd('./cli/lifecycle.mjs', 'cmdRestore');
const cmdUninstall = lazyCmd('./cli/lifecycle.mjs', 'cmdUninstall');
const cmdHelper = lazyCmd('./cli/lifecycle.mjs', 'cmdHelper');
const cmdTools = lazyCmd('./cli/tools.mjs', 'cmdTools');
const cmdHost = lazyCmd('./cli/lifecycle.mjs', 'cmdHost');
const cmdAssess = lazyCmd('./cli/assess.mjs', 'cmdAssess');
const cmdInvestigate = lazyCmd('./cli/assess.mjs', 'cmdInvestigate');
const cmdVerify = lazyCmd('./cli/verify.mjs', 'cmdVerify');
const cmdRule = lazyCmd('./cli/rule.mjs', 'cmdRule');
const cmdView = lazyCmd('./cli/view.mjs', 'cmdView');
const cmdWorktree = lazyCmd('./cli/worktree.mjs', 'cmdWorktree');

// Documented-surface anchor only: docs-cli-drift parses this literal
// (extractCliVerbs) and tests/cli-modularization asserts it stays in parity
// with COMMAND_SPECS. Dispatch below reads COMMAND_SPECS directly, so a new
// canonical verb is reachable without a hand copy here. Exported so the
// anchor is a real module binding instead of dead code.
export const COMMANDS = {
  inspect: COMMAND_SPECS['inspect'],
  init: COMMAND_SPECS['init'],
  doctor: COMMAND_SPECS['doctor'],
  mcp: COMMAND_SPECS['mcp'],
  'workspace show': COMMAND_SPECS['workspace show'],
  'workspace init': COMMAND_SPECS['workspace init'],
  'workspace register': COMMAND_SPECS['workspace register'],
  'journal list': COMMAND_SPECS['journal list'],
  'journal show': COMMAND_SPECS['journal show'],
  'journal recover': COMMAND_SPECS['journal recover'],
  'journal checkpoint': COMMAND_SPECS['journal checkpoint'],
  'journal rotate-key': COMMAND_SPECS['journal rotate-key'],
  'journal verify': COMMAND_SPECS['journal verify'],
  'journal export-anchor': COMMAND_SPECS['journal export-anchor'],
  'journal verify-anchor': COMMAND_SPECS['journal verify-anchor'],
  'journal export-telemetry': COMMAND_SPECS['journal export-telemetry'],
  'journal verify-telemetry': COMMAND_SPECS['journal verify-telemetry'],
  'journal export-siem': COMMAND_SPECS['journal export-siem'],
  'journal compact': COMMAND_SPECS['journal compact'],
  'journal legal-hold place': COMMAND_SPECS['journal legal-hold place'],
  'journal legal-hold list': COMMAND_SPECS['journal legal-hold list'],
  'journal legal-hold release': COMMAND_SPECS['journal legal-hold release'],
  'migration create': COMMAND_SPECS['migration create'],
  'migration list': COMMAND_SPECS['migration list'],
  'migration show': COMMAND_SPECS['migration show'],
  'migration apply': COMMAND_SPECS['migration apply'],
  'structure scan': COMMAND_SPECS['structure scan'],
  'structure status': COMMAND_SPECS['structure status'],
  'structure show': COMMAND_SPECS['structure show'],
  'structure refresh': COMMAND_SPECS['structure refresh'],
  'vantadb setup': COMMAND_SPECS['vantadb setup'],
  'vantadb status': COMMAND_SPECS['vantadb status'],
  'vantadb sync': COMMAND_SPECS['vantadb sync'],
  'vantadb get': COMMAND_SPECS['vantadb get'],
  'vantadb search': COMMAND_SPECS['vantadb search'],
  'vantadb list': COMMAND_SPECS['vantadb list'],
  'vantadb reinforce': COMMAND_SPECS['vantadb reinforce'],
  'vantadb recall': COMMAND_SPECS['vantadb recall'],
  'vantadb context': COMMAND_SPECS['vantadb context'],
  'vantadb distill': COMMAND_SPECS['vantadb distill'],
  'vantadb sync-memory': COMMAND_SPECS['vantadb sync-memory'],
  'vantadb sync-persona': COMMAND_SPECS['vantadb sync-persona'],
  'capture create': COMMAND_SPECS['capture create'],
  'capture show': COMMAND_SPECS['capture show'],
  'note create': COMMAND_SPECS['note create'],
  'note show': COMMAND_SPECS['note show'],
  'note list': COMMAND_SPECS['note list'],
  'note links': COMMAND_SPECS['note links'],
  'note search': COMMAND_SPECS['note search'],
  'task create': COMMAND_SPECS['task create'],
  'task list': COMMAND_SPECS['task list'],
  'task meta': COMMAND_SPECS['task meta'],
  'task repair': COMMAND_SPECS['task repair'],
  'task authorize': COMMAND_SPECS['task authorize'],
  'task reassess': COMMAND_SPECS['task reassess'],
  'task link-suggest': COMMAND_SPECS['task link-suggest'],
  'task link': COMMAND_SPECS['task link'],
  'task unlink': COMMAND_SPECS['task unlink'],
  'task disposition': COMMAND_SPECS['task disposition'],
  'task note': COMMAND_SPECS['task note'],
  'task step': COMMAND_SPECS['task step'],
  'task show': COMMAND_SPECS['task show'],
  'task activate': COMMAND_SPECS['task activate'],
  'task active': COMMAND_SPECS['task active'],
  'task deactivate': COMMAND_SPECS['task deactivate'],
  'task transition': COMMAND_SPECS['task transition'],
  'task doc': COMMAND_SPECS['task doc'],
  'task converge': COMMAND_SPECS['task converge'],
  'task analyze': COMMAND_SPECS['task analyze'],
  'task checklist': COMMAND_SPECS['task checklist'],
  'plan run': COMMAND_SPECS['plan run'],
  'plan stories': COMMAND_SPECS['plan stories'],
  'plan doc': COMMAND_SPECS['plan doc'],
  'specification clarify': COMMAND_SPECS['specification clarify'],
  'constitution show': COMMAND_SPECS['constitution show'],
  'constitution set': COMMAND_SPECS['constitution set'],
  'config path': COMMAND_SPECS['config path'],
  'config show': COMMAND_SPECS['config show'],
  'config set': COMMAND_SPECS['config set'],
  context: COMMAND_SPECS['context'],
  'task check-action': COMMAND_SPECS['task check-action'],
  'task suggest': COMMAND_SPECS['task suggest'],
  'task gate': COMMAND_SPECS['task gate'],
  'memory add': COMMAND_SPECS['memory add'],
  'memory list': COMMAND_SPECS['memory list'],
  'memory proposals': COMMAND_SPECS['memory proposals'],
  'goal create': COMMAND_SPECS['goal create'],
  'goal list': COMMAND_SPECS['goal list'],
  'goal show': COMMAND_SPECS['goal show'],
  'goal transition': COMMAND_SPECS['goal transition'],
  'goal update': COMMAND_SPECS['goal update'],
  metrics: COMMAND_SPECS['metrics'],
  'report save': COMMAND_SPECS['report save'],
  'report list': COMMAND_SPECS['report list'],
  'activity record': COMMAND_SPECS['activity record'],
  'hooks install': COMMAND_SPECS['hooks install'],
  'hooks uninstall': COMMAND_SPECS['hooks uninstall'],
  'hooks halt': COMMAND_SPECS['hooks halt'],
  'hooks resume': COMMAND_SPECS['hooks resume'],
  'specification create': COMMAND_SPECS['specification create'],
  'specification show': COMMAND_SPECS['specification show'],
  'design create': COMMAND_SPECS['design create'],
  'design show': COMMAND_SPECS['design show'],
  'outcome create': COMMAND_SPECS['outcome create'],
  'outcome show': COMMAND_SPECS['outcome show'],
  'approval target': COMMAND_SPECS['approval target'],
  'approval create': COMMAND_SPECS['approval create'],
  'approval show': COMMAND_SPECS['approval show'],
  'approval answer': COMMAND_SPECS['approval answer'],
  'methodology check': COMMAND_SPECS['methodology check'],
  'catalog list': COMMAND_SPECS['catalog list'],
  'catalog show': COMMAND_SPECS['catalog show'],
  'catalog check': COMMAND_SPECS['catalog check'], 'catalog select': COMMAND_SPECS['catalog select'],
  'resource search': COMMAND_SPECS['resource search'],
  'resource diagnose': COMMAND_SPECS['resource diagnose'],
  'resource restore-plan': COMMAND_SPECS['resource restore-plan'],
  'resource restore': COMMAND_SPECS['resource restore'],
  'resource ecc-convert': COMMAND_SPECS['resource ecc-convert'],
  'catalog legacy': COMMAND_SPECS['catalog legacy'],
  'catalog legacy-show': COMMAND_SPECS['catalog legacy-show'],
  'skills index': COMMAND_SPECS['skills index'],
  'skills status': COMMAND_SPECS['skills status'],
  'skills list': COMMAND_SPECS['skills list'],
  'skills show': COMMAND_SPECS['skills show'],
  'skills search': COMMAND_SPECS['skills search'],
  'dist run': COMMAND_SPECS['dist run'],
  'dist stack': COMMAND_SPECS['dist stack'],
  'dist compose': COMMAND_SPECS['dist compose'],
  'dist validate': COMMAND_SPECS['dist validate'],
  'dist bundle-validate': COMMAND_SPECS['dist bundle-validate'],
  'dist extension-register': COMMAND_SPECS['dist extension-register'],
  'dist extension-list': COMMAND_SPECS['dist extension-list'],
  'dist extension-activate': COMMAND_SPECS['dist extension-activate'],
  'dist extension-deactivate': COMMAND_SPECS['dist extension-deactivate'],
  'dist bundle-install': COMMAND_SPECS['dist bundle-install'],
  'dist bundle-mount': COMMAND_SPECS['dist bundle-mount'],
  'dist bundle-unmount': COMMAND_SPECS['dist bundle-unmount'],
  'dist bundle-uninstall': COMMAND_SPECS['dist bundle-uninstall'],
  'dist mounted-list': COMMAND_SPECS['dist mounted-list'],
  'dist selftest': COMMAND_SPECS['dist selftest'],
  'dist journal': COMMAND_SPECS['dist journal'],
  'dist pack': COMMAND_SPECS['dist pack'],
  'dist extension-remove': COMMAND_SPECS['dist extension-remove'],
  'dist preset-remove': COMMAND_SPECS['dist preset-remove'],
  'dist preset-register': COMMAND_SPECS['dist preset-register'],
  'dist preset-list': COMMAND_SPECS['dist preset-list'],
  workflow: COMMAND_SPECS['workflow'],
  'plan create': COMMAND_SPECS['plan create'],
  'plan list': COMMAND_SPECS['plan list'],
  'plan show': COMMAND_SPECS['plan show'],
  'plan next': COMMAND_SPECS['plan next'],
  'plan status': COMMAND_SPECS['plan status'],
  'plan validate': COMMAND_SPECS['plan validate'],
  'plan preview': COMMAND_SPECS['plan preview'],
  'plan update': COMMAND_SPECS['plan update'],
  'plan conclude': COMMAND_SPECS['plan conclude'],
  'plan merge-step': COMMAND_SPECS['plan merge-step'],
  'artifact add': COMMAND_SPECS['artifact add'],
  'artifact list': COMMAND_SPECS['artifact list'],
  'artifact show': COMMAND_SPECS['artifact show'],
  'session create': COMMAND_SPECS['session create'],
  'session show': COMMAND_SPECS['session show'],
  'session record': COMMAND_SPECS['session record'],
  'session resume': COMMAND_SPECS['session resume'],
  'savepoint save': COMMAND_SPECS['savepoint save'],
  'savepoint show': COMMAND_SPECS['savepoint show'],
  adopt: COMMAND_SPECS['adopt'],
  update: COMMAND_SPECS['update'],
  backup: COMMAND_SPECS['backup'],
  restore: COMMAND_SPECS['restore'],
  uninstall: COMMAND_SPECS['uninstall'],
  investigate: COMMAND_SPECS['investigate'],
  assess: COMMAND_SPECS['assess'],
  'host activate': COMMAND_SPECS['host activate'],
  'host manifest': COMMAND_SPECS['host manifest'],
  'host parity': COMMAND_SPECS['host parity'],
  'host gate': COMMAND_SPECS['host gate'],
  'helper install': COMMAND_SPECS['helper install'],
  'helper list': COMMAND_SPECS['helper list'],
  'tools list': COMMAND_SPECS['tools list'],
  'tools show': COMMAND_SPECS['tools show'],
  'tools register': COMMAND_SPECS['tools register'],
  'tools remove': COMMAND_SPECS['tools remove'],
  'tools discover': COMMAND_SPECS['tools discover'],
  'capture proposals': COMMAND_SPECS['capture proposals'],
  'capture review': COMMAND_SPECS['capture review'],
  'verify list': COMMAND_SPECS['verify list'],
  'verify add': COMMAND_SPECS['verify add'],
  'verify approve': COMMAND_SPECS['verify approve'],
  'verify discover': COMMAND_SPECS['verify discover'],
  'verify approve-discovered': COMMAND_SPECS['verify approve-discovered'],
  'verify run': COMMAND_SPECS['verify run'],
  'eval replay': COMMAND_SPECS['eval replay'],
  'rule list': COMMAND_SPECS['rule list'],
  'rule show': COMMAND_SPECS['rule show'],
  'rule propose': COMMAND_SPECS['rule propose'],
  'rule approve': COMMAND_SPECS['rule approve'],
  'rule archive': COMMAND_SPECS['rule archive'],
  'rule import': COMMAND_SPECS['rule import'],
  view: COMMAND_SPECS['view'],
  'worktree create': COMMAND_SPECS['worktree create'],
  'worktree list': COMMAND_SPECS['worktree list'],
  'worktree remove': COMMAND_SPECS['worktree remove'],
  'worktree sync': COMMAND_SPECS['worktree sync'],
};

const VALUE_FLAGS = new Set([
  '--project', '--config', '--answers', '--evidence',
  '--title', '--contract', '--author', '--scope', '--revision',
  '--input', '--task', '--mode', '--host', '--profile', '--limit',
  '--query', '--interaction', '--spec', '--design', '--plan', '--to',
  '--outcome-evidence', '--from', '--surface', '--since-sequence', '--port',
  '--command', '--timeout', '--version', '--storage', '--binary',
  '--install-dir', '--namespace', '--key', '--top-k', '--record-id',
  '--reason', '--by', '--log', '--tail', '--backlog', '--status', '--index',
  '--text', '--outcome', '--cursor', '--arguments', '--script', '--state', '--priority',
  '--assessment', '--source', '--out', '--registry', '--op', '--id',
  '--token-limit', '--hosts', '--structure-debounce', '--fields',
  '--actor', '--reference', '--expect-digest', '--kind', '--baseline',
  '--min', '--expect-exit', '--expect-stdout', '--expect-stderr', '--skills', '--phase', '--token-budget', '--clear',
  '--action', '--agent',
  '--branch', '--base', '--path', '--plan', '--integration-branch',
  '--recipient', '--encrypt-file', '--decrypt-file',
  '--owner', '--expected-hold-digest', '--format', '--from-sequence', '--to-sequence', '--shell', '--with', '--hook-profile', '--days', '--tools',
  '--entry', '--name', '--purpose', '--root', '--category', '--tag', '--data',
]);
const BOOL_FLAGS = new Set([
  '--apply', '--approve', '--help', '--owned', '--save', '--fail-on-error',
  '--reconcile', '--defaults', '--probe', '--diff', '--no-vantadb',
  '--record', '--keep-files', '--no-resume', '--lazy', '--full', '--no-structure', '--repin', '--retire-pending',
  '--all', '--all-hosts', '--allow-write', '--allow-config-write', '--allow-data-write', '--allow-global-config-write', '--compact', '--skip-chain-scan', '--explain', '--gate', '--partial', '--report', '--no-reload', '--gate-only',
  '--install-hooks', '--waves', '--http', '--pr', '--encrypt', '--programmed', '--guided', '--personal', '--usage', '--summary',
  '--print-template',
]);
const REJECTED_FLAGS = new Set(['--yes', '--force']);
const VERSION_FLAGS = new Set(['--version', '-v', '-V']);

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  // Unknown-flag errors are deferred so an explicit --help still wins:
  // `cmd --help --typo` prints that verb's help instead of failing.
  // Structurally broken argv (missing/empty value, --yes/--force) still
  // throws immediately — help never masks a malformed command line.
  const unknownFlags = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // GNU separator: everything after a bare `--` is positional, even
    // strings that look like flags.
    if (a === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a === '-h') {
      flags['--help'] = true;
      continue;
    }
    if (REJECTED_FLAGS.has(a)) {
      throw err('INVALID_ARGS',
        `${a} is not supported; confirmation is always explicit`);
    }
    if (BOOL_FLAGS.has(a)) {
      flags[a] = true;
    } else if (VALUE_FLAGS.has(a)) {
      const next = argv[i + 1];
      if (typeof next !== 'string' || next.startsWith('--')) {
        throw err('INVALID_ARGS', `${a} requires a value`);
      }
      flags[a] = argv[++i];
    } else if (typeof a !== 'string') {
      // Programmatic callers (tests, embedders) may pass non-string argv
      // elements; reject structurally instead of crashing on .startsWith.
      throw err('INVALID_ARGS',
        `argv[${i}] must be a string; got ${a === null ? 'null' : typeof a}`);
    } else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq <= 2) {
        unknownFlags.push(err('INVALID_ARGS', `unknown flag ${a}`));
        continue;
      }
      const name = a.slice(0, eq);
      if (REJECTED_FLAGS.has(name)) {
        throw err('INVALID_ARGS',
          `${name} is not supported; confirmation is always explicit`);
      }
      if (BOOL_FLAGS.has(name)) {
        throw err('INVALID_ARGS', `${name} does not take a value`);
      }
      if (!VALUE_FLAGS.has(name)) {
        unknownFlags.push(err('INVALID_ARGS', `unknown flag ${a}`));
        continue;
      }
      flags[name] = a.slice(eq + 1);
    } else if (a.startsWith('-') && a !== '-') {
      // A single-dash token is a flag, never a positional: `task show -x`
      // must fail as an unknown flag instead of resolving "-x" as an ID.
      // A bare `-` stays positional: it is the documented "active task"
      // sentinel (`task gate - <action>`). A bare `--` remains the escape
      // hatch for any other leading-dash positional.
      unknownFlags.push(err('INVALID_ARGS', `unknown flag ${a}`));
    } else {
      positional.push(a);
    }
  }
  return { flags, positional, unknownFlags };
}

// Family -> subcommand names, derived from the canonical spec table so both
// dispatch and the "missing subcommand" error stay free of a hand copy.
const FAMILIES = new Map();
for (const key of Object.keys(COMMAND_SPECS)) {
  const space = key.indexOf(' ');
  if (space < 0) continue;
  const family = key.slice(0, space);
  if (!FAMILIES.has(family)) FAMILIES.set(family, []);
  FAMILIES.get(family).push(key.slice(space + 1));
}

export async function run(argv, io) {
  try {
    if (VERSION_FLAGS.has(argv[0])) {
      // `--version junk` fails instead of silently falling back to help.
      if (argv.length > 1) {
        throw err('INVALID_ARGS',
          `--version takes no arguments; got '${argv[1]}'`);
      }
      const pkg = JSON.parse(fs.readFileSync(
        new URL('../package.json', import.meta.url), 'utf8'));
      io.stdout(JSON.stringify({
        name: pkg.name,
        version: pkg.version,
        node: process.version,
      }, null, 2));
      return 0;
    }
    if (argv.length === 1 && argv[0] === '-h') {
      io.stdout(JSON.stringify(helpResult(), null, 2));
      return 0;
    }

    const { flags, positional, unknownFlags } = parseArgs(argv);
    if (positional.length === 0 || positional[0] === 'help') {
      // A bare flag is not a command (`scopegrain -x` fails, not helps); `help [words...]` is the intention guide, not a surface verb.
      if (unknownFlags.length > 0 && positional[0] !== 'help') throw unknownFlags[0];
      io.stdout(JSON.stringify(positional[0] === 'help' ? intentionHelpResult(positional.slice(1)) : helpResult(), null, 2));
      return 0;
    }
    // An empty --project is malformed argv: reject it before resolution or
    // any catalog/context work, and never let --help mask it.
    if (flags['--project'] === '') {
      throw err('INVALID_ARGS', '--project requires a non-empty path');
    }
    let cmdKey;
    let spec;
    let aliasCommand = null;
    const threeKey = positional.length >= 3
      ? positional.slice(0, 3).join(' ') : null;
    if (threeKey !== null && Object.hasOwn(COMMAND_SPECS, threeKey)) {
      // Longest match wins: three-token verbs (journal legal-hold place)
      // bind before the two-token family reading of the same prefix.
      cmdKey = threeKey;
      spec = COMMAND_SPECS[cmdKey];
    } else if (FAMILIES.has(positional[0])) {
      cmdKey = `${positional[0]} ${positional[1] || ''}`.trim();
      spec = COMMAND_SPECS[cmdKey];
    } else if (Object.hasOwn(COMMAND_SPECS, positional[0])) {
      cmdKey = positional[0];
      spec = COMMAND_SPECS[cmdKey];
    } else {
      // Aliases derive from canonical catalog command ids; catalog is only
      // loaded on this path so inspect/init stay independent of it. With
      // --project the alias set comes from the workspace snapshot.
      const { loadCatalog, loadWorkspaceCatalog } =
        await importCliModule('./core/catalog.mjs');
      // A detected ancestor project also binds the workspace snapshot;
      // a broken detected config falls back to the installation
      // catalog and the real error surfaces at context resolution.
      const aliasProject = flags['--project']
        ?? detectProjectRoot(process.cwd());
      let cat = null;
      if (aliasProject) {
        try {
          cat = loadWorkspaceCatalog(resolveContext({
            project: aliasProject, config: flags['--config'] }));
        } catch (e) {
          if (flags['--project']) throw e;
          cat = null;
        }
      }
      cat = cat ?? loadCatalog({});
      if (cat.byKey.has(`command/${positional[0]}`.toLowerCase())
          || cat.aliases?.some(
            (a) => a.kind === 'command'
              && a.id.toLowerCase() === positional[0].toLowerCase())) {
        aliasCommand = positional[0];
        cmdKey = positional[0];
        spec = { flags: WORKFLOW_ALIAS_FLAGS, pos: 0,
          usage: `${positional[0]} --project PATH [--mode M] [--task UUID] [--host H] [--profile ID] [--arguments TEXT] [--script PATH] [--full]` };
      }
    }
    if (!spec) {
      if (flags['--help']) {
        io.stdout(JSON.stringify(FAMILIES.has(positional[0])
          ? familyHelpResult(positional[0]) : helpResult(), null, 2));
        return 0;
      }
      const family = FAMILIES.get(positional[0]);
      if (family) {
        throw err('INVALID_ARGS', positional.length === 1
          ? `${positional[0]} requires a subcommand; valid: ${family.join(', ')}`
          : `unknown subcommand '${positional[1]}' for ${positional[0]}; valid: ${family.join(', ')}`);
      }
      throw err('INVALID_ARGS',
        `unknown command '${positional.slice(0, 2).join(' ')}'; run scopegrain --help`);
    }
    if (flags['--help']) {
      const help = commandHelpResult(cmdKey);
      if (aliasCommand !== null) {
        help.description = 'catalog command alias resolved to a workflow packet';
      }
      io.stdout(JSON.stringify(help, null, 2));
      return 0;
    }
    // Unknown and inapplicable flags fail only after --help had its chance.
    if (unknownFlags.length > 0) throw unknownFlags[0];
    for (const name of Object.keys(flags)) {
      if (!spec.flags.includes(name)) {
        throw err('INVALID_ARGS', `${name} is not valid for ${cmdKey}`);
      }
    }
    const isAlias = aliasCommand !== null;
    const rest = positional.slice(cmdKey.split(' ').length);
    const [minP, maxP] = spec.pos === -1 ? [0, 1] : [spec.pos, spec.pos];
    if (rest.length < minP || rest.length > maxP) {
      throw err('INVALID_ARGS',
        `wrong argument count for ${cmdKey}: ${spec.usage}`);
    }
    // --print-template: print the verb's input template/schema guide and
    // exit without reading input or writing anything.
    if (flags['--print-template'] === true) {
      if (Object.hasOwn(flags, '--input') || Object.hasOwn(flags, '--data')) {
        throw err('INVALID_ARGS',
          '--print-template is mutually exclusive with --input and --data');
      }
      if (!spec.flags.includes('--input')) {
        throw err('INVALID_ARGS',
          `--print-template is not valid for ${cmdKey}`);
      }
      let templateResult;
      if (cmdKey === 'task create') {
        const { taskCreateTemplate } =
          await importCliModule('./cli/templates.mjs');
        const ctx = resolveContext({
          project: projectFlag(flags), config: flags['--config'],
        });
        templateResult = taskCreateTemplate(ctx);
      } else {
        const help = commandHelpResult(cmdKey);
        templateResult = {
          command: cmdKey,
          template: 'input-schema-guide',
          inputSchema: help.inputSchema,
          requiredFlags: help.requiredFlags,
          usage: help.usage,
          example: help.example,
          notes: [
            'pass the JSON document with --input FILE, --input - (stdin) or --data JSON',
          ],
        };
      }
      io.stdout(JSON.stringify(templateResult, null, 2));
      return 0;
    }
    // SEC-06: capture the ancestor-detected root before dispatch so a
    // mutating verb that bound its project implicitly can disclose it.
    const ancestorProjectRoot = flags['--project'] === undefined
      ? detectProjectRoot(process.cwd()) : null;
    // SEC-04: warn before dispatch (argv already validated, so --help and
    // usage errors stay warning-free) — a dispatch failure can no longer
    // swallow the outside-project notice.
    warnInputOutsideProject(io, cmdKey, spec, flags, rest);
    let result;
    if (cmdKey === 'inspect') {
      const project = projectFlag(flags);
      if (flags['--save'] === true) {
        // Persistence reuses the existing repin machinery: preview by
        // default, --apply writes config.discovery + discovery.json.
        const { repinDiscovery } = await importCliModule('./core/bootstrap.mjs');
        result = repinDiscovery({
          projectRoot: project,
          configRel: flags['--config'],
          apply: flags['--apply'] === true,
        });
      } else {
        if (flags['--apply'] === true) {
          throw err('INVALID_ARGS', '--apply requires --save for inspect');
        }
        if (flags['--config'] !== undefined) {
          throw err('INVALID_ARGS', '--config requires --save for inspect');
        }
        result = (await importCliModule('./discovery/inspect.mjs'))
          .inspectProject(project);
      }
    } else if (cmdKey === 'init') {
      result = await cmdInit(flags, io);
    } else if (cmdKey === 'doctor') {
      const doctorCtx = resolveContext({
        project: projectFlag(flags),
        config: flags['--config'],
      });
      if (flags['--programmed'] === true) {
        const { runDoctorProgrammed } =
          await importCliModule('./cli/programmed.mjs');
        result = await runDoctorProgrammed(doctorCtx, io);
      } else {
        const { runDoctor } = await importCliModule('./core/doctor.mjs');
        const { withBackupDoctorCheck } =
          await importCliModule('./cli/backup-crypto.mjs');
        result = withBackupDoctorCheck(runDoctor(doctorCtx), doctorCtx);
      }
    } else if (cmdKey === 'mcp') {
      const { startMCPServer } = await importCliModule('./mcp/server.mjs');
      await startMCPServer({
        project: projectFlag(flags),
        config: flags['--config'],
        http: flags['--http'] === true,
        allowWrite: flags['--allow-write'] === true,
        profile: flags['--tools'],
      });
      return 0;
    } else if (isAlias) {
      result = await cmdWorkflow(aliasCommand, flags);
    } else if (cmdKey === 'workflow') {
      result = await cmdWorkflow(rest[0], flags);
    } else if (cmdKey === 'context') {
      result = await cmdContext(flags);
    } else if (cmdKey.startsWith('task ')) {
      result = await cmdTask(cmdKey.slice(5), rest, flags, io);
    } else if (cmdKey.startsWith('workspace ')) {
      result = await cmdWorkspace(cmdKey.slice(10), flags);
    } else if (cmdKey.startsWith('journal ')) {
      result = await cmdJournal(cmdKey.slice(8), rest, flags, io);
    } else if (cmdKey.startsWith('migration ')) {
      result = await cmdMigration(cmdKey.slice(10), rest, flags);
    } else if (cmdKey.startsWith('structure ')) {
      result = await cmdStructure(cmdKey.slice(10), flags);
    } else if (cmdKey.startsWith('config ')) {
      result = await cmdUserConfig(cmdKey.slice(7), flags);
    } else if (cmdKey.startsWith('vantadb ')) {
      result = await cmdVantaDB(cmdKey.slice(8), rest, flags);
    } else if (cmdKey.startsWith('capture ')) {
      result = await cmdCapture(cmdKey.slice(8), rest, flags);
    } else if (cmdKey.startsWith('note ')) {
      result = await cmdNote(cmdKey.slice(5), rest, flags);
    } else if (cmdKey.startsWith('catalog ')) {
      result = await cmdCatalog(cmdKey.slice(8), rest, flags);
    } else if (cmdKey.startsWith('skills ')) {
      result = await cmdSkills(cmdKey.slice(7), rest, flags);
    } else if (cmdKey.startsWith('dist ')) {
      result = await cmdDist(cmdKey.slice(5), rest, flags);
    } else if (cmdKey.startsWith('resource ')) {
      result = await cmdResource(cmdKey.slice(9), rest, flags);
    } else if (cmdKey.startsWith('plan ')) {
      result = await cmdPlan(cmdKey.slice(5), rest, flags, io);
    } else if (cmdKey.startsWith('artifact ')) {
      result = await cmdArtifact(cmdKey.slice(9), rest, flags);
    } else if (['specification', 'design', 'outcome'].includes(positional[0])
        && flags['--owned']) {
      // One routing rule for all three families: --owned explicitly selects
      // the journal-backed owned store; without it the typed artifact store
      // is read (specification/design/outcome show).
      result = positional[0] === 'specification'
        ? await cmdOwnedSpecification(positional[1], rest, flags)
        : await cmdOwnedFormalArtifact(positional[0], positional[1], rest, flags);
    } else if (['specification', 'design', 'outcome'].includes(positional[0])) {
      result = await cmdTypedArtifact(positional[0], positional[1], rest, flags);
    } else if (cmdKey.startsWith('approval ')) {
      result = await cmdApproval(cmdKey.slice(9), rest, flags);
    } else if (cmdKey === 'methodology check') {
      result = await cmdMethodology(rest, flags);
    } else if (cmdKey.startsWith('constitution ')) {
      result = await cmdConstitution(cmdKey.slice(13), flags);
    } else if (cmdKey === 'adopt') {
      result = await cmdAdopt(flags);
    } else if (cmdKey === 'update') {
      result = await cmdUpdate(flags);
    } else if (cmdKey === 'backup') {
      result = await cmdBackup(flags);
    } else if (cmdKey === 'restore') {
      result = await cmdRestore(flags);
    } else if (cmdKey === 'uninstall') {
      result = await cmdUninstall(flags);
    } else if (cmdKey === 'investigate') {
      result = await cmdInvestigate(flags);
    } else if (cmdKey === 'assess') {
      result = await cmdAssess(flags);
    } else if (cmdKey === 'view') {
      result = await cmdView(flags, io);
    } else if (cmdKey.startsWith('verify ')) {
      result = await cmdVerify(cmdKey.slice(7), rest, flags, io);
    } else if (cmdKey.startsWith('rule ')) {
      result = await cmdRule(cmdKey.slice(5), rest, flags, io);
    } else if (cmdKey === 'eval replay') {
      const { replayEval } = await importCliModule('./core/eval-replay.mjs');
      const ctx = resolveContext({
        project: projectFlag(flags), config: flags['--config'],
      });
      const fixture = readJsonInput(flags, 'eval fixture');
      const baseline = flags['--baseline'] !== undefined
        ? readInputFile(flags['--baseline'], 'eval baseline')
        : undefined;
      result = await replayEval(ctx, fixture, { baseline });
    } else if (cmdKey.startsWith('memory ')) {
      result = await cmdMemory(cmdKey.slice(7), flags);
    } else if (cmdKey.startsWith('goal ')) {
      result = await cmdGoal(cmdKey.slice(5), rest, flags);
    } else if (cmdKey === 'metrics') {
      result = await cmdMetrics(flags);
    } else if (cmdKey.startsWith('report ')) {
      result = await cmdReport(cmdKey.slice(7), flags);
    } else if (cmdKey.startsWith('activity ')) {
      result = await cmdActivity(cmdKey.slice(9), flags);
    } else if (cmdKey.startsWith('hooks ')) {
      result = await cmdHooks(cmdKey.slice(6), flags);
    } else if (cmdKey.startsWith('host ')) {
      result = await cmdHost(cmdKey.slice(5), flags);
    } else if (cmdKey.startsWith('helper ')) {
      result = await cmdHelper(cmdKey.slice(7), flags);
    } else if (cmdKey.startsWith('tools ')) {
      result = await cmdTools(cmdKey.slice(6), rest, flags);
    } else if (cmdKey.startsWith('session ')) {
      result = await cmdSession(cmdKey.slice(8), rest, flags);
    } else if (cmdKey.startsWith('savepoint ')) {
      result = await cmdSavepoint(cmdKey.slice(10), rest, flags);
    } else if (cmdKey.startsWith('worktree ')) {
      result = await cmdWorktree(cmdKey.slice(9), rest, flags);
    } else {
      throw err('INVALID_ARGS', `unknown command '${cmdKey}'`);
    }
    // SEC-06: disclose the ancestor-bound root on mutating results.
    if (ancestorProjectRoot !== null && isMutatingCommand(cmdKey, flags)) {
      result = withAncestorProjectRoot(result, ancestorProjectRoot);
    }
    // --fields CSV: top-level key projection for large packets
    // (context/workflow whitelist the flag; other verbs reject it).
    if (flags['--fields'] !== undefined && result !== null
        && typeof result === 'object' && !Array.isArray(result)) {
      const keep = flags['--fields'].split(',')
        .map((s) => s.trim()).filter(Boolean);
      result = Object.fromEntries(
        keep.filter((k) => Object.hasOwn(result, k))
          .map((k) => [k, result[k]]));
    }
    io.stdout(JSON.stringify(result, null, flags['--compact'] || result?.summary === true ? 0 : 2));
    // Commands may request a specific success-path exit code through
    // io.exitCode (verify run --fail-on-error); absent means 0.
    return Number.isInteger(io.exitCode) ? io.exitCode : 0;
  } catch (e) {

    // A module that failed to load (for example a concurrent edit leaves
    // a syntax error in a command dependency) arrives here as a raw Node
    // error. Convert it into a safe, actionable envelope naming the module
    // instead of the opaque `internal error`, preserving fail-closed exit 1.
    const failure = isModuleLoadFailure(e) ? moduleLoadError(e) : e;
    const payload = toErrorPayload(failure);
    if (failure.conflicts) payload.conflicts = failure.conflicts;
    io.stderr(JSON.stringify({ error: payload }, null, 2));
    // Usage errors exit 2 (the common CLI convention); every other
    // failure keeps exit 1. task gate's documented contract reserves
    // 2 for deny on the success path — a usage-error 2 is equally
    // fail-closed for a host hook.
    return failure && failure.code === 'INVALID_ARGS' ? 2 : 1;
  } finally {
    if (typeof io.close === 'function') io.close();
  }
}

// Default IO bound to real stdio; the interactive ask uses readline.
export function defaultIO() {
  // A consumer that truncates the stream (`| head`, `| Select -First`)
  // raises EPIPE on the next write — exit cleanly instead of crashing
  // with an unhandled 'error' event. Other stream errors still throw.
  process.stdout.on('error', (e) => {
    if (e && e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  process.stderr.on('error', (e) => {
    if (e && e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  let rl = null;
  return {
    isTTY: !!process.stdin.isTTY,
    stdout: (s) => process.stdout.write(s + '\n'),
    stderr: (s) => process.stderr.write(s + '\n'),
    ask: async (label, def) => {
      rl = rl || readline.createInterface({
        // Two-stream rule: prompts are UI noise and belong to stderr so
        // stdout never carries anything but the result JSON.
        input: process.stdin, output: process.stderr,
      });
      const suffix = def ? ` [${def}]` : '';
      const answer = await rl.question(`${label}${suffix}: `);
      return answer.trim() === '' ? (def || '') : answer.trim();
    },
    close: () => { if (rl) rl.close(); },
  };
}
