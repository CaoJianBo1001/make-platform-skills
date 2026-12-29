import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolve, join } from 'node:path';
import { platformCaseIds, validatePlatform, platformSide } from '../platform.mjs';
import { classify, evidenceKind } from '../comparison-contract.mjs';

const root = resolve(import.meta.dirname, '../../..');
const read = (file) => readFileSync(join(root, file), 'utf8');
test('平台对照独立清单包含有效和错误输入，生产任务不能静默跳过', () => {
  assert.deepEqual(
    [...platformCaseIds].sort(),
    [
      'runtime.production',
      'runtime.bundle',
      'runtime.split-bundle',
      'runtime.external',
      'runtime.no-output',
      'runtime.outdir',
      'runtime.split',
      'release.filtered-test',
      'config.clean',
      'config.unrelated',
      'config.unrelated-label',
      'config.unrelated-timeout',
      'config.direct',
      'config.indexed',
      'config.process-direct',
      'config.process-indexed',
      'config.optional',
      'config.optional-indexed',
      'config.compact',
      'config.compact-indexed',
    ].sort(),
  );
  for (const id of platformCaseIds) assert.ok(evidenceKind(id), id);
  assert.match(read('scripts/ci/run.sh'), /with-platform-tools\.sh/);
  assert.match(read('scripts/ci/run.sh'), /--platform/);
  const dir = 'scripts/ci/tools/';
  const manifest = JSON.parse(read(dir + 'package.json'));
  const lock = JSON.parse(read(dir + 'package-lock.json'));
  for (const [key, version] of Object.entries(manifest.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(lock.packages['node_modules/' + key].version, version);
  }
  for (const [key, pkg] of Object.entries(lock.packages))
    if (key) {
      assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\//);
      assert.ok(pkg.integrity);
    }
});

function observations() {
  return new Map(
    platformCaseIds.map((id) => {
      const audit = ['config.clean', 'config.unrelated', 'config.unrelated-label', 'config.unrelated-timeout'].includes(id)
        ? 'accepted'
        : 'agent_id_external_source';
      const load =
        id === 'runtime.no-output'
          ? 'missing-entry'
          : ['runtime.external', 'runtime.outdir', 'runtime.split'].includes(id)
            ? 'missing-package'
            : 'ready';
      const actual = id.startsWith('runtime.')
        ? id === 'runtime.no-output'
          ? { audit: 'accepted', control: 'ready', load, restored: 'ready' }
          : { load, audit: load === 'ready' ? 'accepted' : 'rejected' }
        : id.startsWith('config.')
          ? { audit }
          : { reason: 'no_workspace_test_example' };
      return [id, platformSide({ id, actual, status: id.startsWith('release.') ? 'unsupported' : 'pass' })];
    }),
  );
}

test('门禁根据原始结果复算，替换结论、缺项和损坏的对照均不可通过', () => {
  const index = observations();
  assert.deepEqual(validatePlatform(index), []);
  for (const id of platformCaseIds) {
    const damaged = new Map(index);
    damaged.set(id, { status: 'pass', actual: {} });
    assert.ok(validatePlatform(damaged).includes(id), id);
    damaged.delete(id);
    assert.ok(validatePlatform(damaged).includes(id), id);
  }
  for (const [source, dependent] of [
    ['config.process-direct', 'config.optional'],
    ['config.process-indexed', 'config.optional-indexed'],
    ['config.direct', 'config.compact'],
    ['config.indexed', 'config.compact-indexed'],
  ]) {
    const changed = observations();
    changed.get(source).actual.audit = 'accepted';
    assert.ok(validatePlatform(changed).includes(dependent));
  }
});

test('汇总独立核对预检和交付两阶段，不能借用单次启动、其他异常或旧观测判通过', () => {
  const id = 'runtime.no-output';
  const index = observations();
  assert.deepEqual(validatePlatform(index), []);
  for (const patch of [
    { control: undefined }, { load: 'missing-package' }, { load: 'ready' },
    { audit: 'unknown' }, { restored: 'missing-entry' }, { declaredPass: true },
  ]) {
    const changed = structuredClone(index);
    Object.assign(changed.get(id).actual, patch);
    assert.ok(validatePlatform(changed).includes(id));
  }
  index.get(id).actual = { audit: 'rejected', load: 'missing-entry' };
  assert.ok(validatePlatform(index).includes(id));
});

test('新失败、同一缺陷延续和失败原因变化必须分开', () => {
  const failure = (unmatched) =>
    platformSide({
      id: 'release.filtered-test',
      status: 'fail',
      actual: { commands: [{ matched: 'executed', unmatched }] },
    });
  const before = failure(0);
  assert.equal(classify({ status: 'unsupported' }, before), 'new-failure');
  assert.equal(classify(before, failure(0)), 'existing');
  assert.equal(classify(before, failure(1)), 'incomplete');
});

test('回放和 Actions 都必须准备依赖并执行同一组比较，自测包含真实工具', () => {
  assert.match(read('scripts/ci/replay.mjs'), /with-platform-tools\.sh/);
  assert.match(read('scripts/ci/replay.mjs'), /platformModules/);
  assert.match(
    read('.github/workflows/skill-metadata-lint.yml'),
    /with-platform-tools\.sh node --test scripts\/ci\/tests/,
  );
});

test('实测结果必须匹配从两版源文件独立提取的命令及类型，删除示例标为未验证', () => {
  const index = observations();
  const cmd = { name: '@demo/api', strict: true };
  const id = 'release.filtered-test';
  const expected = { specs: [cmd], removed: false };
  assert.ok(validatePlatform(index, expected).includes(id));
  const missing = platformSide(
    { id, status: 'unsupported', actual: { reason: 'no_workspace_test_example' } },
    { specs: [], removed: true },
  );
  assert.equal(missing.status, 'incomplete');
  assert.equal(missing.reason, 'workspace_example_removed');
  const observed = {
    id,
    status: 'pass',
    actual: { commands: [{ spec: cmd, matched: 'executed', unmatched: 1 }] },
  };
  index.set(id, platformSide(observed, expected));
  assert.deepEqual(validatePlatform(index, expected), []);
  for (const specs of [
    [],
    [cmd, cmd],
    [{ ...cmd, strict: false }],
    [{ dir: 'apps/api', selector: 'test/a.js' }],
    [null],
  ]) {
    assert.ok(validatePlatform(index, { specs, removed: false }).includes(id));
  }
  index.set(id, platformSide(observed, { specs: [{ dir: 'unit', selector: 'test.cjs' }], removed: false }));
  assert.ok(
    validatePlatform(index, { specs: [{ dir: 'unit', selector: 'test.cjs' }], removed: false }).includes(id),
  );
  index.get('runtime.production').actual.reason = 'unknown';
  assert.ok(validatePlatform(index).includes('runtime.production'));
});

test('既有错误命令与新增错误命令不混淆，额外的正确命令不改变既有失败', () => {
  const bad = { name: '@demo/api', strict: false };
  const miss = { spec: bad, matched: 'executed', unmatched: 0 };
  function report(specs, commands) {
    return platformSide({ id: 'release.filtered-test', status: 'fail', actual: { commands } }, { specs });
  }
  const old = report([bad], [miss]);
  const more = report(
    [bad, { name: '@demo/worker', strict: true }],
    [miss, { spec: { name: '@demo/worker', strict: true }, matched: 'executed', unmatched: 1 }],
  );
  assert.equal(classify(old, more), 'existing');
  assert.equal(
    classify(
      old,
      report([{ ...bad, name: '@demo/worker' }], [{ ...miss, spec: { ...bad, name: '@demo/worker' } }]),
    ),
    'incomplete',
  );
});

test('独立清单不能给错误命令的观测重新贴标签，拒绝同类型互换、漏填和缺项', () => {
  const index = observations();
  const id = 'release.filtered-test';
  const a = { name: 'orders', strict: true };
  const b = { name: 'billing', strict: true, selector: 'cases/payment.test.mjs' };
  const c = { dir: 'apps/orders', selector: 'test/orders.test.mjs' };
  const filter = (spec) => ({ spec, matched: 'executed', unmatched: 1 });
  const direct = {
    spec: c,
    matched: 'executed',
    wrongCase: 'wrong-test',
    empty: 'empty',
    missing: 1,
    misplaced: 1,
  };
  function check(specs, commands) {
    const inventory = { specs, removed: false };
    const side = platformSide({ id, status: 'pass', actual: { commands } }, inventory);
    index.set(id, side);
    return [side.status, validatePlatform(index, inventory)];
  }
  assert.deepEqual(check([a, b, c], [filter(a), filter(b), direct]), ['pass', []]);
  for (const [specs, commands] of [
    [[{ ...a, strict: false }], [filter(a)]],
    [[{ ...a, strict: false }], [filter({ ...a, strict: false })]],
    [
      [a, b],
      [filter(b), filter(a)],
    ],
    [[a], [{ matched: 'executed', unmatched: 1 }]],
    [[b], [filter({ ...b, selector: 'cases/other.test.mjs' })]],
    [[c], [{ ...direct, spec: { ...c, dir: 'another' } }]],
    [[a], [{ ...direct, spec: a }]],
    [[a, b], [filter(a)]],
  ])
    assert.deepEqual(check(specs, commands), ['incomplete', [id]]);
});
