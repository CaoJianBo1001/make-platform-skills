import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
// A cancel must not make even an idempotent write. Keep the inputs and
// expectations in the approved probe, independent of the observed validator.
export const dateCases = [
  ['date.save', 'accept one save preserving the original date', 'save-other-field', 1, false],
  ['date.cancel', 'accept cancel without a write', 'cancel', 0, false],
  ['date.unexpected-write', 'reject an unchanged write on cancel', 'cancel', 1, true],
].map(([id, expected, operation, writes, expectRejection]) => ({
  id,
  expected,
  operation,
  writes,
  expectRejection,
  command: 'node scripts/ci/probes/date.mjs <root>',
}));

const validControls = (results) =>
  results.get('date.save')?.status === 'pass' && results.get('date.cancel')?.status === 'pass';

// Rebuild the outcome from the raw fields, never from the reported status.
export function dateObservation(scenario, actual, results) {
  if (scenario.expectRejection && !validControls(results))
    return { status: 'incomplete', reason: 'invalid_date_control' };
  if (actual?.writes !== scenario.writes || typeof actual.rejected !== 'boolean')
    return { status: 'incomplete', reason: 'invalid_date_observation' };
  const { writes, rejected, reason } = actual;
  if (rejected && (typeof reason !== 'string' || !/^\[date-field\]\s*\S/.test(reason)))
    return { status: 'incomplete', reason: 'unrecognized_date_error' };
  return {
    status: rejected === scenario.expectRejection ? 'pass' : 'fail',
    writes,
    rejected,
    ...(rejected && { reason }),
  };
}

function observe(verify, { operation, writes: count }) {
  const value = '2026-02-27 15:08:05';
  const writes = count ? [{ fieldPresent: true, value }] : [];
  try {
    verify({ caseId: 'datetime-dash-seconds', operation, formValue: value, readBackValue: value, writes });
    return { writes: writes.length, rejected: false };
  } catch (error) {
    // The validator has no stable public code. Preserve only its own diagnostic.
    const reason = error instanceof Error && error.name === 'Error' ? error.message : undefined;
    return { writes: writes.length, rejected: true, reason };
  }
}

if (import.meta.main) {
  debug('starting date preservation checks');
  const { assertDateFieldPreservation } = await import(
    pathToFileURL(join(process.argv[2], 'skills/makeui/scripts/date-field-acceptance.mjs'))
  );
  const results = new Map();
  for (const scenario of dateCases) {
    const actual =
      scenario.expectRejection && !validControls(results)
        ? undefined
        : observe(assertDateFieldPreservation, scenario);
    const result = dateObservation(scenario, actual, results);
    results.set(scenario.id, result);
    debug('%s %s', scenario.id, result.status);
  }
  console.log(JSON.stringify(Object.fromEntries(results)));
}
