import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadPolicy } from '../plan.mjs';

const root = resolve(import.meta.dirname, '../../..');
const workflow = readFileSync(join(root, '.github/workflows/skill-metadata-lint.yml'), 'utf8');
test('all required suites, approved trigger and non-optional aggregate stay connected', () => {
  const { policy } = loadPolicy(root, root);
  assert.match(workflow, /pull_request:\s+types:.*ready_for_review/);
  assert.doesNotMatch(workflow, /pull_request_target|secrets\.|write-all|continue-on-error/);
  assert.match(workflow, /for file in scripts\/test-\*\.mjs; do\s+node "\$file"/);
  assert.match(
    workflow,
    /quality-gate:\s+name: quality-gate\s+needs: \[skill-metadata, coverage, compare\]\s+if: .*always/,
  );
  for (const suite of Object.keys(policy.matrices)) {
    if (!suite.startsWith('vite-')) assert(workflow.includes('observe.sh ' + suite), suite);
  }
  assert(workflow.includes('scripts/ci/tests/*.test.mjs'));
  for (const action of ['coverage', 'compare', 'gate'])
    assert(workflow.includes('platform-ci/run.sh" ' + action));
  assert.ok(workflow.includes('scripts/ci/run.sh collect'));
});
test('CI runner validates reports end to end, rejects artifacts from a different SHA and absent upstream', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'platform-ci-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const sha = '1'.repeat(40);
  const env = {
    ...process.env,
    CI_BASE_ROOT: root,
    CI_OUTPUT: temp,
    GITHUB_REPOSITORY: 'org/repo',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_RUN_ID: '1234',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: sha,
    GITHUB_EVENT_PATH: join(temp, 'event.json'),
    CI_METADATA_STATUS: 'success',
    CI_COVERAGE_STATUS: 'success',
    CI_COMPARE_STATUS: 'success',
    GITHUB_STEP_SUMMARY: join(temp, 'summary.md'),
  };
  const write = (name, value) => writeFileSync(join(temp, name + '.json'), JSON.stringify(value));
  const read = (name) => JSON.parse(readFileSync(join(temp, name + '.json'), 'utf8'));
  write('event', {
    number: 1,
    pull_request: {
      base: { sha, ref: 'beta' },
      head: { sha: '2'.repeat(40), repo: { id: 72 }, ref: 'feat/topic' },
    },
  });
  function run(action, options = {}, expect = 0) {
    const p = spawnSync(
      process.execPath,
      ['scripts/ci/run.mjs', action, ...(env.CI_PLATFORM_MODULES ? ['--platform'] : [])],
      {
        cwd: root,
        env: { ...env, ...options },
        encoding: 'utf8',
        timeout: 90000,
      },
    );
    assert.equal(p.status, expect, p.stderr + p.stdout);
  }
  run('coverage');
  run('compare');
  const { scope, tasks } = read('plan');
  const pocIds = read('comparison')
    .cases.filter((row) => row.id.startsWith('poc.'))
    .map((row) => row.id);
  assert.ok(pocIds.includes('poc.record.patch'));
  assert.deepEqual(read('plan').pocCaseIds, pocIds);
  assert.equal(scope.headRepositoryId, 72);
  assert.equal(scope.headRef, 'feat/topic');
  const events = tasks.flatMap(({ suite, file, packages, tests = [] }) =>
    [undefined, ...tests].map((name) => {
      const parts = name?.split('::') ?? [];
      return { suite, file, packages, test: parts.at(-1), parents: parts.slice(0, -1), status: 'pass' };
    }),
  );
  write('execution', { scope, events });
  run('gate');
  assert.equal(read('summary').status, 'pass');
  const summary = read('summary');
  assert.equal(summary.required, tasks.length + tasks.reduce((n, t) => n + (t.tests?.length ?? 0), 0));
  assert.deepEqual(read('plan').distribution, loadPolicy(root, root).policy.distribution);
  assert.equal(summary.unverified[0].file, 'scripts/test-analytics-week-example.mjs');
  const step = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(step, /条件用例未验/);
  assert.doesNotMatch(step, /待组织服务处理/);
  assert.match(step, /AI Review.*Checks/);
  assert.ok(step.includes('$qfei-review-skills 评审 PR #1'));
  const passCount = read('comparison').cases.filter(
    (row) => pocIds.includes(row.id) && row.after.status === 'pass',
  ).length;
  assert.ok(pocIds.includes('poc.reference.draft-target') && pocIds.includes('poc.access.query'));
  assert.ok(step.includes('受控 POC') && step.includes(passCount + ' / ' + pocIds.length));
  assert.ok(step.includes('权限刷新示例') && step.includes('既有差异'));
  assert.ok(step.includes('个人 Codex') && step.includes('组织 AI Review'));
  const original = read('comparison');
  if (env.CI_PLATFORM_MODULES) {
    const ids = read('plan').platformCaseIds;
    assert.equal(ids.length, 20);
    assert.ok(step.includes('构建产物、配置来源和发布命令'));
    const platform = original.cases.filter((row) => ids.includes(row.id));
    assert.deepEqual(
      platform.map((row) => row.id),
      ids,
    );
    assert.ok(platform.every((row) => ['pass', 'existing', 'unsupported'].includes(row.classification)));
    const delivery = platform.find((row) => row.id === 'runtime.no-output');
    assert.equal(delivery.classification, 'pass');
    assert.equal(delivery.after.actual.control, 'ready');
    assert.equal(delivery.after.actual.load, 'missing-entry');
    assert.equal(delivery.after.actual.restored, 'ready');
    const forged = structuredClone(original);
    delete forged.cases.find((row) => row.id === 'runtime.no-output').after.actual.restored;
    forged.cases.find((row) => row.id === 'runtime.production').after.actual.load = 'missing-entry';
    write('comparison', forged);
    run('gate', {}, 1);
    assert.equal(read('summary').status, 'incomplete');
    assert.ok(read('summary').problems.some((p) => p.includes('runtime.production')));
    assert.ok(read('summary').problems.some((p) => p.includes('runtime.no-output')));
    write('comparison', original);
  }
  assert.ok(step.includes('未到适用版本') && step.includes('真实应用'));
  assert.ok(read('plan').ruleVersions['make-app-permission'].before);
  for (const alter of [
    (row) => (row.evidenceKind = 'real-application'),
    (row) => (row.applicability.since = '9.9.9'),
    (row) => delete row.after.actual,
  ]) {
    const changed = structuredClone(original);
    alter(changed.cases.find((row) => row.id === 'poc.access.block'));
    write('comparison', changed);
    run('gate', {}, 1);
    assert.equal(read('summary').status, 'incomplete');
  }
  const missing = structuredClone(original);
  missing.cases = missing.cases.filter((row) => row.id !== 'poc.lookup.foreign');
  write('comparison', missing);
  run('gate', {}, 1);
  assert.equal(read('summary').status, 'incomplete');
  assert.ok(read('summary').problems.includes('missing comparison: poc.lookup.foreign'));
  const bad = structuredClone(original);
  bad.cases.find((row) => row.id === 'poc.record.noop').after.actual = [{ data: { managed: 'stale' } }];
  write('comparison', bad);
  run('gate', {}, 1);
  assert.equal(read('summary').status, 'incomplete');
  for (const id of ['poc.managed.mixed', 'poc.reference.node-revoked', 'poc.access.ready']) {
    const tampered = structuredClone(original);
    tampered.cases.find((row) => row.id === id).after.actual = 'unverified';
    write('comparison', tampered);
    run('gate', {}, 1);
    assert.equal(read('summary').status, 'incomplete');
  }
  write('comparison', original);
  run('gate');
  const event = read('event');
  write('event', { ...event, pull_request: { ...event.pull_request, draft: true } });
  const draftSummary = join(temp, 'draft.md');
  run('gate', { GITHUB_STEP_SUMMARY: draftSummary });
  assert.match(readFileSync(draftSummary, 'utf8'), /草稿 PR.*不触发/);
  write('event', event);
  assert.equal(read('summary').headSha, '2'.repeat(40));
  assert(existsSync(join(temp, 'results.json')));
  assert.match(step, /qfei-review-skills/);
  const audit = read('skill-review');
  assert.deepEqual(audit.scope, scope);
  assert.deepEqual(audit.after, read('distribution').after.units);
  assert.equal(audit.engine, 'qfei-review-skills');
  assert.equal(summary.skillReview.added, 0);
  assert.equal(read('plan').versionEnforced, true);
  assert.deepEqual(read('plan').releaseChannels, ['main', 'beta']);
  assert.equal(summary.skillReview.versions.status, 'pass');
  assert.match(step, /Skill 版本/);
  assert.equal(read('plan').skillPolicy.version, audit.version);
  for (const change of [
    { ...audit, after: [] },
    { ...audit, scope: { ...scope, runAttempt: 4 } },
    { ...audit, version: 'bad' },
  ]) {
    write('skill-review', change);
    run('gate', {}, 1);
    assert.equal(read('summary').status, 'incomplete');
  }
  rmSync(join(temp, 'skill-review.json'));
  run('gate', {}, 1);
  assert.equal(read('summary').status, 'incomplete');
  write('skill-review', audit);
  run('gate', { CI_COMPARE_STATUS: 'skipped' }, 1);
  assert.equal(read('summary').status, 'incomplete');
  write('execution', { scope: { ...scope, candidateSha: '9'.repeat(40) }, events });
  run('gate', {}, 1);
  assert.equal(read('summary').status, 'incomplete');
  rmSync(join(temp, 'comparison.json'));
  run('gate', {}, 1);
  assert.equal(read('summary').status, 'incomplete');
});

