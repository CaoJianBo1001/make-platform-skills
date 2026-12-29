import test from 'node:test';
import assert from 'node:assert/strict';
import { permissions } from '../probes/permission.mjs';
import { reuse } from '../probes/reuse.mjs';
import { pocCases } from '../probes/poc.mjs';
import { COMPARISON_CASE_IDS } from '../compare.mjs';
import { applicabilityFor, evidenceKind, versionedExample, exampleOutput } from '../comparison-contract.mjs';
import { evaluateGate } from '../gate.mjs';
import { discover, createPlan, loadPolicy } from '../plan.mjs';
import { resolve } from 'node:path';

function input() {
  const scope = {
    repository: 'team/repo',
    baseRef: 'main',
    baseSha: 'a',
    candidateSha: 'b',
    headSha: 'h',
    runId: '42',
    runAttempt: 1,
    pr: 2,
  };
  const plan = {
    scope,
    ruleVersions: {
      'make-app-service': { before: '0.2.42', after: '0.2.42' },
      'make-app-permission': { before: '0.4.20', after: '0.4.20' },
    },
    reuseAvailable: { before: true, after: true },
    problems: [],
    tasks: [{ suite: 'node', file: 'test' }],
  };
  const execution = { scope, events: [{ suite: 'node', file: 'test', status: 'pass' }] };
  const scans = { units: ['test'], documents: 2, issues: [] };
  const distribution = { scope, before: scans, after: scans };
  const cases = COMPARISON_CASE_IDS.map((id) => ({
    id,
    evidenceKind: evidenceKind(id),
    applicability: applicabilityFor(id, plan.ruleVersions),
    command: 'check',
    expected: 'valid',
    classification: 'pass',
    before: { status: 'pass' },
    after: { status: 'pass' },
  }));
  for (const { id, output } of [...pocCases, reuse]) {
    const row = cases.find((item) => item.id === id);
    if (row.applicability && id !== reuse.id)
      row.before = row.after = versionedExample(id, row.applicability.after, output, {
        status: 'pass',
        actual: exampleOutput('poc.access.ready'),
      });
    else row.before.actual = row.after.actual = output;
  }
  for (const side of ['before', 'after']) {
    for (const { id, expected } of permissions) {
      cases.find((row) => row.id === id)[side] =
        expected === 'PASS'
          ? { status: 'pass', exit: 0, diagnostics: [] }
          : { status: 'pass', exit: 1, diagnostics: [expected] };
    }
    for (const [id, writes, rejected] of [
      ['date.save', 1, false],
      ['date.cancel', 0, false],
      ['date.unexpected-write', 1, true],
    ]) {
      cases.find((row) => row.id === id)[side] = {
        status: 'pass',
        writes,
        rejected,
        ...(rejected && { reason: '[date-field] 取消操作不能写入' }),
      };
    }
    cases[0][side] = { status: 'pass', units: 1, documents: 2, issues: 0 };
  }
  const comparison = { scope, cases };
  const jobs = { 'skill-metadata': 'success', coverage: 'success', compare: 'success' };
  return { scope, expected: structuredClone(plan), plan, distribution, comparison, execution, jobs };
}
test('only complete reports on exactly the expected run may pass', () => {
  const run = input();
  assert.equal(evaluateGate(run).summary.status, 'pass');
  for (const field of ['execution', 'plan', 'comparison', 'distribution']) {
    assert.equal(evaluateGate({ ...run, [field]: null }).summary.status, 'incomplete');
    const changed = input();
    changed[field].scope = { ...run.scope, runAttempt: 2 };
    assert.equal(evaluateGate(changed).summary.status, 'incomplete');
  }
  for (const status of ['cancelled', 'failure', 'skipped', undefined]) {
    const inv = input();
    inv.jobs.coverage = status;
    assert.notEqual(evaluateGate(inv).summary.status, 'pass');
  }
});
test('a shortened plan, missing probe, changed classification and missing distribution issue cannot be hidden', () => {
  for (const change of [
    (a) => (a.comparison.cases.find((r) => r.id === 'permission.install').evidenceKind = 'real-application'),
    (a) => delete a.comparison.cases.find((r) => r.id === 'poc.access.query').applicability,
    (a) => delete a.comparison.cases.find((r) => r.id === 'permission.tenant.untrusted').before.exit,
    (a) => delete a.comparison.cases.find((r) => r.id === 'permission.install').after.exit,
    (a) =>
      a.comparison.cases
        .find((r) => r.id === 'permission.fields.wrong-key')
        .after.diagnostics.push('other_error'),
    (a) => (a.comparison.cases.find((r) => r.id === 'permission.navigation.wrong-key').after.exit = 0),
    (a) => a.plan.tasks.pop(),
    (a) => a.comparison.cases.pop(),
    (a) => a.comparison.cases.push({ ...a.comparison.cases[0] }),
    (a) => (a.comparison.cases[1].after.status = 'fail'),
    (a) => a.distribution.after.issues.push({ id: 'issue' }),
  ]) {
    const a = input();
    change(a);
    assert.notEqual(evaluateGate(a).summary.status, 'pass');
  }
});
test('retained historical issue is visible without blaming the PR. New break fails, fix passes', () => {
  for (const [before, after, classification, status] of [
    ['fail', 'fail', 'existing', 'pass'],
    ['pass', 'fail', 'regression', 'fail'],
    ['fail', 'pass', 'fixed', 'pass'],
  ]) {
    const a = input();
    const issue = {
      id: 'abc',
      location: 'guide.md:9',
      reason: 'missing_link_anchor',
      target: './other.md#gone',
    };
    if (before === 'fail') a.distribution.before = { ...a.distribution.before, issues: [issue] };
    if (after === 'fail') a.distribution.after = { ...a.distribution.after, issues: [issue] };
    for (const side of ['before', 'after'])
      a.comparison.cases[0][side].issues = a.distribution[side].issues.length;
    a.comparison.cases.push({
      id: 'distribution.issue.abc',
      evidenceKind: 'distribution',
      classification,
      command: 'scan',
      expected: 'valid',
      before: { status: before, ...(before === 'fail' && issue) },
      after: { status: after, ...(after === 'fail' && issue) },
    });
    const result = evaluateGate(a).summary;
    assert.equal(result.status, status);
    assert.equal(result.counts[classification], 1);
  }
});
test('all actual mainline test entries have owners in the execution matrix', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const { policy } = loadPolicy(root, root);
  const files = discover(root, policy);
  const plan = createPlan({ scope: {}, baseline: files, candidate: files, policy, today: '2026-12-28' });
  assert.deepEqual(plan.problems, []);
  assert(plan.tasks.some((t) => t.file.endsWith('test-installed-skill-sync.mjs')));
  assert(plan.tasks.some((t) => t.suite === 'theme' && t.tests.length === 3));
  assert(plan.tasks.some((t) => t.suite === 'schema' && t.tests.length > 0));
  assert(plan.conditional.some((t) => t.condition.includes('MAKE_ANALYTICS_WEEK_PACKAGE_ROOT')));
});
test('inventory is independent of trailing slash and includes python and skill assets', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const files = discover(root);
  assert.deepEqual(discover(root + '/'), files);
  assert(files.includes('scripts/test-makecli-schema-delivery.py'));
  assert(files.includes('skills/makeui/assets/record-page-patterns/ordinary-record-update.test.mjs'));
});
test('the scan must agree with the independent inventory and only listed variants may be pending', () => {
  const incorrect = input();
  incorrect.comparison.cases[0].after.documents = 99;
  assert.equal(evaluateGate(incorrect).summary.status, 'incomplete');
  const pending = input();
  const c = pending.comparison.cases.find((e) => e.id === 'date.cancel');
  c.after = { status: 'pending', reason: 'unexpected' };
  c.classification = 'pending';
  assert.equal(evaluateGate(pending).summary.status, 'incomplete');
  const permitted = input();
  const item = permitted.comparison.cases.find((e) => e.id === 'permission.readonly.cache.member');
  item.after = {
    status: 'pending',
    reason: 'confirm requirement',
    exit: 1,
    surfaceFiles: ['apps/service/src/example.js'],
    diagnostics: ['read_only_host_has_write_surface'],
  };
  item.classification = 'pending';
  assert.equal(evaluateGate(permitted).summary.status, 'pass');
  assert.equal(evaluateGate({ ...permitted, confirmed: [item.id] }).summary.status, 'incomplete');
});

