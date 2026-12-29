import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createPlan, discover, loadPolicy } from '../plan.mjs';
import { verifyResults } from '../verify-results.mjs';

const original = 'skills/reader/scripts/test-guide.mjs';
const extra = 'skills/new-skill/scripts/test-example.mjs';
const helper = 'skills/new-skill/scripts/verify-package.mjs';
const schema = {
  version: 1,
  owners: { contracts: '维护者' },
  distribution: {
    requiredUnits: ['reader', 'provider'],
    requiredAssets: ['skills/provider/assets/tool.mjs'],
    dependencies: { reader: ['provider'] },
  },
  comparison: { confirmedReadOnlyVariants: ['permission.readonly.state.direct'] },
  conditional: [{ file: original, condition: 'OPTIONAL' }],
  waivers: [],
  matrices: {
    docs: { files: [original], cases: { [original]: ['first'] }, packages: { typescript: '5.9.3' } },
  },
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'policy comparison '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = join(dir, 'base');
  const candidate = join(dir, 'candidate');
  const write = (root, file, contents = '') => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), contents);
  };
  const save = (root, value) => write(root, 'ci/contracts.yml', JSON.stringify(value));
  for (const root of [base, candidate]) {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    write(root, original);
  }
  const build = () => {
    const { policy, bootstrap } = loadPolicy(base, candidate);
    const plan = createPlan({
      baseline: discover(base, policy),
      candidate: discover(candidate, policy),
      scope: {},
      policy,
      today: '2026-12-28',
    });
    return { policy, bootstrap, plan };
  };
  return { base, candidate, write, save, build };
}

test('同一 PR 新增入口、矩阵、用例和包校验可参与本轮，其他配置沿用目标分支', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  save(base, schema);
  const proposed = structuredClone(schema);
  proposed.matrices.docs.files.push(extra);
  proposed.matrices.docs.cases[original].push('second');
  proposed.matrices.docs.packages.react = '19.3.0';
  proposed.matrices.released = { files: [helper], cases: { [helper]: ['compile'] } };
  proposed.owners = { contracts: '新维护者' };
  proposed.distribution.requiredUnits.push('new-skill');
  proposed.comparison.confirmedReadOnlyVariants.push('permission.readonly.state.alias');
  proposed.conditional = [];
  save(candidate, proposed);
  write(candidate, extra);
  write(candidate, 'skills/new-skill/SKILL.md', '---\nname: new-skill\n---\n');
  write(candidate, helper);
  const { policy, bootstrap, plan } = build();
  assert.equal(bootstrap, false);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.tasks.map((item) => item.file).sort(), [original, extra, helper].sort());
  const first = plan.tasks.find((item) => item.file === original);
  assert.deepEqual(first.tests, ['first', 'second']);
  assert.deepEqual(first.packages, { typescript: '5.9.3', react: '19.3.0' });
  for (const key of ['owners', 'distribution', 'comparison', 'conditional', 'waivers']) {
    assert.deepEqual(policy[key], schema[key]);
  }
  const events = plan.tasks.flatMap(({ suite, file, packages, tests }) =>
    [undefined, ...tests].map((name) => ({ suite, file, packages, test: name, status: 'pass' })),
  );
  assert.equal(verifyResults(plan, { scope: {}, events }).status, 'pass');
  assert.equal(
    verifyResults(plan, { scope: {}, events: events.filter((e) => e.test !== 'second') }).status,
    'incomplete',
  );
});

test('给自动发现的根脚本增加具名用例，只生成一个 contracts 入口', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  save(base, schema);
  const file = 'scripts/test-ordinary.mjs';
  const proposed = structuredClone(schema);
  proposed.matrices.contracts = { files: [file], cases: { [file]: ['required'] } };
  write(candidate, file);
  save(candidate, proposed);
  const { plan } = build();
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(
    plan.tasks.filter((item) => item.file === file).map((item) => item.tests),
    [['required']],
  );
});

