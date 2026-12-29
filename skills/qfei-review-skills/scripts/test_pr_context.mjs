import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const program = join(import.meta.dirname, 'pr_context.mjs');
const repo = 'org/example-skills';
const ref = repo + '#13';
function cli(code, ...args) {
  const result = spawnSync(process.execPath, [program, ...args], {
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { PATH: '' },
  });
  assert.equal(result.status, code, result.stderr);
  return code ? result.stderr : JSON.parse(result.stdout);
}

test('number needs an unambiguous repository, explicit URL keeps its own target', () => {
  assert.equal(cli(0, '#180', '--repo', 'qfeius/make-platform-skills').pr, 180);
  assert.equal(
    cli(0, 'https://github.com/org/example-skills/pull/13/files', '--repo', 'fork/other').repository,
    repo,
  );
  assert.equal(cli(0, ref).stage, 'locate');
  for (const bad of ['#1', 'org/project#0', 'org/project#1x', 'https://github.com.evil/org/project/pull/1'])
    cli(2, bad);
});

function reports() {
  const base = { repo: { id: 8, full_name: repo }, ref: 'integration', sha: 'a'.repeat(40) };
  const head = { repo: { id: 9 }, ref: 'topic', sha: 'b'.repeat(40) };
  const merge = 'c'.repeat(40);
  const scope = {
    repository: repo,
    pr: 13,
    headRepositoryId: 9,
    headRef: head.ref,
    baseRef: base.ref,
    baseSha: base.sha,
    headSha: head.sha,
    candidateSha: merge,
    runId: '43',
    runAttempt: 2,
  };
  return structuredClone({
    pull: { number: 13, base, head, state: 'open', merge_commit_sha: merge },
    merge: { sha: merge, parents: [{ sha: base.sha }, { sha: head.sha }] },
    run: {
      repository: { ...base.repo },
      status: 'completed',
      conclusion: 'failure',
      event: 'pull_request',
      path: '.github/workflows/skill-metadata-lint.yml',
      head_sha: head.sha,
      head_branch: head.ref,
      head_repository: { ...head.repo },
      pull_requests: [{ number: 13 }],
      id: 43,
      run_attempt: 2,
    },
    'report/summary': { ...scope, status: 'fail' },
    'report/skill-review': { scope: { ...scope } },
    'report/plan': { scope: { ...scope } },
    'report/distribution': { scope: { ...scope } },
    'report/results': { scope: { ...scope } },
    'report/comparison': {
      scope: { ...scope },
      cases: [
        { id: 'poc.a', classification: 'regression', before: { status: 'pass' }, after: { status: 'fail' } },
        { id: 'date.cancel', classification: 'pass', before: { status: 'pass' }, after: { status: 'pass' } },
      ],
    },
  });
}

function evidence(t, code, mutate = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pr context '));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, 'report'));
  const input = reports();
  mutate(input);
  for (const [name, content] of Object.entries(input))
    writeFileSync(join(dir, name + '.json'), JSON.stringify(content));
  return cli(code, ref, '--input', dir);
}

test('read-only scope verification works offline for a failed run and keeps POC separate from verdict', (t) => {
  const actual = evidence(t, 0);
  assert.equal(actual.ci, 'fail');
  assert.equal(actual.stage, 'scope-matched');
  assert.equal(actual.verdict, undefined);
  assert.deepEqual(actual.poc, [
    { id: 'poc.a', before: 'pass', after: 'fail', classification: 'regression' },
  ]);
  const absent = evidence(t, 0, (x) => x['report/comparison'].cases.shift());
  assert.equal(absent.pocCoverage, 'missing');
});

test('do not mix old attempts, unrelated forks, different parents, omitted reports or duplicate observations', (t) => {
  for (const mutate of [
    (x) => x.run.run_attempt++,
    (x) => (x.run.head_sha = x.merge.sha),
    (x) => x.run.head_repository.id++,
    (x) => x.run.pull_requests[0].number++,
    (x) => (x.run.pull_requests = []),
    (x) => (x.run.event = 'push'),
    (x) => (x.pull.base.repo.full_name = 'different/repo'),
    (x) => (x.pull.head.sha = 'd'.repeat(40)),
    (x) => x.merge.parents.reverse(),
    (x) => (x['report/plan'].scope.baseSha = 'e'.repeat(40)),
    (x) => (x['report/summary'].candidateSha = 'f'.repeat(40)),
    (x) => x['report/comparison'].cases.push(x['report/comparison'].cases[0]),
    (x) => delete x['report/results'],
  ])
    assert.match(evidence(t, 2, mutate), /未核验/);
});