test('an unsupported capability needs a real control and cannot replace unrelated mandatory probes', () => {
  for (const id of [
    'date.cancel',
    'permission.install',
    'permission.readonly.clean',
    'permission.readonly.write',
  ]) {
    const a = input();
    const row = a.comparison.cases.find((item) => item.id === id);
    row.before = row.after = {
      status: 'unsupported',
      reason: 'recordWriteMode',
      capability: 'permission.readonly.clean',
    };
    row.classification = 'unsupported';
    assert.equal(evaluateGate(a).summary.status, 'incomplete', id);
  }
});

test('the verified version check fails closed for PRs but allows a version-only warning and feature-branch progress', async () => {
  const { skillPolicy } = await import('../skill-review/manifest.mjs');
  for (const [versionStatus, required, expected] of [
    ['pass', true, 'pass'],
    ['fail', true, 'fail'],
    ['incomplete', true, 'incomplete'],
    ['fail', false, 'pass'],
  ]) {
    const run = input();
    for (const plan of [run.expected, run.plan])
      Object.assign(plan, { skillPolicy, versionEnforced: required });
    const versions = {
      status: versionStatus,
      checks: [],
      errors: versionStatus === 'fail' ? 1 : 0,
      warnings: 1,
      history: { status: versionStatus === 'incomplete' ? 'unavailable' : 'verified' },
    };
    const review = {
      scope: run.scope,
      before: ['test'],
      after: ['test'],
      affected: [],
      added: [],
      existing: [],
      fixed: [],
      versions,
    };
    run.expectedReview = review;
    run.skillReview = structuredClone(review);
    const { summary } = evaluateGate(run);
    assert.equal(summary.status, expected);
    assert.equal(summary.skillReview.versions.status, versionStatus);
    assert.equal(summary.skillReview.versions.warnings, 1);
    run.skillReview.versions.status = 'tampered';
    assert.notEqual(evaluateGate(run).summary.status, 'pass');
  }
});