test('原有入口、具名用例、包版本、分发项与确认的对照用例不可静默减少', (t) => {
  const { base, candidate, save, build } = fixture(t);
  const baseline = structuredClone(schema);
  baseline.matrices.old = { files: [original] };
  save(base, baseline);
  for (const drop of [
    (p) => delete p.matrices.old,
    (p) => {
      p.matrices.docs.files = [];
      p.matrices.docs.cases = {};
    },
    (p) => delete p.matrices.docs.cases,
    (p) => delete p.matrices.docs.packages,
    (p) => {
      p.matrices.docs.packages.typescript = '4.8.4';
    },
    (p) => p.distribution.requiredUnits.pop(),
    (p) => delete p.distribution.requiredAssets,
    (p) => delete p.distribution.dependencies.reader,
    (p) => delete p.comparison,
  ]) {
    const proposed = structuredClone(baseline);
    drop(proposed);
    save(candidate, proposed);
    const { plan, policy } = build();
    assert.ok(plan.problems.length, String(drop));
    assert.deepEqual(policy.distribution, baseline.distribution);
    assert.equal(plan.tasks.length, 2);
    const task = plan.tasks.find((task) => task.suite === 'docs');
    assert.deepEqual(task.tests, ['first']);
    assert.deepEqual(task.packages, { typescript: '5.9.3' });
  }
});

test('候选清单自增或延期的豁免不能覆盖基线，过期照常报错', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  const waiver = { file: extra, owner: '维护者', reason: '需设备', until: '2026-12-27' };
  save(base, { ...schema, waivers: [waiver] });
  for (const root of [base, candidate]) write(root, extra);
  const newScript = 'skills/new-skill/scripts/test-remote.mjs';
  write(candidate, newScript);
  save(candidate, {
    ...schema,
    waivers: [extra, newScript].map((file) => ({ ...waiver, file, until: '2027-01-12' })),
  });
  const { plan } = build();
  assert.deepEqual(plan.waivers, [waiver]);
  assert.ok(plan.problems.includes('invalid waiver: ' + extra));
  assert.ok(plan.problems.includes('unregistered test: ' + newScript));
});

test('首次引入可使用候选清单，已有基线时缺失或损坏清单保留原任务并明确报错', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  assert.throws(build);
  save(candidate, schema);
  assert.equal(build().bootstrap, true);
  save(base, schema);
  rmSync(join(candidate, 'ci/contracts.yml'));
  for (const contents of [undefined, 'invalid', '{"version":1}']) {
    if (contents) write(candidate, 'ci/contracts.yml', contents);
    const { plan, bootstrap } = build();
    assert.equal(bootstrap, false);
    assert.ok(plan.problems.some((issue) => issue.includes('ci/contracts.yml')));
    assert.deepEqual(
      plan.tasks.map((task) => task.file),
      [original],
    );
  }
});

test('候选清单不能删除既有发布通道或用非法通道替代，增加通道待批准生效', (t) => {
  const { base, candidate, save, build } = fixture(t);
  const releaseChannels = ['main', 'beta'];
  save(base, { ...schema, releaseChannels });
  for (const proposed of [['main'], [], ['main', 'beta', '..'], null]) {
    save(candidate, { ...schema, releaseChannels: proposed });
    assert.ok(build().plan.problems.length, String(proposed));
  }
  save(candidate, { ...schema, releaseChannels: [...releaseChannels, 'preview'] });
  assert.deepEqual(build().policy.releaseChannels, releaseChannels);
  assert.deepEqual(build().plan.problems, []);
});

test('new test entry points are discovered on both platforms, excluding installation caches', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  for (const root of [base, candidate]) save(root, schema);
  const files = [
    'scripts/test-sdk.py',
    'scripts/tool.test.js',
    'scripts/widgets/cell.test.tsx',
    'skills/new-skill/tests/panel.spec.jsx',
    'skills/new-skill/scripts/test-sdk.py',
    'skills/new-skill/scripts/test_domain.py',
    'skills/new-skill/scripts/test-client.js',
    'skills/new-skill/tests/model_test.py',
    'skills/new-skill/tests/client.spec.cjs',
    'skills/new-skill/assets/widget.test.mjs',
  ];
  for (const file of files) write(candidate, file);
  for (const name of ['.tmp', '.cache', 'node_modules', '__pycache__'])
    write(candidate, 'skills/new-skill/' + name + '/test-ignored.mjs');
  write(candidate, 'skills/new-skill/scripts/contest.js');
  write(candidate, 'scripts/widgets/test-should-not-run.tsx.snap');
  write(candidate, 'skills/new-skill/assets/list.jsx');
  write(candidate, 'scripts/test-added.mjs');
  const { plan } = build();
  assert.deepEqual(plan.problems.sort(), files.map((file) => 'unregistered test: ' + file).sort());
  assert.ok(plan.tasks.some(({ file }) => file === 'scripts/test-added.mjs'));
});

