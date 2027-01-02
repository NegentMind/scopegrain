// SPDX-License-Identifier: Apache-2.0

import { TOKEN_ESTIMATOR } from '../core/tokens.mjs';

// Per-command flag whitelist and exact positional count (after 'task <sub>').
export const COMMAND_SPECS = {
  inspect: {
    flags: ['--project', '--config', '--save', '--apply'], pos: 0,
    usage: 'inspect --project PATH [--config REL] [--save [--apply]]',
  },
  init: {
    flags: ['--project', '--config', '--answers', '--defaults', '--all-hosts', '--apply', '--repin', '--install-hooks', '--guided', '--personal', '--scope', '--hosts', '--hook-profile', '--surface', '--profile', '--with'],
    pos: 0,
    usage: 'init --project PATH [--config REL] [--answers FILE | --defaults [--all-hosts]] [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME...]] [--repin] [--install-hooks] [--guided [--personal] [--scope user|project|local] [--hosts CSV] [--hook-profile off|minimal|standard|strict] [--surface X]] [--apply]',
  },
  doctor: {
    flags: ['--project', '--config', '--programmed'],
    pos: 0,
    usage: 'doctor --project PATH [--config REL] [--programmed]',
  },
  mcp: {
    flags: ['--project', '--config', '--http', '--allow-write', '--tools'],
    pos: 0,
    usage: 'mcp --project PATH [--config REL] [--http] [--allow-write] [--tools core|full]',
  },
  'workspace show': {
    flags: ['--project', '--config', '--owned'], pos: 0,
    usage: 'workspace show --project PATH [--config REL] [--owned]',
  },
  'workspace init': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'workspace init --project PATH [--config REL] [--input FILE] [--owned] [--apply]',
  },
  'workspace register': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'workspace register --project PATH [--config REL] [--apply]',
  },
  'journal list': {
    flags: ['--project', '--config', '--since-sequence', '--limit'], pos: 0,
    usage: 'journal list --project PATH [--config REL] [--since-sequence N] [--limit N]',
  },
  'journal show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'journal show OPERATION --project PATH [--config REL]',
  },
  'journal recover': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 1,
    usage: 'journal recover OPERATION --project PATH [--config REL] --input FILE [--apply]',
  },
  'journal checkpoint': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'journal checkpoint --project PATH [--config REL] [--apply]',
  },
  'journal rotate-key': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'journal rotate-key --project PATH [--config REL] [--apply]',
  },
  'journal verify': {
    flags: ['--project', '--config', '--expect-digest', '--skip-chain-scan',
      '--fail-on-error', '--programmed'], pos: 0,
    usage: 'journal verify --project PATH [--config REL] [--expect-digest HEX] [--skip-chain-scan] [--fail-on-error] [--programmed]',
  },
  'journal export-anchor': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'journal export-anchor --project PATH [--config REL] [--apply]',
  },
  'journal verify-anchor': {
    flags: ['--project', '--config', '--fail-on-error'], pos: 1,
    usage: 'journal verify-anchor FILE [--project PATH] [--config REL] [--fail-on-error]',
  },
  'journal export-telemetry': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'journal export-telemetry --project PATH [--config REL] [--apply]',
  },
  'journal verify-telemetry': {
    flags: ['--fail-on-error'], pos: 1,
    usage: 'journal verify-telemetry FILE [--fail-on-error]',
  },
  'journal export-siem': {
    flags: ['--project', '--config', '--apply', '--format', '--from-sequence', '--to-sequence'],
    pos: 0,
    usage: 'journal export-siem --project PATH [--config REL] [--format jsonl|cef] [--from-sequence N] [--to-sequence N] [--apply]',
  },
  'journal compact': {
    flags: ['--project', '--config', '--apply', '--retire-pending', '--reason'],
    pos: 0,
    usage: 'journal compact --project PATH [--config REL] [--retire-pending --reason TEXT] [--apply]',
  },
  'journal legal-hold place': {
    flags: ['--project', '--config', '--owner', '--reference', '--reason',
      '--apply'], pos: 1,
    usage: 'journal legal-hold place OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT [--apply]',
  },
  'journal legal-hold list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'journal legal-hold list --project PATH [--config REL]',
  },
  'journal legal-hold release': {
    flags: ['--project', '--config', '--owner', '--reference', '--reason',
      '--expected-hold-digest', '--apply'], pos: 1,
    usage: 'journal legal-hold release OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT --expected-hold-digest HEX [--apply]',
  },
  'migration create': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'migration create --project PATH --input FILE [--apply]',
  },
  'migration list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'migration list --project PATH [--config REL]',
  },
  'migration show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'migration show --project PATH UUID [--config REL]',
  },
  'migration apply': {
    flags: ['--project', '--config', '--revision', '--apply'], pos: 1,
    usage: 'migration apply --project PATH UUID --revision N [--apply]',
  },
  'structure scan': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'structure scan --project PATH [--config REL] [--apply]',
  },
  'structure status': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'structure status --project PATH [--config REL]',
  },
  'structure show': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'structure show --project PATH [--config REL]',
  },
  'structure refresh': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'structure refresh --project PATH [--config REL] [--apply]',
  },
  'vantadb setup': {
    flags: ['--project', '--config', '--version', '--storage', '--binary',
      '--install-dir', '--apply'], pos: 0,
    usage: 'vantadb setup --project PATH [--version X] [--storage PATH] [--binary PATH] [--install-dir DIR] [--apply]',
  },
  'vantadb status': {
    flags: ['--project', '--config', '--probe', '--timeout'], pos: 0,
    usage: 'vantadb status --project PATH [--probe] [--timeout MS]',
  },
  'vantadb sync': {
    flags: ['--project', '--config', '--limit', '--timeout', '--apply'],
    pos: 0,
    usage: 'vantadb sync --project PATH [--limit N] [--timeout MS] [--apply]',
  },
  'vantadb get': {
    flags: ['--project', '--config', '--namespace', '--key', '--timeout'], pos: 0,
    usage: 'vantadb get --project PATH --namespace NS --key K [--timeout MS]',
  },
  'vantadb search': {
    flags: ['--project', '--config', '--namespace', '--query', '--top-k',
      '--mode', '--timeout'], pos: 0,
    usage: 'vantadb search --project PATH --namespace NS --query TEXT [--top-k N] [--mode keyword|vector|hybrid] [--timeout MS]',
  },
  'vantadb list': {
    flags: ['--project', '--config', '--namespace', '--cursor', '--timeout'],
    pos: 0,
    usage: 'vantadb list --project PATH --namespace NS [--cursor N] [--timeout MS]',
  },
  'vantadb reinforce': {
    flags: ['--project', '--config', '--namespace', '--key', '--outcome',
      '--timeout', '--apply'], pos: 0,
    usage: 'vantadb reinforce --project PATH --namespace NS --key K --outcome used|corrected|unused [--timeout MS] [--apply]',
  },
  'vantadb recall': {
    flags: ['--project', '--config', '--query', '--scope', '--top-k',
      '--timeout'], pos: 0,
    usage: 'vantadb recall --project PATH --query TEXT [--scope session|agent|team] [--top-k N] [--timeout MS]  (default: project namespace; --scope opts into the engine pool)',
  },
  'vantadb context': {
    flags: ['--project', '--config', '--record-id', '--top-k', '--limit',
      '--timeout'], pos: 0,
    usage: 'vantadb context --project PATH --record-id ID [--top-k N] [--limit N] [--timeout MS]',
  },
  'vantadb distill': {
    flags: ['--project', '--config', '--limit', '--timeout', '--apply'],
    pos: 0,
    usage: 'vantadb distill --project PATH [--limit N] [--timeout MS] [--apply]',
  },
  'vantadb sync-memory': {
    flags: ['--project', '--config', '--limit', '--timeout', '--apply'],
    pos: 0,
    usage: 'vantadb sync-memory --project PATH [--limit N] [--timeout MS] [--apply]',
  },
  'vantadb sync-persona': {
    flags: ['--project', '--config', '--limit', '--timeout', '--apply'], pos: 0,
    usage: 'vantadb sync-persona --project PATH [--limit N] [--timeout MS] [--apply]',
  },
  'capture create': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'capture create --project PATH [--config REL] --input FILE [--apply]',
  },
  'capture show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'capture show UUID --project PATH [--config REL]',
  },
  'note create': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'note create --project PATH [--config REL] --input FILE [--apply]',
  },
  'note show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'note show UUID --project PATH [--config REL]',
  },
  'note list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'note list --project PATH [--config REL]',
  },
  'note links': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'note links UUID --project PATH [--config REL]',
  },
  'note search': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'note search TEXT --project PATH [--config REL]',
  },
  'task create': {
    flags: ['--project', '--config', '--title', '--contract', '--author', '--scope',
      '--spec', '--design', '--plan', '--input', '--apply', '--owned'],
    pos: 0,
    usage: 'task create --project PATH --input FILE [--owned] [--apply]',
  },
  'task list': {
    flags: ['--project', '--config', '--backlog', '--state', '--priority',
      '--limit', '--cursor', '--summary', '--fields', '--include-archived'],
    pos: 0,
    usage: 'task list --project PATH [--backlog NAME] [--state S] [--priority P] [--limit N] [--cursor C] [--summary] [--fields CSV] [--include-archived]',
  },
  'task archive': {
    flags: ['--project', '--config', '--state', '--id', '--apply'], pos: 0,
    usage: 'task archive --project PATH [--state CLOSE,ABANDON] [--id UUID[,UUID]] [--apply]',
  },
  'task restore': {
    flags: ['--project', '--config', '--id', '--all', '--apply'], pos: -1,
    usage: 'task restore --project PATH (ID | --id UUID[,UUID] | --all) [--apply]',
  },
  'task meta': {
    flags: ['--project', '--config', '--revision', '--input', '--apply'],
    pos: 1,
    usage: 'task meta --project PATH ID --revision N --input FILE [--apply]',
  },
  'task repair': {
    flags: ['--project', '--config', '--revision', '--clear', '--reason',
      '--actor', '--apply'], pos: 1,
    usage: 'task repair --project PATH ID --revision N --clear verification,review --reason TEXT --actor NAME [--apply]',
  },
  'task authorize': {
    flags: ['--project', '--config', '--revision', '--actor', '--reference',
      '--apply'], pos: 1,
    usage: 'task authorize --project PATH ID --revision N --actor NAME --reference REF [--apply]',
  },
  'task reassess': {
    flags: ['--project', '--config', '--revision', '--input', '--apply'],
    pos: 1,
    usage: 'task reassess --project PATH ID --revision N --input FILE [--apply]',
  },
  'task link-suggest': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'task link-suggest --project PATH',
  },
  'task link': {
    flags: ['--project', '--config', '--revision', '--kind', '--apply'],
    pos: 2,
    usage: 'task link --project PATH ID TARGET --revision N [--kind REL] [--apply]',
  },
  'task unlink': {
    flags: ['--project', '--config', '--revision', '--kind', '--apply'],
    pos: 2,
    usage: 'task unlink --project PATH ID TARGET --revision N [--kind REL] [--apply]',
  },
  'task disposition': {
    flags: ['--project', '--config', '--revision', '--reason', '--by',
      '--apply'], pos: 2,
    usage: 'task disposition --project PATH ID KIND --revision N [--reason TEXT] [--by X] [--apply]',
  },
  'task note': {
    flags: ['--project', '--config', '--revision', '--text', '--apply'],
    pos: 1,
    usage: 'task note --project PATH ID --revision N --text TEXT [--apply]',
  },
  'task step': {
    flags: ['--project', '--config', '--revision', '--index', '--status',
      '--apply'], pos: 1,
    usage: 'task step --project PATH ID --revision N --index N --status pending|done|skipped [--apply]',
  },
  'task show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'task show --project PATH ID|SLUG [--owned]',
  },
  'task activate': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'task activate --project PATH ID|SLUG [--apply]',
  },
  'task active': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'task active --project PATH',
  },
  'task deactivate': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'task deactivate --project PATH [--apply]',
  },
  'task transition': {
    flags: ['--project', '--config', '--revision', '--evidence', '--apply', '--owned'],
    pos: 2,
    usage: 'task transition --project PATH ID STATE --revision N [--evidence FILE] [--owned] [--apply]',
  },
  'task doc': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'task doc --project PATH ID [--apply]',
  },
  'task converge': {
    flags: ['--project', '--config', '--record'], pos: 1,
    usage: 'task converge --project PATH ID|SLUG [--record]',
  },
  'task analyze': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'task analyze --project PATH ID|SLUG',
  },
  'task checklist': {
    flags: ['--project', '--config', '--input', '--revision',
      '--status', '--text', '--key', '--apply'],
    pos: -1,
    usage: 'task checklist --project PATH [ID] '
      + '(--input FILE to create | no ID to list | ID to show | '
      + 'ID --key CHK### --status S --revision N [--text NOTE] to mark; '
      + '--apply writes for create and mark)',
  },
  'plan run': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'plan run --project PATH KEY [--apply]',
  },
  'plan continue': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'plan continue --project PATH KEY [--apply]',
  },
  'plan stories': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'plan stories --project PATH KEY',
  },
  'plan doc': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'plan doc --project PATH KEY',
  },
  'specification clarify': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'specification clarify --project PATH --input FILE [--apply]',
  },
  'constitution show': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'constitution show --project PATH',
  },
  'constitution set': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'constitution set --project PATH --input FILE [--apply]',
  },
  'config path': {
    flags: [], pos: 0,
    usage: 'config path',
  },
  'config show': {
    flags: [], pos: 0,
    usage: 'config show',
  },
  'config set': {
    flags: ['--input', '--apply'], pos: 0,
    usage: 'config set --input FILE [--apply]',
  },
  'context': {
    flags: ['--project', '--config', '--tail', '--no-vantadb', '--timeout',
      '--no-structure', '--structure-debounce', '--fields', '--compact',
      '--token-budget', '--explain'],
    pos: 0,
    usage: 'context --project PATH [--tail N] '
      + '[--no-vantadb] [--no-structure] [--structure-debounce MS] '
      + '[--timeout MS] [--fields CSV] [--compact] [--token-budget N] [--explain]',
  },
  'task check-action': {
    flags: ['--project', '--config'], pos: 2,
    usage: 'task check-action --project PATH ID ACTION',
  },
  'task suggest': {
    flags: ['--project', '--config', '--limit', '--action', '--record',
      '--agent', '--skills', '--phase', '--apply'], pos: 1,
    usage: 'task suggest --project PATH ID|SLUG [--limit N] [--action A] [--record [--agent ID] [--skills a,b] [--phase STATE] [--apply]]  (suggestive by default - --record requires an explicit --agent and/or --skills selection)',
  },
  'task gate': {
    flags: ['--project', '--config', '--path', '--host'], pos: 2,
    usage: 'task gate --project PATH ID|SLUG|- ACTION [--path PATH] [--host HOST]  (exit contract: 0 allow, 2 deny, 3 require-gate; any non-zero must block a host hook)',
  },
  'memory add': {
    flags: ['--project', '--config', '--log', '--input', '--apply'], pos: 0,
    usage: 'memory add --project PATH --log lessons|outcomes|progress --input FILE [--apply]',
  },
  'memory list': {
    flags: ['--project', '--config', '--log', '--tail'], pos: 0,
    usage: 'memory list --project PATH --log lessons|outcomes|progress|goals|activity|gate-decisions [--tail N]',
  },
  'memory proposals': {
    flags: ['--project', '--config', '--min', '--tail'], pos: 0,
    usage: 'memory proposals --project PATH [--min N] [--tail N]  (suggestive only — never writes rules or memory)',
  },
  'goal create': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'goal create --project PATH --input FILE [--apply]',
  },
  'goal list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'goal list --project PATH',
  },
  'goal show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'goal show --project PATH ID',
  },
  'goal transition': {
    flags: ['--project', '--config', '--to', '--apply'], pos: 1,
    usage: 'goal transition --project PATH ID --to STATUS [--apply]',
  },
  'goal update': {
    flags: ['--project', '--config', '--revision', '--input', '--apply'],
    pos: 1,
    usage: 'goal update --project PATH ID --revision N --input FILE [--apply]',
  },
  metrics: {
    flags: ['--project', '--config', '--usage', '--days', '--tail',
      '--include-archived'], pos: 0,
    usage: 'metrics --project PATH [--usage [--days N] [--tail N]] [--include-archived]',
  },
  'report save': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'report save --project PATH [--apply]',
  },
  'report list': {
    flags: ['--project', '--config', '--tail'], pos: 0,
    usage: 'report list --project PATH [--tail N]',
  },
  'activity record': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'activity record --project PATH --input FILE [--apply]',
  },
  'hooks install': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'hooks install --project PATH [--apply]',
  },
  'hooks uninstall': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'hooks uninstall --project PATH [--apply]',
  },
  'hooks halt': {
    flags: ['--project', '--config', '--gate', '--reason', '--apply'],
    pos: 0,
    usage: 'hooks halt --project PATH [--gate] [--reason TEXT] [--apply]',
  },
  'hooks resume': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'hooks resume --project PATH [--apply]',
  },
  'specification create': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'specification create --project PATH --input FILE [--owned] [--apply]',
  },
  'specification show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'specification show --project PATH UUID [--owned]',
  },
  'design create': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'design create --project PATH --input FILE [--owned] [--apply]',
  },
  'design show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'design show --project PATH UUID [--owned]',
  },
  'outcome create': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'outcome create --project PATH --input FILE [--owned] [--apply]',
  },
  'outcome show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'outcome show --project PATH UUID [--owned]',
  },
  'approval target': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'approval target --project PATH --input FILE',
  },
  'approval create': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'approval create --project PATH --input FILE [--owned] [--apply]',
  },
  'approval show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'approval show --project PATH DIGEST [--owned]',
  },
  'approval answer': {
    flags: ['--project', '--config', '--input', '--apply', '--owned'], pos: 0,
    usage: 'approval answer --project PATH --input FILE [--owned] [--apply]'
      + '   # single {id,...} or batch {match|ids,...}',
  },
  'methodology check': {
    flags: ['--project', '--config', '--to', '--outcome-evidence'], pos: 1,
    usage: 'methodology check --project PATH UUID [--to ACT|ACCEPT] [--outcome-evidence UUID]',
  },
  'catalog list': {
    flags: ['--project', '--config'], pos: -1,
    usage: 'catalog list [KIND] [--project PATH]',
  },
  'catalog show': {
    flags: ['--project', '--config'], pos: 2,
    usage: 'catalog show KIND ID [--project PATH]',
  },
  'catalog check': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'catalog check [--project PATH]',
  },
  'catalog select': {
    flags: ['--project', '--config', '--profile', '--with'], pos: 0,
    usage: 'catalog select [--project PATH] [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME]]',
  },
  'resource search': {
    flags: ['--project', '--config', '--query'], pos: -1,
    usage: 'resource search [KIND] --project PATH [--query Q]',
  },
  'resource diagnose': {
    flags: ['--project', '--config'], pos: 2,
    usage: 'resource diagnose KIND ID --project PATH',
  },
  'resource restore-plan': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'resource restore-plan --project PATH --input FILE',
  },
  'resource restore': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'resource restore --project PATH --input FILE [--apply]',
  },
  'resource ecc-convert': {
    flags: ['--project', '--config', '--source', '--out', '--apply'], pos: 0,
    usage: 'resource ecc-convert --project PATH --source DIR [--out FILE [--apply]]',
  },
  'catalog legacy': {
    flags: [], pos: -1,
    usage: 'catalog legacy [KIND]  (frozen provenance metadata only)',
  },
  'catalog legacy-show': {
    flags: [], pos: 2,
    usage: 'catalog legacy-show KIND ID',
  },
  'skills index': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'skills index --project PATH [--config REL] [--apply]  (derived multi-root skills manifest; preview unless --apply)',
  },
  'skills status': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'skills status --project PATH [--config REL]  (live manifest, stored-index freshness and drift)',
  },
  'skills list': {
    flags: ['--project', '--config', '--root', '--category', '--scope',
      '--status', '--tag', '--query', '--limit'], pos: 0,
    usage: 'skills list --project PATH [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--query Q] [--limit N]',
  },
  'skills show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'skills show --project PATH ID',
  },
  'skills search': {
    flags: ['--project', '--config', '--query', '--root', '--category',
      '--scope', '--status', '--tag', '--limit'], pos: 0,
    usage: 'skills search --project PATH --query Q [--root ID] [--category C] [--scope project|global|custom] [--status all|ok|shadowed|invalid] [--tag TAG] [--limit N]',
  },
  'dist run': {
    flags: ['--project', '--config', '--input', '--no-resume'], pos: 0,
    usage: 'dist run --project PATH --input FILE [--no-resume]',
  },
  'dist stack': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist stack --project PATH --input FILE  ({sources:[{uri,priority}]})',
  },
  'dist compose': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist compose --project PATH --input FILE  ({base, layers})',
  },
  'dist validate': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist validate --project PATH --input FILE  (catalog submission)',
  },
  'dist bundle-validate': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist bundle-validate --project PATH --input FILE',
  },
  'dist extension-register': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist extension-register --project PATH --input FILE',
  },
  'dist extension-list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'dist extension-list --project PATH',
  },
  'dist extension-activate': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'dist extension-activate --project PATH ID',
  },
  'dist extension-deactivate': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'dist extension-deactivate --project PATH ID',
  },
  'dist bundle-install': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'dist bundle-install --project PATH --input FILE [--apply]',
  },
  'dist bundle-mount': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'dist bundle-mount --project PATH ID',
  },
  'dist bundle-unmount': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'dist bundle-unmount --project PATH ID',
  },
  'dist bundle-uninstall': {
    flags: ['--project', '--config', '--keep-files', '--apply'], pos: 1,
    usage: 'dist bundle-uninstall --project PATH ID [--keep-files] [--apply]',
  },
  'dist mounted-list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'dist mounted-list --project PATH',
  },
  'dist selftest': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'dist selftest --project PATH',
  },
  'dist journal': {
    flags: ['--project', '--config', '--tail', '--registry', '--op', '--id'],
    pos: 0,
    usage: 'dist journal --project PATH [--tail N] [--registry R] [--op O] [--id I]',
  },
  'dist pack': {
    flags: ['--project', '--config', '--source', '--out'], pos: 0,
    usage: 'dist pack --project PATH --source DIR --out FILE',
  },
  'dist extension-remove': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'dist extension-remove --project PATH ID [--apply]',
  },
  'dist preset-remove': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'dist preset-remove --project PATH ID [--apply]',
  },
  'dist preset-register': {
    flags: ['--project', '--config', '--input'], pos: 0,
    usage: 'dist preset-register --project PATH --input FILE',
  },
  'dist preset-list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'dist preset-list --project PATH',
  },
  workflow: {
    flags: ['--project', '--config', '--mode', '--task', '--host',
      '--profile', '--interaction', '--arguments', '--script', '--lazy',
      '--full', '--fields', '--compact'],
    pos: 1,
    usage: 'workflow COMMAND [--mode M] [--task UUID] [--host H] '
      + '[--profile ID] [--interaction direct|guided] '
      + '[--arguments TEXT] [--script PATH] [--full] '
      + '[--fields CSV] [--compact]',
  },
  'plan create': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'plan create --project PATH --input FILE [--apply]',
  },
  'plan list': { flags: ['--project', '--config'], pos: 0, usage: 'plan list' },
  'plan show': {
    flags: ['--project', '--config'], pos: 1, usage: 'plan show KEY',
  },
  'plan next': {
    flags: ['--project', '--config', '--waves'], pos: 1,
    usage: 'plan next KEY [--waves]',
  },
  'plan status': {
    flags: ['--project', '--config'], pos: 1, usage: 'plan status KEY',
  },
  'plan validate': {
    flags: ['--project', '--config'], pos: 1, usage: 'plan validate KEY',
  },
  'plan preview': {
    flags: ['--project', '--config'], pos: 1, usage: 'plan preview KEY',
  },
  'plan update': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 1,
    usage: 'plan update --project PATH KEY --input FILE [--apply]',
  },
  'plan conclude': {
    flags: ['--project', '--config', '--partial', '--report', '--apply'],
    pos: 1,
    usage: 'plan conclude KEY [--partial] [--report] [--apply]',
  },
  'plan merge-step': {
    flags: ['--project', '--config', '--task', '--branch',
      '--integration-branch', '--pr', '--apply'],
    pos: 1,
    usage: 'plan merge-step KEY --task UUID --project PATH [--branch NAME] [--integration-branch NAME] [--pr] [--apply]',
  },
  'artifact add': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 1,
    usage: 'artifact add KIND --input FILE [--apply]',
  },
  'artifact list': {
    flags: ['--project', '--config'], pos: 1, usage: 'artifact list KIND',
  },
  'artifact show': {
    flags: ['--project', '--config'], pos: 2, usage: 'artifact show KIND UUID',
  },
  'session create': {
    flags: ['--project', '--config', '--task', '--limit', '--token-limit',
      '--apply', '--owned'], pos: 0,
    usage: 'session create --task UUID --limit N [--token-limit N] [--owned] [--apply]',
  },
  'session show': {
    flags: ['--project', '--config', '--owned'], pos: 1,
    usage: 'session show UUID [--owned]',
  },
  'session record': {
    flags: ['--project', '--config', '--revision', '--input', '--apply', '--owned'], pos: 1,
    usage: 'session record UUID --revision N --input FILE [--owned] [--apply]',
  },
  'session resume': {
    flags: ['--project', '--config', '--no-vantadb', '--timeout', '--owned'], pos: 1,
    usage: 'session resume UUID [--no-vantadb] [--timeout MS] [--owned]',
  },
  'savepoint save': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'savepoint save --input FILE [--apply]',
  },
  'savepoint show': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'savepoint show [--project PATH] [--config REL]',
  },
  adopt: {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'adopt --project PATH [--config REL] [--apply]',
  },
  update: {
    flags: ['--project', '--config', '--reconcile', '--apply', '--diff'],
    pos: 0,
    usage: 'update --project PATH [--config REL] [--reconcile] [--diff] [--apply]',
  },
  backup: {
    flags: ['--project', '--config', '--to', '--encrypt', '--recipient',
      '--encrypt-file', '--apply'], pos: 0,
    usage: 'backup --project PATH --to REL [--config REL] [--encrypt --recipient PUB[,PUB]] [--encrypt-file SRC] [--apply]',
  },
  restore: {
    flags: ['--project', '--from', '--key', '--decrypt-file', '--apply'], pos: 0,
    usage: 'restore --project PATH --from REL [--key PRIV] [--decrypt-file REL] [--apply]',
  },
  uninstall: {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'uninstall --project PATH [--config REL] [--apply]',
  },
  investigate: {
    flags: ['--project', '--config', '--save', '--diff'], pos: 0,
    usage: 'investigate --project PATH [--config REL] [--save] [--diff]',
  },
  assess: {
    flags: ['--input', '--assessment'], pos: 0,
    usage: 'assess --input DIFF_FILE [--assessment FILE] '
      + '— evidence-only risk classification of a unified diff',
  },
  'host activate': {
    flags: ['--project', '--config', '--host', '--surface', '--gate-only', '--entry', '--min-risk', '--apply'], pos: 0,
    usage: 'host activate --project PATH --host NAME [--surface X] [--gate-only] [--entry X] [--min-risk medium|high|critical] [--apply]',
  },
  'host manifest': {
    flags: ['--project', '--config', '--host', '--surface'], pos: 0,
    usage: 'host manifest --project PATH --host NAME [--surface X]',
  },
  'host parity': {
    flags: ['--project', '--config', '--hosts'], pos: 0,
    usage: 'host parity --project PATH [--hosts CSV]',
  },
  'host gate': {
    flags: ['--project', '--config', '--host', '--shell', '--min-risk'], pos: 0,
    usage: 'host gate --project PATH --host NAME [--shell cmd|posix|powershell|pwsh] [--min-risk medium|high|critical]  (read-only merge proposal for the native gate channel)',
  },
  'helper install': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'helper install --project PATH --input FILE [--apply]',
  },
  'helper list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'helper list --project PATH',
  },
  'tools list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'tools list --project PATH [--config REL]',
  },
  'tools show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'tools show ID|NAME --project PATH [--config REL]',
  },
  'tools register': {
    flags: ['--project', '--config', '--entry', '--name', '--purpose', '--apply'],
    pos: 0,
    usage: 'tools register --entry FILE --name N --purpose P --project PATH [--config REL] [--apply]',
  },
  'tools remove': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'tools remove ID|NAME --project PATH [--config REL] [--apply]',
  },
  'tools discover': {
    flags: ['--project', '--config', '--apply'], pos: 0,
    usage: 'tools discover --project PATH [--config REL] [--apply]',
  },
  'capture proposals': {
    flags: ['--project', '--config', '--since-sequence'], pos: 0,
    usage: 'capture proposals --project PATH [--config REL] [--since-sequence N]',
  },
  'capture review': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'capture review --project PATH --input FILE [--apply]',
  },
  'verify list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'verify list --project PATH [--config REL]',
  },
  'verify add': {
    flags: ['--project', '--config', '--command', '--apply'], pos: 0,
    usage: 'verify add --project PATH --command CMD [--apply]',
  },
  'verify approve': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'verify approve ID --project PATH [--apply]',
  },
  'verify discover': {
    flags: ['--project', '--config', '--apply', '--approve'], pos: 0,
    usage: 'verify discover --project PATH [--apply] [--approve]',
  },
  'verify approve-discovered': {
    flags: ['--project', '--config', '--apply', '--all'], pos: 0,
    usage: 'verify approve-discovered --project PATH [--all] [--apply]',
  },
  'verify run': {
    flags: ['--project', '--config', '--timeout', '--fail-on-error',
      '--expect-exit', '--expect-stdout', '--expect-stderr', '--evidence'],
    pos: 1,
    usage: 'verify run ID --project PATH [--timeout MS] [--expect-exit N] [--expect-stdout PAT] [--expect-stderr PAT] [--evidence FILE] [--fail-on-error]',
  },
  'eval replay': {
    flags: ['--project', '--config', '--input', '--baseline'], pos: 0,
    usage: 'eval replay --project PATH --input FILE [--baseline FILE]',
  },
  'eval record': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'eval record --project PATH --input FILE [--config REL] [--apply]',
  },
  'eval activate': {
    flags: ['--project', '--config', '--evidence-ref', '--apply'], pos: 1,
    usage: 'eval activate CANDIDATE --project PATH --evidence-ref REF [--config REL] [--apply]',
  },
  'eval promote': {
    flags: ['--project', '--config', '--input', '--apply'], pos: 0,
    usage: 'eval promote --project PATH --input FILE [--config REL] [--apply]',
  },
  'eval rollback': {
    flags: ['--project', '--config', '--evidence-ref', '--apply'], pos: 0,
    usage: 'eval rollback --project PATH --evidence-ref REF [--config REL] [--apply]',
  },
  'eval registry': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'eval registry --project PATH [--config REL]',
  },
  'rule list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'rule list --project PATH [--config REL]',
  },
  'rule show': {
    flags: ['--project', '--config'], pos: 1,
    usage: 'rule show ID --project PATH [--config REL]',
  },
  'rule propose': {
    flags: ['--project', '--config', '--input', '--id', '--apply'], pos: 0,
    usage: 'rule propose --project PATH --input FILE [--id ID] [--apply]',
  },
  'rule approve': {
    flags: ['--project', '--config', '--revision', '--apply'], pos: 1,
    usage: 'rule approve ID --project PATH --revision N [--apply]',
  },
  'rule archive': {
    flags: ['--project', '--config', '--revision', '--apply'], pos: 1,
    usage: 'rule archive ID --project PATH --revision N [--apply]',
  },
  'rule import': {
    flags: ['--project', '--config', '--from', '--apply'], pos: 0,
    usage: 'rule import --project PATH --from FILE [--apply]',
  },
  view: {
    flags: ['--project', '--config', '--port', '--host', '--allow-write',
      '--allow-config-write', '--allow-data-write',
      '--allow-global-config-write', '--no-reload'],
    pos: 0,
    usage: 'view --project PATH [--config REL] [--port N] [--host ADDR] [--allow-write] [--allow-config-write] [--allow-data-write] [--allow-global-config-write] [--no-reload]',
  },
  'worktree create': {
    flags: ['--project', '--config', '--branch', '--base', '--path',
      '--task', '--plan', '--apply'], pos: 1,
    usage: 'worktree create NAME --project PATH [--branch NAME] [--base REF] [--path DIR] [--task UUID] [--plan KEY] [--apply]',
  },
  'worktree list': {
    flags: ['--project', '--config'], pos: 0,
    usage: 'worktree list --project PATH [--config REL]',
  },
  'worktree remove': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'worktree remove NAME|PATH --project PATH [--apply]',
  },
  'worktree sync': {
    flags: ['--project', '--config', '--apply'], pos: 1,
    usage: 'worktree sync NAME|PATH --project PATH [--apply]',
  },
};

