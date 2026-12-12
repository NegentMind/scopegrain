// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decodeUtf8Strict, readFileLimited } from '../core/fsx.mjs';
import { loadLimits, validateExtraContractPathsPolicy }
  from '../core/policy.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

// Read-only diff risk classification. The core spawns no git: the
// operator supplies unified-diff bytes produced by their own tooling
// (e.g. `git diff > out.patch`). Optional --assessment compares the
// derived tier with a declared methodology risk and reports divergence.
export async function cmdAssess(flags) {
  const { parseUnifiedDiff, classifyRisk } =
    await import('../discovery/risk-assess.mjs');
  const file = requireFlag(flags, '--input');
  const abs = path.resolve(file);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      throw err('INPUT_NOT_FOUND', `diff file not found: ${abs}`);
    }
    throw e;
  }
  if (!st.isFile()) {
    throw err('INVALID_PATH', `diff path is not a file: ${abs}`);
  }
  const limited = readFileLimited(abs, 8 * 1024 * 1024);
  if (limited.exceeded) {
    throw err('INPUT_TOO_LARGE',
      `diff file exceeds 8MiB: ${abs} (${limited.size} bytes)`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'MALFORMED_DIFF', `diff file: ${abs}`);
  // Caller-declared contract paths (task 708): validated at this
  // frontier, like inspectProject re-validates discoveryScan, so a
  // malformed declaration fails closed typed (POLICY_MALFORMED from
  // the policy loader) instead of silently downgrading a
  // public-contract change to medium. Absence yields the historical
  // empty default — projects without the key are unchanged.
  const extraContractPaths = validateExtraContractPathsPolicy(
    loadLimits().extraContractPaths);
  const envelope = classifyRisk(parseUnifiedDiff(text),
    { extraContractPaths });
  // The key is always present: null when no declaration was supplied or
  // when the declaration matches the derived tier.
  envelope.discrepancy = null;
  if (flags['--assessment'] !== undefined) {
    const declared = readInputFile(flags['--assessment'],
      'assessment file');
    const dr = typeof declared?.risk === 'string' ? declared.risk
      : typeof declared?.methodology?.risk === 'string'
        ? declared.methodology.risk : null;
    const derived = envelope.risk;
    const under = dr !== null && dr !== 'unknown'
      && dr === 'contained' && derived !== 'passive';
    const over = dr === 'named' && derived === 'passive';
    if (under || over) {
      envelope.discrepancy = { declared_risk: dr, derived_tier: derived,
        direction: under ? 'under-declared' : 'over-declared' };
    } else if (dr !== 'contained' && dr !== 'named') {
      // null, 'unknown' or any out-of-schema value carries no comparable
      // risk claim — report it rather than treating it as consistent.
      envelope.discrepancy = { declared_risk: dr, derived_tier: derived,
        direction: 'uncomparable' };
    }
  }
  return envelope;
}

// Read-only semantic investigation plus answer suggestions. A config is
// resolved opportunistically: an explicit --config reports its own error,
// while a project with no config still investigates (and --save then emits
// the record instead of writing it).
export async function cmdInvestigate(flags) {
  const { applyPlan } = await import('../core/bootstrap.mjs');
  const { buildResearchRecord, diffInvestigation, investigateProject, suggestAnswers } = await import('../discovery/semantic.mjs');
  const project = projectFlag(flags);
  let ctx = null;
  try {
    ctx = resolveContext({ project, config: flags['--config'] });
  } catch (e) {
    if (e.code !== 'CONFIG_NOT_FOUND' || Object.hasOwn(flags, '--config')) {
      throw e;
    }
  }
  const investigation = investigateProject(
    project, ctx ? { config: ctx.config } : {});
  const result = { investigation, suggestions: suggestAnswers(investigation) };
  if (flags['--diff']) {
    result.diff = ctx === null
      ? { stale: null, reason: 'no persisted config to diff against' }
      : diffInvestigation(ctx.config, investigation);
  }
  if (flags['--save']) {
    const { record, suggestedPath } = buildResearchRecord(investigation);
    if (ctx === null) {
      result.research = { saved: false, suggestedPath, record };
    } else {
      const rel = `${ctx.config.paths.research}/${suggestedPath}`;
      const applied = applyPlan(ctx.projectRoot,
        [{ rel, content: JSON.stringify(record, null, 2) + '\n' }]);
      result.research = {
        saved: true, path: rel, suggestedPath, created: applied.created,
      };
    }
  }
  return result;
}
