// SPDX-License-Identifier: Apache-2.0
// Offline provenance/integrity audit for the canonical resource catalog.
// Checks resources/provenance.json, resources/bundles/*.json, pinned hashes
// (primary + bundle support files), license/origin/owner metadata, the ECC
// pin registry and the Python packaging guard. Read-only, no network.
//   node scripts/provenance-audit.mjs [--root DIR] [--json]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditResourceProvenance } from '../src/core/provenance.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = { root: REPO_ROOT, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') out.json = true;
    else if (arg === '--root') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        console.error('provenance-audit: --root requires a directory');
        process.exit(2);
      }
      out.root = path.resolve(value);
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('usage: provenance-audit [--root DIR] [--json]');
      process.exit(0);
    } else {
      console.error(`provenance-audit: unknown argument '${arg}'`);
      process.exit(2);
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = auditResourceProvenance({ installRoot: args.root });
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const s = report.summary;
    console.log(
      `provenance-audit: ${report.ok ? 'OK' : 'FAIL'} — `
      + `${s.manifestEntries} entries, ${s.provenanceEntries} provenance `
      + `records, ${s.bundles} bundle(s), ${s.bundleEntries} bundled `
      + `entries, ${s.bundleSupportFiles} support files, `
      + `${s.findings} finding(s)`);
    for (const finding of report.findings) {
      console.log(`  ${finding.code} ${finding.path}: ${finding.message}`);
    }
  }
  return report.ok ? 0 : 1;
}

process.exitCode = main();
