import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { compare, COMPARISON_CASE_IDS } from '../compare.mjs';

const root = resolve(import.meta.dirname, '../../..');
const patch = 'makeui/assets/record-page-patterns/ordinary-record-update.mjs';
const approval = 'make-app-approval/assets/';
const cases = [
  'record.patch',
  'record.noop',
  'record.terminal',
  'record.nonfinite',
  'task.pending',
  'task.completed',
  'task.no-actions',
  'lookup.forward',
  'lookup.reverse',
  'lookup.foreign',
].map((name) => 'poc.' + name);

const p0 = [
  'draft.intents',
  'draft.disabled',
  'draft.state',
  'draft.zero',
  'managed.actions',
  'managed.mixed',
  'managed.same-value',
  'managed.unregistered',
  'managed.return',
  'reference.pagination',
  'reference.order',
  'reference.filter',
  'reference.submit',
  'reference.node-revoked',
  'reference.draft-target',
  'access.ready',
  'access.block',
  'access.failure',
  'access.identity',
  'access.iam-late',
  'access.schema-late',
  'access.reentry',
  'access.stale-failure',
  'access.query',
].map((name) => 'poc.' + name);

function snapshot(t) {
  const path = mkdtempSync(join(tmpdir(), 'isolated poc '));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  cpSync(join(root, 'skills'), join(path, 'skills'), { recursive: true });
  return path;
}

// Change only an exported behaviour. No coupling to how the current implementation is written.
function wrap(path, file, name, body) {
  const target = join(path, 'skills', file);
  const backup = name + '-original.mjs';
  renameSync(target, join(target, '..', backup));
  writeFileSync(
    target,
    `import { ${name} as original } from './${backup}';
    export function ${name}(...args) { ${body} }`,
  );
}

