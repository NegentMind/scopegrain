// SPDX-License-Identifier: Apache-2.0
// Host-projection binding parity: compares the canonical source set each
// selected host would emit (its activation plan — dry-run, read-only)
// and reports drift. A source missing from a host is 'structural' when
// the host projects nothing of that kind at all (a documented host
// limitation), else 'unexpected' — which usually means a projection bug.

import { err } from '../core/errors.mjs';
import { KNOWN_HOSTS } from '../core/config.mjs';
import { buildActivation } from './activation.mjs';
import { loadNativeVariants } from './native.mjs';

// The canonical resource a projected file bridges lives in its
// frontmatter (`source: "command/plan-work"`), not in f.source — the
// latter is the install-tree path and is per-host by construction.
// TOML projections carry the same marker as a `# source:` comment line.
const SOURCE_FM = /^[ \t]*(?:#[ \t]*)?source:\s*"?([^\s"']+)"?\s*$/m;

// Devin agents are the one projection whose provenance cannot live in
// frontmatter (their loader rejects `metadata:`, CFG005 — task 538):
// native.mjs stamps them with a one-line HTML body comment instead,
// `<!-- generated-by: scopegrain v<version>; source: "agent/<id>" -->`.
// Accept that exact stamp as an equivalent source, only when no
// frontmatter source exists. The marker must be ours verbatim
// (`generated-by: scopegrain`) and the kind `agent` — the only kind
// native.mjs emits in this form — so arbitrary user comments in a
// projected body never count as provenance.
const SOURCE_BODY_HTML =
  /<!-- generated-by: scopegrain v[^\s;]+; source: "(agent\/[^\s"]+)" -->/;

export function fileSource(content) {
  const text = Buffer.isBuffer(content)
    ? content.toString('utf8') : String(content);
  // Frontmatter metadata can be long (e.g. OpenCode read-only agents carry
  // the full readOnlyMcpDeny permission list before `metadata:`), so parse
  // the complete leading fence instead of a fixed prefix. Body HTML stamps
  // (Devin agents) remain bounded to the head after the fence.
  const fence = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
  const m = SOURCE_FM.exec(fence ? fence[0] : text.slice(0, 2000));
  if (m) return m[1];
  // Body stamps follow the full frontmatter fence; read-only OpenCode
  // agents can exceed 2 KB of permissions before the stamp, so bound the
  // search from the body start rather than the file start.
  const bodyStart = fence ? fence[0].length : 0;
  const html = SOURCE_BODY_HTML.exec(text.slice(bodyStart, bodyStart + 2000));
  return html ? html[1] : null;
}

/**
 * @param {any} ctx
 * @param {{ hosts?: string[], installRoot?: string }} [options]
 */
export function hostParity(ctx, { hosts, installRoot } = {}) {
  const selected = hosts ?? ctx.config.hosts;
  if (!Array.isArray(selected)) {
    throw err('INVALID_ARGS', 'no hosts selected for parity check');
  }
  if (selected.length === 0) {
    // Task 283: a hostless config ([] is valid there) has nothing to
    // compare — declare the vacuity in the output, like the
    // single-host case below, instead of failing a usable project.
    // An explicitly empty selection stays a caller error so a bad
    // --hosts flag never masquerades as that vacuous report.
    if (hosts !== undefined) {
      throw err('INVALID_ARGS', 'no hosts selected for parity check');
    }
    return {
      ok: true,
      vacuous: true,
      comparedHosts: [],
      hosts: [],
      coverage: {},
      drift: [],
      structural: [],
      warnings: [],
    };
  }
  for (const h of selected) {
    if (typeof h !== 'string' || !KNOWN_HOSTS.includes(h)) {
      throw err('UNKNOWN_HOST', `unknown host '${h}'`);
    }
    if (!ctx.config.hosts.includes(h)) {
      throw err('HOST_NOT_SELECTED', `host '${h}' is not in config.hosts`);
    }
  }
  const variants = loadNativeVariants({ installRoot }).hosts ?? {};
  const perHost = {};
  const warnings = [];
  for (const host of selected) {
    const sources = new Set();
    const kinds = new Set();
    let plans;
    try {
      plans = [buildActivation(ctx, { host, installRoot })];
    } catch (e) {
      if (!/requires --surface/.test(e.message ?? '')) throw e;
      // Surface-split hosts: parity coverage is the union across all
      // declared variant ids.
      const ids = (variants[host] ?? []).map((v) => v.id);
      if (ids.length === 0) throw e;
      plans = ids.map(
        (surface) => buildActivation(ctx, { host, surface, installRoot }));
    }
    let nonCatalog = 0;
    for (const plan of plans) {
      warnings.push(...(plan.warnings ?? []));
      for (const f of plan.applyable ?? []) {
        // Shared host-config whole files (hook configs, the synthesized
        // Codex project config) are not catalog bridges: they carry no
        // per-resource source marker by design (task 537 for Codex).
        if (f.sharedConfig === true) continue;
        const src = fileSource(f.content);
        if (src === null) { nonCatalog += 1; continue; }
        sources.add(src);
        kinds.add(src.split('/')[0]);
      }
    }
    perHost[host] = { sources, kinds, nonCatalog };
  }
  const all = new Set();
  for (const h of selected) {
    for (const s of perHost[h].sources) all.add(s);
  }
  const drift = [];
  const structural = [];
  for (const source of [...all].sort()) {
    const missingFrom = selected.filter(
      (h) => !perHost[h].sources.has(source));
    if (missingFrom.length === 0) continue;
    const kind = String(source).split('/')[0];
    const item = { source, missingFrom };
    if (missingFrom.every((h) => !perHost[h].kinds.has(kind))) {
      structural.push(item);
    } else {
      drift.push(item);
    }
  }
  // Drift is only computed between the selected hosts: with fewer than
  // two distinct hosts there is nothing to compare against, so `drift`
  // is empty by construction and `ok: true` certifies no parity. Declare
  // that vacuity in the output instead of asserting parity silently
  // (task 270); the catalog is not a comparison basis here, since a
  // host's documented structural absences are not drift.
  const distinctHosts = [...new Set(selected)];
  const vacuous = distinctHosts.length < 2;
  return {
    ok: drift.length === 0,
    vacuous,
    comparedHosts: vacuous ? [] : distinctHosts,
    hosts: selected,
    coverage: Object.fromEntries(selected.map(
      (h) => [h, { resources: perHost[h].sources.size,
        nonCatalogFiles: perHost[h].nonCatalog }])),
    drift, structural,
    warnings: [...new Set(warnings)],
  };
}
