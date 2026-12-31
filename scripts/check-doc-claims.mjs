#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Drift check for version and count/claims in public documentation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));
const manifest = JSON.parse(read('resources/manifest.json'));
const errors = [];
const need = (cond, msg) => { if (!cond) errors.push(msg); };

need(read('README.md').includes(`versi%C3%B3n-${pkg.version}`),
  `README.md version badge does not match package.json ${pkg.version}`);
need(read('README.en.md').includes(`version-${pkg.version}`),
  `README.en.md version badge does not match package.json ${pkg.version}`);
for (const rel of ['docs/quickstart.md', 'docs/en/quickstart.md']) {
  const text = read(rel);
  need(new RegExp(`--version[^\\n]*${pkg.version.replace(/\./g, '\\.')}`).test(text),
    `${rel} does not pin --version ${pkg.version}`);
  need(!/```powershell/.test(text),
    `${rel} must not be PowerShell-only (found powershell fence)`);
  need(/```bash/.test(text),
    `${rel} lacks portable bash/POSIX example fences`);
}
for (const rel of ['docs/capability-map.md', 'docs/en/capability-map.md',
  'docs/system-report.md', 'docs/en/system-report.md',
  'docs/internal/system-report.md', 'docs/internal/en/system-report.md']) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) continue;
  need(fs.readFileSync(abs, 'utf8').includes(`v\`${manifest.version}\``),
    `${rel} does not declare manifest catalog version ${manifest.version}`);
}
if (errors.length > 0) {
  process.stderr.write('doc claims drift:\n' + errors.map((e) => '- ' + e).join('\n') + '\n');
  process.exit(1);
}
process.stdout.write(`docs claims ok: package ${pkg.version}, catalog ${manifest.version}\n`);
