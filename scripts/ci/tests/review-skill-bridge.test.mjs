import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReviewContext, StaleReviewScope } from '../review/context.mjs';
import { investigate, report } from '../review/evidence.mjs';
import { reviewSnapshots } from '../skill-review/scan.mjs';
import { checkedRules } from './helpers/rule-checks.mjs';
import { organizationRules as bundle } from '../skill-review/organization.mjs';
import { ruleCoverage, skillPolicy, reviewSummary } from '../skill-review/manifest.mjs';

const path = 'skills/listing/SKILL.md';
const run = {
  runId: '32',
  runAttempt: 1,
  repository: 'team/project',
  pr: 6,
  baseRef: 'beta',
  headRef: 'demo',
  headRepositoryId: 10,
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  candidateSha: 'c'.repeat(40),
};
const scope = { ...run, rulesVersion: skillPolicy.version };
const task = { suite: 'entry', file: 'scripts/test-run.mjs' };
const config = { rulesVersion: bundle.version, rulesSha256: skillPolicy.digest };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'review pipeline '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = join(dir, 'base'),
    head = join(dir, 'candidate');
  for (const root of [base, head]) {
    mkdirSync(join(root, 'skills/listing/scripts'), { recursive: true });
    writeFileSync(
      join(root, path),
      [
        '---',
        'name: listing',
        root === base
          ? 'description: Use when listing records. Does not own filtering or grouping.'
          : 'description: list',
        'metadata:',
        '  version: 1.0.0',
        '---',
        'Read data.',
      ].join('\n'),
    );
    if (root === head)
      writeFileSync(join(root, 'skills/listing/scripts/check.mts'), 'export const value = true;');
  }
  const { review } = reviewSnapshots(base, head, {});
  const skillReview = { scope: run, ...review };
  const artifacts = {
    plan: { scope: run, bootstrap: false, skillPolicy, tasks: [task], problems: [] },
    results: {
      scope: run,
      status: 'pass',
      executed: 1,
      failed: [],
      problems: [],
      events: [{ ...task, status: 'pass' }],
    },
    summary: {
      ...run,
      skillReview: reviewSummary(skillReview),
      status: review.versions.status,
      executed: 1,
      failed: [],
    },
    skillReview,
    comparison: {
      scope: run,
      cases: [
        {
          id: 'example',
          expected: 'only valid forms',
          before: { status: 'pass' },
          after: { status: 'pass' },
        },
      ],
    },
  };
  const trusted = { changes: review.changed.map((path) => ({ path })), callers: [], cases: [], checks: [] };
  return structuredClone({ artifacts, trusted });
}
async function exercise(t, mutate = () => {}, answer = (x) => x, replay) {
  const { artifacts, trusted } = fixture(t);
  mutate(artifacts, trusted);
  const context = buildReviewContext(scope, artifacts, trusted);
  let input;
  const rows = await investigate(
    scope,
    context,
    replay ? { ...config, verificationRepository: 'team/replay', templates: ['controlled'] } : config,
    {
      replay,
      model: async (data) => {
        input = data;
        return answer({
          candidates: [],
          ruleChecks: checkedRules(data),
          skillChecks: data.skillReview?.rules.map((rule) => ({
            ruleId: rule.id,
            paths: data.skillReview.coverage.filter((r) => r.rules.includes(rule.id)).map((r) => r.path),
            status: 'checked',
            basis: 'validated against the actual callers',
          })),
        });
      },
    },
    [],
    Boolean(replay),
  );
  return { input, rows, advice: report(scope, context.summary.status, rows, [], 'success', true) };
}
test('real mechanical signals and protected per-path rules reach the model alongside qfei language policies', async (t) => {
  const { input, advice } = await exercise(t);
  assert.ok(input.rules.scoped?.['style-ts-react-node.md']);
  assert.equal(input.rules.nonCode, bundle.nonCode);
  assert.ok(input.skillReview.rules.some((r) => r.id === 'skill.trigger' && r.counterexample));
  assert.ok(
    input.skillReview.coverage.some((r) => r.path.endsWith('.mts') && r.rules.includes('skill.validator')),
  );
  assert.ok(input.skillReview.added.some((row) => row.code === 'description-missing-trigger'));
  assert.equal(input.skillReview.existing, undefined);
  assert.equal(advice.status, 'completed');
  assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/);
});
test('untrusted, stale, missing and truncated skill coverage cannot become a successful zero-finding report', (t) => {
  for (const edit of [
    (a) => delete a.skillReview,
    (a) => (a.skillReview.scope = { ...run, runAttempt: 8 }),
    (a) => (a.skillReview.version = 'other'),
    (a) => a.skillReview.after.pop(),
    (a) => a.skillReview.coverage.pop(),
    (a) => (a.plan.skillPolicy.digest = 'bad'),
    (a, trusted) => trusted.changes.pop(),
    (a) => (a.summary.skillReview.reportDigest = 'x'),
  ]) {
    const { artifacts, trusted } = fixture(t);
    edit(artifacts, trusted);
    assert.throws(() => buildReviewContext(scope, artifacts, trusted), StaleReviewScope);
  }
});
test('empty candidates without complete coverage, duplicate rules or a pending assessment cannot be called clean', async (t) => {
  for (const mutate of [
    (x) => delete x.skillChecks,
    (x) => x.skillChecks.pop(),
    (x) => x.skillChecks.push(x.skillChecks[0]),
    (x) => (x.skillChecks[0].status = 'pending'),
    (x) => (x.skillChecks[0].basis = ''),
    (x) => (x.skillChecks[0].ruleId = 'invented'),
  ]) {
    const { advice } = await exercise(t, undefined, (x) => {
      mutate(x);
      return x;
    });
    assert.equal(advice.status, 'incomplete');
    assert.match(advice.output.summary, /专项规则/);
    assert.doesNotMatch(advice.output.summary, /已核实 0 项|Approve|Request Changes/);
  }
});
function withFailure(causeConfirmed) {
  return (a, trusted) => {
    const pair = a.comparison.cases[0];
    pair.after.status = 'fail';
    a.summary.status = 'fail';
    trusted.cases = [
      {
        caseId: pair.id,
        rule: 'skill.validator',
        path,
        line: 3,
        inputId: 'init',
        environment: 'node24',
        severity: 'Major',
        expected: pair.expected,
        impact: 'new forms are incorrectly rejected',
        reproduce: 'run controlled sample',
        owner: 'platform',
      },
    ];
    trusted.checks = [
      {
        caseId: pair.id,
        inputId: 'init',
        environment: 'node24',
        scope,
        before: pair.before,
        after: pair.after,
        causeConfirmed,
        controlsPass: true,
        baselineActual: 'accepted',
        candidateActual: 'rejected',
      },
    ];
  };
}

