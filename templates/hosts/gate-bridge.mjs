// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local native gate bridge; regenerate per machine.
// Translates `task gate` into the decision protocol of one native host.
// This file is generated project configuration, not a hand-edited source file.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BIN_PATH = "{{binPath}}";
const PROJECT_ROOT = "{{projectRoot}}";
const CONFIG_REL = "{{configRel}}";
// Deadline chain (task 271, F9) — this 8000 ms is the INNER deadline:
// one shared budget for every `task gate` spawn below (evaluateAll
// hands each child only the remaining budget). It must stay strictly
// below every outer authority that can kill this process, so the
// bridge can still print its structured decision first:
// - command-hook hosts (Devin/Antigravity): the host kills the hook
//   at 15000 ms, a 7000 ms margin (generation rejects under 2000 ms);
// - OpenCode: the plugin's spawnSync timeout of 12000 ms, a 4000 ms
//   margin — OpenCode declares no host hook deadline, so the plugin
//   timeout is the only total bound on that path.
// The bridge budget clock starts inside evaluateAll, after process
// startup, stdin read and risk scoring, so each outer margin absorbs
// that startup plus the post-budget emit/risk-hold write. Expiry here
// yields an error result, emitted as deny/block — never an allow; an
// ask survives only when the gate answers ask inside the budget.
// Changing this constant requires re-deciding both margins in both
// templates together. The Claude manual proposal reuses the same pair:
// its rendered exec hook declares timeout 15 s against this budget.
// Runtime hook coverage (task 606, owner decision 605): edit-class tools
// delegate to `task gate` action `edit`; exec-class tools delegate to
// BOTH `edit` and `verify` and allow only when at least one allows and
// none asks or errors (the workflow has no first-class exec action);
// read-class tools and known host tools outside edit+exec coverage
// (question, subagent, todo, skill, webfetch...) are ungated by design
// and never reach the gate; only unknown names fail closed. A hook never
// authorizes by itself: every gated allow below derives from a positive
// `task gate` answer, and every failure fails closed. Task d4da0ad7:
// exec commands are heuristically scanned for obvious write paths
// (redirections and common write commands) and checked through
// `task gate --path`; when `edit` already allows, `verify` is skipped
// from the decision and its decision log (no noisy deny in every ACT
// shell call). The scan is not a sandbox.
const TIMEOUT_MS = 8000;
const HOSTS = new Set(['devin', 'antigravity', 'opencode', 'claude']);

// Task 370 opt-in tool-risk hold (rendered per machine; OpenCode only):
// RISK_MIN_RISK is null unless the rendering caller opted in with an
// explicit min_risk. The two functions below are injected verbatim from
// src/hosts/gate-proposal.mjs at render time (single source of truth).
const RISK_MIN_RISK = {{riskMinRisk}};
{{riskScorerSource}}
// Task 606 tool-class classifier, injected verbatim from
// src/core/hooks-policy.mjs at render time (single source of truth).
{{hookClassifierSource}}
const RISK_HOLD_TTL_MS = { medium: 1800000, high: 900000, critical: 300000 };
const RISK_SHELL_TOOLS = new Set(['bash', 'shell', 'sh', 'zsh', 'powershell', 'pwsh', 'exec']);