// Every JSON-input verb accepts the three equivalent input sources:
// --input FILE, --input - (stdin), --data JSON (inline). --print-template
// prints the input guide/template for the verb without reading or writing.
for (const spec of Object.values(COMMAND_SPECS)) {
  if (!spec.flags.includes('--input')) continue;
  for (const flag of ['--data', '--print-template']) {
    if (!spec.flags.includes(flag)) spec.flags.push(flag);
  }
}

// Aliases are derived from canonical catalog command ids at dispatch time;
// the flag set is fixed by the settled interface.
export const WORKFLOW_ALIAS_FLAGS = [
  '--project', '--config', '--mode', '--task', '--host', '--profile',
  '--interaction', '--arguments', '--script', '--lazy', '--full',
  '--fields', '--compact',
];

// Mutating-capable verbs for the SEC-06 bound-root disclosure: a verb is
// mutating when its spec gates writes behind --apply (the preview/apply
// family), when it mutates immediately with no --apply gate (the bounded
// dist registry verbs, pack output, selftest probe, dist workflow runs and
// verify run's approved-command execution), or when its mutating opt-in
// flag is present on this invocation (investigate --save, task converge
// --record, view --allow-write/--allow-config-write/--allow-data-write/
// --allow-global-config-write).
// Only project-bound
// verbs qualify: a verb without --project in its spec (config set, assess)
// never binds a project root, ancestor-detected or otherwise.
const UNCONDITIONAL_MUTATING_VERBS = new Set([
  'dist run',
  'dist extension-register',
  'dist extension-activate',
  'dist extension-deactivate',
  'dist bundle-mount',
  'dist bundle-unmount',
  'dist preset-register',
  'dist pack',
  'dist selftest',
  'verify run',
]);

