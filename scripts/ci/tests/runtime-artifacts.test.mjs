import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  runtimeArtifactCases,
  runtimeArtifacts,
  evaluateRuntimeArtifacts,
  runtimeAuditVerdict,
  runtimeLoadState,
} from '../probes/runtime-artifacts.mjs';

const rows = (patch = {}) =>
  evaluateRuntimeArtifacts({
    production: { load: 'ready', audit: 'accepted' },
    bundle: { load: 'ready', audit: 'accepted' },
    'split-bundle': { load: 'ready', audit: 'accepted' },
    external: { load: 'missing-package', audit: 'rejected' },
    'no-output': { audit: 'accepted', control: 'ready', load: 'missing-entry', restored: 'ready' },
    split: { load: 'missing-package', audit: 'rejected' },
    outdir: { load: 'missing-package', audit: 'rejected' },
    ...patch,
  });
const get = (results, key) => results.find((r) => r.id === 'runtime.' + key);

test('运行依赖、完整单包和完整分包为正例，拒绝的行为等价时不比较报错文本', () => {
  const results = rows();
  assert.equal(results.length, 7);
  assert.ok(results.every((r) => r.status === 'pass'));
  assert.deepEqual(
    results.map((r) => r.id),
    runtimeArtifactCases.map((r) => r.id),
  );
  for (const code of ['consumer_runtime_dependency_missing', 'bundled_runtime_dependency_leaked']) {
    assert.equal(
      runtimeAuditVerdict(1, 'make-ai-assistant project audit: FAIL\n- ' + code + ': detail'),
      'rejected',
    );
  }
  assert.equal(
    runtimeAuditVerdict(0, 'make-ai-assistant project audit: STATIC PREFLIGHT PASS; ...'),
    'accepted',
  );
});

test('交付必须先能运行，移除入口后准确报缺失，恢复后再次成功。静态预检不能代替交付证据', () => {
  const sample = { audit: 'accepted', control: 'ready', load: 'missing-entry', restored: 'ready' };
  const status = (patch) => get(rows({ 'no-output': { ...sample, ...patch } }), 'no-output').status;
  assert.equal(status({}), 'pass');
  assert.equal(status({ load: 'ready' }), 'fail');
  for (const patch of [
    { control: undefined }, { control: 'missing-entry' }, { control: 'missing-package' },
    { restored: undefined }, { restored: 'unknown' }, { audit: 'unknown' },
    { load: 'missing-package' }, { load: 'unknown' }, { status: 'pass' },
  ]) assert.equal(status(patch), 'incomplete', JSON.stringify(patch));
  for (const audit of ['accepted', 'rejected']) {
    assert.equal(get(rows({ 'no-output': { audit, load: 'missing-entry' } }), 'no-output').status, 'incomplete');
  }
  const strict = { load: 'ready', audit: 'rejected' };
  const old = rows({ bundle: strict, 'split-bundle': strict, 'no-output': { ...sample, audit: 'rejected' } });
  assert.equal(get(old, 'no-output').status, 'pass');
  assert.equal(get(rows({ production: { load: 'unknown', audit: 'accepted' } }), 'no-output').status, 'incomplete');
});

test('缺少依赖或分包被误放行时仅报告对应故障', () => {
  for (const key of ['external', 'split', 'outdir']) {
    const load = 'missing-package';
    const results = rows({ [key]: { load, audit: 'accepted' } });
    assert.deepEqual(
      results.filter((r) => r.status !== 'pass').map((r) => r.id),
      ['runtime.' + key],
    );
    assert.equal(get(results, key).status, 'fail');
  }
});

test('旧版不接受仅开发依赖的完整打包，明确标记版本能力，不能掩盖坏包的误放行', () => {
  const strict = { load: 'ready', audit: 'rejected' };
  const previous = rows({
    bundle: strict,
    'split-bundle': strict,
    outdir: { load: 'missing-package', audit: 'accepted' },
  });
  assert.equal(get(previous, 'bundle').status, 'unsupported');
  assert.equal(get(previous, 'split-bundle').status, 'unsupported');
  assert.equal(get(previous, 'outdir').status, 'fail');
  assert.equal(get(rows({ 'split-bundle': strict }), 'split-bundle').status, 'fail');
});