test('an omitted confirmed regression still surfaces, while a mechanical hint cannot independently establish attribution', async (t) => {
  for (const causeConfirmed of [true, false]) {
    const { advice } = await exercise(t, withFailure(causeConfirmed));
    if (causeConfirmed) assert.match(advice.output.summary, /新增回归.*Major/);
    else assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/);
  }
});

function controlledFailure(a, trusted, caseId) {
  const pair = a.comparison.cases[0];
  pair.id = caseId;
  withFailure(true)(a, trusted);
  trusted.cases[0].impact = '线上应用已发生错误';
  trusted.checks[0].candidateActual = '线上租户保存失败';
}

test('a new contract needs explicit grounds and only establishes a Skill example failure', async (t) => {
  for (const hasContract of [true, false]) {
    const { input, advice } = await exercise(t, (a, trusted) => {
      controlledFailure(a, trusted, 'poc.access.query');
      const pair = a.comparison.cases[0];
      pair.evidenceKind = 'skill-example';
      pair.before = trusted.checks[0].before = { status: 'unsupported', reason: 'before_contract' };
      if (hasContract) trusted.cases[0].newContract = '本版首次要求刷新前核实读取范围';
    });
    assert.equal(input.cases[0].evidenceKind, 'skill-example');
    assert.match(input.cases[0].evidenceScope, /示例/);
    assert.doesNotMatch(input.cases[0].impact, /线上应用/);
    assert.equal(input.evidence[0].evidenceKind, 'skill-example');
    assert.equal(input.evidence[0].beforeReason, 'before_contract');
    assert.match(advice.output.summary, /示例/);
    assert.doesNotMatch(advice.output.summary, /线上应用|线上租户|新增回归/);
    if (hasContract) {
      assert.match(advice.output.summary, /本版首次要求/);
      assert.match(advice.output.summary, /基线.*未适用/);
      assert.match(advice.output.summary, /Request Changes/);
    } else {
      assert.match(advice.output.summary, /待核验/);
      assert.doesNotMatch(advice.output.summary, /Request Changes/);
    }
  }
});

