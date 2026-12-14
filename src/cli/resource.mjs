// SPDX-License-Identifier: Apache-2.0
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  mkdirpVerified, toCanonicalRelative, resolveInside,
} from '../core/paths.mjs';
import { writeFileExclusive } from '../core/fsx.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdResource(sub, rest, flags) {
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'ecc-convert') {
    // Dry-run ECC -> Scopegrain conversion: the converter only produces the
    // plan (564/565/558/560(a) gates inside the module); it never writes
    // installation state (562) and never executes ECC content. `--out`
    // names a project-relative destination for the complete plan that a
    // later bundle-creation step (568) can consume; it is create-only and
    // requires --apply, like every write in this CLI.
    const { convertEccSnapshot, summarizeEccConversion } =
      await import('../core/ecc-converter.mjs');
    const { loadWorkspaceCatalog } = await import('../core/catalog.mjs');
    const plan = convertEccSnapshot({
      sourceRoot: requireFlag(flags, '--source'),
      catalog: loadWorkspaceCatalog(ctx),
    });
    const summary = summarizeEccConversion(plan);
    const out = flags['--out'];
    if (out === undefined) {
      if (flags['--apply'] === true) {
        throw err('INVALID_ARGS', '--apply requires --out');
      }
      return {
        mode: 'dry-run', applied: false, source: plan.source,
        params: plan.params, summary, report: plan.report, errors: plan.errors,
      };
    }
    const rel = toCanonicalRelative(out, 'ecc conversion output');
    const abs = resolveInside(ctx.projectRoot, rel, 'ecc conversion output');
    const text = `${JSON.stringify(plan, null, 2)}\n`;
    const bytes = Buffer.byteLength(text);
    const sha256 = crypto.createHash('sha256').update(text).digest('hex');
    if (flags['--apply'] !== true) {
      return {
        mode: 'dry-run', applied: false, out: rel, createOnly: true,
        bytes, sha256, summary,
      };
    }
    // Rooted mkdir with segment-wise re-verification (SEC-03 TOCTOU):
    // resolveInside validated the chain above, but a junction swapped in
    // between that check and the recursive mkdir would be followed; the
    // verified helper re-checks every segment below the project root
    // before and after creating it, and the create-only 'wx' write below
    // remains the final gate for the file itself.
    mkdirpVerified(ctx.projectRoot, path.dirname(abs));
    try {
      writeFileExclusive(abs, text);
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        throw err('CONFLICT',
          `output already exists (create-only, never overwritten): ${rel}`);
      }
      throw e;
    }
    return {
      mode: 'applied', applied: true, out: rel, createOnly: true,
      bytes, sha256, summary,
    };
  }
  const { applyResourceRestore, diagnoseResource, findResources, prepareResourceRestore } = await import('../core/resource-recovery.mjs');
  if (sub === 'search') {
    return findResources(ctx, { kind: rest[0], query: flags['--query'] });
  }
  if (sub === 'diagnose') {
    return diagnoseResource(ctx, { kind: rest[0], id: rest[1] });
  }
  if (!flags['--input']) {
    throw err('INVALID_ARGS', `${sub} requires --input FILE`);
  }
  const input = readInputFile(flags['--input'], 'resource input');
  if (sub === 'restore-plan') {
    return prepareResourceRestore(ctx, input);
  }
  if (sub === 'restore') {
    if (flags['--apply'] !== true) {
      return { mode: 'dry-run', ...prepareResourceRestore(ctx, input) };
    }
    return { mode: 'apply', ...applyResourceRestore(ctx, input) };
  }
  throw err('INVALID_ARGS', `unknown resource subcommand '${sub}'`);
}
