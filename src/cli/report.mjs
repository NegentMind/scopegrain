// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { resolveInside } from '../core/paths.mjs';
import { mkdirpSync, writeFileExclusive } from '../core/fsx.mjs';
import { decimalInt, projectFlag } from './args.mjs';
import { withBackupDoctorCheck } from './backup-crypto.mjs';

// Persisted reports: `report save` snapshots the live doctor report
// under paths.reports (create-only timestamped file); `report list`
// enumerates them newest-first. The avance/reports store the legacy
// system kept under docs/dev/reports.
//
// Deprecated alias (owner decision 2026-12-31): the canonical report path
// is `outcome create` (typed report V2 bound to a formal task). `report
// save` stays compatible and reports its deprecation in the JSON result.
const REPORT_SAVE_DEPRECATION = Object.freeze({
  deprecated: true,
  alias: 'report save',
  canonical: 'outcome create',
  message: 'report save persists a legacy doctor snapshot; use `outcome create` '
    + '(typed report V2) for canonical outcome evidence.',
});

export async function cmdReport(sub, flags) {
  const { runDoctor } = await import('../core/doctor.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  const dir = resolveInside(
    ctx.projectRoot, ctx.config.paths.reports, 'paths.reports');
  if (sub === 'save') {
    const report = withBackupDoctorCheck(runDoctor(ctx), ctx);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rel = `${ctx.config.paths.reports}/${stamp}-status.json`;
    const abs = resolveInside(ctx.projectRoot, rel, 'report file');
    // The snapshot name is timestamped, so the preview carries the exact
    // path --apply would create; nothing is written (or mkdir'ed) here.
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false, rel,
        status: report.status, summary: report.summary,
        deprecation: REPORT_SAVE_DEPRECATION };
    }
    mkdirpSync(path.dirname(abs));
    writeFileExclusive(abs, JSON.stringify(report, null, 2) + '\n');
    return { mode: 'applied', applied: true, rel,
      status: report.status, summary: report.summary,
      deprecation: REPORT_SAVE_DEPRECATION };
  }
  if (sub === 'list') {
    const tail = flags['--tail'] !== undefined
      ? decimalInt(flags['--tail'], '--tail') : 50;
    let names = [];
    try {
      names = fs.readdirSync(dir)
        .filter((n) => n.endsWith('.json')).sort().reverse();
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    return { reports: names.slice(0, Math.min(tail, 1000)) };
  }
  throw err('INVALID_ARGS', `unknown report subcommand '${sub}'`);
}
