import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  acceptsPermissionObservation,
  auditResult,
  baselineFixture,
  observePermissions,
  permissions,
} from '../probes/permission.mjs';

const root = resolve(import.meta.dirname, '../../..');
const lookup = (name) => permissions.find(({ id }) => id === 'permission.' + name);
const surface = 'read_only_host_has_write_surface';
const refusal = (...reasons) => ({
  status: 1,
  stdout: 'status: FAIL\n' + reasons.map((reason) => '- ' + reason).join('\n'),
  stderr: '',
});

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'audit compatibility '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('租户来源由检查器固定，旧版测试中的请求头不能混入正常对照', (t) => {
  const before = temp(t);
  const scripts = join(before, 'skills/make-app-permission/scripts');
  mkdirSync(scripts, { recursive: true });
  const original = baselineFixture(root);
  const source = { ...original, service: "const tenantId = context.headers['x-tenant-id'];" };
  const fixture = Object.entries(source)
    .map(([name, text]) => '    ' + name + ': `' + text.replace(/[`$]/g, '\\$&') + '`,')
    .join('\n');
  writeFileSync(join(scripts, 'test-audit-make-app-permission.mjs'), fixture);
  const host = baselineFixture(before);
  assert.doesNotMatch(host.service, /x-tenant-id/i);
  assert.match(host.service, /context\.verifiedIdentity\.tenantId/);
  const untrusted = lookup('tenant.untrusted');
  assert.equal(untrusted.control, 'install');
  assert.equal(untrusted.expected, 'untrusted_permission_filter');
  assert.deepEqual(untrusted.change(host), {
    service: host.service.replace('context.verifiedIdentity.tenantId', "context.headers['x-tenant-id']"),
  });
  assert.equal(host.service, original.service);
});

test('拒绝样例必须以未修改的同一个宿主为正对照', () => {
  for (const item of permissions.filter(({ expected }) => expected !== 'PASS')) {
    assert.equal(item.control, item.readonly ? 'readonly.clean' : 'install', item.id);
  }
});

test('拒绝样例只接受约定的错误，不掩盖旁路诊断', () => {
  const mixed = refusal(
    'untrusted_permission_filter: not trusted',
    'create_field_permission_key_missing: key',
  );
  assert.equal(auditResult(mixed, lookup('fields.wrong-key')).status, 'incomplete');
  const tenant = lookup('tenant.untrusted');
  assert.equal(auditResult(mixed, tenant).status, 'incomplete');
  assert.equal(auditResult(refusal('untrusted_permission_filter: scope'), tenant).status, 'pass');
  const readWrite = lookup('readonly.write');
  assert.equal(auditResult(refusal(surface + ': a', surface + ': b'), readWrite).status, 'pass');
  assert.equal(auditResult(refusal(surface + ': a', 'other_failure: x'), readWrite).status, 'incomplete');
});

test('有冲突状态、附带异常的未支持输出不能替代真实检查', () => {
  const clean = lookup('readonly.clean');
  const tenant = lookup('tenant.untrusted');
  const mixed = refusal('untrusted_permission_filter: scope');
  assert.equal(
    auditResult({ ...mixed, stdout: mixed.stdout + '\nstatus: PASS' }, tenant).status,
    'incomplete',
  );
  const contradictory = {
    status: 0,
    stdout: 'status: PASS\nrecord write mode: read-only REJECTED',
    stderr: '',
  };
  assert.equal(auditResult(contradictory, clean).status, 'incomplete');
  const invalid = { status: 2, stdout: '', stderr: 'Other error\nUnknown audit config key: recordWriteMode' };
  assert.equal(auditResult(invalid, clean).status, 'incomplete');
  const unsupported = {
    ...invalid,
    stderr: 'Unknown audit config key: recordWriteMode\nUsage:\n  node audit',
  };
  assert.equal(auditResult(unsupported, clean).status, 'unsupported');
  assert.equal(auditResult(unsupported, lookup('readonly.write')).status, 'incomplete');
});

test('仅单个、可归属到对照变体的拒绝允许 pending，同码多处或混入业务写入仍然失败', (t) => {
  const candidate = temp(t);
  const isolated = temp(t);
  const path = 'skills/make-app-permission';
  cpSync(join(root, path), join(candidate, path), { recursive: true });
  const audit = join(candidate, path, 'scripts/audit-make-app-permission.mjs');
  // The positive controls and the five variants each exercise a distinct response.
  writeFileSync(
    audit,
    `
    import {readFileSync} from 'node:fs';
    const host = process.argv[2];
    const code = readFileSync(host + '/apps/service/src/app.js','utf8');
    const extra = 'apps/service/src/example.js:1: operation';
    const record = 'apps/ui/src/features/objects/SchemaObjectPage.jsx:33: updateRecord';
    const surface = 'read_only_host_has_write_surface: ';
    const failures = [];
    if (host.endsWith('tenant.untrusted') && code.includes('x-tenant-id')) failures.push('untrusted_permission_filter: scope');
    if (host.endsWith('readonly.preset.options')) failures.push(surface + extra,
      'create_fields_contract_missing: missing', 'delete_surface_unverified: missing', 'create_call_not_recognized: missing');
    if (host.endsWith('readonly.cache.member')) failures.push(surface + extra, 'untrusted_permission_filter: scope');
    if (host.endsWith('readonly.foundation.make-tabs')) failures.push(surface + record);
    if (host.endsWith('readonly.tabs.namespace')) failures.push(surface + 'apps/ui/src/example.jsx:5: tabs', surface + record);
    if (host.endsWith('readonly.state.alias')) failures.push(surface + 'unknown');
    if (failures.length) {
      console.log('status: FAIL');
      failures.forEach(x=>console.log('- ' + x));
      process.exitCode=1;
    } else {
      console.log('create calls: checked=1; filtered=1; unproven=0; review=0');
      if (process.argv.includes('--config')) console.log('record write mode: read-only');
      console.log('status: PASS');
    }
  `,
  );
  const observations = observePermissions(candidate, isolated, baselineFixture(root), root, new Set());
  const valid = 'permission.readonly.preset.options';
  assert.equal(observations[valid].status, 'pending');
  const index = new Map(Object.entries(observations));
  const accepted = (id, result) =>
    acceptsPermissionObservation(id, { ...result, status: 'pending' }, index, []);
  assert.equal(accepted(valid, observations[valid]), true);
  for (const variant of ['cache.member', 'foundation.make-tabs', 'tabs.namespace', 'state.alias']) {
    const id = 'permission.readonly.' + variant;
    const result = observations[id];
    assert.equal(result.status, 'fail', id);
    assert.equal(accepted(id, { ...result, reason: 'not confirmed' }), false, id);
  }
  assert.equal(observations['permission.tenant.untrusted'].status, 'pass');
});

test('只读误拒的归类不依赖附带的 CRUD 诊断名称，未知或混入业务写入时不能降级', () => {
  const probe = lookup('readonly.cache.member');
  const index = new Map([['permission.' + probe.control, { status: 'pass' }]]);
  const observe = (code) =>
    auditResult(refusal(surface + ': apps/service/src/example.js:1: cache', code + ': missing'), probe);
  const old = observe('delete_gate_missing');
  const current = observe('delete_surface_unverified');
  const pending = (side) =>
    acceptsPermissionObservation(probe.id, { ...side, status: 'pending', reason: 'unconfirmed' }, index, []);
  assert.equal(pending(old), true);
  assert.equal(pending(current), true);
  assert.deepEqual(old.diagnostics, [surface]);
  assert.deepEqual(current.diagnostics, old.diagnostics);
  assert.deepEqual(old.followUpDiagnostics, ['delete_gate_missing']);
  assert.deepEqual(current.followUpDiagnostics, ['delete_surface_unverified']);
  assert.equal(pending(observe('other_error')), false);
  assert.equal(pending({ ...old, followUpDiagnostics: ['other_error'] }), false);
});

test('清单只登记已经分开验证过的非业务操作，真实业务写入用例不在名单中', () => {
  const policy = JSON.parse(readFileSync(join(root, 'ci/contracts.yml'), 'utf8'));
  assert.deepEqual(policy.comparison?.confirmedReadOnlyVariants, [
    'permission.readonly.preset.options',
    'permission.readonly.cache.member',
    'permission.readonly.foundation.make-tabs',
    'permission.readonly.tabs.namespace',
    'permission.readonly.state.alias',
  ]);
});

test('警告按输出分区保留，既不计为错误也不能证明拒绝', async () => {
  const { validateObservations } = await import('../compare.mjs');
  const warning = '\nWarnings:\n- route_hint: use a prefix';
  const pass = {
    status: 0,
    stdout: 'create calls: checked=1; filtered=1; unproven=0; review=0\nstatus: PASS',
    stderr: '',
  };
  const ok = auditResult({ ...pass, stdout: pass.stdout + warning }, lookup('install'));
  assert.deepEqual(ok, { status: 'pass', exit: 0, diagnostics: [], warnings: ['route_hint'] });
  const code = 'create_field_permission_key_missing';
  const rejected = refusal(code + ': missing');
  const negative = lookup('fields.wrong-key');
  const parse = (stdout) => auditResult({ ...rejected, stdout }, negative);
  const denied = parse('status: FAIL\n\nFailures:\n- ' + code + ': missing' + warning);
  assert.deepEqual(denied, { status: 'pass', exit: 1, diagnostics: [code], warnings: ['route_hint'] });
  const paired = (id, side) => ({ id, before: side, after: side });
  const cases = [paired('permission.install', ok), paired(negative.id, denied)];
  assert.deepEqual(validateObservations(cases, [], {}, {}), []);
  assert.equal(parse('status: FAIL\nWarnings:\n- ' + code + ': hint').status, 'incomplete');
  assert.notEqual(
    parse('status: FAIL\nFailures:\n- wrong: wrong\nWarnings:\n- ' + code + ': hint').status,
    'pass',
  );
  for (const extra of [
    '\nReview required (not an audit pass):\n- manual_check: one',
    '\nUnknown:\n- other: unexpected',
    '\nFailures:\n- other: unexpected',
    '\n- malformed',
  ])
    assert.equal(parse(rejected.stdout + warning + extra).status, 'incomplete');
  assert.equal(
    auditResult({ ...pass, stdout: pass.stdout + '\nFailures:\n- other: failure' }, lookup('install')).status,
    'incomplete',
  );
});

test('版本适用与只读判断保留普通警告，禁止通过破损的警告或待核对诊断', async () => {
  const { observeContract } = await import('../applicability.mjs');
  const { validateObservations } = await import('../compare.mjs');
  const index = new Map([['permission.install', { status: 'pass' }]]);
  const clean = { status: 'pass', exit: 0, diagnostics: [], warnings: ['config_warning'] };
  const tenant = { ...clean, exit: 1, diagnostics: ['untrusted_permission_filter'] };
  assert.deepEqual(observeContract('permission.readonly.clean', '0.4.19', clean, index), clean);
  assert.deepEqual(observeContract('permission.tenant.untrusted', '0.4.19', tenant, index), tenant);
  for (const invalid of [
    { warnings: 'error' },
    { warnings: [null] },
    { warnings: [] },
    { reviews: ['manual'] },
  ]) {
    const rows = [{ id: 'permission.install', before: clean, after: { ...clean, ...invalid } }];
    assert.ok(validateObservations(rows, [], {}, {}).length);
  }
});

test('完整宿主同时报告其他失败、待复核和警告时保留失败位置，不能降为只读误拒', () => {
  const probe = lookup('readonly.cache.member');
  const review = '\nReview required (not an audit pass):\n- manual_case: verify route';
  const warning = '\nWarnings:\n- route_hint: unusual route';
  const out = refusal(surface + ': apps/service/src/example.js:1: cache');
  const result = auditResult({ ...out, stdout: out.stdout + review + warning }, probe);
  assert.equal(result.status, 'fail');
  assert.deepEqual(result.surfaceFiles, ['apps/service/src/example.js']);
  assert.deepEqual(result.diagnostics, [surface]);
  assert.deepEqual(result.reviews, ['manual_case']);
  assert.deepEqual(result.warnings, ['route_hint']);
  const control = new Map([['permission.' + probe.control, { status: 'pass' }]]);
  assert.equal(
    acceptsPermissionObservation(probe.id, { ...result, status: 'pending', reason: 'check' }, control, []),
    false,
  );
  assert.equal(
    auditResult({ ...out, stdout: out.stdout + review }, lookup('readonly.write')).status,
    'incomplete',
  );
  assert.equal(
    auditResult({ ...out, status: 0, stdout: 'status: REVIEW_REQUIRED' + review }, probe).status,
    'incomplete',
  );
});