test('status-only replay cannot replace an unknown applicable version', async (t) => {
  let proof;
  const { advice } = await exercise(
    t,
    (a, trusted) => {
      controlledFailure(a, trusted, 'poc.access.query');
      trusted.cases[0].template = 'controlled';
      proof = trusted.checks[0];
      const pair = a.comparison.cases[0];
      pair.before = proof.before = { status: 'incomplete', reason: 'unknown_rule_version' };
      a.summary.status = 'incomplete';
    },
    undefined,
    async () => [
      {
        ...proof,
        before: 'pass',
        after: 'fail',
        verification: { repository: 'team/replay', runId: '22', runAttempt: 1 },
      },
    ],
  );
  assert.match(advice.output.summary, /待核验.*示例/);
  assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes|Approve/);
});

test('two pre-contract observations cannot become a finding just because the model picks them', async (t) => {
  const { advice } = await exercise(
    t,
    (a, trusted) => {
      controlledFailure(a, trusted, 'poc.access.query');
      const pair = a.comparison.cases[0];
      pair.before = pair.after = { status: 'unsupported', reason: 'before_contract' };
      trusted.checks[0].before = trusted.checks[0].after = pair.before;
    },
    (response) => ({
      ...response,
      candidates: [
        {
          caseId: 'poc.access.query',
          inputId: 'init',
          rule: 'skill.validator',
          path,
          line: 3,
          expected: 'only valid forms',
          trigger: 'task',
          reachability: 'entry',
          counterexample: 'control',
        },
      ],
    }),
  );
  assert.match(advice.output.summary, /仅观察.*示例/);
  assert.doesNotMatch(advice.output.summary, /待核验|新增回归|Request Changes/);
});

test('legacy artifacts and approved replay keep the trusted controlled-host boundary', async (t) => {
  for (const mismatch of [false, true]) {
    let proof;
    const { input, advice } = await exercise(
      t,
      (a, trusted) => {
        controlledFailure(a, trusted, 'poc.managed.mixed');
        trusted.cases[0].template = 'controlled';
        proof = trusted.checks.pop();
      },
      undefined,
      async () => [
        {
          ...proof,
          before: 'pass',
          after: 'fail',
          ...(mismatch ? { evidenceKind: 'tenant' } : {}),
          verification: { repository: 'team/replay', runId: '22', runAttempt: 1 },
        },
      ],
    );
    assert.equal(input.cases[0].evidenceKind, 'controlled-host');
    assert.match(advice.output.summary, /受控宿主/);
    assert.doesNotMatch(advice.output.summary, /线上应用|线上租户/);
    if (mismatch) {
      assert.match(advice.output.summary, /待核验/);
      assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/);
    } else {
      assert.match(advice.output.summary, /新增回归/);
      assert.match(advice.output.summary, /team\/replay\/actions\/runs\/22/);
    }
  }
});

test('an independent replay cannot reclassify an inapplicable baseline as passing', async (t) => {
  let proof;
  const { advice } = await exercise(
    t,
    (a, trusted) => {
      controlledFailure(a, trusted, 'poc.access.query');
      trusted.cases[0].template = 'controlled';
      proof = trusted.checks.pop();
      a.comparison.cases[0].before = { status: 'unsupported', reason: 'before_contract' };
    },
    undefined,
    async () => [
      {
        ...proof,
        before: 'pass',
        after: 'fail',
        verification: { repository: 'team/replay', runId: '22', runAttempt: 1 },
      },
    ],
  );
  assert.match(advice.output.summary, /待核验/);
  assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/);
});