export function isMutatingCommand(cmdKey, flags = {}) {
  const spec = COMMAND_SPECS[cmdKey];
  if (!spec || !spec.flags.includes('--project')) return false;
  if (cmdKey === 'investigate') return flags['--save'] === true;
  // inspect is read-only because of this opt-in: --save is the mutating
  // flag, --apply alone never writes.
  if (cmdKey === 'inspect') return flags['--save'] === true;
  if (cmdKey === 'task converge') return flags['--record'] === true;
  if (cmdKey === 'view') {
    return flags['--allow-write'] === true
      || flags['--allow-config-write'] === true
      || flags['--allow-data-write'] === true
      || flags['--allow-global-config-write'] === true;
  }
  if (UNCONDITIONAL_MUTATING_VERBS.has(cmdKey)) return true;
  return spec.flags.includes('--apply');
}

// Family-level descriptions: every command resolves its description by
// exact key first, then by its first token (the family). Commands are
// never documented as their own name.
const FAMILY_DESCRIPTIONS = {
  inspect: 'read-only manifest scan of a directory (pre-init snapshot)',
  init: 'bootstrap a directory into a Scopegrain project',
  doctor: 'health report for a configured project',
  mcp: 'start the stdio MCP server bound to a project (--http serves loopback HTTP; write tools over HTTP require --allow-write plus the per-startup write token printed on stderr; --tools core advertises only the daily subset, default full)',
  workflow: 'build a read-only workflow packet for a catalog command',
  context: 'session-start packet (instructions, tasks, goals, journal)',
  metrics: 'task metrics derived from the operational worklog',
  adopt: 'report what adopting an initialized project would bind',
  update: 're-project harness-owned files after an upgrade',
  backup: 'export the config and declared paths into a bundle',
  restore: 'restore a bundle produced by backup (create-only)',
  uninstall: 'remove only files provably owned by the harness',
  investigate: 'semantic project investigation and init suggestions',
  assess: 'evidence-only risk classification of a unified diff',
  view: 'serve the loopback project API/viewer',
  workspace: 'local workspace descriptor (show/init) and global-home enrollment (register)',
  journal: 'pending journal operations, recovery and integrity anchors',
  migration: 'governed first-time formal-binding migration artifacts',
  structure: 'structural code index (scan/status/show/refresh)',
  vantadb: 'optional VantaDB memory backend integration',
  capture: 'bounded external-input capture store and review',
  note: 'owned free-text notes (create/show/list/links/search)',
  task: 'task lifecycle records (create, meta, transition, gate...)',
  plan: 'versioned implementation plans and story rendering',
  specification: 'specification artifacts and clarification sessions',
  design: 'design artifacts (owned records with --owned)',
  outcome: 'outcome-evidence artifacts (owned records with --owned)',
  constitution: 'versioned project constitution',
  config: 'user-global onboarding defaults (~/.config/scopegrain)',
  memory: 'append-only operational memory logs',
  goal: 'goal/objective records linked from tasks',
  report: 'persisted doctor reports',
  activity: 'retroactive activity records (commits outside tasks)',
  hooks: 'git post-commit hook management',
  approval: 'digest-bound approval records (CAS)',
  methodology: 'methodology gate checks for records',
  catalog: 'resource catalog listing, lookup and integrity',
  skills: 'multi-root skills manifest (roots, categories, index status and read-only queries)',
  resource: 'catalog resource diagnosis, pinned restore and ECC conversion',
  dist: 'declarative distribution (bundles, presets, extensions)',
  session: 'bounded session records with token budgets',
  savepoint: 'journaled structured context save points (session continuity)',
  host: 'host activation, manifests, parity and gate proposals',
  helper: 'project-local helper script installation',
  tools: 'project tools registry (list/show/register/remove/discover)',
  verify: 'supervised verification commands (approve, run)',
  rule: 'local overlay rule lifecycle (propose, approve, archive, import)',
  eval: 'deterministic eval replay floor and local promotion registry (record, activate, promote, rollback, registry)',
  worktree: 'pure-git linked worktrees (create/list/remove/sync, no host sessions)',
};