function clip(value, max = 500) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// Failure detail reaches host output. Keep the first useful line, strip
// stack frames and machine-local paths, and redact obvious secret
// assignments so a broken CLI crash cannot dump a full stack to the host.
function sanitizeFailure(value, max = 400) {
  const raw = String(value ?? '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\r\n?/g, '\n');
  const line = raw.split('\n').map((s) => s.trim())
    .find((s) => s !== '' && !/^at\s/.test(s)) ?? '';
  const text = line
    .replace(/[A-Za-z]:[\\/][^\s'"]+/g,
      (p) => p.split(/[\\/]/).pop() || '<path>')
    .replace(/(?<![\w.~-])\/(?:[\w.-]+\/)+[\w.-]+/g,
      (p) => p.split('/').pop() || '<path>')
    .replace(/\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi,
      '$1=<redacted>');
  return clip(text || 'no diagnostic output', max);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Who sends what on stdin (task 643 inventory):
// - Devin / Antigravity command hooks: the host writes its PreToolUse
//   JSON payload to the hook's stdin. A non-empty stdin that does not
//   parse as JSON is therefore malformed input, never a legitimate
//   shape: fail closed (see readPayload below).
// - OpenCode: the generated plugin always spawns this bridge with
//   JSON.stringify(payload) on stdin, so illegible stdin cannot occur
//   on that path (an empty resources/input still parses and degrades
//   to the action-only decision, as declared in 552).
// - Claude: its manual proposal never invokes this bridge — the shell
//   wrapper calls `task gate` directly and does not parse stdin — so
//   fail-closed here cannot break it.
// - A human running the bridge from a terminal (TTY) or with empty
//   stdin sends no payload at all: readings stay "no payload".
//
// Path keys hosts use for the edited file inside their hook payloads
// (Devin/Antigravity PreToolUse tool_input, OpenCode plugin input and
// permission resources). Unknown shapes simply yield no path: the gate
// then decides action-only, the declared degraded behaviour.
const PATH_KEYS = ['file_path', 'filePath', 'path', 'target_path', 'targetPath'];

function extractPaths(payload) {
  if (payload === null || typeof payload !== 'object') return [];
  const found = [];
  const add = (v) => {
    if (typeof v === 'string' && v.trim() !== '') found.push(v);
  };
  const scan = (obj) => {
    if (obj === null || typeof obj !== 'object') return;
    for (const key of PATH_KEYS) add(obj[key]);
  };
  scan(payload);
  scan(payload.tool_input);
  scan(payload.toolInput);
  scan(payload.input);
  scan(payload.arguments);
  scan(payload.tool_call);
  scan(payload.toolCall);
  if (payload.input && typeof payload.input === 'object'
      && Array.isArray(payload.input.files)) {
    for (const f of payload.input.files) {
      if (typeof f === 'string') add(f); else scan(f);
    }
  }
  if (Array.isArray(payload.resources)) {
    for (const r of payload.resources) {
      if (typeof r === 'string') add(r); else scan(r);
    }
  }
  return [...new Set(found)];
}

// Three outcomes, kept apart on purpose (task 643, subcase 1):
// - no payload: TTY, empty or whitespace-only stdin, or an unreadable
//   stdin -> payload null; the gate decides action-only (552 declared
//   degradation, unchanged);
// - payload: stdin parsed as JSON (any JSON value; path extraction
//   simply finds nothing in shapes it does not recognize);
// - illegible: non-empty stdin that is not valid JSON -> the caller
//   must deny fail-closed WITHOUT evaluating the gate: a malformed
//   payload cannot prove the edit is in scope, and degrading it to
//   action-only would silently approve what the host meant to gate.
function readPayload() {
  if (process.stdin.isTTY) return { payload: null, illegible: false };
  let text;
  try {
    text = readFileSync(0, 'utf8');
  } catch {
    return { payload: null, illegible: false };
  }
  if (text.trim() === '') return { payload: null, illegible: false };
  try {
    return { payload: JSON.parse(text), illegible: false };
  } catch {
    return { payload: null, illegible: true };
  }
}

// --- Task 370 risk-hold helpers (no-ops unless RISK_MIN_RISK is set) ---
function riskStateRel() {
  try {
    const cfg = JSON.parse(
      readFileSync(path.join(PROJECT_ROOT, CONFIG_REL), 'utf8'));
    const state = cfg?.paths?.state;
    if (typeof state === 'string' && state !== '' && !path.isAbsolute(state)
        && !state.split(/[\\/]/).includes('..')) {
      return state.replace(/\\/g, '/') + '/gate-holds.jsonl';
    }
  } catch { /* fall through to the config-directory default */ }
  const idx = CONFIG_REL.lastIndexOf('/');
  const dir = idx === -1 ? '' : CONFIG_REL.slice(0, idx + 1);
  return dir + 'state/gate-holds.jsonl';
}

function payloadCommands(payload) {
  const found = [];
  const add = (v) => { if (typeof v === 'string' && v !== '') found.push(v); };
  if (payload === null || typeof payload !== 'object') return found;
  add(payload.command);
  for (const key of ['input', 'tool_input', 'toolInput', 'arguments', 'tool_call', 'toolCall']) {
    const inner = payload[key];
    if (inner && typeof inner === 'object') add(inner.command);
  }
  return found;
}

// --- Task d4da0ad7: heuristic shell write-path extraction ----------------
// The gate is not a sandbox. A shell/exec tool can write files through
// constructs no argument scanner can fully enumerate; this scanner only
// recognizes obvious, statically decidable write targets so the bridge can
// pass them to `task gate --path` exactly like an edit path. Recognized:
//   - redirections > >> (including 2>, &>, *>; fd duplication and null
//     sinks are ignored)
//   - PowerShell write cmdlets: Set-Content, Add-Content, Out-File,
//     New-Item, Remove-Item, Move-Item, Copy-Item, Rename-Item, Set-Item,
//     Clear-Content
//   - POSIX: mkdir, touch, tee, rm, rmdir, mv, cp, sed -i
//   - inline `python -c` / `node -e` code containing a literal-path write
//     call (open(...,'w'), Path(...).write_text, writeFileSync, ...)
// Read/test commands (node --test, npm test, git status, rg, ls, ...) have
// no recognized write target and remain on the action-only exec gate.
// A recognized write command whose target cannot be resolved statically
// (variable, wildcard, command substitution, missing path) fails closed:
// the bridge denies instead of degrading to action-only. Limits: arbitrary
// scripts (`node x.js`, `python x.py`), unlisted tools, aliases, variable
// expansion, globbing and obfuscation are NOT resolved — heuristic parsing
// narrows the bypass, it does not isolate execution.
const SHELL_SINKS = new Set([
  '/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty',
  '$null', 'nul', 'nul:', 'con',
]);

function tokenizeShellCommand(command) {
  const tokens = [];
  const text = String(command ?? '');
  let word = '';
  let wordOpen = false;
  let wordQuoted = false;
  const flush = () => {
    if (wordOpen) tokens.push({ t: 'word', v: word, q: wordQuoted });
    word = '';
    wordOpen = false;
    wordQuoted = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      wordOpen = true;
      wordQuoted = true;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (quote === '"' && text[i] === '\\' && i + 1 < text.length
            && (text[i + 1] === '"' || text[i + 1] === '\\')) {
          word += text[i + 1];
          i += 2;
          continue;
        }
        word += text[i];
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      // POSIX command substitution / PowerShell escape: keep as one word
      // chunk so its content is not split as a live command; a backtick
      // inside a target marks the path dynamic below.
      wordOpen = true;
      word += ch;
      i += 1;
      while (i < text.length && text[i] !== '`') {
        word += text[i];
        i += 1;
      }
      if (i < text.length) word += text[i];
      continue;
    }
    if (ch === '$' && text[i + 1] === '(') {
      wordOpen = true;
      let depth = 0;
      let j = i;
      for (; j < text.length; j += 1) {
        const c = text[j];
        if (c === '$' && text[j + 1] === '(') {
          word += '$(';
          depth += 1;
          j += 1;
          continue;
        }
        word += c;
        if (c === '(') depth += 1;
        else if (c === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      i = j;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i += 1;
        tokens.push({ t: 'sep', v: 'newline' });
      }
      continue;
    }
    if (ch === ';') { flush(); tokens.push({ t: 'sep', v: ';' }); continue; }
    if (ch === '|') {
      flush();
      if (text[i + 1] === '|') { tokens.push({ t: 'sep', v: '||' }); i += 1; }
      else tokens.push({ t: 'sep', v: '|' });
      continue;
    }
    if (ch === '&') {
      if (text[i + 1] === '&') {
        flush();
        tokens.push({ t: 'sep', v: '&&' });
        i += 1;
        continue;
      }
      if (text[i + 1] === '>') {
        flush();
        let op = '&>';
        i += 1;
        if (text[i + 1] === '>') { op = '&>>'; i += 1; }
        tokens.push({ t: 'redir', v: op });
        continue;
      }
      // single '&' (PowerShell call operator / POSIX background)
      wordOpen = true;
      word += ch;
      continue;
    }
    if (ch === '>') {
      let fdPrefix = '';
      if (wordOpen && !wordQuoted && /^(\d+|\*)$/.test(word)) {
        fdPrefix = word;
        word = '';
        wordOpen = false;
      } else {
        flush();
      }
      let op = '>';
      if (text[i + 1] === '>') { op = '>>'; i += 1; }
      if (text[i + 1] === '&') {
        if (/[0-9-]/.test(text[i + 2] ?? '')) {
          // fd duplication: 2>&1, >&2, 1>&2
          let fd = '>&';
          let j = i + 1;
          while (j < text.length && /[0-9-]/.test(text[j])) {
            fd += text[j];
            j += 1;
          }
          tokens.push({ t: 'fdop', v: fdPrefix + fd });
          i = j - 1;
          continue;
        }
        // `>& file` form: redirect both streams to a file
        i += 1;
        tokens.push({ t: 'redir', v: `${fdPrefix}${op}&` });
        continue;
      }
      tokens.push({ t: 'redir', v: fdPrefix + op });
      continue;
    }
    if (ch === '<') {
      flush();
      let op = '<';
      if (text[i + 1] === '<') {
        op = '<<';
        i += 1;
        if (text[i + 1] === '<') { op = '<<<'; i += 1; }
      }
      tokens.push({ t: 'inop', v: op });
      continue;
    }
    wordOpen = true;
    word += ch;
  }
  flush();
  return tokens;
}

function shellCommandBase(value) {
  const raw = String(value ?? '').trim();
  const base = raw.split(/[\\/]/).pop() || raw;
  return base.toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
}

function shellTargetProblem(text) {
  if (text === '') return 'empty target';
  if (/^~($|[\\/])/.test(text)) return `home-relative target '${clip(text, 120)}'`;
  if (/[$`]/.test(text)) return `dynamic target '${clip(text, 120)}'`;
  if (/%[^%\s]+%/.test(text)) return `environment-expanded target '${clip(text, 120)}'`;
  if (/[*?]/.test(text)) return `wildcard target '${clip(text, 120)}'`;
  // eslint-disable-next-line no-control-regex
  if (/[\r\n\u0000]/.test(text)) return 'control character in target';
  return null;
}

function addShellTarget(raw, label, paths, unresolved) {
  const text = String(raw ?? '').trim();
  if (text === '') {
    unresolved.push(`${label}: empty target`);
    return;
  }
  if (SHELL_SINKS.has(text.toLowerCase())) return;
  const problem = shellTargetProblem(text);
  if (problem !== null) {
    unresolved.push(`${label}: ${problem}`);
    return;
  }
  paths.push(text);
}

function joinShellPath(base, name) {
  if (!base) return name;
  if (/[\\/]$/.test(base)) return `${base}${name}`;
  return `${base}/${name}`;
}

function pathBaseName(value) {
  const parts = String(value ?? '').split(/[\\/]/);
  return parts.pop() || '';
}

function pathDirName(value) {
  const text = String(value ?? '');
  const idx = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return idx === -1 ? '' : text.slice(0, idx);
}

function splitPosixArgs(args, valueOpts) {
  const options = [];
  const rest = [];
  let endOpts = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (!endOpts && a === '--') { endOpts = true; continue; }
    if (!endOpts && a.startsWith('-') && a !== '-') {
      if (valueOpts.has(a)) {
        options.push({ opt: a, value: args[i + 1] });
        i += 1;
      } else {
        options.push({ opt: a, value: null });
      }
      continue;
    }
    rest.push(a);
  }
  return { options, rest };
}

function extractPsWriteTargets(name, args) {
  const switches = new Set([
    '-force', '-recurse', '-passthru', '-whatif', '-confirm', '-nonewline',
    '-append', '-verbose', '-debug', '-directory', '-file', '-container',
    '-asbytestream', '-usebasicparsing', '-no', '-wait',
  ]);
  const pathKeys = new Set(['-path', '-literalpath', '-filepath']);
  const destKeys = new Set(['-destination']);
  const nameKeys = new Set(['-name']);
  const paths = [];
  const dests = [];
  const names = [];
  const positionals = [];
  let newName = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') { positionals.push(...args.slice(i + 1)); break; }
    if (/^-[A-Za-z]/.test(arg)) {
      let key = arg;
      let inlineVal = null;
      const colon = arg.indexOf(':', 2);
      const eq = arg.indexOf('=');
      const cut = colon !== -1 ? colon : eq;
      if (cut > 1) {
        key = arg.slice(0, cut);
        inlineVal = arg.slice(cut + 1);
      }
      const lower = key.toLowerCase();
      if (switches.has(lower)) {
        if (inlineVal !== null && pathKeys.has(lower)) paths.push(inlineVal);
        continue;
      }
      let value = inlineVal;
      if (value === null) {
        if (i + 1 >= args.length) {
          // Parameter with no value: treated as unresolved by the caller
          // when no path is found; never silently dropped if it is a path.
          continue;
        }
        value = args[i + 1];
        i += 1;
      }
      if (pathKeys.has(lower)) paths.push(value);
      else if (destKeys.has(lower)) dests.push(value);
      else if (nameKeys.has(lower)) names.push(value);
      else if (lower === '-newname') newName = value;
      continue;
    }
    positionals.push(arg);
  }
  if (name === 'set-content' || name === 'add-content' || name === 'out-file'
      || name === 'clear-content' || name === 'set-item') {
    return paths.length > 0 ? paths : positionals.slice(0, 1);
  }
  if (name === 'remove-item') {
    return [...paths, ...positionals];
  }
  if (name === 'new-item') {
    if (names.length > 0) {
      if (paths.length > 0) {
        const out = [];
        for (const p of paths) for (const n of names) out.push(joinShellPath(p, n));
        return out;
      }
      return names;
    }
    return paths.length > 0 ? paths : positionals.slice(0, 1);
  }
  if (name === 'copy-item') {
    if (dests.length > 0) return dests;
    if (positionals.length >= 2) return [positionals[positionals.length - 1]];
    if (positionals.length === 1) return [pathBaseName(positionals[0])];
    return [];
  }
  if (name === 'move-item') {
    const out = [...paths, ...dests];
    if (positionals.length >= 2) out.push(...positionals);
    else if (positionals.length === 1) out.push(positionals[0]);
    return out;
  }
  if (name === 'rename-item') {
    const base = paths[0] ?? positionals[0];
    const destName = newName ?? positionals[1];
    if (!base) return [];
    if (!destName) return [base];
    return [joinShellPath(pathDirName(base), destName)];
  }
  return [];
}

function parseCallArgs(rest, max) {
  const args = [];
  let i = 0;
  while (args.length < max && i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i])) i += 1;
    if (i >= rest.length) break;
    const q = rest[i];
    if (q === '\'' || q === '"' || q === '`') {
      let j = i + 1;
      let val = '';
      let closed = false;
      while (j < rest.length) {
        const c = rest[j];
        if (c === '\\' && q !== '`' && j + 1 < rest.length) {
          val += rest[j + 1];
          j += 2;
          continue;
        }
        if (c === q) { closed = true; break; }
        val += c;
        j += 1;
      }
      args.push({
        literal: closed && !(q === '`' && val.includes('${')),
        value: val,
      });
      i = j + 1;
    } else {
      let depth = 0;
      let j = i;
      let val = '';
      while (j < rest.length) {
        const c = rest[j];
        if (c === '(' || c === '[' || c === '{') depth += 1;
        else if (c === ')' && depth === 0) break;
        else if (c === ')' || c === ']' || c === '}') depth -= 1;
        else if (c === ',' && depth === 0) break;
        val += c;
        j += 1;
      }
      args.push({ literal: false, value: val.trim() });
      i = j;
    }
    while (i < rest.length && /\s/.test(rest[i])) i += 1;
    if (rest[i] === ',') i += 1;
    else break;
  }
  return args;
}

function scanInlineCode(name, code) {
  const paths = [];
  const unresolved = [];
  const literalArg = (arg) => {
    if (!arg || !arg.literal || arg.value === '') return false;
    paths.push(arg.value);
    return true;
  };
  if (name === 'python' || name === 'python3' || name === 'py') {
    const openRe = /\b(?:open|io\.open)\s*\(\s*([^,)]+)\s*,\s*(['"])([^'"]*[wax+][^'"]*)\2/g;
    let m;
    let sawWrite = false;
    while ((m = openRe.exec(code)) !== null) {
      sawWrite = true;
      const first = m[1].trim();
      const lit = /^([rRbBuU]{0,2})(['"])(.*?)\2$/.exec(first);
      if (lit) paths.push(lit[3]);
      else unresolved.push(`inline python write target '${clip(first, 80)}'`);
    }
    const pathWriteRe = /\bPath\s*\(\s*([^)]+?)\s*\)\s*\.\s*write_(?:text|bytes)\s*\(/g;
    while ((m = pathWriteRe.exec(code)) !== null) {
      sawWrite = true;
      const lit = /^([rRbBuU]{0,2})(['"])(.*?)\2$/.exec(m[1].trim());
      if (lit) paths.push(lit[3]);
      else unresolved.push(`inline python write target '${clip(m[1], 80)}'`);
    }
    const osWriteRe = /\bos\.(?:remove|unlink|mkdir|makedirs|rmdir)\s*\(\s*([^,)]+?)\s*[,)]/g;
    while ((m = osWriteRe.exec(code)) !== null) {
      sawWrite = true;
      const lit = /^([rRbBuU]{0,2})(['"])(.*?)\2$/.exec(m[1].trim());
      if (lit) paths.push(lit[3]);
      else unresolved.push(`inline python write target '${clip(m[1], 80)}'`);
    }
    return { write: sawWrite, paths, unresolved };
  }
  if (name === 'node') {
    const callRe = /\b(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|unlinkSync|unlink|rmSync|rm|mkdirSync|mkdir|rmdirSync|rmdir|renameSync|rename|copyFileSync|copyFile)\s*\(/g;
    let m;
    let sawWrite = false;
    while ((m = callRe.exec(code)) !== null) {
      sawWrite = true;
      const fn = m[1];
      const rest = code.slice(m.index + m[0].length);
      const parsed = parseCallArgs(rest, 2);
      const first = parsed[0];
      if (fn.startsWith('rename')) {
        for (const arg of parsed.slice(0, 2)) {
          if (!literalArg(arg)) unresolved.push(`inline node ${fn} target`);
        }
      } else if (fn.startsWith('copyFile')) {
        const dest = parsed[1];
        if (!literalArg(dest)) unresolved.push(`inline node ${fn} destination`);
      } else if (!literalArg(first)) {
        unresolved.push(`inline node ${fn} target`);
      }
    }
    return { write: sawWrite, paths, unresolved };
  }
  return { write: false, paths, unresolved };
}

function scanInlineWriteTargets(name, args, paths, unresolved) {
  const isPython = name === 'python' || name === 'python3' || name === 'py';
  const isNode = name === 'node';
  if (!isPython && !isNode) return;
  let code = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (isPython && a === '-c') {
      code = args.slice(i + 1).join(' ');
      break;
    }
    if (isNode && (a === '-e' || a === '--eval')) {
      code = args.slice(i + 1).join(' ');
      break;
    }
    if (isNode && a.startsWith('--eval=')) {
      code = a.slice('--eval='.length);
      break;
    }
  }
  if (code === null) return;
  const scan = scanInlineCode(name, code);
  if (!scan.write) return;
  for (const p of scan.paths) addShellTarget(p, `inline ${name}`, paths, unresolved);
  for (const reason of scan.unresolved) unresolved.push(reason);
  if (scan.paths.length === 0 && scan.unresolved.length === 0) {
    unresolved.push(`inline ${name} write target could not be resolved`);
  }
}

function scanShellSegment(tokens, paths, unresolved, depth) {
  const words = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.t === 'redir') {
      const next = tokens[i + 1];
      if (!next || next.t !== 'word') {
        unresolved.push('redirection without a target');
        continue;
      }
      i += 1;
      addShellTarget(next.v, 'redirection', paths, unresolved);
      continue;
    }
    if (tok.t === 'inop') {
      if (tokens[i + 1]?.t === 'word') i += 1;
      continue;
    }
    if (tok.t === 'fdop') continue;
    if (tok.t === 'word') words.push(tok.v);
  }
  if (words.length === 0) return;
  let idx = 0;
  const isAssignment = (s) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(s);
  while (idx < words.length) {
    const base = shellCommandBase(words[idx]);
    if (isAssignment(words[idx])) { idx += 1; continue; }
    if (base === 'sudo') {
      idx += 1;
      while (idx < words.length && words[idx].startsWith('-')) idx += 1;
      continue;
    }
    if (base === 'env') {
      idx += 1;
      while (idx < words.length
             && (words[idx].startsWith('-') || isAssignment(words[idx]))) idx += 1;
      continue;
    }
    if (['command', 'builtin', 'nohup', 'time', 'exec'].includes(base)) {
      idx += 1;
      while (idx < words.length && words[idx].startsWith('-')) idx += 1;
      continue;
    }
    break;
  }
  if (idx >= words.length) return;
  const name = shellCommandBase(words[idx]);
  const args = words.slice(idx + 1);
  if (depth < 2
      && ['powershell', 'pwsh', 'cmd', 'bash', 'sh', 'zsh'].includes(name)) {
    let codeIdx = -1;
    for (let i = 0; i < args.length; i += 1) {
      const low = args[i].toLowerCase();
      if (['-c', '-lc', '-command', '/c', '/k', '-ec'].includes(low)) {
        codeIdx = i + 1;
        break;
      }
    }
    if (codeIdx !== -1 && codeIdx < args.length) {
      const inner = args.slice(codeIdx).join(' ');
      scanShellCommand(inner, paths, unresolved, depth + 1);
    }
  }
  if (['set-content', 'add-content', 'out-file', 'new-item', 'remove-item',
    'move-item', 'copy-item', 'rename-item', 'set-item', 'clear-content',
  ].includes(name)) {
    const targets = extractPsWriteTargets(name, args);
    for (const t of targets) addShellTarget(t, name, paths, unresolved);
    if (targets.length === 0) {
      unresolved.push(`${name}: no statically resolvable path`);
    }
    return;
  }
  if (name === 'sed') {
    let inPlace = false;
    let hasScriptFlag = false;
    let scriptConsumed = false;
    const files = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (a === '--') { files.push(...args.slice(i + 1)); break; }
      if (a.startsWith('-') && a !== '-') {
        if (a === '-i' || a.startsWith('-i') || a === '--in-place'
            || a.startsWith('--in-place=')) inPlace = true;
        else if (/^-[A-Za-z]+$/.test(a) && a.includes('i')) inPlace = true;
        if (a === '-e' || a === '--expression' || a === '-f' || a === '--file') {
          hasScriptFlag = true;
          i += 1;
        } else if (a.startsWith('-e') || a.startsWith('-f')) {
          hasScriptFlag = true;
        }
        continue;
      }
      if (!hasScriptFlag && !scriptConsumed) { scriptConsumed = true; continue; }
      files.push(a);
    }
    if (!inPlace) return;
    for (const f of files) addShellTarget(f, 'sed -i', paths, unresolved);
    if (files.length === 0) unresolved.push('sed -i: no target file');
    return;
  }
  if (name === 'mkdir' || name === 'md') {
    const { rest } = splitPosixArgs(args, new Set(['-m', '--mode']));
    for (const p of rest) addShellTarget(p, name, paths, unresolved);
    if (rest.length === 0) unresolved.push(`${name}: no target directory`);
    return;
  }
  if (name === 'touch') {
    const { rest } = splitPosixArgs(args,
      new Set(['-d', '--date', '-r', '--reference', '-t']));
    for (const p of rest) addShellTarget(p, name, paths, unresolved);
    if (rest.length === 0) unresolved.push('touch: no target file');
    return;
  }
  if (name === 'tee') {
    const { rest } = splitPosixArgs(args, new Set(['--output-error']));
    const files = rest.filter((p) => p !== '-');
    for (const p of files) addShellTarget(p, name, paths, unresolved);
    return;
  }
  if (name === 'rm' || name === 'rmdir') {
    const { rest } = splitPosixArgs(args, new Set());
    for (const p of rest) addShellTarget(p, name, paths, unresolved);
    if (rest.length === 0) unresolved.push(`${name}: no target path`);
    return;
  }
  if (name === 'mv' || name === 'cp') {
    const { options, rest } = splitPosixArgs(args,
      new Set(['-t', '--target-directory', '-S', '--suffix']));
    const targetDir = options.find(
      (o) => o.opt === '-t' || o.opt === '--target-directory')?.value ?? null;
    if (name === 'mv') {
      for (const p of rest) addShellTarget(p, name, paths, unresolved);
      if (targetDir !== null) {
        addShellTarget(targetDir, name, paths, unresolved);
        for (const src of rest) {
          addShellTarget(joinShellPath(targetDir, pathBaseName(src)),
            name, paths, unresolved);
        }
      }
      if (rest.length === 0) unresolved.push('mv: no target path');
      return;
    }
    let targets = [];
    if (targetDir !== null) {
      targets = rest.map((src) => joinShellPath(targetDir, pathBaseName(src)));
    } else if (rest.length >= 2) {
      targets = [rest[rest.length - 1]];
    } else if (rest.length === 1) {
      targets = [pathBaseName(rest[0])];
    }
    for (const p of targets) addShellTarget(p, name, paths, unresolved);
    if (targets.length === 0) unresolved.push('cp: no target path');
    return;
  }
  scanInlineWriteTargets(name, args, paths, unresolved);
}

function scanShellCommand(command, paths = [], unresolved = [], depth = 0) {
  const tokens = tokenizeShellCommand(command);
  let segment = [];
  for (const tok of tokens) {
    if (tok.t === 'sep') {
      if (segment.length > 0) scanShellSegment(segment, paths, unresolved, depth);
      segment = [];
    } else {
      segment.push(tok);
    }
  }
  if (segment.length > 0) scanShellSegment(segment, paths, unresolved, depth);
  return { paths, unresolved };
}

function extractCommandWritePaths(commands) {
  const paths = [];
  const unresolved = [];
  const list = Array.isArray(commands) ? commands : [commands];
  for (const command of list) {
    if (typeof command !== 'string' || command.trim() === '') continue;
    scanShellCommand(command, paths, unresolved);
  }
  return { paths: [...new Set(paths)], unresolved: [...new Set(unresolved)] };
}

function payloadToolName(payload, fallbackAction) {
  // Permission events carry `action` as the authoritative class (the tool
  // field may be a subtype/label such as a subagent target); other hook
  // payloads have no action and classify by tool name, then argv fallback.
  const value = payload?.action ?? payload?.tool ?? payload?.tool_name
    ?? payload?.toolName ?? fallbackAction ?? '';
  return String(value).toLowerCase();
}

function riskForPayload(payload, pathsList, fallbackAction) {
  if (!RISK_MIN_RISK) return null;
  const tool = payloadToolName(payload, fallbackAction);
  const score = scoreToolRisk({
    tool: payload?.action ?? payload?.tool ?? null,
    resources: pathsList,
    commands: payloadCommands(payload),
  });
  return {
    score,
    shell: RISK_SHELL_TOOLS.has(tool),
    decision: riskThresholdDecision(score.level, RISK_MIN_RISK),
  };
}

// Append the held record BEFORE the ask/deny decision is emitted: a hold
// that cannot be persisted on disk must fail closed (deny), never release
// into execution. The raising token is the session id the held process
// already knows; only its sha256 digest is stored, so a later desk release
// (library releaseRiskHold) can reject that same token as non-separate.
function appendRiskHold(payload, score, pathsList, host) {
  const rel = riskStateRel();
  const abs = path.resolve(PROJECT_ROOT, rel);
  const rootAbs = path.resolve(PROJECT_ROOT);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) {
    throw new Error('risk hold queue escapes the project root');
  }
  const session = typeof payload?.sessionID === 'string' && payload.sessionID !== ''
    ? payload.sessionID : host;
  const actor = (host + ':' + session)
    .replace(/[^A-Za-z0-9._:@/-]/g, '-').slice(0, 128);
  const now = Date.now();
  const record = {
    schemaVersion: 1,
    kind: 'risk-hold',
    id: crypto.randomUUID(),
    at: new Date(now).toISOString(),
    actor,
    host,
    tool: payloadToolName(payload, null) || null,
    level: score.level,
    reasons: (score.reasons ?? []).slice(0, 16),
    paths: pathsList.slice(0, 64).map((p) => String(p).replace(/[\r\n\u0000]/g, ' ').slice(0, 1024)),
    status: 'held',
    expiresAt: new Date(now + (RISK_HOLD_TTL_MS[score.level] ?? 900000)).toISOString(),
    holdDigest: crypto.createHash('sha256').update(session, 'utf8').digest('hex'),
    releaseDigest: null,
  };
  mkdirSync(path.dirname(abs), { recursive: true });
  appendFileSync(abs, JSON.stringify(record) + '\n', 'utf8');
}

function childPayload(child) {
  return parseJson(child.stdout || '') ?? parseJson(child.stderr || '');
}

// Task 644(2): a recording failure (decisionLog.recorded=false) must
// be visible to the host user without ever inverting the decision:
// the suffix rides in the emitted reason (and only there — the
// decision kind and the child exit status are untouched).
function notRecordedSuffix(child) {
  const payload = childPayload(child);
  if (payload?.decisionLog?.recorded !== false) return '';
  const code = payload.decisionLog.error?.code;
  return `; decision not recorded${code ? ` (${code})` : ''}`;
}

function detail(child) {
  const payload = childPayload(child);
  const note = notRecordedSuffix(child);
  if (payload?.decision && payload?.check) {
    const permitted = Array.isArray(payload.check.permitted)
      ? payload.check.permitted.join(',')
      : 'none';
    const pc = payload.check.pathCheck;
    const pathNote = pc
      ? `; path=${pc.path ?? 'rejected'} (${pc.inScope ? 'in-scope' : 'out-of-scope'})`
      : '';
    return clip(`decision=${payload.decision}; state=${payload.check.state}; `
      + `action=${payload.check.action}; permitted=${permitted}${pathNote}${note}`);
  }
  const structured = payload?.reason
    ?? payload?.error?.message
    ?? payload?.message
    ?? payload?.check?.reason;
  const raw = child.stderr || child.stdout || '';
  const message = structured
    ?? (raw !== '' ? sanitizeFailure(raw) : 'no diagnostic output');
  return clip(`${message}${note ? `; ${note.slice(2)}` : ''}`);
}

// A non-zero `task gate` error (exit 1 / no status) must carry the structured
// error code and message when the CLI produced one, or a sanitized first
// line of stderr/stdout when it crashed before the envelope. Decisions are
// untouched: the caller still maps every error to a fail-closed denial.
function failureDetail(child) {
  const payload = childPayload(child);
  const error = payload?.error;
  if (error && typeof error === 'object' && !Array.isArray(error)) {
    const code = typeof error.code === 'string'
      && /^[A-Z][A-Z0-9_]*$/.test(error.code) ? error.code : '';
    const message = typeof error.message === 'string' ? error.message : '';
    if (message !== '') {
      const combined = code !== '' && !message.startsWith(`${code}:`)
        ? `${code}: ${message}` : message;
      return sanitizeFailure(combined, 380);
    }
    if (code !== '') return code;
  }
  const raw = (child.stderr || child.stdout || '').trim();
  return raw === '' ? 'no diagnostic output' : sanitizeFailure(raw, 380);
}

function evaluate(action, editPath, host, timeoutMs = TIMEOUT_MS) {
  const args = [
    BIN_PATH, 'task', 'gate', '--project', PROJECT_ROOT,
    '--config', CONFIG_REL, '-', action,
  ];
  if (editPath) args.push('--path', editPath);
  // The gate records every decision in its decision log (task 553);
  // --host tells that log which native host this evaluation came from.
  if (host) args.push('--host', host);
  const child = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
  });
  if (child.error) {
    return {
      kind: 'error',
      reason: `gate execution failed: ${sanitizeFailure(child.error.message, 300)}`,
    };
  }
  // Bootstrap recovery (audit C-1/BUG-1): without an active-task pointer the
  // gate cannot evaluate scope, and a hard deny blocks even the CLI command
  // that would activate one. `INVALID_ARGS` maps to CLI exit 2 (same code as a
  // policy deny), so detect the structured error payload before status
  // mapping. Surface it as `ask` where the host supports operator prompts
  // (OpenCode/Antigravity); hosts without an ask channel keep their
  // fail-closed deny/block mapping in emit().
  const failed = childPayload(child);
  const failedMessage = typeof failed?.error?.message === 'string'
    ? failed.error.message : '';
  if (/no active task/.test(failedMessage)) {
    return { kind: 'ask', reason: failedMessage };
  }
  if (child.status === 0) {
    return { kind: 'allow', reason: detail(child) };
  }
  if (child.status === 2) {
    return { kind: 'deny', reason: detail(child) };
  }
  if (child.status === 3) {
    return { kind: 'ask', reason: detail(child) };
  }
  const failureText = failureDetail(child);
  const loadFailure = /module load failed|ERR_MODULE_NOT_FOUND|SyntaxError|Cannot find (module|package)/i
    .test(failureText);
  const recovery = loadFailure && !/scopegrain doctor/i.test(failureText)
    ? '; Scopegrain CLI could not load — run `scopegrain doctor` or restart the host after fixing the installation'
    : '';
  return {
    kind: 'error',
    reason: `gate exited ${child.status ?? 'without status'}: ${failureText}${recovery}`,
  };
}

function writeDecision(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function emit(host, result) {
  const reason = clip(result.reason || 'scopegrain task gate');
  // An allow normally carries no reason on these hosts; the single
  // exception is the not-recorded suffix (task 644(2)), which must
  // reach the user even when the decision itself stands as allow.
  const notRecorded = reason.includes('decision not recorded');
  if (host === 'devin') {
    writeDecision(result.kind === 'allow'
      ? (notRecorded
          ? { decision: 'approve', reason: `scopegrain gate: ${reason}` }
          : { decision: 'approve' })
      : { decision: 'block', reason: `scopegrain gate: ${reason}` });
    return;
  }
  if (host === 'antigravity') {
    if (result.kind === 'allow') {
      writeDecision(notRecorded
        ? { decision: 'allow', reason: `scopegrain gate: ${reason}` }
        : { decision: 'allow' });
    }
    else if (result.kind === 'ask') {
      writeDecision({ decision: 'force_ask', reason: `scopegrain gate: ${reason}` });
    } else {
      writeDecision({ decision: 'deny', reason: `scopegrain gate: ${reason}` });
    }
    return;
  }
  if (host === 'claude') {
    // Claude PreToolUse blocks ONLY on exit 2 (stderr feeds back to the
    // model); allow stays silent at exit 0. The generated shell wrapper
    // remaps every other non-zero (launch failure included) to 2 as well.
    if (result.kind !== 'allow') {
      process.stderr.write(`scopegrain gate: ${reason}\n`);
      process.exitCode = 2;
    } else if (notRecorded) {
      process.stderr.write(`scopegrain gate: ${reason}\n`);
    }
    return;
  }
  writeDecision({
    decision: result.kind === 'allow' ? 'allow' : result.kind === 'ask' ? 'ask' : 'deny',
    reason: `scopegrain gate: ${reason}`,
  });
}

// Evaluate EVERY extracted path — no silent truncation (task 643,
// subcase 2). The previous cap of 8 kept the worst case inside the
// host hook deadline but ignored paths past the 8th without a declared
// decision, so a 9th out-of-scope path could pass unnoticed. Chosen
// policy: all paths are evaluated under ONE shared deadline
// (TIMEOUT_MS in total, the same budget a single evaluation had) and
// the strictest result wins: error/deny over ask over allow. Trade-off
// accepted: a legitimately multi-file edit still completes when every
// path is in scope, at the cost of one gate spawn per path; when the
// shared budget runs out mid-list the whole call denies fail-closed
// instead of approving the unevaluated tail — bounded latency inside
// the host deadline, never a silent partial approval. With no path in
// the payload this stays the single degraded action-only evaluation.
// timeoutMs/now are injectable ONLY as a test seam (task 644(4)):
// production calls pass no extra args, so the shared TIMEOUT_MS
// budget and the real clock are unchanged; a test can drive the
// remainingMs<=0 branch deterministically instead of waiting ~8s.
function evaluateAll(action, paths, host, timeoutMs = TIMEOUT_MS, now = Date.now) {
  if (paths.length === 0) return evaluate(action, null, host);
  const startedAt = now();
  let ask = null;
  let notRecordedNote = '';
  for (const editPath of paths) {
    const remainingMs = timeoutMs - (now() - startedAt);
    if (remainingMs <= 0) {
      return {
        kind: 'error',
        reason: `gate deadline exceeded while evaluating ${paths.length} extracted path(s); `
          + 'failing closed instead of approving unevaluated paths',
      };
    }
    const result = evaluate(action, editPath, host, remainingMs);
    const noteAt = result.reason?.indexOf('; decision not recorded') ?? -1;
    if (noteAt >= 0 && notRecordedNote === '') {
      notRecordedNote = result.reason.slice(noteAt);
    }
    if (result.kind === 'allow') continue;
    if (result.kind === 'ask') { ask ??= result; continue; }
    return result;
  }
  const final = ask
    ?? { kind: 'allow', reason: 'scopegrain task gate: in-scope path(s) approved' };
  return notRecordedNote && !final.reason.includes('decision not recorded')
    ? { ...final, reason: `${final.reason}${notRecordedNote}` }
    : final;
}

// Exec-class evaluation (task 606; task d4da0ad7): the workflow vocabulary
// has no first-class exec action, so an exec tool delegates to `task gate`
// for BOTH `edit` and `verify` under one shared deadline. Combination, all
// decided by the gate answers alone (the hook adds no permission source
// and can never upgrade deny/ask/error into allow):
//   error > ask (require-gate on an allowed action) > allow (at least one
//   evaluation allowed) > deny (neither action permitted, e.g. PLAN).
// When the `edit` evaluation already allows (ACT), `verify` is NOT evaluated
// or logged: the execution is permitted and the old second `verify` deny
// was pure noise in every ACT shell decision record. Non-allow edit results
// still fall through to `verify` so VERIFY remains allowed via `verify` and
// deny/ask/error remain fail-closed. Extracted shell write paths (task
// d4da0ad7) are passed to BOTH evaluations as `--path`, so an out-of-scope
// shell write cannot ride on an action-only allow in ACT or VERIFY.
// timeoutMs/now are injectable ONLY as a test seam, mirroring evaluateAll.
function evaluateExec(host, timeoutMs = TIMEOUT_MS, now = Date.now, paths = []) {
  const startedAt = now();
  const editResult = paths.length > 0
    ? evaluateAll('edit', paths, host, timeoutMs, now)
    : evaluate('edit', null, host, timeoutMs);
  const describe = (name, r) => `${name}=${r.kind} (${clip(r.reason || 'scopegrain task gate')})`;
  if (editResult.kind === 'allow') {
    return {
      kind: 'allow',
      reason: `exec gate: ${describe('edit', editResult)}; verify skipped (edit allowed)`,
    };
  }
  const remainingMs = timeoutMs - (now() - startedAt);
  if (remainingMs <= 0) {
    return {
      kind: 'error',
      reason: 'exec gate (edit+verify): deadline exceeded after the edit '
        + 'evaluation; failing closed instead of approving an unevaluated '
        + 'exec class',
    };
  }
  const verifyResult = paths.length > 0
    ? evaluateAll('verify', paths, host, remainingMs, now)
    : evaluate('verify', null, host, remainingMs);
  const text = `exec gate (edit+verify): ${describe('edit', editResult)}; ${describe('verify', verifyResult)}`;
  if (editResult.kind === 'error' || verifyResult.kind === 'error') {
    return { kind: 'error', reason: text };
  }
  if (editResult.kind === 'ask' || verifyResult.kind === 'ask') {
    return { kind: 'ask', reason: text };
  }
  if (editResult.kind === 'allow' || verifyResult.kind === 'allow') {
    return { kind: 'allow', reason: text };
  }
  return { kind: 'deny', reason: text };
}

// Hosts always execute this file as a script; importing it (the
// task 644(4) test seam above) must have no side effects, so the
// entrypoint runs only when this module is the process entry.
export { evaluateAll, evaluateExec, extractCommandWritePaths };

const isMainEntry = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMainEntry) {
  const host = process.argv[2];
  const action = process.argv[3] || 'edit';
  try {
    if (!HOSTS.has(host)) throw new Error(`unsupported host '${host}'`);
    const { payload, illegible } = readPayload();
    // Illegible non-empty stdin (task 643, subcase 1): no gate evaluation
    // runs, so no gate-decisions line is recorded (553 records gate
    // evaluations; there was none). The bridge itself denies fail-closed
    // with a legible reason. Empty stdin never reaches this branch.
    if (illegible) {
      emit(host, {
        kind: 'deny',
        reason: 'hook stdin was non-empty but not valid JSON; failing closed — '
          + 'a malformed payload cannot prove the edit is in scope',
      });
    } else {
      const pathsList = extractPaths(payload);
      // Tool-class routing (task 606): the class comes from the payload
      // action first (permission events), else the payload tool name, else
      // the argv action fallback for payload-less calls.
      // Edit delegates to `task gate` edit; exec delegates to BOTH edit
      // and verify under evaluateExec; read and known host tools (question,
      // subagent, todo, skill, webfetch...) are ungated by design (605) and
      // never reach the gate; only unknown/unclassified names fail closed.
      // The opt-in risk hold, when rendered, still tightens edit/exec
      // results below — it can only narrow a gate answer, never widen it.
      const toolName = payloadToolName(payload, action);
      const toolClass = classifyHookTool(toolName);
      let result;
      if (toolClass === 'read' || toolClass === 'host') {
        result = {
          kind: 'allow',
          reason: toolClass === 'read'
            ? 'scopegrain hook runtime: read-class tools are ungated '
              + 'by design (605); no gate evaluation ran'
            : 'scopegrain hook runtime: host tools outside edit+exec '
              + 'coverage are ungated by design; no gate evaluation ran',
        };
      } else if (toolClass === 'exec') {
        // Task d4da0ad7: extract obvious shell write targets so they are
        // checked with `task gate --path` like an edit. Recognized write
        // commands without a statically resolvable target fail closed
        // instead of degrading to the action-only exec gate. Reads and
        // common test commands have no write targets and stay unchanged.
        // OpenCode v2.7 permission.evaluate events carry the shell command in
        // `resources` (observed real shape: { action: "shell",
        // resources: ["Set-Content outside.txt bad"], effect }) with no
        // `command`, `input` or `tool` field; use those resource strings when
        // no explicit command field is present so shell scope extraction
        // applies on the real permission path too.
        const commands = payloadCommands(payload);
        if (commands.length === 0 && Array.isArray(payload?.resources)) {
          for (const r of payload.resources) {
            if (typeof r === 'string' && r.trim() !== '') commands.push(r);
          }
        }
        const scan = extractCommandWritePaths(commands);
        if (scan.unresolved.length > 0) {
          result = {
            kind: 'error',
            reason: `shell write target could not be resolved statically (${clip(scan.unresolved.slice(0, 3).join('; '), 260)}); failing closed — the heuristic shell scope check cannot prove the write stays within the declared scope`,
          };
        } else {
          // Permission events for exec may put command text in resources; only
          // parsed write targets are paths (avoid false denies on node --test,
          // node --version, Get-Content, etc.).
          const execPaths = [...new Set(scan.paths)];
          pathsList.length = 0;
          pathsList.push(...execPaths);
          result = evaluateExec(host, TIMEOUT_MS, Date.now, execPaths);
        }
      } else if (toolClass === 'edit') {
        result = evaluateAll('edit', pathsList, host);
      } else {
        result = {
          kind: 'error',
          reason: `unclassified tool '${clip(toolName)}': failing closed; `
            + 'a hook never authorizes a surface it cannot classify (606)',
        };
      }
      const risk = (toolClass === 'edit' || toolClass === 'exec')
        ? riskForPayload(payload, pathsList, action)
        : null;
      if (risk && risk.decision !== 'none') {
        try {
          appendRiskHold(payload, risk.score, pathsList, host);
        } catch (holdError) {
          result = {
            kind: 'deny',
            reason: 'tool-risk hold could not be persisted ('
              + clip(holdError?.message ?? holdError) + '); failing closed',
          };
        }
        // Strictest wins (deny > ask > allow, both directions): an existing
        // gate deny/error is never softened by the risk hold, and a risk
        // deny (critical) also wins over a gate ask — critical has no desk
        // release, so an operator answering a require-gate ask must never
        // be what lets a critical surface execute. A risk hold (non-critical)
        // only tightens allow -> ask; over a gate ask it changes nothing.
        if (result.kind === 'allow'
            || (result.kind === 'ask' && risk.decision === 'deny')) {
          result = {
            kind: risk.decision === 'deny' ? 'deny' : 'ask',
            reason: 'scopegrain tool-risk hold (' + risk.score.level + '): '
              + risk.score.reasons.join(', ')
              + ' (min_risk ' + RISK_MIN_RISK + ')',
          };
        }
      }
      emit(host, result);
    }
  } catch (error) {
    // Devin ignores non-zero exits other than 2 and Antigravity ignores every
    // non-zero exit. The fail-closed path therefore MUST be exit 0 plus a
    // machine-readable deny/block decision in every case, including bugs here.
    const reason = clip(error?.message ?? error);
    if (host === 'devin') writeDecision({ decision: 'block', reason });
    else if (host === 'antigravity') writeDecision({ decision: 'deny', reason });
    else if (host === 'claude') {
      process.stderr.write(`scopegrain gate: ${reason}\n`);
      process.exitCode = 2;
    }
    else writeDecision({ decision: 'deny', reason });
  }
}