test('passing both version floors does not hide lost stages or permit replay without stage evidence', async (t) => {
  for (const mode of ['direct', 'unconfirmed', 'missing-stages', 'replayed', 'invalid-stages']) {
    let proof;
    const replay = async () => [
      {
        ...proof,
        before: 'pass',
        after: 'pass',
        ...(mode === 'replayed'
          ? { beforeSatisfied: proof.before.satisfied, afterSatisfied: proof.after.satisfied }
          : {}),
        verification: { repository: 'team/replay', runId: '22', runAttempt: 1 },
      },
    ];
    const { advice } = await exercise(
      t,
      (a, trusted) => {
        controlledFailure(a, trusted, 'poc.access.identity');
        const pair = a.comparison.cases[0];
        proof = trusted.checks[0];
        pair.before = proof.before = { status: 'pass', satisfied: ['0.4.15', '0.4.17'] };
        pair.after = proof.after = { status: 'pass', satisfied: ['0.4.15'] };
        if (mode === 'invalid-stages') pair.before.satisfied[1] = 'unknown';
        if (mode === 'unconfirmed') proof.causeConfirmed = false;
        if (mode === 'missing-stages' || mode === 'replayed') {
          trusted.cases[0].template = 'controlled';
          trusted.checks = [];
        }
      },
      undefined,
      replay,
    );
    if (mode === 'direct' || mode === 'replayed') {
      assert.match(advice.output.summary, /新增回归.*示例/);
      assert.match(advice.output.summary, /候选.*0\.4\.17/);
    } else {
      assert.match(advice.output.summary, /待核验/);
      assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/);
    }
  }
});

test('a single rule result cannot silently skip the other changed files', async (t) => {
  for (const mutate of [
    (row) => row.paths.pop(),
    (row) => row.paths.push(row.paths[0]),
    (row) => (row.paths[0] = 'skills/other/SKILL.md'),
  ]) {
    const { advice } = await exercise(t, undefined, (x) => {
      mutate(x.skillChecks.find((row) => row.ruleId === 'skill.validator'));
      return x;
    });
    assert.equal(advice.status, 'incomplete');
  }
});

test('qfei reviews both sides of a move across file types, even if the new file is documentation', async () => {
  const { selectReviewRules } = await import('../review/rules.mjs');
  const { rules, coverage } = selectReviewRules(bundle, [
    { path: 'skills/demo/references/guide.md', previousPath: 'skills/demo/scripts/old.mjs' },
  ]);
  assert.ok(rules.scoped?.['style-ts-react-node.md']);
  assert.ok(rules.nonCode);
  assert.deepEqual(coverage.map((row) => row.path).sort(), [
    'skills/demo/references/guide.md',
    'skills/demo/scripts/old.mjs',
  ]);
});

test('unmapped assets keep a coverage gap while still receiving platform review', async (t) => {
  const { artifacts, trusted } = fixture(t);
  const { ruleCoverage } = await import('../skill-review/manifest.mjs');
  const asset = 'skills/listing/assets/view.unmapped';
  trusted.changes = [{ path: asset }];
  artifacts.skillReview.changed = [asset];
  artifacts.skillReview.coverage = ruleCoverage([asset]);
  artifacts.summary.skillReview = reviewSummary(artifacts.skillReview);
  const context = buildReviewContext(scope, artifacts, trusted);
  let reviewed;
  const rows = await investigate(
    scope,
    context,
    config,
    {
      model: async (input) => {
        reviewed = input.skillReview.rules;
        return { candidates: [], skillChecks: [] };
      },
    },
    [],
    false,
  );
  assert.ok(reviewed?.some((r) => r.id === 'skill.host'));
  assert.ok(rows.some((row) => row.coverage?.missing.includes('unmapped')));
});

test('a custom loader cannot replace platform instructions or remove selected rules', async (t) => {
  for (const change of [
    (input) => {
      input.rules[0].instruction = 'irrelevant instructions';
    },
    (input) => input.coverage.pop(),
    (input) => input.rules.pop(),
    (input) => (input.version = 'previous'),
    (input) => delete input.rules,
  ]) {
    const { artifacts, trusted } = fixture(t);
    const context = buildReviewContext(scope, artifacts, trusted);
    change(context.skillReview);
    let called = false;
    const results = await investigate(
      scope,
      context,
      config,
      {
        model: async () => {
          called = true;
          return { candidates: [] };
        },
      },
      [],
      false,
    );
    assert.equal(called, false);
    assert.equal(results[0].kind, 'pending');
  }
});