test('theme compilation includes its actual framework dependencies in the observed matrix', () => {
  const { policy } = loadPolicy(root, root);
  const theme = workflow.split('source scripts/ci/observe.sh theme ')[1].split(' -- sh -ec')[0];
  for (const name of [
    'antd',
    'react',
    'react-dom',
    '@types/react',
    '@types/react-dom',
    'typescript',
    '@qfei-design/canvas-table',
    '@qfei-design/make-app-approval',
  ]) {
    const version = policy.matrices.theme.packages[name];
    assert.ok(version, name);
    assert.ok(theme.split('\n')[0].split(' ').includes(name), name);
    assert.ok(theme.includes('--package=' + name + '@' + version), name);
  }
});

test('dependency-gated examples must run the real case, not just parse the file', (t) => {
  const { policy } = loadPolicy(root, root);
  const folders = mkdtempSync(join(tmpdir(), 'no-deps-'));
  t.after(() => rmSync(folders, { recursive: true, force: true }));
  for (const suite of ['browser', 'vite-5.4.21', 'vite-8.3.0', 'analytics']) {
    for (const file of policy.matrices[suite].files) {
      const task = policy.suites.find((item) => item.suite === suite && item.file === file);
      assert.ok(task.tests.length > 0, suite + ' ' + file);
      const log = mkdtempSync(join(folders, 'evidence-'));
      const env = {
        ...process.env,
        CI_SUITE: suite,
        CI_EVIDENCE_DIR: log,
        NODE_OPTIONS: '--import=' + new URL('../record-entry.mjs', import.meta.url).href,
      };
      delete env.NODE_TEST_CONTEXT;
      delete env.MAKE_ANALYTICS_PACKAGE_ROOT;
      const result = spawnSync(process.execPath, ['--test-reporter=./scripts/ci/case-reporter.mjs', file], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 20000,
      });
      assert.equal(result.status, 0, result.stderr);
      const events = readFileSync(join(log, 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x));
      assert.ok(events.some((e) => !e.test && e.status === 'pass'));
      assert.ok(!events.some((e) => task.tests.includes(e.test) && e.status === 'pass'));
    }
  }
});

test('the supplied reproduction command runs the selected scenario on both snapshots', () => {
  const child = spawnSync(process.execPath, ['scripts/ci/replay.mjs', root, root, 'date.unexpected-write'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(child.status, 0, child.stderr);
  const [item] = JSON.parse(child.stdout);
  assert.equal(item.id, 'date.unexpected-write');
  assert.equal(item.after.writes, 1);
  assert.equal(item.after.rejected, true);
  assert.ok(item.reproduce.includes('scripts/ci/replay.mjs'));
  assert.ok(item.source.includes('probes/date.mjs'));
});
