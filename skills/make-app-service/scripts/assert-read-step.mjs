// Test-only. Labels are local fixture aliases, never request URLs or payloads.
import assert from 'node:assert/strict';

const access = ['permission', 'schema'];
const starts = new Map([
  ['enter', access], ['permission-failed', ['permission']], ['schema-failed', access],
  ['supplement-permission', ['permission']], ['supplement-schema', ['schema']], ['supplement-both', access],
  ['read', []], ['reuse', []], ['blocked', []],
]);

function labels(values, name) {
  assert.ok(Array.isArray(values), name + ' must be observed, including zero calls');
  for (const value of values) {
    assert.ok(typeof value === 'string' && /^[a-zA-Z][\w:.-]*$/.test(value), name + ' needs local labels');
  }
}

// A flat plan is ordered. Only explicitly independent siblings may swap.
// Multiple downstream calls can use the same label (e.g. required IAM rechecks).
function assertPlan(actual, plan, name, unique = false) {
  labels(actual, name);
  assert.ok(Array.isArray(plan), name + ' requires an independent plan');
  const seen = new Set(access);
  let offset = 0;
  for (const step of plan) {
    const group = Array.isArray(step) ? step : [step];
    labels(group, name);
    assert.ok(group.length, 'empty parallel group');
    if (unique) {
      for (const label of group) {
        assert.ok(!seen.has(label), 'expected business reads must be unique by query and page');
        seen.add(label);
      }
    }
    const expected = [...group].sort();
    const observed = actual.slice(offset, offset + group.length).sort();
    assert.ok(expected.every((label, i) => observed[i] === label),
      name + ' requests differ from the plan at step ' + (offset + 1));
    offset += group.length;
  }
  assert.equal(actual.length, offset, 'unexpected ' + name + ' requests');
}

/** Check one settled, isolated host interaction. Authorization, timing and values need host assertions. */
export function assertReadStep({ stage, browser, reads, downstream, expectedDownstream }) {
  assert.ok(starts.has(stage), 'unknown read stage');
  assert.ok(Array.isArray(browser), 'browser must be observed, including zero calls');
  const prefix = starts.get(stage);
  assert.ok(prefix.every((label, i) => browser[i] === label), 'permission must precede Schema and dependent reads');
  assertPlan(browser.slice(prefix.length), reads, 'browser', true);
  assertPlan(downstream, expectedDownstream, 'downstream');
  if (stage === 'read') assert.ok(reads.length > 0, 'a required business read is missing');
  if (stage !== 'enter' && stage !== 'read' && !stage.startsWith('supplement-')) assert.equal(reads.length, 0, 'no dependent reads allowed');
  if (stage === 'reuse' || stage === 'blocked') assert.equal(expectedDownstream.length, 0, 'no downstream reads allowed');
}