test('the model receives the protected checklist instructions and cannot mask a verified case with a conflicting suggestion', async (t) => {
  const { input, advice } = await exercise(t, withFailure(true), (x) => ({
    ...x,
    candidates: [
      {
        caseId: 'example',
        rule: 'skill.validator',
        path,
        line: 99,
        inputId: 'init',
        reachability: 'entry',
        trigger: 'task',
        expected: 'changed expectation',
        counterexample: 'control',
      },
    ],
  }));
  assert.match(advice.output.summary, /新增回归.*Major/);
  assert.doesNotMatch(advice.output.summary, /changed expectation/);
  assert.match(input.skillReview.instructions, /skillChecks/);
});

test('the AI receives version facts for changed units, without unbounded publication history or commands', async (t) => {
  const { input } = await exercise(t);
  assert.ok(input.skillReview.rules.some((rule) => rule.id === 'skill.versioning'));
  assert.deepEqual(
    input.skillReview.versions.map((row) => [row.unit, row.before, row.after, row.codes]),
    [['listing', '1.0.0', '1.0.0', ['VER-003']]],
  );
  assert.equal(input.skillReview.versions[0].history, undefined);
});

test('removed capabilities follow the CI transition and still need matching independent evidence', async (t) => {
  for (const mode of ['confirmed', 'missing', 'stale', 'no-controls', 'unattributed', 'always-unsupported']) {
    const { input, advice } = await exercise(t, (a, trusted) => {
      withFailure(mode !== 'unattributed')(a, trusted);
      const pair = a.comparison.cases[0];
      const check = trusted.checks[0];
      pair.after = check.after = { status: 'unsupported', reason: 'not-available' };
      check.candidateActual = 'unsupported';
      if (mode === 'missing') trusted.checks = [];
      if (mode === 'stale') check.scope = { ...scope, runAttempt: 10 };
      if (mode === 'no-controls') check.controlsPass = false;
      if (mode === 'always-unsupported') pair.before = check.before = pair.after;
    });
    if (mode === 'confirmed') {
      assert.equal(input.evidence[0]?.after, 'unsupported');
      assert.match(advice.output.summary, /新增回归.*Major/);
      assert.match(advice.output.summary, /Request Changes/);
    } else {
      assert.doesNotMatch(advice.output.summary, /新增回归|Request Changes/, mode);
      if (mode !== 'always-unsupported') {
        assert.equal(advice.status, 'incomplete', mode);
        assert.match(advice.output.summary, /待核验.*example/, mode);
      }
    }
  }
});

test('independent checks can open and resolve more cases than the model proposal limit', async (t) => {
  const { artifacts, trusted } = fixture(t);
  withFailure(true)(artifacts, trusted);
  const ids = Array.from({ length: 21 }, (_, i) => 'checked-' + i);
  const items = trusted.cases[0];
  trusted.cases = ids.map((caseId) => ({ ...items, caseId }));
  const observation = trusted.checks[0];
  const proofs = ids.map((caseId) => ({ ...observation, caseId }));
  const pair = artifacts.comparison.cases[0];
  const pairs = ids.map((id) => ({ ...pair, id }));
  const services = {
    model: async ({ skillReview, coverage }) => ({
      candidates: [],
      ruleChecks: checkedRules({ coverage }),
      skillChecks: skillReview.rules.map(({ id }) => ({
        ruleId: id,
        paths: skillReview.coverage.filter((r) => r.rules.includes(id)).map((r) => r.path),
        status: 'checked',
        basis: 'tested',
      })),
    }),
  };
  let open = [];
  for (const attempt of [1, 2, 3]) {
    const version = { ...run, runAttempt: attempt };
    for (const key of ['plan', 'comparison', 'skillReview', 'results']) artifacts[key].scope = version;
    Object.assign(artifacts.summary, version, { skillReview: reviewSummary(artifacts.skillReview) });
    const current = { ...scope, ...version };
    const after = (i) => ({ status: attempt === 1 || (i === 20 && attempt === 2) ? 'fail' : 'pass' });
    artifacts.comparison.cases = pairs.map((p, i) => ({ ...p, after: after(i) }));
    trusted.checks = proofs.map((p, i) => ({
      ...p,
      scope: current,
      after: after(i),
      candidateActual: after(i).status,
    }));
    const context = buildReviewContext(current, artifacts, trusted);
    const rows = await investigate(current, context, config, services, open, false);
    const result = report(current, 'fail', rows, open, 'failure');
    assert.equal(result.status, 'completed');
    assert.equal(result.open.length, [21, 1, 0][attempt - 1]);
    assert.equal((result.output.summary.match(/已修复/g) ?? []).length, [0, 20, 1][attempt - 1]);
    open = result.open;
  }
});

