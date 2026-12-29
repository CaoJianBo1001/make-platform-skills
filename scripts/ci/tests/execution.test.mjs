import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPlan } from '../plan.mjs';
import { verifyResults } from '../verify-results.mjs';

const scope = {
  repository: 'org/project',
  pr: 9,
  baseRef: 'main',
  baseSha: 'a',
  headSha: 'b',
  candidateSha: 'c',
  runId: '88',
  runAttempt: 1,
};
const file = 'scripts/test-submit.mjs';
const required = { suite: 'release', file, tests: ['reject unauthorised write'] };
const original = [file];
const build = (changes = {}) =>
  createPlan({
    scope,
    baseline: original,
    candidate: original,
    policy: { suites: [required] },
    today: '2026-12-28',
    ...changes,
  });
const report = (suite = 'contracts', test, status = 'pass') => ({ suite, file, test, status });
const valid = [report(), report('release'), report('release', required.tests[0])];
const check = (events, changes = {}, plan = build()) => verifyResults(plan, { scope, events, ...changes });
test('registers new root tests automatically, retains deleted baseline tasks and detects unregistered skill tests', () => {
  const other = 'skills/sample/scripts/test-adapter.mjs';
  const plan = build({ candidate: ['scripts/test-new.mjs', other] });
  assert(plan.tasks.some((t) => t.file === 'scripts/test-new.mjs'));
  assert(plan.tasks.some((t) => t.file === file));
  assert(plan.problems.some((t) => t.includes(other)));
  assert(plan.problems.some((t) => t.includes(file)));
  assert.notEqual(check(valid, {}, plan).status, 'pass');
});
test('a matching file is insufficient when the named body was skipped, empty or selected out', () => {
  assert.equal(check(valid).status, 'pass');
  for (const obs of [
    [],
    [report()],
    valid.slice(0, 2),
    [...valid.slice(0, 2), report('release', file)],
    [...valid.slice(0, 2), report('release', required.tests[0], 'skip')],
  ]) {
    assert.equal(check(obs).status, 'incomplete');
  }
});
test('same-matrix rerun can supply a planned skip, never erase a failure or cross scope', () => {
  const skipped = { ...report('release', required.tests[0], 'skip'), invocation: 'initial' };
  const retry = [...valid.slice(0, 2), { ...valid[2], invocation: 'retry' }];
  assert.equal(check([skipped, valid[1], ...retry]).status, 'pass');
  assert.equal(
    check([skipped, ...valid.slice(0, 2), report('legacy', required.tests[0])]).status,
    'incomplete',
  );
  assert.equal(check([...retry, { ...skipped, status: 'fail' }]).status, 'fail');
  for (const field of Object.keys(scope)) {
    assert.equal(check(valid, { scope: { ...scope, [field]: 'stale' } }).status, 'incomplete', field);
  }
  assert.equal(check([], { events: null }).status, 'incomplete');
  assert.equal(check([...valid, { ...skipped, status: 'unexpected' }]).status, 'incomplete');
});
test('only documented unexpired baseline waivers exempt a known file', () => {
  const path = 'skills/vendor/scripts/test-tool.mjs';
  const waiver = { file: path, owner: 'tools', reason: 'requires vendor simulator', until: '2027-01-01' };
  for (const [override, expected] of [
    [{}, 'pass'],
    [{ until: '2026-11-30' }, 'incomplete'],
    [{ owner: '' }, 'incomplete'],
    [{ until: 'tomorrow' }, 'incomplete'],
  ]) {
    const plan = build({
      candidate: [...original, path],
      policy: { suites: [required], waivers: [{ ...waiver, ...override }] },
    });
    assert.equal(check(valid, {}, plan).status, expected);
  }
});
test('refuses an empty inventory or duplicate named IDs', () => {
  assert.throws(() => build({ baseline: [], candidate: [], policy: { suites: [] } }));
  assert.throws(() => build({ policy: { suites: [required, required] } }));
});
test('a suite label cannot stand in for the actual installed variant', () => {
  const plan = build({ policy: { suites: [{ ...required, packages: { react: '18.2.0' } }] } });
  assert.equal(check(valid, {}, plan).status, 'incomplete');
  assert.equal(
    check([report(), { ...report('release'), packages: { react: '19.3.0' } }, valid[2]], {}, plan).status,
    'incomplete',
  );
  const matching = { react: '18.2.0' };
  const start = { ...report('release'), packages: matching };
  for (const packages of [undefined, { react: '19.3.0' }]) {
    assert.equal(check([report(), start, { ...valid[2], packages }], {}, plan).status, 'incomplete');
  }
  assert.equal(check([report(), start, { ...valid[2], packages: matching }], {}, plan).status, 'pass');
});

test('重复必跑结果必须来自独立执行，旧格式唯一结果仍可核对', () => {
  assert.equal(check(valid).status, 'pass');
  for (const [first, second] of [
    [undefined, undefined],
    ['same', 'same'],
    [undefined, 'b'],
    ['a', undefined],
  ]) {
    const skip = { ...valid[2], status: 'skip', invocation: first };
    const pass = { ...valid[2], invocation: second };
    for (const pair of [
      [skip, pass],
      [pass, skip],
    ]) {
      const result = check([...valid.slice(0, 2), ...pair]);
      assert.equal(result.status, 'incomplete');
      assert.equal(result.executed, 2);
      assert.ok(
        result.problems.some((message) => message.includes('ambiguous') && message.includes(skip.test)),
      );
    }
  }
  for (const invocation of [null, '', ' ', false, {}]) {
    assert.equal(check([...valid.slice(0, 2), { ...valid[2], invocation }]).status, 'incomplete');
  }
  const duplicate = { ...valid[2], invocation: 'a' };
  // Distinct labels do not prove a rerun when there was only one script exit.
  const skipped = { ...duplicate, status: 'skip', invocation: 'b' };
  assert.equal(check([...valid.slice(0, 2), skipped, duplicate]).status, 'incomplete');
  assert.equal(check([...valid.slice(0, 2), duplicate, { ...duplicate, status: 'fail' }]).status, 'fail');
});