export function describeCommand(name) {
  return EXACT_DESCRIPTIONS[name]
    ?? FAMILY_DESCRIPTIONS[name] ?? FAMILY_DESCRIPTIONS[name.split(' ')[0]] ?? name;
}

// Exact per-verb descriptions override the family fallback where the
// family text would hide what the handler actually does. The workspace
// trio shares a family but three distinct contracts (src/cli/workspace.mjs):
// show reads the local descriptor, init creates it, register mirrors the
// project into the global state home.
const EXACT_DESCRIPTIONS = {
  'workspace show': 'read the local workspace enrollment descriptor (<state>/workspace.json: workspace/project/repository ids and areas); writes nothing',
  'workspace init': 'create the local workspace enrollment descriptor (<state>/workspace.json) with fresh workspace/project/repository ids and optional areas (--input {areas}, or areas: []); preview unless --apply',
  'workspace register': 'enroll this project in the global state home (SCOPEGRAIN_HOME) and mirror its local state tree under it; preview unless --apply, fails closed when SCOPEGRAIN_HOME is unset',
  'plan continue': 'between-turn plan continuation decision from the run-state checkpoint (respects hooks halt, budgets, fail modes and Gate V/approval waits); preview unless --apply',
};

// Advanced = not needed for the daily single-project task lifecycle
// (context/tasks/plan/verify/memory basics). Advanced verbs operate the
// plumbing around that lifecycle: journal integrity and recovery, pack
// distribution, catalog/host/gate plumbing, optional backends, session
// continuity, or governed formal records. Advanced is a discovery mark
// only: the verbs stay in --help and keep their exact surface.
const ADVANCED_FAMILIES = new Set([
  'journal', 'dist', 'vantadb', 'host', 'migration', 'eval', 'hooks',
  'helper', 'session', 'savepoint',
]);
const ADVANCED_COMMANDS = new Set([
  'workspace register',
  'catalog legacy', 'catalog legacy-show',
  'resource diagnose', 'resource restore-plan', 'resource restore',
  'resource ecc-convert',
  'verify approve', 'verify discover', 'verify approve-discovered',
  'specification clarify', 'specification create', 'specification show',
  'design create', 'design show', 'outcome create', 'outcome show',
  'approval target', 'approval create', 'approval show', 'approval answer',
  'methodology check', 'constitution set',
]);

