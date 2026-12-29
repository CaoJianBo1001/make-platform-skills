import assert from 'node:assert/strict';
import test from 'node:test';
import { investigate, report } from '../review/evidence.mjs';
import { skillPolicy } from '../skill-review/manifest.mjs';
import { checkedRules } from './helpers/rule-checks.mjs';

const scope = { runId: '1', rulesVersion: skillPolicy.version };
const config = { rulesVersion: skillPolicy.version, rulesSha256: skillPolicy.digest };
const context = {
  changes: [
    { path: 'src/convert.mts', previousPath: 'src/Convert.java', embeddedSql: true, sharedComponent: true },
    { path: 'src/app.py' },
    { path: 'src/go.work.sum' },
    { path: 'guide.md' },
  ],
  callers: [],
  cases: [],
  evidence: [],
  summary: {},
};
async function run(edit = () => {}, pin = config, current = scope) {
  let input;
  const services = {
    get loadRules() {
      assert.fail('external rule provider accessed');
    },
    async model(data) {
      input = data;
      const response = { candidates: [], ruleChecks: checkedRules(data) };
      edit(response);
      return response;
    },
  };
  const rows = await investigate(current, context, pin, services, [], false);
  return { input, ...report(current, 'pass', rows, [], 'success', true) };
}

test('one protected release covers non-Skill, mixed and renamed files without a second rule source', async () => {
  const { input, output, status } = await run();
  assert.equal(status, 'completed');
  assert.match(output.summary, /Approve/);
  assert.equal(input.skillReview, undefined);
  assert.equal(input.rules.id, 'qfei-review-skills');
  assert.equal(input.rules.version, skillPolicy.version);
  assert.match(input.rules.general, /ruleChecks/);
  for (const field of [
    'caseId',
    'inputId',
    'rule',
    'path',
    'line',
    'reachability',
    'trigger',
    'expected',
    'counterexample',
  ]) {
    assert.ok(input.rules.general.includes(field), field);
  }
  assert.match(input.rules.nonCode, /反例/);
  assert.deepEqual(Object.keys(input.rules.scoped).sort(), [
    'policy-business-jobs.md',
    'policy-sql-queries.md',
    'prompt-concurrency.md',
    'prompt-mr-shared-component-regression.md',
    'style-go.md',
    'style-java.md',
    'style-python.md',
    'style-sql.md',
    'style-ts-react-node.md',
  ]);
  assert.ok(Object.values(input.rules.scoped).every((body) => /反例/.test(body) && /核对|对照/.test(body)));
  assert.equal(input.coverage.length, 5);
  assert.ok(input.coverage.every((row) => !row.missing.length));
});
test('every selected general or language policy requires one reason and the complete set of paths', async () => {
  for (const edit of [
    (r) => delete r.ruleChecks,
    (r) => (r.ruleChecks.find((row) => row.ruleId === 'general').status = 'not-applicable'),
    (r) => r.ruleChecks.pop(),
    (r) => r.ruleChecks[0].paths.splice(1, 1),
    (r) => r.ruleChecks[0].paths.push('unrelated.js'),
    (r) => (r.ruleChecks[1] = r.ruleChecks[0]),
    (r) => (r.ruleChecks[0].status = 'pending'),
    (r) => (r.ruleChecks[0].basis = ' '),
    (r) => (r.ruleChecks[0].basis = 'x'.repeat(501)),
    (r) => (r.ruleChecks[0].ruleId = 'unknown'),
  ]) {
    const { status, output } = await run(edit);
    assert.equal(status, 'incomplete');
    assert.match(output.summary, /通用规则待核验/);
    assert.doesNotMatch(output.summary, /Approve/);
  }
  const valid = await run(({ ruleChecks }) => {
    ruleChecks.reverse();
    for (const r of ruleChecks) r.paths.reverse();
    const row = ruleChecks.find((r) => r.ruleId === 'policy-business-jobs.md');
    row.status = 'not-applicable';
    row.basis = 'No job entry point in either snapshot';
  });
  assert.equal(valid.status, 'completed');
});

test('missing or changed pins and stale evaluation scope stop before the model', async () => {
  for (const [pin, current] of [
    [{ ...config, rulesSha256: '0'.repeat(64) }, scope],
    [{ rulesVersion: scope.rulesVersion }, scope],
    [{ ...config, rulesVersion: 'old' }, scope],
    [config, { ...scope, rulesVersion: 'old' }],
  ])
    await assert.rejects(run(undefined, pin, current), /rule integrity/);
});