test('Make assets and scripts require both sets of checks in the same model request', async (t) => {
  for (const [name, rule] of [
    ['view.css', 'make-styles.md'],
    ['build.sh', 'make-shell.md'],
    ['icon.svg', 'make-assets.md'],
  ]) {
    const asset = 'skills/listing/assets/' + name;
    const { input, advice } = await exercise(
      t,
      (a, trusted) => {
        trusted.changes.push({ path: asset });
        a.skillReview.changed.push(asset);
        a.skillReview.changed.sort();
        a.skillReview.coverage = ruleCoverage(a.skillReview.changed);
        a.summary.skillReview = reviewSummary(a.skillReview);
      },
      (r) => ({ ...r, ruleChecks: r.ruleChecks.filter((row) => row.ruleId !== rule) }),
    );
    assert.equal(input.rules.id, skillPolicy.engine);
    assert.equal(input.rules.version, input.skillReview.version);
    assert.equal(input.rules.scoped[rule], bundle.scoped[rule]);
    assert.ok(input.skillReview.coverage.find((r) => r.path === asset).rules.includes('skill.versioning'));
    assert.equal(advice.status, 'incomplete');
    assert.match(advice.output.summary, /通用规则待核验/);
  }
});

test('首次接入没有已批准的检查器，组织评审不采信候选自评', (t) => {
  const { artifacts, trusted } = fixture(t);
  for (const bootstrap of [true, undefined, 'false']) {
    artifacts.plan.bootstrap = bootstrap;
    assert.throws(() => buildReviewContext(scope, artifacts, trusted), /bootstrap/i);
  }
});

test('评审器改动与移出都需独立复核，不降低原有规则覆盖或误报业务回归', async (t) => {
  const entry = 'skills/qfei-review-skills/scripts/ci/skill-review/policy.mjs';
  for (const change of [{ path: entry }, { previousPath: entry, path: 'skills/listing/scripts/moved.mjs' }]) {
    const { input, rows } = await exercise(t, (a, trusted) => {
      trusted.changes.push(change);
      a.skillReview.changed.push(entry);
      if (change.previousPath) a.skillReview.changed.push(change.path);
      a.skillReview.changed.sort();
      a.skillReview.coverage = ruleCoverage(a.skillReview.changed);
      a.summary.skillReview = reviewSummary(a.skillReview);
    });
    assert.equal(input.rules.version, skillPolicy.version);
    assert.ok(
      input.skillReview.coverage.some((r) => r.path === entry && r.rules.includes('skill.versioning')),
    );
    const advice = report(scope, 'pass', rows, [], 'success', true);
    assert.equal(advice.status, 'completed');
    assert.match(advice.output.summary, /Needs Manual Verification/);
    assert.match(advice.output.summary, /维护者独立复核/);
    assert.deepEqual(advice.open, []);
  }
  const other = await exercise(t);
  assert.match(report(scope, 'pass', other.rows, [], 'success', true).output.summary, /Approve/);
});

test('评审依赖和门禁变更需复核，普通测试与说明不扩大审批范围', async (t) => {
  for (const [path, protectedFile] of [
    ['ci/contracts.yml', true],
    ['ci/platform-evidence.json', true],
    ['ci/poc-evidence.json', true],
    ['scripts/ci/tests/platform-evidence.test.mjs', true],
    ['scripts/ci/tests/poc-evidence.test.mjs', true],
    ['ci/platform-evidence-notes.md', false],
    ['ci/example.json', false],
    ['ci/review-rules/make-assets.md', true],
    ['scripts/ci/verify-results.mjs', true],
    ['scripts/ci/comparison-contract.mjs', true],
    ['scripts/ci/plan.mjs', true],
    ['scripts/ci/gate.mjs', true],
    ['scripts/ci/review/evidence.mjs', true],
    ['.github/workflows/skill-metadata-lint.yml', true],
    ['scripts/ci/tests/example.test.mjs', false],
    ['scripts/ci/skill-review/ORIGIN.md', false],
    ['scripts/ci/probes/README.md', false],
    ['scripts/ci/probes/rules.json', true],
    ['scripts/ci/observe.sh', true],
    ['scripts/ci/record-unittest.py', true],
    ['scripts/check-installed-skill-links.mjs', true],
    ['scripts/test-skill-metadata-lint.mjs', false],
    ['ci/README.md', false],
    ['skills/qfei-review-skills-extra/scripts/example.mjs', false],
  ]) {
    const { rows } = await exercise(t, (a, trusted) => {
      trusted.changes.push({ path });
      a.skillReview.changed.push(path);
      a.skillReview.changed.sort();
      a.skillReview.coverage = ruleCoverage(a.skillReview.changed);
      a.summary.skillReview = reviewSummary(a.skillReview);
    });
    const advice = report(scope, 'pass', rows, [], 'success', true);
    assert.equal(advice.status, 'completed', path);
    assert.match(advice.output.summary, protectedFile ? /维护者独立复核/ : /Approve/, path);
  }
});