export function isAdvancedCommand(name) {
  return ADVANCED_COMMANDS.has(name)
    || ADVANCED_FAMILIES.has(String(name).split(' ')[0]);
}

export function advancedCommands() {
  return Object.keys(COMMAND_SPECS).filter(isAdvancedCommand);
}

function commandEntry(name) {
  return {
    command: name,
    usage: COMMAND_SPECS[name].usage,
    description: describeCommand(name),
    advanced: isAdvancedCommand(name),
  };
}

// Daily favorites: the verbs a human reaches for in almost every session,
// in the order a session usually meets them.
export const DAILY_FAVORITES = [
  { command: 'context', why: 'start every session: instructions, tasks, goals, journal' },
  { command: 'doctor', why: 'check project health before and after work' },
  { command: 'task list', why: 'see the backlog' },
  { command: 'task active', why: 'see the task claimed for this session' },
  { command: 'task show', why: 'open one task by id or slug' },
  { command: 'task create', why: 'capture new work as a task record' },
  { command: 'task transition', why: 'move a task through its lifecycle states' },
  { command: 'verify run', why: 'run an explicitly approved verification command' },
  { command: 'catalog list', why: 'find an available command, skill or rule' },
  { command: 'workflow', why: 'build the packet for a catalog command' },
  { command: 'inspect', why: 'scan a directory read-only before init' },
  { command: 'init', why: 'bootstrap a new project (once)' },
];

function favoriteEntries() {
  return DAILY_FAVORITES.map(({ command, why }) => (
    { ...commandEntry(command), why }));
}

// Intentions map what a human is trying to do to the exact verb(s) that do
// it. Keywords are matched token-wise after diacritic stripping, so the
// Spanish phrasings ("crear proyecto", "salud", "pack") land on the same
// entries as the English ones.
export const INTENTIONS = [
  { intent: 'Set up a new project', keywords: ['new project', 'bootstrap', 'setup', 'crear proyecto', 'proyecto nuevo', 'empezar proyecto'], commands: ['inspect', 'init'] },
  { intent: 'Check project health', keywords: ['health', 'diagnose', 'check project', 'broken', 'salud', 'revisar salud'], commands: ['doctor', 'structure status'] },
  { intent: 'Start a work session or resume work', keywords: ['start session', 'resume', 'continue', 'next task', 'sesion', 'empezar', 'seguir trabajando'], commands: ['context', 'task active', 'task list'] },
  { intent: 'Create and track a task', keywords: ['task', 'new task', 'track work', 'tarea', 'crear tarea'], commands: ['task create', 'task show', 'task transition'] },
  { intent: 'Break work into a plan', keywords: ['plan', 'roadmap', 'multi task', 'planificar', 'dividir trabajo'], commands: ['plan create', 'plan next', 'plan run'] },
  { intent: 'Verify your work', keywords: ['verify', 'tests', 'checks', 'comprobar', 'verificar', 'pruebas'], commands: ['verify list', 'verify run', 'verify discover'] },
  { intent: 'Remember what happened', keywords: ['remember', 'memory log', 'log', 'record activity', 'memoria', 'recordar', 'anotar'], commands: ['memory add', 'memory list', 'activity record'] },
  { intent: 'Find a catalog resource or build a command packet', keywords: ['catalog', 'find command', 'packet', 'catalogo', 'buscar comando'], commands: ['catalog list', 'catalog show', 'workflow'] },
  { intent: 'Find local or global skills', keywords: ['skill', 'skills', 'manifest', 'habilidad', 'habilidades', 'buscar skill'], commands: ['skills list', 'skills search', 'skills status'] },
  { intent: 'Assemble or mount a distribution pack', keywords: ['pack', 'bundle', 'distribution', 'mount pack', 'distribuir', 'montar pack', 'paquete'], commands: ['dist pack', 'dist bundle-validate', 'dist bundle-mount', 'dist mounted-list'] },
  { intent: 'Protect or restore the project', keywords: ['backup', 'restore', 'protect', 'copia de seguridad', 'restaurar', 'proteger'], commands: ['backup', 'restore'] },
  { intent: 'Enroll the workspace (local descriptor or global home)', keywords: ['workspace', 'enroll', 'global home', 'scopegrain home', 'enrolar', 'registrar workspace'], commands: ['workspace show', 'workspace init', 'workspace register'] },
  { intent: 'Inspect journal integrity or recover operations', keywords: ['journal', 'integrity', 'audit trail', 'recover', 'integridad', 'recuperar'], commands: ['journal verify', 'journal list', 'journal recover'] },
  { intent: 'Use the optional memory backend', keywords: ['vantadb', 'memory backend', 'recall', 'backend de memoria', 'memoria opcional'], commands: ['vantadb status', 'vantadb recall', 'vantadb search'] },
  { intent: 'Serve the viewer or the MCP server', keywords: ['viewer', 'dashboard', 'mcp', 'serve', 'visor', 'servir'], commands: ['view', 'mcp'] },
];

function intentionEntries(list) {
  return list.map(({ intent, commands }) => ({
    intent,
    commands: commands.map(commandEntry),
  }));
}

function intentTokens(text) {
  return String(text).toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter(Boolean);
}

// The `scopegrain help [words...]` guide: daily favorites first, then the
// intentions matching every query word (all intentions without words).
// `help` is a guide surface handled in cli.mjs, not a COMMAND_SPECS verb,
// so the 200-verb list in --help stays exactly as it was.
export function intentionHelpResult(words = []) {
  const raw = (Array.isArray(words) ? words : [words])
    .filter((w) => typeof w === 'string' && !w.startsWith('-'));
  const queryTokens = [...new Set(raw.flatMap((w) => intentTokens(w)))];
  const matched = INTENTIONS.filter(({ intent, keywords, commands }) => {
    if (queryTokens.length === 0) return true;
    const haystack = new Set([
      ...intentTokens(intent),
      ...keywords.flatMap((k) => intentTokens(k)),
      ...commands.flatMap((c) => intentTokens(c)),
    ]);
    return queryTokens.every((t) => haystack.has(t));
  });
  const total = Object.keys(COMMAND_SPECS).length;
  return {
    usage: 'scopegrain help [words...]  |  scopegrain --help  |  scopegrain <command> --help',
    query: queryTokens.length > 0 ? queryTokens.join(' ') : null,
    dailyFavorites: favoriteEntries(),
    intentions: intentionEntries(matched),
    advancedNote: 'advanced: true marks plumbing/expert verbs (journal integrity, distribution packs, catalog/host plumbing, optional backends, governed formal records). They stay in --help unhidden; run scopegrain <command> --help for exact flags.',
    hint: matched.length > 0
      ? `scopegrain help <words> filters by intention (e.g. "crear proyecto", "salud", "pack"); scopegrain --help lists all ${total} commands`
      : `no intention matches "${queryTokens.join(' ')}"; try fewer words (e.g. "pack", "salud", "sesion") or scopegrain --help for the full list of ${total}`,
  };
}

// --- family and per-verb help (task e6fd1d54) ------------------------------
// Family help is bounded to the subcommands of one family (never the full
// 205-verb global table). Per-verb help carries the metadata a caller needs
// to invoke the verb without reading its source: required flags, input
// schema, a minimal example, exit codes and the output envelope.

const FLAG_HELP = {
  '--project': 'project root (defaults to the nearest ancestor holding .scopegrain/config.json)',
  '--config': 'config path relative to the project (default .scopegrain/config.json)',
  '--apply': 'persist the preview; without it mutations are dry-run',
  '--input': 'JSON input document file; use --input - to read stdin (bounded) or pass inline JSON with --data',
  '--data': 'inline JSON input document (mutually exclusive with --input)',
  '--print-template': 'print the input template or schema guide for the verb without reading input or writing',
  '--evidence': 'JSON evidence document file (verification/review); on verify run it is also the documented opt-in write target for derived v2 checks (writes without --apply)',
  '--baseline': 'baseline JSON document for comparison',
  '--evidence-ref': 'bounded evidence reference recorded with the eval activation/rollback audit entry',
  '--fields': 'CSV of top-level result keys to keep',
  '--compact': 'emit single-line JSON',
  '--limit': 'maximum items per page',
  '--cursor': 'opaque pagination cursor from a previous nextCursor',
  '--state': 'filter by task state (e.g. PLAN, ACT, VERIFY, CLOSE)',
  '--priority': 'filter by priority (p0|p1|p2|p3|backlog)',
  '--backlog': 'filter by backlog name (null backlog matches default)',
  '--summary': 'task list only: request compact summary rows {id,title,state,priority,updatedAt} (opt-in; full records stay the default)',
  '--revision': 'expected current revision (CAS)',
  '--title': 'task or record title',
  '--contract': 'falsifiable contract',
  '--author': 'author context',
  '--scope': 'comma-separated writable path prefixes',
  '--text': 'note text',
  '--task': 'task id or slug',
  '--mode': 'mode selector',
  '--host': 'host id',
  '--profile': 'catalog/profile id',
  '--query': 'search text',
  '--tail': 'number of trailing entries',
  '--log': 'memory log name',
  '--kind': 'record/relation kind',
  '--id': 'record id',
  '--key': 'record/checklist key',
  '--reason': 'human-readable reason',
  '--actor': 'acting identity',
  '--reference': 'approval/authorization reference',
  '--to': 'target state',
  '--http': 'serve the loopback Streamable HTTP endpoint instead of stdio',
  '--allow-write': 'opt in to mutating MCP tools over HTTP (requires the per-startup write token)',
  '--tools': 'MCP tool profile: core|full (default full)',
  '--help': 'print this help object',
  '-h': 'alias of --help',
};