test('fork without run PR links needs a unique independent match', (t) => {
  const empty = (x) => {
    x.run.pull_requests = [];
    x.matches = [x.pull];
  };
  assert.equal(evidence(t, 0, empty).scope.headRepositoryId, 9);
  evidence(t, 2, (x) => {
    empty(x);
    x.matches.push({ ...x.pull, number: 88 });
  });
  evidence(t, 2, (x) => {
    empty(x);
    x.matches = [{ ...x.pull, number: 88 }];
  });
});

test('the installed entry routes self-review to a read-only, evidence-aware process', () => {
  const read = (name) => readFileSync(join(import.meta.dirname, '..', name), 'utf8');
  const entry = read('SKILL.md');
  assert.match(entry, /\$qfei-review-skills 评审 PR #180/);
  assert.match(entry, /\(references\/pr-self-review\.md\)/);
  const guide = read('references/pr-self-review.md');
  for (const required of [
    'qfeius/make-platform-skills',
    'pr_context.mjs',
    'platform-ci-report-',
    'comparison.json',
    'poc.',
    'Needs Manual Verification',
    '只读',
    '不执行',
  ])
    assert.ok(guide.includes(required));
});

test('verify POC IDs against the same plan, reporting absent or partial coverage in older runs', (t) => {
  const withPlan = (x) => {
    x['report/plan'].pocCaseIds = ['poc.a'];
  };
  assert.equal(evidence(t, 0).pocCoverage, 'no-plan');
  assert.equal(evidence(t, 0, withPlan).pocCoverage, 'matched');
  const missing = evidence(t, 0, (x) => {
    x['report/plan'].pocCaseIds = ['poc.a', 'poc.b'];
  });
  assert.equal(missing.pocCoverage, 'mismatch');
  assert.deepEqual(missing.missing, ['poc.b']);
  const extra = evidence(t, 0, (x) => {
    x['report/plan'].pocCaseIds = ['poc.c'];
  });
  assert.equal(extra.pocCoverage, 'mismatch');
  assert.deepEqual(extra.unplanned, ['poc.a']);
  for (const ids of [['poc.a', 'poc.a'], [], ['date.cancel'], 'poc.a']) {
    evidence(t, 2, (x) => {
      x['report/plan'].pocCaseIds = ids;
    });
  }
});

test('detect missing control and inconsistent POC outcomes even if the report says pass', (t) => {
  function observation(x, status, classification) {
    x['report/plan'].pocCaseIds = ['poc.a'];
    const row = x['report/comparison'].cases[0];
    row.after.status = status;
    row.classification = classification;
  }
  const incomplete = evidence(t, 0, (x) => observation(x, 'incomplete', 'incomplete'));
  assert.equal(incomplete.pocCoverage, 'incomplete');
  evidence(t, 2, (x) => observation(x, 'fail', 'pass'));
  evidence(t, 2, (x) => observation(x, 'unknown', 'pending'));
});

function withVersions(input, before = '0.4.10', after = '0.4.17') {
  const skill = 'make-app-permission';
  const plan = input['report/plan'];
  plan.ruleVersions = { [skill]: { before, after } };
  const unguarded = ['denied.publish', 'denied.read-check'];
  const row = {
    id: 'poc.access.query',
    evidenceKind: 'skill-example',
    applicability: { skill, since: '0.4.17', before, after },
    before: { status: 'unsupported', reason: 'before_contract', actual: unguarded },
    after: {
      status: 'fail',
      reason: 'unexpected_output',
      diagnostics: [JSON.stringify(unguarded)],
      actual: unguarded,
    },
    classification: 'new-failure',
  };
  const patch = {
    id: 'poc.record.patch',
    evidenceKind: 'skill-module',
    before: { status: 'pass', actual: [] },
    after: { status: 'pass', actual: [] },
    classification: 'pass',
  };
  const observed = { status: 'pass', actual: ['current.publish', 'current.recompute', 'current.read-check'] };
  const ready = {
    id: 'poc.access.ready',
    evidenceKind: 'skill-example',
    before: observed,
    after: observed,
    classification: 'pass',
  };
  const host = { ...patch, id: 'poc.reference.order', evidenceKind: 'controlled-host' };
  const rows = [row, patch, ready, host];
  plan.pocCaseIds = rows.map(({ id }) => id);
  input['report/comparison'].cases = rows;
  return row;
}

test('self-review derives evidence and version applicability from the trusted rules', (t) => {
  const result = evidence(t, 0, (x) => withVersions(x));
  assert.equal(result.pocCoverage, 'matched');
  const [example, module] = result.poc;
  assert.equal(example.evidenceKind, 'skill-example');
  assert.equal(example.applicability.since, '0.4.17');
  assert.equal(example.classification, 'new-failure');
  assert.equal(module.evidenceKind, 'skill-module');
  assert.equal(module.applicability, undefined);
  assert.equal(result.poc.at(-1).evidenceKind, 'controlled-host');
  const supportedBefore = evidence(t, 0, (x) => {
    const row = withVersions(x, '0.4.10', '0.4.11');
    row.after = row.before;
    row.before = { status: 'pass', actual: ['denied.publish'] };
    row.classification = 'regression';
  });
  assert.equal(supportedBefore.poc[0].classification, 'regression');
  const tooEarly = evidence(t, 0, (x) => {
    const row = withVersions(x, '0.4.10', '0.4.16');
    row.after = row.before;
    row.classification = 'unsupported';
  });
  assert.equal(tooEarly.poc[0].classification, 'unsupported');
  const missing = evidence(t, 0, (x) => {
    const row = withVersions(x, '0.4.10', null);
    row.after = { status: 'incomplete' };
    row.classification = 'incomplete';
  });
  assert.equal(missing.pocCoverage, 'incomplete');

  // Both versions meet the 0.4.16 floor. Losing an early 0.4.17 check is still a regression.
  function stageLoss(x) {
    const row = withVersions(x, '0.4.16', '0.4.16');
    row.id = x['report/plan'].pocCaseIds[0] = 'poc.access.identity';
    row.applicability.since = '0.4.15';
    const actual = [
      'first.schema',
      'retry.reenter',
      'changed.reenter',
      'mismatch.reenter',
      'missing.blocked',
      'blank.blocked',
      'binding.schema',
      'verified.schema',
      'verified.publish',
      'verified.read-check',
    ];
    row.before = { status: 'pass', satisfied: ['0.4.15', '0.4.16', '0.4.17'], actual };
    row.after = {
      status: 'pass',
      satisfied: ['0.4.15', '0.4.16'],
      actual: actual.filter((e) => e !== 'missing.blocked'),
    };
    row.classification = 'regression';
    return row;
  }
  assert.equal(evidence(t, 0, stageLoss).poc[0].classification, 'regression');
  evidence(t, 2, (x) => {
    const row = stageLoss(x);
    row.after.satisfied = row.before.satisfied;
    row.classification = 'pass';
  });
});

test('self-review rejects forged version exemptions and mislabeled examples', (t) => {
  for (const change of [
    (row) => (row.evidenceKind = 'real-app'),
    (row) => delete row.evidenceKind,
    (row) => delete row.applicability,
    (row) => (row.applicability.before = '0.4.16'),
    (row) => (row.applicability.since = '0.4.18'),
    (row) => (row.applicability.skill = 'other'),
    (row) => delete row.before.actual,
    (row) => (row.before.actual = ['denied.publish']),
    (row) => (row.before.status = 'pass'),
    (row, x) => {
      x['report/skill-review'].versions = {
        checks: [{ unit: row.applicability.skill, before: '0.4.17', after: '0.4.17' }],
      };
    },
    (row) => (row.before.reason = 'skipped'),
    (row) => (row.classification = 'pass'),
    (row) => {
      row.after = row.before;
      row.classification = 'unsupported';
    },
    (row, x) => delete x['report/plan'].ruleVersions,
    (row, x) => {
      x['report/plan'].ruleVersions['make-app-permission'].after = null;
      row.applicability.after = null;
    },
    (row, x) => (x['report/comparison'].cases[1].evidenceKind = 'skill-example'),
    (row, x) => (x['report/comparison'].cases[1].applicability = row.applicability),
    (row, x) => (x['report/comparison'].cases[1].before = row.before),
    (row, x) => x['report/comparison'].cases.splice(2, 1),
    (row, x) => {
      const control = x['report/comparison'].cases[2];
      control.before = { status: 'fail' };
      control.classification = 'fixed';
    },
    (row, x) => {
      const unknown = x['report/comparison'].cases[1];
      unknown.id = x['report/plan'].pocCaseIds[1] = 'poc.unrecognized.case';
      delete unknown.evidenceKind;
    },
  ]) {
    assert.match(
      evidence(t, 2, (x) => change(withVersions(x), x)),
      /未核验/,
    );
  }
  evidence(t, 2, (x) => {
    const row = x['report/comparison'].cases[0];
    row.before = { status: 'unsupported', reason: 'before_contract', actual: [] };
    row.classification = 'new-failure';
  });
});

test('self-review verifies both raw positive controls before relying on a versioned example', (t) => {
  for (const side of ['before', 'after']) {
    for (const actual of [undefined, [], ['current.publish', 'current.read-check', 'current.recompute']]) {
      const message = evidence(t, 2, (x) => {
        withVersions(x);
        const control = x['report/comparison'].cases.find((row) => row.id === 'poc.access.ready');
        control[side] = { status: 'pass', actual };
      });
      assert.match(message, /未核验/);
    }
  }
  // Even a reduced report with only the positive control must show the real output.
  evidence(t, 2, (x) => {
    withVersions(x);
    const control = x['report/comparison'].cases.find((row) => row.id === 'poc.access.ready');
    control.after = { status: 'pass' };
    x['report/plan'].pocCaseIds = [control.id];
    x['report/comparison'].cases = [control];
  });
  const reordered = evidence(t, 0, (x) => {
    withVersions(x);
    x['report/comparison'].cases.reverse();
  });
  assert.equal(reordered.pocCoverage, 'matched');
});

function withPlatform(x) {
  const rows = [
    {
      id: 'runtime.output',
      evidenceKind: 'controlled-host',
      before: { status: 'pass', actual: { audit: 'accepted', load: 'ready' } },
      after: { status: 'pass', actual: { audit: 'accepted', load: 'ready' } },
      classification: 'pass',
    },
    {
      id: 'config.external',
      evidenceKind: 'controlled-host',
      before: { status: 'fail', actual: { audit: 'accepted' }, diagnostics: ['{"audit":"accepted"}'] },
      after: { status: 'fail', actual: { audit: 'accepted' }, diagnostics: ['{"audit":"accepted"}'] },
      classification: 'existing',
    },
    {
      id: 'release.command',
      evidenceKind: 'skill-example',
      before: { status: 'unsupported', actual: { reason: 'absent' }, reason: 'absent' },
      after: { status: 'fail', actual: { commands: [{ matched: 'wrong-test' }] }, diagnostics: ['wrong-test'] },
      classification: 'new-failure',
    },
  ];
  x['report/plan'].pocCaseIds = ['poc.a'];
  x['report/plan'].platformCaseIds = rows.map(({ id }) => id);
  x['report/comparison'].cases.push(...rows);
  return rows;
}

test('平台对照独立核对证据范围和历史差异', (t) => {
  const result = evidence(t, 0, withPlatform);
  assert.equal(result.stage, 'scope-matched');
  assert.equal(result.pocCoverage, 'matched');
  assert.equal(result.platformCoverage, 'matched');
  assert.equal(result.verdict, undefined);
  assert.deepEqual(
    result.platform.map((x) => [x.id, x.evidenceKind, x.before, x.after, x.classification]),
    [
      ['runtime.output', 'controlled-host', 'pass', 'pass', 'pass'],
      ['config.external', 'controlled-host', 'fail', 'fail', 'existing'],
      ['release.command', 'skill-example', 'unsupported', 'fail', 'new-failure'],
    ],
  );
  assert.equal(evidence(t, 0).platformCoverage, 'missing');
  const legacy = evidence(t, 0, (x) => {
    withPlatform(x);
    delete x['report/plan'].platformCaseIds;
  });
  assert.equal(legacy.platformCoverage, 'no-plan');
  const suspect = evidence(t, 0, (x) => {
    const row = withPlatform(x)[1];
    row.after = { status: 'fail', actual: { audit: 'changed' }, diagnostics: ['{"audit":"changed"}'] };
    row.classification = 'incomplete';
  });
  assert.equal(suspect.platformCoverage, 'incomplete');
});

test('平台计划缺项或诊断不一致不能冒充完整覆盖', (t) => {
  const diff = evidence(t, 0, (x) => {
    withPlatform(x);
    x['report/plan'].platformCaseIds[0] = 'runtime.other';
  });
  assert.equal(diff.pocCoverage, 'matched');
  assert.equal(diff.platformCoverage, 'mismatch');
  assert.deepEqual(diff.platformMissing, ['runtime.other']);
  assert.deepEqual(diff.platformUnplanned, ['runtime.output']);
  for (const mutate of [
    ([runtime]) => (runtime.evidenceKind = 'real-app'),
    ([runtime]) => delete runtime.before.actual,
    ([runtime]) => (runtime.before.actual = {}),
    ([, config]) => delete config.before.diagnostics,
    ([, config]) => (config.after.diagnostics = ['changed']),
    ([, config]) => (config.classification = 'pass'),
    ([, , release]) => (release.before.status = 'pass'),
    (_, plan) => (plan.platformCaseIds = ['poc.a']),
    (_, plan) => plan.platformCaseIds.push('runtime.output'),
  ]) assert.match(evidence(t, 2, (x) => mutate(withPlatform(x), x['report/plan'])), /未核验/);
});
