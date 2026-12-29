import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReviewContext } from '../review/context.mjs';

const run = {
  repository: 'sample/project',
  pr: 9,
  runId: '23',
  runAttempt: 1,
  headRepositoryId: 12,
  headRef: 'feature/date',
  baseRef: 'beta',
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  candidateSha: 'c'.repeat(40),
};
const scope = { ...run, rulesVersion: 'org-v1' };
const sample = {
  caseId: 'date.unexpected-write',
  inputId: 'datetime-dash-seconds',
  environment: 'node24',
  rule: 'cancel',
  path: 'skills/makeui/scripts/date-field-acceptance.mjs',
  line: 39,
  ciExpected: 'reject an unchanged write on cancel',
  expected: '取消时拒绝同值写入',
  impact: '取消可能改动记录',
  reproduce: '取消时传入一次同值写入',
  owner: '表单维护者',
};
// Exact observation from scripts/ci/probes/date.mjs on the repository fixture.
const rejected = { status: 'pass', writes: 1, rejected: true, reason: '[date-field] 取消不得产生任何持久化请求' };
const task = { suite: 'contract', file: 'scripts/test-example.mjs', tests: ['cancel'] };

function fixture() {
  const artifacts = {
    summary: { ...run, status: 'pass', executed: 2, failed: [], problems: [], counts: { pass: 1 } },
    plan: { scope: run, bootstrap: false, tasks: [task], problems: [] },
    results: {
      scope: run,
      status: 'pass',
      executed: 2,
      problems: [],
      failed: [],
      events: [
        { ...task, status: 'pass' },
        { ...task, test: 'cancel', status: 'pass' },
      ],
    },
    comparison: {
      scope: run,
      cases: [
        {
          id: sample.caseId,
          expected: sample.ciExpected,
          before: rejected,
          after: rejected,
          command: 'untrusted command',
          classification: 'pass',
          controlsPass: true,
          causeConfirmed: true,
        },
      ],
    },
  };
  const trusted = {
    changes: [{ path: sample.path }],
    callers: [],
    cases: [sample],
    checks: [
      {
        scope,
        caseId: sample.caseId,
        inputId: sample.inputId,
        environment: sample.environment,
        before: rejected,
        after: rejected,
        controlsPass: true,
        causeConfirmed: false,
        baselineActual: '拒绝同值写入',
        candidateActual: '拒绝同值写入',
      },
    ],
  };
  return { artifacts: structuredClone(artifacts), trusted: structuredClone(trusted) };
}

test('joins four CI artifacts to independent observations without forwarding artifact commands or verdicts', () => {
  const { artifacts, trusted } = fixture();
  const original = structuredClone({ artifacts, trusted });
  const context = buildReviewContext(scope, artifacts, trusted);
  assert.deepEqual({ artifacts, trusted }, original);
  assert.equal(context.summary.executed, 2);
  assert.deepEqual(context.cases, [sample]);
  assert.deepEqual(context.evidence, [{ ...trusted.checks[0], before: 'pass', after: 'pass' }]);
  assert.doesNotMatch(JSON.stringify(context), /untrusted command/);
});

test('stale sources, attempts and missing or contradictory execution evidence reject a report', () => {
  for (const mutate of [
    (a) => {
      a.summary.headRepositoryId++;
    },
    (a) => {
      a.plan.scope = { ...run, headRef: 'other' };
    },
    (a) => {
      a.results.scope = { ...run, runAttempt: 2 };
    },
    (a) => {
      a.comparison.scope = { ...run, baseSha: 'e'.repeat(40) };
    },
    (a) => {
      a.results.events.pop();
    },
    (a) => {
      a.summary.executed = 8;
    },
    (a) => {
      a.plan.tasks = [];
    },
    (a) => {
      delete a.comparison;
    },
  ]) {
    const { artifacts, trusted } = fixture();
    mutate(artifacts);
    assert.throws(() => buildReviewContext(scope, artifacts, trusted));
  }
});

test('a PR cannot supply attribution, override independent execution or select a different trusted sample', () => {
  for (const mutate of [
    (_, t) => {
      t.checks = [];
    },
    (_, t) => {
      t.checks[0].scope.rulesVersion = 'old';
    },
    (_, t) => {
      t.checks[0].inputId = 'other';
    },
    (_, t) => {
      t.checks[0].environment = 'other';
    },
    (a, t) => {
      t.checks.push(t.checks[0]);
    },
    (a) => {
      a.comparison.cases.push(a.comparison.cases[0]);
    },
    (a) => {
      a.comparison.cases[0].after = { ...rejected, rejected: false };
    },
    (a) => {
      a.comparison.cases[0].expected = 'other';
    },
  ]) {
    const { artifacts, trusted } = fixture();
    mutate(artifacts, trusted);
    assert.deepEqual(buildReviewContext(scope, artifacts, trusted).evidence, []);
  }
});

test('a failed workflow may still carry valid independently confirmed comparison evidence', () => {
  const { artifacts, trusted } = fixture();
  const changed = { status: 'fail', writes: 1, rejected: false };
  Object.assign(artifacts.summary, { status: 'fail', counts: { regression: 1 } });
  Object.assign(artifacts.comparison.cases[0], {
    after: changed,
    classification: 'regression',
    causeConfirmed: false,
  });
  Object.assign(trusted.checks[0], { after: changed, causeConfirmed: true, candidateActual: '接受同值写入' });
  const { evidence } = buildReviewContext(scope, artifacts, trusted);
  assert.equal(evidence[0].after, 'fail');
  assert.equal(evidence[0].causeConfirmed, true);
});

test('first applicable failure keeps the version boundary and requires proof of the same evidence kind', () => {
  const { artifacts, trusted } = fixture();
  const pair = artifacts.comparison.cases[0];
  const proof = trusted.checks[0];
  pair.id = proof.caseId = trusted.cases[0].caseId = 'poc.access.query';
  pair.before = proof.before = { status: 'unsupported', reason: 'before_contract' };
  pair.after = proof.after = { status: 'fail' };
  pair.evidenceKind = 'skill-example';
  const context = buildReviewContext(scope, artifacts, trusted);
  assert.deepEqual(context.needsVerification, [pair.id]);
  assert.equal(context.evidence[0].beforeReason, 'before_contract');
  assert.equal(context.evidence[0].evidenceKind, 'skill-example');
  for (const row of [pair, proof]) {
    row.evidenceKind = 'tenant';
    const mismatch = buildReviewContext(scope, artifacts, trusted);
    assert.deepEqual(mismatch.needsVerification, [pair.id]);
    assert.deepEqual(mismatch.evidence, []);
    delete row.evidenceKind;
  }
});