test('日期验收逐侧核对实际写入、拒绝结果和来源，不能只提供通过标签', () => {
  assert.equal(evaluateGate(input()).summary.status, 'pass');
  for (const key of ['before', 'after']) {
    for (const [id, patch] of [
      ['date.unexpected-write', null],
      ['date.unexpected-write', { writes: 0, rejected: false }],
      ['date.unexpected-write', { rejected: false }],
      ['date.unexpected-write', { reason: undefined }],
      ['date.unexpected-write', { reason: '[date-field] ' }],
      ['date.unexpected-write', { reason: 'unrelated error' }],
      ['date.cancel', { writes: 1 }],
      ['date.cancel', { rejected: true }],
      ['date.save', { writes: 0 }],
      ['date.save', { rejected: undefined }],
    ]) {
      const run = input();
      const row = run.comparison.cases.find((item) => item.id === id);
      row[key] = patch === null ? { status: 'pass' } : { ...row[key], ...patch };
      const result = evaluateGate(run).summary;
      assert.equal(result.status, 'incomplete', JSON.stringify({ key, id, patch }));
      assert.ok(result.problems.some((message) => message.includes(id) && message.includes(key)));
    }
  }
});

test('日期反例依赖同一侧的两个成功对照，真实放行意外写入仍判为回归', () => {
  for (const id of ['date.save', 'date.cancel']) {
    const run = input();
    const control = run.comparison.cases.find((item) => item.id === id);
    for (const key of ['before', 'after']) {
      Object.assign(control[key], { status: 'fail', rejected: true, reason: '[date-field] invalid input' });
    }
    control.classification = 'existing';
    const result = evaluateGate(run).summary;
    assert.equal(result.status, 'incomplete', id);
    assert.ok(result.problems.some((message) => message.includes('date.unexpected-write')));
  }
  const run = input();
  const item = run.comparison.cases.find((row) => row.id === 'date.unexpected-write');
  item.after = { status: 'fail', writes: 1, rejected: false };
  item.classification = 'regression';
  const result = evaluateGate(run).summary;
  assert.equal(result.status, 'fail');
  assert.deepEqual(result.problems, []);
});

test('生产计划要求平台对照，整批缺失不能通过', () => {
  const run = input();
  for (const plan of [run.plan, run.expected]) plan.platformCaseIds = ['runtime.no-output'];
  const { summary } = evaluateGate(run);
  assert.equal(summary.status, 'incomplete');
  assert.ok(summary.problems.includes('missing comparison: runtime.no-output'));
});

test('未绑定复验来源的报告即使判定正确也不接受', async () => {
  const { platformCaseIds } = await import('../platform.mjs');
  const run = input();
  for (const plan of [run.plan, run.expected]) plan.platformCaseIds = platformCaseIds;
  const side = { status: 'pass', actual: { load: 'ready', audit: 'accepted' } };
  run.comparison.cases.push({
    id: 'runtime.production',
    evidenceKind: 'controlled-host',
    command: 'wrong',
    expected: 'wrong',
    before: side,
    after: side,
    classification: 'pass',
  });
  assert.ok(evaluateGate(run).summary.problems.includes('invalid platform contract: runtime.production'));
});