const VERB_FLAG_HELP = {
  init: {
    '--defaults': 'non-interactive: investigation suggestions + authored defaults (organic-sdd; versioning off); echoes the chosen answers in the result; mutually exclusive with --answers',
    '--answers': 'JSON answers file (dry-run unless --apply); empty hosts:[] declares a project with no agent surface',
    '--apply': 'authorizes the writes; without it init only previews the plan',
    '--install-hooks': 'explicit consent to project gate-only hook artifacts for the configured hosts; previews without --apply',
    '--all-hosts': 'widens --defaults host selection to every known host (requires --defaults)',
    '--guided': 'guided setup wizard with inventory, total preflight and one confirmation',
    '--personal': 'adds the eight explained personal-decision questions (requires --guided --scope project)',
  },
  doctor: {
    '--programmed': 'single verdict covering doctor + journal verify; records state/programmed last-run and jsonl',
  },
  'host activate': {
    '--entry': 'comma-separated curation selector globs over kind, id, kind/id, destination and source; a leading ! excludes (non-selected entries are omitted and never written)',
  },
  'task list': {
    '--summary': 'force summary rows {id,title,state,priority,updatedAt}; non-TTY defaults to summary',
    '--include-archived': 'audit/history view: include archived terminal task records (tagged archived:true/false)',
    '--state': 'filter by task state (PLAN|ACT|VERIFY|COLLATERAL|RESEARCH|EVALUATE|REVIEW|ACCEPT|CLOSE|STALL|ABANDON)',
    '--priority': 'filter by priority (p0|p1|p2|p3|backlog)',
    '--backlog': 'filter by backlog name (null backlog matches default)',
    '--fields': 'CSV of top-level result keys (tasks,malformed,summary,total,returned,nextCursor)',
    '--limit': 'page size (max returned items)',
    '--cursor': 'offset cursor returned as nextCursor',
  },
  'task create': {
    '--input': 'JSON task document (title, contract, authorContext, scope, ...)',
    '--title': 'legacy flag form title (manual methodology only)',
    '--contract': 'legacy flag form contract (manual methodology only)',
    '--author': 'legacy flag form author context (manual methodology only)',
  },
};

const TASK_CREATE_INPUT_SCHEMA = {
  title: { type: 'string', required: true, description: 'short task title' },
  contract: { type: 'string', required: true, description: 'falsifiable contract statement' },
  authorContext: { type: 'string', required: true, description: 'who authored the task and why' },
  scope: { type: 'array<string>', description: 'writable path prefixes, relative to the project root' },
  specId: { type: 'uuid', description: 'specification UUID (paired with designId)' },
  designId: { type: 'uuid', description: 'design UUID (paired with specId)' },
  planKey: { type: 'slug', description: 'plan key (requires specId+designId)' },
  scenarioRefs: { type: 'array<string>', description: 'scenario refs (requires specId+designId)' },
  methodology: { type: 'object', description: 'methodology assessment (required when config.methodology is not manual)' },
  dependsOn: { type: 'array<uuid>', description: 'dependency task UUIDs' },
  relations: { type: 'object', description: 'typed relation edges' },
  goalIds: { type: 'array<uuid>', description: 'linked goal UUIDs' },
  priority: { type: 'p0|p1|p2|p3|backlog', description: 'optional priority' },
  severity: { type: 'string', description: 'optional severity' },
  type: { type: 'string', description: 'optional work type (bug|feature|refactor|ops|...) ' },
  effort: { type: 'string', description: 'optional effort estimate' },
  backlog: { type: 'slug', description: 'named backlog (requires a bound source decision reference)' },
  source: { type: 'string', description: 'provenance or decision reference' },
  tags: { type: 'array<string>', description: 'optional tags' },
  notes: { type: 'array<string>', description: 'optional notes' },
  createKey: { type: 'string', description: 'idempotency key' },
  dataClassification: { type: 'public|internal|confidential|pii', description: 'optional classification' },
};

const TASK_META_INPUT_SCHEMA = {
  set: { type: 'object', description: 'task meta fields to patch (priority, backlog, source, tags, steps, ...)' },
  addNote: { type: 'string', description: 'append one note' },
  stepIndex: { type: 'integer', description: 'step index for stepStatus' },
  stepStatus: { type: 'pending|done|skipped', description: 'new status for stepIndex' },
  disposition: { type: 'object', description: 'disposition patch {kind, reason, by}' },
  approvalRef: { type: 'sha256', description: 'approval digest authorizing a dataClassification downgrade' },
};

const TRANSITION_EVIDENCE_SCHEMA = {
  verification: { type: 'object', description: 'verification evidence (checks, commands, results)' },
  review: { type: 'object', description: 'review evidence (reviewer, verdict, notes)' },
};

const HELP_META = {
  'task list': {
    example: 'scopegrain task list --project . --state PLAN --summary',
    outputShape: '{tasks:[{id,title,state,priority,updatedAt}], malformed:[], summary:true, total?, returned?, nextCursor?} — summary by default on non-TTY or with --summary; full task records on a TTY without --summary or with --fields tasks',
    notes: [
      'list output is bounded: use --state/--priority/--backlog filters plus --limit/--cursor',
      'open one task in full with: scopegrain task show --project . ID|SLUG',
      '--fields CSV projects top-level keys of the result object',
    ],
  },
  'task create': {
    inputSchema: TASK_CREATE_INPUT_SCHEMA,
    example: 'scopegrain task create --project . --input task.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{id,title,state,revision,...}, file}',
    notes: [
      '--input is the supported creation path; the --title/--contract/--author flag form only applies under manual methodology',
      'previews do not reserve IDs; use the id returned by --apply',
    ],
  },
  'task meta': {
    inputSchema: TASK_META_INPUT_SCHEMA,
    example: 'scopegrain task meta --project . ID --revision 3 --input meta.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{...}}',
  },
  'task archive': {
    example: 'scopegrain task archive --project . --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, selected, archived, backup?, manifest?, tasks:[...], counts}',
    notes: [
      'moves terminal (CLOSE/ABANDON, or --state) task .json/.md pairs into <tasks-parent>/archive/tasks with a hash manifest and a verified run backup; nothing is deleted',
      'preview by default; --apply persists; --id narrows to specific UUID(s)',
    ],
  },
  'task restore': {
    example: 'scopegrain task restore --project . ID --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, selected, restored, tasks:[...], manifest?, counts}',
    notes: [
      'restores archived tasks after verifying manifest hashes; fails closed on hash mismatch or a conflicting live record',
      'pass an ID positional, --id UUID[,UUID] or --all; preview by default',
    ],
  },
  'task show': {
    example: 'scopegrain task show --project . 11111111-2222-4333-8444-555555555555',
    outputShape: 'task record {schemaVersion,id,slug,title,contract,scope,state,revision,...}',
  },
  'task transition': {
    inputSchema: {
      kind: 'evidence-document',
      flag: '--evidence FILE',
      fields: TRANSITION_EVIDENCE_SCHEMA,
    },
    example: 'scopegrain task transition --project . ID ACCEPT --revision 3 --evidence evidence.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{...}, activeTask?}',
  },
  'task repair': {
    inputSchema: {
      kind: 'flags',
      fields: {
        clear: { type: 'verification|review (CSV)', required: true },
        reason: { type: 'string', required: true },
        actor: { type: 'string', required: true },
      },
    },
    example: 'scopegrain task repair --project . ID --revision 3 --clear verification --reason "bad evidence" --actor owner --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{...}}',
  },
  'task authorize': {
    example: 'scopegrain task authorize --project . ID --revision 3 --actor owner --reference "decision ref" --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{...}}',
  },
  'task reassess': {
    inputSchema: {
      kind: 'json-document',
      flag: '--input FILE',
      fields: { methodology: { type: 'object', required: true, description: 'methodology assessment' } },
    },
    example: 'scopegrain task reassess --project . ID --revision 3 --input assessment.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied:boolean, task:{...}}',
  },
  context: {
    example: 'scopegrain context --project . --no-vantadb',
    outputShape: 'session packet {schemaVersion,project,instructions,tasks,goals,worklog,journal,...}',
  },
  doctor: {
    example: 'scopegrain doctor --project .',
    outputShape: '{status,checks,summary,warnings,nextSteps:[{check,severity,fix}]}',
    notes: [
      'nextSteps surfaces every non-ok check with its fix, failures before warnings, bounded to 8; ready reports an empty list',
      'status is ready or needs-attention; warnings (severity:"warning", e.g. legacy evidence) do not fail the report and exit 0',
    ],
  },
  init: {
    example: 'scopegrain init --project . --defaults --apply',
    outputShape: 'dry-run: {mode:"dry-run", files, plan...}; applied: {mode:"applied", applied, files, counts:{create,noop,conflict}, nextSteps:[{step,command,why}]}',
    notes: [
      'nothing is written without --apply; --defaults echoes the chosen answers (detected hosts or the declared minimum generic, organic-sdd, versioning off)',
      'an applied init appends nextSteps: the bounded follow-up commands (doctor, context, first task, viewer, MCP core profile)',
    ],
  },
  mcp: {
    example: 'scopegrain mcp --project . --tools core',
    outputShape: 'long-lived MCP server on stdio (or loopback HTTP with --http); protocol on stdout, logs on stderr',
  },
  workflow: {
    example: 'scopegrain workflow start --project . --mode plan',
    outputShape: 'workflow packet {command,mode,host,profile,steps/resources...}',
  },
  'goal list': {
    example: 'scopegrain goal list --project .',
    outputShape: '{goals:[...], malformed:[], nextCursor}',
  },
  'plan create': {
    inputSchema: {
      kind: 'json-document',
      flag: '--input FILE',
      fields: {
        key: { type: 'slug', required: true },
        title: { type: 'string', required: true },
        tasks: { type: 'array<object>', description: 'plan task entries' },
      },
    },
    example: 'scopegrain plan create --project . --input plan.json --apply',
    outputShape: '{mode:"dry-run"|"applied", plan:{key,title,tasks,...}, file}',
  },
  'verify run': {
    example: 'scopegrain verify run --project . c00000000001',
    outputShape: '{id,command,status,exitCode,stdout,stderr,...}',
  },
  'eval record': {
    inputSchema: {
      kind: 'json-document',
      flag: '--input FILE',
      fields: {
        schemaVersion: { type: '1', required: true },
        config: { type: 'json', required: true, description: 'candidate configuration (canonical JSON, <= 1 MiB)' },
        traceRefs: { type: 'array<string>', required: true, description: 'non-empty trace refs (<= 100, <= 4096 chars each)' },
        evidenceRefs: { type: 'array<string>', required: true, description: 'non-empty evidence refs (<= 100, <= 4096 chars each)' },
      },
    },
    example: 'scopegrain eval record --project . --input candidate.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, store, candidate:{id,canonicalConfig,traceRefs,evidenceRefs}, alreadyRecorded, file:{rel,action}}',
    notes: [
      'id is sha256 over canonical {config, traceRefs, evidenceRefs}; candidates are immutable and idempotent',
    ],
  },
  'eval activate': {
    example: 'scopegrain eval activate CANDIDATE --project . --evidence-ref evidence://initial --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, store, eventType:"initial_activation", candidateId, evidenceRef, activeBefore, activeAfter, auditSeq}',
    notes: [
      'sets the first active baseline only; once an active candidate exists use eval promote',
    ],
  },
  'eval promote': {
    inputSchema: {
      kind: 'json-document',
      flag: '--input FILE',
      fields: {
        schemaVersion: { type: '1', required: true },
        candidateId: { type: 'sha256', required: true },
        baselineId: { type: 'sha256', required: true },
        seeds: { type: 'array<integer>', required: true, description: 'explicit unique paired seeds (<= 10000)' },
        measurements: { type: 'object', required: true, description: '{evaluator:"recorded-v1", scores:{candidateId:{seed:score}}, health:{candidateId:boolean}}' },
        policy: { type: 'object', required: true, description: '{minSamples, minMeanDelta, minWinRate}' },
        evidenceRef: { type: 'string', required: true },
      },
    },
    example: 'scopegrain eval promote --project . --input promotion.json --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, eventType, promoted, rolledBack, failures, evaluation, healthEvidence, healthCheckStatus, activeBefore, activeAfter, auditSeq}',
    notes: [
      'paired seeds are scored by the recorded-v1 fixture; every threshold must pass',
      'an asserted-unhealthy candidate is rolled back to the baseline with its health evidence; nothing is injected into runtimes',
    ],
  },
  'eval rollback': {
    example: 'scopegrain eval rollback --project . --evidence-ref evidence://rollback --apply',
    outputShape: '{mode:"dry-run"|"applied", applied, store, eventType:"rollback", activeBefore, active, restoredCandidateId, evidenceRef, auditSeq}',
    notes: [
      'restores the candidate active before the last activation change and audits the rollback with its evidence reference',
    ],
  },
  'eval registry': {
    example: 'scopegrain eval registry --project .',
    outputShape: '{store, active, candidates:[...], audit:[...], summary:{candidates,evaluations,events,lastSeq,eventCounts}}',
    notes: [
      'verifies every candidate record and the audit hash chain; fails closed on tamper',
    ],
  },
};

