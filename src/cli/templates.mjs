// SPDX-License-Identifier: Apache-2.0
// Input templates used by --print-template. The task create template is
// derived from the configured methodology mode so an organic-sdd/sdd project
// gets a ready-to-edit assessment skeleton instead of a METHODOLOGY_REQUIRED
// dead end.
import { validateMethodologyMode } from '../core/config.mjs';

export function taskCreateTemplate(ctx) {
  const mode = validateMethodologyMode(
    ctx.config.methodology, 'config.methodology');
  const template = {
    title: '<short task title>',
    contract: '<falsifiable contract statement>',
    authorContext: '<who authored the task and why>',
    scope: ['<writable path prefix>'],
  };
  if (mode !== 'manual') {
    template.methodology = {
      schemaVersion: 1,
      request: '<verbatim user request>',
      intent: 'change',
      authorization: {
        status: 'authorized',
        actor: '<declaring actor>',
        reference: '<authorization reference>',
      },
      understanding: 'sufficient',
      uncertainty: 'resolved',
      risk: 'contained',
      riskCategories: [],
      continuity: 'diff-sufficient',
      evidence: ['<inspectable evidence>'],
      preferredRoute: 'auto',
    };
  }
  return {
    command: 'task create',
    methodology: mode,
    template,
    notes: [
      mode === 'manual'
        ? 'manual mode accepts the legacy --title/--contract/--author flags too'
        : `mode '${mode}' requires this methodology assessment or the specId+designId pair`,
      'save the object and pass it with --input FILE, pipe it with --input -, or pass it inline with --data JSON',
      'add --apply to persist; without it the create is a dry-run preview',
    ],
  };
}