test('retiring an approved waiver only works with a registered, executed test', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  for (const root of [base, candidate]) write(root, extra);
  for (const until of ['2026-12-27', '2027-01-01']) {
    const waiver = { owner: 'SDK', reason: '设备尚未部署', file: extra, until };
    save(base, { ...schema, waivers: [waiver] });
    save(candidate, schema);
    assert.ok(build().plan.problems.includes('unregistered test: ' + extra));
    const proposal = structuredClone(schema);
    proposal.matrices.docs.files.push(extra);
    save(candidate, proposal);
    const { plan } = build();
    assert.deepEqual(plan.waivers, []);
    assert.deepEqual(plan.problems, []);
    const events = plan.tasks.flatMap(({ suite, file, packages, tests }) =>
      [undefined, ...tests].map((test) => ({ suite, file, packages, test, status: 'pass' })),
    );
    assert.equal(verifyResults(plan, { scope: {}, events }).status, 'pass');
    assert.equal(
      verifyResults(plan, { scope: {}, events: events.filter((e) => e.file !== extra) }).status,
      'incomplete',
    );
    save(candidate, { ...proposal, waivers: [waiver] });
    assert.ok(build().plan.problems.includes('invalid waiver: ' + extra));
  }
});

test('a candidate cannot move a required case to another parent or silently narrow the original obligation', (t) => {
  const { base, candidate, save, build } = fixture(t);
  const named = (name) => {
    const policy = structuredClone(schema);
    policy.matrices.docs.cases[original] = [name];
    return policy;
  };
  save(base, named('first'));
  save(candidate, named('Invoice::first'));
  assert.ok(build().plan.problems.some((issue) => issue.includes('removed')));
  assert.deepEqual(build().plan.tasks[0].tests, ['first', 'Invoice::first']);
  save(base, named('Invoice::first'));
  for (const replacement of ['first', 'Payments::first', 'Invoice::other']) {
    save(candidate, named(replacement));
    assert.ok(build().plan.problems.length);
  }
});

test('adding nested cases alongside a top-level obligation requires all three bodies', (t) => {
  const { base, candidate, save, build } = fixture(t);
  save(base, schema);
  const proposal = structuredClone(schema);
  proposal.matrices.docs.cases[original] = ['first', 'Invoice::first', 'Payments::first'];
  save(candidate, proposal);
  const { plan } = build();
  assert.deepEqual(plan.problems, []);
  const { suite, file, packages } = plan.tasks[0];
  const entry = { suite, file, packages, status: 'pass' };
  const a = { ...entry, test: 'first', parents: ['Invoice'] };
  const b = { ...entry, test: 'first', parents: ['Payments'] };
  assert.equal(verifyResults(plan, { scope: {}, events: [entry, a, b] }).status, 'incomplete');
  assert.equal(
    verifyResults(plan, { scope: {}, events: [entry, a, b, { ...entry, test: 'first' }] }).status,
    'pass',
  );
  assert.equal(verifyResults(plan, { scope: {}, events: [entry, a] }).status, 'incomplete');
});

test('CI self-tests have a target inventory even though coverage runs them separately', (t) => {
  const { base, candidate, write, save, build } = fixture(t);
  const approved = 'scripts/ci/tests/future-policy.test.mjs';
  const added = 'scripts/ci/tests/replacement.test.mjs';
  for (const dir of [base, candidate]) save(dir, schema);
  write(base, approved);
  write(candidate, added);
  const missing = build().plan;
  assert.ok(missing.problems.includes('removed test: ' + approved));
  assert.equal(verifyResults(missing, { scope: {}, events: [] }).status, 'incomplete');
  write(candidate, approved);
  const restored = build().plan;
  assert.deepEqual(restored.problems, []);
  assert.deepEqual(restored.selfTests, [approved, added]);
  assert.deepEqual(
    restored.tasks.map((task) => task.file),
    [original],
  );

  // Neither dot files nor nested suites are matched by the workflow's shell glob.
  for (const name of ['.hidden.test.mjs', 'nested/child.test.mjs']) {
    const file = 'scripts/ci/tests/' + name;
    write(candidate, file);
    assert.ok(build().plan.problems.includes('unregistered test: ' + file));
  }
});