function requiredFlagsFor(cmdKey, spec) {
  const meta = HELP_META[cmdKey];
  if (Array.isArray(meta?.required)) return [...meta.required];
  let usage = spec.usage ?? '';
  let prev;
  do {
    prev = usage;
    usage = usage.replace(/\[[^\[\]]*\]/g, ' ');
  } while (usage !== prev);
  usage = usage.replace(/\([^()]*\)/g, ' ');
  const found = [];
  for (const m of usage.matchAll(/--[a-z0-9-]+/g)) {
    if (!found.includes(m[0])) found.push(m[0]);
  }
  return found;
}

const EXAMPLE_PLACEHOLDERS = {
  PATH: '.', REL: '.scopegrain/config.json', FILE: 'input.json', DIR: '.',
  UUID: '11111111-2222-4333-8444-555555555555',
  ID: '11111111-2222-4333-8444-555555555555',
  SLUG: 'example-task', NAME: 'example', TEXT: 'text', N: '1',
  HEX: '00', MS: '1000', CODE: '0', CMD: 'start', COMMAND: 'start',
  KIND: 'deferred', STATE: 'PLAN', OPERATION: 'op-1', KEY: 'key',
  NS: 'ns', K: 'key', REF: 'reference', PATTERN: 'text', C: '1',
  M: 'plan', P: 'p1', S: 'PLAN', CSV: 'tasks', HEXADECIMAL: '00',
};

function buildMinimalExample(cmdKey, spec) {
  const meta = HELP_META[cmdKey];
  if (meta?.example) return meta.example;
  let usage = spec.usage ?? cmdKey;
  let prev;
  do {
    prev = usage;
    usage = usage.replace(/\[[^\[\]]*\]/g, ' ');
  } while (usage !== prev);
  usage = usage.replace(/\([^()]*\)/g, ' ');
  const tokens = usage.trim().split(/\s+/).filter(Boolean).flatMap((tok) => {
    if (Object.hasOwn(EXAMPLE_PLACEHOLDERS, tok)) {
      return [EXAMPLE_PLACEHOLDERS[tok]];
    }
    if (tok.includes('|')) {
      const first = tok.split('|').find((p) => p && !p.startsWith('-')) ?? tok;
      return [EXAMPLE_PLACEHOLDERS[first] ?? first];
    }
    return [tok];
  });
  if (tokens.length === 0) tokens.push(...cmdKey.split(' '));
  if (tokens[0] === 'scopegrain') tokens.shift();
  return `scopegrain ${tokens.join(' ')}`;
}

// Token budgets for `--help` (task 4f9bdead): brief help is the default so a
// single help call stays small, and `--full` opts into the enriched payload.
// Budgets are estimated with the shared deterministic heuristic (UTF-8 bytes
// of the pretty-printed JSON divided by four) and pinned by tests; they are
// reported in every help payload and documented in docs/cli-reference.md
// (ES/EN) so a caller can rely on the bound without reading the source.
export const HELP_BUDGETS = Object.freeze({
  briefVerb: 300,
  briefFamily: 300,
  fullVerb: 1500,
  fullFamily: 4000,
  briefGlobal: 800,
  fullGlobal: 20000,
});

function helpBudget(mode, maxEstimatedTokens) {
  return {
    mode,
    maxEstimatedTokens,
    estimator: TOKEN_ESTIMATOR,
  };
}

// Brief verb help: identity, usage, flags, required flags, description,
// advanced mark and the pointer to --full. It never embeds flagDetails,
// inputSchema, example, exitCodes or notes (those live in --full).
export function commandHelpResult(cmdKey, opts = {}) {
  const spec = COMMAND_SPECS[cmdKey];
  if (!spec) {
    throw new Error(`unknown command '${cmdKey}'`);
  }
  const full = opts?.full === true;
  const meta = HELP_META[cmdKey] ?? {};
  const required = requiredFlagsFor(cmdKey, spec);
  if (!full) {
    return {
      command: cmdKey,
      mode: 'brief',
      usage: `scopegrain ${spec.usage}`,
      description: describeCommand(cmdKey),
      flags: [...spec.flags],
      required,
      advanced: isAdvancedCommand(cmdKey),
      budget: helpBudget('brief', HELP_BUDGETS.briefVerb),
      hint: `brief help (default): run 'scopegrain ${cmdKey} --help --full' for flagDetails, inputSchema, example, exitCodes, output and notes`,
    };
  }
  const flagDetails = {};
  for (const flag of spec.flags) {
    flagDetails[flag] = VERB_FLAG_HELP[cmdKey]?.[flag]
      ?? FLAG_HELP[flag]
      ?? 'verb-specific flag (see usage above)';
  }
  let inputSchema = meta.inputSchema ?? null;
  if (inputSchema === null && spec.flags.includes('--input')) {
    inputSchema = {
      kind: 'json-document',
      flag: '--input FILE',
      description: 'JSON object document; the verb validates its fields and rejects unknown keys',
    };
  }
  const help = {
    command: cmdKey,
    mode: 'full',
    usage: `scopegrain ${spec.usage}`,
    flags: [...spec.flags],
    required,
    requiredFlags: [...required],
    advanced: isAdvancedCommand(cmdKey),
    description: describeCommand(cmdKey),
    flagDetails,
    inputSchema,
    example: buildMinimalExample(cmdKey, spec),
    exitCodes: {
      0: 'success; JSON result on stdout',
      1: 'runtime or domain error; JSON {error:{code,message}} on stderr',
      2: 'usage error (INVALID_ARGS) on stderr; task gate also reserves 2 for deny and 3 for require-gate',
    },
    output: {
      format: 'json-stdout',
      envelope: 'JSON value on stdout; errors are {"error":{"code","message"}} JSON on stderr',
      shape: meta.outputShape
        ?? 'verb-specific JSON object/array (see usage and description)',
    },
    budget: helpBudget('full', HELP_BUDGETS.fullVerb),
  };
  if (Array.isArray(meta.notes)) help.notes = [...meta.notes];
  return help;
}

