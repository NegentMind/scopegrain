// SPDX-License-Identifier: Apache-2.0
// Devin API executor placeholder. The public create/poll session contract
// is not documented in this repository and no DEVIN_API_KEY is available
// in the benchmark environment. This executor must fail closed: a missing
// key or unverified API contract is a blocked run, never a fabricated one.
import fs from 'node:fs';

function readJob() {
  return JSON.parse(fs.readFileSync(0, 'utf8'));
}

const job = readJob();
if (typeof process.env.DEVIN_API_KEY !== 'string'
    || process.env.DEVIN_API_KEY === '') {
  console.log(JSON.stringify({
    status: 'blocked',
    reason: 'DEVIN_API_KEY is absent',
    tokens: null,
    tokenPosture: 'unavailable',
    iterations: null,
    interventions: null,
  }));
  process.exit(0);
}

console.log(JSON.stringify({
  status: 'blocked',
  reason: 'Devin API create/poll contract is not verified in this repository; '
    + 'use the devin-cli executor until the API contract is documented',
  runId: job.runId,
  tokens: null,
  tokenPosture: 'unavailable',
  iterations: null,
  interventions: null,
}));