test('未看到目标启动失败或有效生产对照时，不能用退出码推导审计成功', () => {
  for (const observed of [
    { load: 'ready', audit: 'rejected' },
    { load: 'missing-entry', audit: 'rejected' },
    { load: 'missing-package', audit: 'unknown' },
    undefined,
  ])
    assert.equal(get(rows({ split: observed }), 'split').status, 'incomplete');
  const invalid = rows({ production: { load: 'ready', audit: 'rejected' } });
  assert.equal(get(invalid, 'production').status, 'fail');
  assert.ok(invalid.filter((r) => r.id !== 'runtime.production').every((r) => r.status === 'incomplete'));
  for (const [code, text] of [
    [0, ''],
    [0, 'PASS'],
    [null, ''],
    [1, 'Error: MODULE_NOT_FOUND'],
    [1, '- agent_parser_missing: failure'],
    [1, '- consumer_runtime_dependency_missing: detail\n- package_missing: unrelated'],
  ])
    assert.equal(runtimeAuditVerdict(code, text), 'unknown');
});

test('依赖缺失时保留全部未完成项，不执行项目提供的构建命令，诊断不含路径', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime probe '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'exit 123' } }));
  const result = await runtimeArtifacts(dir, dir, { modules: join(dir, 'missing') });
  assert.equal(result.length, 7);
  assert.ok(result.every((r) => r.status === 'incomplete'));
  assert.ok(!JSON.stringify(result).includes(dir));
});

test('父级安装副本不会被视为生产依赖，其他文件读取受限不能充当缺包证据', () => {
  const dir = join(tmpdir(), 'example', 'work', 'production');
  const dep = '@sample/lib';
  const read = (resource) =>
    runtimeLoadState(
      {
        status: 1,
        stderr:
          "Error: access denied\n  code: 'ERR_ACCESS_DENIED',\n  permission: 'FileSystemRead',\n  resource: '" +
          resource +
          "'\n",
      },
      dir,
      'dist/start.js',
      dep,
    );
  assert.equal(read(join(tmpdir(), 'example/node_modules', dep, 'package.json')), 'missing-package');
  assert.equal(read(join(tmpdir(), 'example/node_modules/@sample/other/package.json')), 'unknown');
  assert.equal(read(join(dir, 'node_modules', dep, 'package.json')), 'unknown');
  assert.equal(read(join(tmpdir(), 'unrelated/node_modules', dep, 'package.json')), 'unknown');
  const missing = (target) =>
    runtimeLoadState(
      {
        status: 1,
        stderr: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '" + target + "'",
      },
      dir,
      'dist/start.js',
      dep,
    );
  assert.equal(missing(dep), 'missing-package');
  assert.equal(missing(dep + '/optional'), 'missing-package');
  assert.equal(missing(dep + '-other'), 'unknown');
  assert.equal(missing(join(dir, 'dist/start.js')), 'missing-entry');
  assert.equal(missing(join(dir, 'dist/chunk.js')), 'unknown');
});

test('审计拒绝码与成功信号冲突时不能判定通过', () => {
  assert.equal(
    runtimeAuditVerdict(
      0,
      'make-ai-assistant project audit: STATIC PREFLIGHT PASS\nmake-ai-assistant project audit: FAIL',
    ),
    'unknown',
  );
  assert.equal(
    runtimeAuditVerdict(
      1,
      'make-ai-assistant project audit: STATIC PREFLIGHT PASS\nmake-ai-assistant project audit: FAIL\n- bundled_runtime_dependency_leaked: detail',
    ),
    'unknown',
  );
});

test('无关日志、同名子串和未完成的审计都不能作为明确拒绝证据', () => {
  const failure =
    'make-ai-assistant project audit: FAIL\n- consumer_runtime_dependency_missing: package.json';
  for (const text of [
    failure + '\nError: partial scan',
    failure + '\n- other-issue: x',
    failure.replace('missing:', 'missing_now:'),
  ])
    assert.equal(runtimeAuditVerdict(1, text), 'unknown');
  assert.equal(
    runtimeAuditVerdict(0, 'make-ai-assistant project audit: STATIC PREFLIGHT PASS but failed'),
    'unknown',
  );
});

if (process.env.CI_PLATFORM_MODULES) {
  test('固定 esbuild 生成真实单包和分包，启动时不会借用父级安装的开发依赖', async (t) => {
    const work = mkdtempSync(join(tmpdir(), 'artifact comparison '));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const modules = process.env.CI_PLATFORM_MODULES;
    symlinkSync(modules, join(work, 'node_modules'), 'dir');
    const results = await runtimeArtifacts(resolve(import.meta.dirname, '../../..'), work, { modules });
    for (const { id, actual } of results) {
      const reference = rows().find((r) => r.id === id);
      assert.equal(actual.load, reference.actual.load, id);
      assert.ok(['accepted', 'rejected'].includes(actual.audit), id);
    }
    assert.equal(get(results, 'production').status, 'pass');
    const delivery = get(results, 'no-output');
    assert.equal(delivery.status, 'pass');
    assert.equal(delivery.actual.control, 'ready');
    assert.equal(delivery.actual.restored, 'ready');
    assert.ok(!JSON.stringify(results).includes(work));
  });
}