export function familyHelpResult(family, opts = {}) {
  const subs = Object.keys(COMMAND_SPECS)
    .filter((key) => key.startsWith(`${family} `))
    .map((key) => key.slice(family.length + 1));
  if (subs.length === 0) {
    throw new Error(`unknown command family '${family}'`);
  }
  const full = opts?.full === true;
  if (!full) {
    return {
      family,
      mode: 'brief',
      usage: `scopegrain ${family} <subcommand> [options]`,
      description: describeCommand(family),
      count: subs.length,
      subcommandNames: subs,
      budget: helpBudget('brief', HELP_BUDGETS.briefFamily),
      hint: `brief family help (default): run 'scopegrain ${family} <subcommand> --help' for brief verb help or add --full for the complete table`,
    };
  }
  const entries = subs.map((sub) => {
    const key = `${family} ${sub}`;
    return {
      name: sub,
      ...commandEntry(key),
    };
  });
  return {
    family,
    mode: 'full',
    usage: `scopegrain ${family} <subcommand> [options]`,
    description: describeCommand(family),
    subcommands: entries,
    subcommandNames: subs,
    commands: entries,
    budget: helpBudget('full', HELP_BUDGETS.fullFamily),
    hint: `run scopegrain ${family} <subcommand> --help for required flags, input schema, example, exit codes and output shape`,
  };
}

export function helpResult(opts = {}) {
  const full = opts?.full === true;
  if (!full) {
    const families = [...new Set(Object.keys(COMMAND_SPECS)
      .filter((key) => key.includes(' '))
      .map((key) => key.split(' ')[0]))].sort();
    return {
      mode: 'brief',
      usage: 'scopegrain <command> [options]  |  scopegrain --help  |  scopegrain help [words...]  |  scopegrain <command> --help',
      commandCount: Object.keys(COMMAND_SPECS).length,
      familyCount: families.length,
      families,
      budget: helpBudget('brief', HELP_BUDGETS.briefGlobal),
      hint: "brief global help (default): run 'scopegrain --help --full' for the complete command table, notes, daily favorites and intentions; run 'scopegrain help [words...]' for the intention guide",
    };
  }
  return {
    mode: 'full',
    usage: 'scopegrain <command> [options]  |  scopegrain --help  |  scopegrain help [words...]  |  scopegrain <command> --help',
    budget: helpBudget('full', HELP_BUDGETS.fullGlobal),
    commands: Object.entries(COMMAND_SPECS).map(([name, c]) => ({
      command: c.usage,
      description: describeCommand(name),
    })),
    dailyFavorites: favoriteEntries(),
    intentions: intentionEntries(INTENTIONS),
    advancedCommands: advancedCommands(),
    notes: [
      '--yes and --force are not supported; confirmation is always explicit',
      'results are JSON on stdout; errors are JSON on stderr; exit 0 ok, 1 error, 2 usage error (INVALID_ARGS) — task gate also uses 2 for deny and 3 for require-gate, verify run --fail-on-error propagates the child code, journal verify|verify-anchor|verify-telemetry --fail-on-error exits 1 when the result is not ok, plan merge-step --apply exits 1 when the step rolls back or conflicts, and doctor|journal verify --programmed exit 1 only at level error (doctor failures or journal integrity failure; warnings incl. grandfathered legacy exit 0) while recording state/programmed last-run + jsonl (success-path io.exitCode)',
      'GNU forms: --flag=value equals --flag value; a bare -- ends flag parsing and everything after it is positional; -h is --help',
      'scopegrain <verb|family> --help prints brief bounded help by default ({command|family, mode:"brief", usage, description, flags, required, advanced, budget, hint}; families list subcommandNames); add --full for the enriched payload (flagDetails, inputSchema, example, exitCodes, output, notes; family subcommand entries); --brief is the explicit default and --brief/--full are mutually exclusive (INVALID_ARGS). Token budgets (estimator utf8-bytes/4, pretty-printed JSON): brief verb 300, full verb 1500, brief family 300, full family 4000 — see docs/cli-reference.md; scopegrain help [words...] is the intention guide (daily favorites + intent-to-command mapping, advanced verbs marked) — the full list above and the advancedCommands section hide nothing',
      '--project PATH: when omitted, the first ancestor directory (cwd included, up to 10 levels) holding .scopegrain/config.json is used; init always requires an explicit PATH — it names the directory to initialize; a mutating verb that binds its project this way adds top-level projectRoot + projectRootSource:"ancestor" to its preview and applied JSON (explicit --project and read-only verbs add nothing)',
      'JSON creation previews do not reserve IDs; use IDs returned by --apply',
      'task create --input is the supported creation path; the --title/--contract/--author flag form only applies to projects in manual methodology mode',
      'mutating verbs preview as {mode:"dry-run",plan|task} unless --apply; this includes task create (both forms), meta/disposition/note/step/transition/activate/deactivate/doc, checklist mark, goal create/update/transition, memory add, journal compact/checkpoint/export-anchor, journal legal-hold place/release, report save, helper install, constitution set, dist bundle-uninstall/extension-remove/preset-remove and vantadb sync/reinforce/distill/sync-memory/sync-persona',
      'intake.mode (off|capture|suggest|auto) lives in .scopegrain/config.json under "intake"; edit the key directly — it is not an interactive wizard question and init --answers does not carry it',
      'Methodology checks and stored approvals are not native tool permissions',
      '--owned opts specification create/show into journal ownership; legacy behavior stays unchanged without it',
      '--owned opts design/outcome create/show into journal ownership; without it show reads the typed artifact (design, or report for outcome evidence)',
      '--owned opts task create/show/transition, approval create/show/answer, session create/show/record/resume and workspace show/init into the journal-backed owned flow; legacy stays the default and unenrolled workspaces fail closed',
      'adopt/update/backup/restore/uninstall preview first; --apply is create-only and never overwrites, merges or reinitializes',
      'update --reconcile rewrites ONLY diverged generated files under harness-owned roots (the config dir and generated subdirs) and applyable host destinations (.claude/.devin/.agents/.opencode/.codex/.cursor/.vscode/.github); root-level files (AGENTS.md, CLAUDE.md), the config and manual merge targets always stay conflict',
      'init --defaults skips the prompt loop: answers come from the existing config (noop re-init) or from the investigation suggestions plus the wizard defaults; --apply still gates writes; mutually exclusive with --answers; host selection is narrow by default (repo host signals, then user-global hosts, then CLIs detected on this machine, then the declared minimum generic) and --all-hosts widens it to every known host',
      'inspect is the bounded manifest-scan snapshot init stores as discovery.json; investigate is the deeper semantic analysis that adds init-answer suggestions',
      'init --install-hooks is explicit consent to project gate-only hook artifacts for the configured hosts; without --apply it previews, with --apply it installs only hook-gate files',
      'init --guided is the guided multi-host setup wizard (inventory, total preflight without writes, one confirmation): --scope project scaffolds and activates project-local host destinations, --scope local refreshes host activation on an already initialized project without touching the scaffold, and --scope user writes nothing automatic (global ~/ destinations stay manual proposals); --hook-profile off|minimal|standard|strict bounds gate artifacts (off installs none, a profile never widens gate coverage and manual/documented-only hosts stay proposals); --personal adds the eight explained personal-decision questions (roster/permissions, model pins, plugins/style, sandbox, skill scoring, memory rotation, pipeline checkpoints, telemetry): six config families persist in validated config.personal, memory rotation and pipeline checkpoints persist in the project policy/personal.json, and the append-only JSONL record under paths.decisions stays as provenance; stacking a host plugin or full manual install next to Scopegrain activation is prohibited and the wizard never runs host CLIs or installs host plugins; non-interactive --apply is the single explicit confirmation',
      'init --profile/--with declare the catalog preset (any init mode): it is persisted as catalog.selection in the config and bounds the mounted catalog; --with alone defaults to the core preset; without a preset the full governed catalog is mounted (old configs stay valid)',
      'investigate is read-only; --save writes one research record under paths.research when a config resolves',
      'host activate writes project-local destinations only; global host paths and shared merges are never written',
      'capture proposals lists review proposals; capture review --apply creates an owned capture only from an approved decision',
      'verify add/approve/discover preview first; discover --approve bulk-approves the literal candidates just shown; approve-discovered without candidates approves all stored inferred and needs --all; verify run executes only an explicitly approved command as literal argv (bounded, never a shell)',
      'verify run prints the result JSON and exits 0 by default; --fail-on-error propagates the command exit code (or 1 on timeout/signal/assert failure)',
      'verify run accepts literal-substring asserts: --expect-exit N, --expect-stdout PAT, --expect-stderr PAT — evaluated checks are recorded as structured evidence in the result JSON',
      'verify run --evidence FILE is a documented preview/apply exception: it writes/extends the derived v2 verification evidence file (including parent directories) after the approved run, without requiring --apply; every other mutation keeps the dry-run default',
      'view serves a loopback API and keeps running; press Ctrl+C to stop; the server auto-reloads (Worker thread respawn) when the install src tree changes — --no-reload disables; an occupied default port walks to the next free one (an explicit --port fails fast); --allow-write opts in to the bounded catalog-doc edit endpoint (CAS-checked PUT), --allow-config-write to the governed project-config editor (closed field catalog, preview then CAS apply) and --allow-data-write to the governed project-data editor (owner context.md, superseding notes, task semantic fields; closed catalog, preview then CAS apply) and --allow-global-config-write to the governed global user-config editor (onboarding defaults of the user; closed catalog, preview then CAS apply; never a workspace config) — the API stays read-only without them',
      'a caller-supplied input file resolving outside the resolved project root — --input, --baseline, --answers, --evidence or --assessment on a project-bound verb, or the FILE positional of journal verify-anchor when a project is bound (--project, or --config with a detected root) — emits an INPUT_OUTSIDE_PROJECT warning on stderr before dispatch: advisory defense-in-depth, never a block (TEMP/tooling inputs keep working); operator toolchain paths and project-relative contained reads are the documented exceptions in docs/security.md',
      'intent shortcuts are pure catalog aliases: start -> plan-work, work -> implement-task, finish -> verify-work (quick), workflow-status -> report-status, handoff -> coordinate-plan',
    ],
  };
}
