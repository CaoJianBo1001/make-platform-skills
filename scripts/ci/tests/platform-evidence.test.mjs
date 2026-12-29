import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { evidenceBindings } from '../platform-evidence.mjs';
import { platformCaseIds } from '../platform.mjs';
import { evaluateConfigSources } from '../probes/config-source.mjs';
import { evaluateRuntimeArtifacts } from '../probes/runtime-artifacts.mjs';
import { evaluateReleaseCommands } from '../probes/release-command.mjs';
import { permissions } from '../probes/permission.mjs';

const read = (file) => readFileSync(new URL('../../../' + file, import.meta.url));
const evidence = () => JSON.parse(read('ci/platform-evidence.json'));
const hash = (file) => createHash('sha256').update(read(file)).digest('hex');

const approved = JSON.parse(read('ci/contracts.yml')).platformEvidence;
function verify(data) {
  const records = new Set();
  const covered = new Set();
  for (const file of ['runtime-artifacts', 'config-source', 'release-command', 'readonly', 'permission']) {
    assert.equal(
      data.checkers[file],
      hash('scripts/ci/probes/' + file + '.mjs'),
      file + ' 已变化，需复核真实应用记录',
    );
  }
  assert.equal(data.lock, hash('scripts/ci/tools/package-lock.json'));
  for (const group of ['runtime', 'config', 'release', 'readonly']) {
    const inputs = data[group].inputs;
    assert.ok(inputs.length);
    for (const input of inputs) {
      for (const key of ['application', 'scope'])
        assert.ok(typeof input[key] === 'string' && input[key].trim());
      for (const key of ['source', 'record']) assert.match(input[key], /^[a-f0-9]{64}$/);
      assert(!records.has(input.record), group + ' 应使用独立的原始记录');
      records.add(input.record);
    }
  }
  for (const key of ['before', 'after']) {
    const runtime = evaluateRuntimeArtifacts(data.runtime[key]);
    const config = evaluateConfigSources(data.config[key]);
    for (const [group, rows] of [
      ['runtime', runtime],
      ['config', config],
    ]) {
      const failures = rows
        .filter((row) => row.status === 'fail')
        .map((row) => row.id)
        .sort();
      const expected = key === 'after' ? data[group].failures : data[group].beforeFailures ?? [];
      assert.deepEqual(failures, [...expected].sort(), group);
    }
    for (const row of [...runtime, ...config]) {
      assert.ok(['pass', 'fail', 'unsupported'].includes(row.status));
      if (key === 'after') assert.notEqual(row.status, 'unsupported', row.id);
      covered.add(row.id);
    }
  }
  for (const sample of data.release.inputs) {
    assert.ok(
      Number.isSafeInteger(sample.executed) &&
        sample.executed > 0 &&
        sample.strictExecuted === sample.executed,
    );
    for (const [miss, expected] of [
      [sample.unmatched, 'fail'],
      [sample.strictUnmatched, 'pass'],
    ]) {
      const [row] = evaluateReleaseCommands({ commands: [{ matched: sample.matched, unmatched: miss }] });
      assert.equal(row.status, expected);
      covered.add(row.id);
    }
  }
  // A successful filter observation cannot stand for a direct workspace test.
  const direct = data.release.direct.commands;
  assert.equal(direct.length, 1);
  assert.deepEqual(Object.keys(direct[0]).sort(), ['empty', 'matched', 'misplaced', 'missing', 'wrongCase']);
  assert.equal(evaluateReleaseCommands(data.release.direct)[0].status, 'pass');
  assert.deepEqual([...covered].sort(), [...platformCaseIds].sort());
  const variants = permissions.filter((probe) => probe.variant).map(({ id }) => id);
  assert.deepEqual(data.readonly.variants, variants);
  assert.deepEqual(data.readonly.renamed, variants);
  assert.deepEqual(data.readonly.mixed, variants);
  assert.deepEqual(evidenceBindings(data), approved, '平台实测来源、反例或执行结果与独立清单不一致');
}

test('平台新增探针保留真实应用对照及诊断改名复验，不读取应用工作区', () => verify(evidence()));
test('缺少真实输入、未执行目标测试、判断规则漂移均需重新验证', () => {
  for (const mutate of [
    (data) => (data.runtime.inputs.length = 0),
    (data) => delete data.config.after['config.compact'],
    (data) => (data.release.inputs[0].matched = 'wrong-test'),
    (data) => data.readonly.mixed.pop(),
    (data) => delete data.checkers.permission,
  ]) {
    const data = evidence();
    mutate(data);
    assert.throws(() => verify(data));
  }
});

test('应用、证据来源和实际命令逐项绑定，不能混用同类记录或移除反例', () => {
  for (const [name, mutate] of Object.entries({
    互换真实应用记录: ({
      config: {
        inputs: [a, b],
      },
    }) => ([a.record, b.record] = [b.record, a.record]),
    重复使用其他应用摘要: ({
      config: {
        inputs: [a, b],
      },
    }) => (a.record = b.record),
    错用其他来源: ({ runtime, release }) => (runtime.inputs = release.inputs),
    少登记一次真实验证: ({ config }) => config.inputs.pop(),
    应用与源文件错配: ({
      config: {
        inputs: [a, b],
      },
    }) => (a.source = b.source),
    直接执行误用过滤命令结果: ({ release }) =>
      (release.direct.commands = [{ matched: 'executed', unmatched: 1 }]),
    用例计数必须为整数: ({
      release: {
        inputs: [a],
      },
    }) => (a.executed = a.strictExecuted = 0.5),
    配置失败对照被移除: ({ config }) => Object.assign(config, { after: config.before, failures: [] }),
    产物失败对照被移除: ({ runtime }) => Object.assign(runtime, { after: runtime.before, failures: [] }),
    丢失构建后正常启动对照: ({ runtime }) => delete runtime.after['no-output'].control,
    缺少恢复启动: ({ runtime }) => delete runtime.before['no-output'].restored,
    用审计拒绝代替交付验收: ({ runtime }) =>
      (runtime.after['no-output'] = { audit: 'rejected', load: 'missing-entry' }),
    移除合法配置的误拒记录: ({ config }) => delete config.beforeFailures,
    虚增场景: ({ config }) => config.failures.push('config.unknown'),
    重复记录: ({ readonly }) => readonly.inputs.push(readonly.inputs[0]),
  })) {
    const record = evidence();
    mutate(record);
    assert.throws(() => verify(record), { code: 'ERR_ASSERTION' }, name);
  }
});

test('应用登记和 JSON 属性换序不改变校验结果', () => {
  const data = evidence();
  for (const group of ['runtime', 'config', 'release', 'readonly']) data[group].inputs.reverse();
  data.config.after = Object.fromEntries(Object.entries(data.config.after).reverse());
  data.config.failures.reverse();
  data.config.beforeFailures.reverse();
  verify(data);
});