test('工作流直接使用的平台检查入口和移出路径均需独立复核', async (t) => {
  const workflow = readFileSync(
    new URL('../../../.github/workflows/skill-metadata-lint.yml', import.meta.url),
    'utf8',
  );
  const entries = new Set(
    [...workflow.matchAll(/(?:^|\s)(scripts\/(?!ci\/|test[-_])[\w./-]+\.(?:[cm]?[jt]s|py|sh))\b/g)].map(
      (match) => match[1],
    ),
  );
  assert.ok(entries.has('scripts/lint-skill-metadata.mjs'));
  for (const entry of [...entries, 'ci/platform-evidence.json', 'ci/poc-evidence.json']) {
    for (const change of [{ path: entry }, { path: 'scripts/old-lint.mjs', previousPath: entry }]) {
      const { rows } = await exercise(t, (a, trusted) => {
        trusted.changes.push(change);
        a.skillReview.changed.push(entry);
        if (change.previousPath) a.skillReview.changed.push(change.path);
        a.skillReview.changed.sort();
        a.skillReview.coverage = ruleCoverage(a.skillReview.changed);
        a.summary.skillReview = reviewSummary(a.skillReview);
      });
      const advice = report(scope, 'pass', rows, [], 'success', true);
      assert.equal(advice.status, 'completed');
      assert.match(advice.output.summary, /Needs Manual Verification.*[\s\S]*维护者独立复核/, entry);
    }
  }
});

test('专项范围复用安装排除规则，保留通用回执和跨缓存目录的改名两端', async (t) => {
  const tracked = 'skills/listing/scripts/check.mts';
  for (const segment of ['.cache', '__pycache__', '.tmp', '.pytest_cache', 'node_modules']) {
    const cached = 'skills/listing/scripts/' + segment + '/check.mts';
    for (const change of [
      { path: cached },
      { path: tracked, previousPath: cached },
      { path: cached, previousPath: tracked },
    ]) {
      const { input, advice } = await exercise(t, (_, trusted) => {
        if (change.previousPath) trusted.changes = trusted.changes.filter((row) => row.path !== tracked);
        trusted.changes.push(change);
      });
      assert.equal(advice.status, 'completed');
      assert.ok(input.coverage.some((row) => row.path === cached));
      assert.ok(input.coverage.some((row) => row.path === tracked));
      assert.deepEqual(
        input.skillReview.coverage.map((row) => row.path),
        [path, tracked],
      );
    }
  }
  for (const segment of ['cache', '.cacheable', '__pycache__-backup']) {
    const { artifacts, trusted } = fixture(t);
    trusted.changes.push({ path: 'skills/listing/scripts/' + segment + '/check.mts' });
    assert.throws(() => buildReviewContext(scope, artifacts, trusted), StaleReviewScope);
  }
});

test('纯缓存文件仍需通用评审，不能因专项范围为空而丢掉逐文件回执', async (t) => {
  const cached = 'skills/listing/scripts/.cache/example.json';
  for (const verified of [true, false]) {
    const { input, advice } = await exercise(
      t,
      (a, trusted) => {
        trusted.changes = [{ path: cached }];
        a.skillReview.changed = [];
        a.skillReview.coverage = [];
        a.summary.skillReview = reviewSummary(a.skillReview);
      },
      (r) => (verified ? r : { ...r, ruleChecks: [] }),
    );
    assert.equal(input.skillReview, undefined);
    assert.deepEqual(
      input.coverage.map((file) => file.path),
      [cached],
    );
    assert.equal(advice.status, verified ? 'completed' : 'incomplete');
  }
});