function observe(path) {
  const child = spawnSync(process.execPath, [join(root, 'scripts/ci/probes/poc.mjs'), path], {
    cwd: path,
    env: { HOME: path },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

test('平台场景仅需两版 Skill 分发文件，留下真实序列化结果和零请求对照', (t) => {
  const path = snapshot(t);
  assert.deepEqual(
    COMPARISON_CASE_IDS.filter((id) => id.startsWith('poc.')).sort(),
    [...cases, ...p0].sort(),
  );
  const result = observe(path);
  assert.deepEqual(Object.keys(result).sort(), [...cases, ...p0].sort());
  for (const id of cases) assert.equal(result[id].status, 'pass', JSON.stringify(result[id]));
  for (const id of p0) {
    const { status, actual } = result[id];
    assert.notEqual(actual, undefined, id);
    if (status === 'unsupported') {
      assert.equal(result[id].reason, 'before_contract');
      assert.ok(id.startsWith('poc.access.'));
    } else assert.equal(status, 'pass', id);
  }
  assert.deepEqual(result['poc.record.patch'].actual, [
    { data: { quantity: 0, note: '', category: 'open' } },
  ]);
  assert.deepEqual(result['poc.record.noop'].actual, []);
  assert.equal(result['poc.task.pending'].actual.editable, true);
  assert.equal(result['poc.task.completed'].actual.editable, false);
  assert.equal(result['poc.lookup.reverse'].actual.targetEntityKey, 'target');
});

test('同一套场景对比两版实际模块，故障归到对应场景，未改动调用方仍有正常对照', async (t) => {
  const candidateRoot = snapshot(t);
  wrap(
    candidateRoot,
    patch,
    'buildOrdinaryRecordUpdate',
    `
    const result = original(...args);
    if (result) result.data.managed = 'stale';
    return result;`,
  );
  wrap(
    candidateRoot,
    approval + 'record-write-policy.mjs',
    'getOrdinaryRecordWriteRestriction',
    "return args[0].qfei_process_instance_status === 'REJECTED' ? null : original(...args);",
  );
  wrap(
    candidateRoot,
    approval + 'task-detail-policy.mjs',
    'readTaskDetailWithPolicy',
    "return args[0].taskStatus === 'COMPLETED' ? args[1](args[0]) : original(...args);",
  );
  wrap(
    candidateRoot,
    approval + 'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    `
    const links = original(...args);
    if (args[0].relations[0].properties.to.entityKey === args[0].entityKey) links[0].multiple = false;
    return links;`,
  );
  const result = await compare({ baseRoot: root, candidateRoot });
  const rows = result.cases.filter((row) => cases.includes(row.id));
  assert.equal(rows.length, cases.length);
  const broken = ['poc.record.patch', 'poc.record.terminal', 'poc.task.completed', 'poc.lookup.reverse'];
  for (const row of rows) {
    // The no-op returned no writes, but its positive control failed, so it cannot claim a pass.
    const expected =
      row.id === 'poc.record.noop' ? 'incomplete' : broken.includes(row.id) ? 'regression' : 'pass';
    assert.equal(row.classification, expected, row.id);
    assert.equal(row.source, 'scripts/ci/probes/poc.mjs');
    assert.ok(row.reproduce.endsWith(' ' + row.id));
  }
});

test('无关抛错、依赖缺失均不能作为业务拒绝成功，其他场景继续运行', (t) => {
  const path = snapshot(t);
  rmSync(join(path, 'skills', approval, 'task-detail-policy.mjs'));
  wrap(
    path,
    approval + 'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    `
    if (args[0].relations[0].appKey !== args[0].appKey) throw Error('fixture unavailable');
    return original(...args);`,
  );
  const result = observe(path);
  assert.equal(result['poc.lookup.foreign'].status, 'incomplete');
  assert.equal(result['poc.task.pending'].status, 'incomplete');
  assert.equal(result['poc.lookup.forward'].status, 'pass');
  assert.equal(result['poc.record.patch'].status, 'pass');
});

test('吞掉无效数值或跨应用 Lookup 的拒绝会失败，不能只看退出码', (t) => {
  const path = snapshot(t);
  wrap(
    path,
    patch,
    'buildOrdinaryRecordUpdate',
    'try { return original(...args); } catch { return undefined; }',
  );
  wrap(
    path,
    approval + 'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    'try { return original(...args); } catch { return []; }',
  );
  const result = observe(path);
  assert.equal(result['poc.record.nonfinite'].status, 'fail');
  assert.equal(result['poc.lookup.foreign'].status, 'fail');
});

test('其他类型错误不能冒充数值拒绝，等价提示措辞不影响判定', (t) => {
  for (const [message, expected] of [
    ['quantity is outside the supported range', 'pass'],
    ['quantity must be a finite number', 'pass'],
    ['quantity 只能是有限数值', 'pass'],
    ['quantity.isFinite is not a function', 'incomplete'],
    ['unrelated is not a function', 'incomplete'],
  ]) {
    const path = snapshot(t);
    wrap(
      path,
      patch,
      'buildOrdinaryRecordUpdate',
      `try { return original(...args); } catch { throw new TypeError('${message}'); }`,
    );
    assert.equal(observe(path)['poc.record.nonfinite'].status, expected, message);
  }
});

test('保留原字段同时扩大待办可编辑范围也必须被发现', (t) => {
  const path = snapshot(t);
  wrap(
    path,
    approval + 'task-detail-policy.mjs',
    'readTaskDetailWithPolicy',
    `
    const detail = original(...args);
    detail.fieldPermission.editPermission.fields?.push('unrelated');
    return detail;`,
  );
  const result = observe(path);
  assert.equal(result['poc.task.pending'].status, 'fail');
  assert.equal(result['poc.task.completed'].status, 'incomplete');
});

test('有限值拒绝按字段和诊断判断，等价的异常类型也可识别', (t) => {
  const path = snapshot(t);
  wrap(
    path,
    patch,
    'buildOrdinaryRecordUpdate',
    'try { return original(...args); } catch (error) { throw new RangeError(error.message); }',
  );
  assert.equal(observe(path)['poc.record.nonfinite'].status, 'pass');
});

test('数值校验不能用同字段的普通运行时异常或其他字段的非有限值拒绝代替', (t) => {
  for (const body of [
    'const quantity = args[0].changedValues.get("quantity"); quantity.toFixedPrecision();',
    'const quantity = args[0].changedValues.get("quantity"); quantity.nonFinite();',
    'throw new TypeError("total_quantity must be finite");',
    'throw new TypeError("quantity is missing");',
  ]) {
    const path = snapshot(t);
    wrap(
      path,
      patch,
      'buildOrdinaryRecordUpdate',
      'try { return original(...args); } catch { ' + body + ' }',
    );
    assert.equal(observe(path)['poc.record.nonfinite'].status, 'incomplete', body);
  }
});
