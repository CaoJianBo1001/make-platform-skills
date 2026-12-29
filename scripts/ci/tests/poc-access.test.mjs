import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accessScenarios } from '../probes/poc-access.mjs';

const flow = `attempt = blockPreviousAccessAndStartRecovery()
invalidateSchemaCache()
nextAccess = await refreshPermissions()
assertCurrent(attempt)
assertKnownScope(attempt, nextAccess)
if (attempt.session.iamPrincipal && attempt.session.iamPrincipal !== nextAccess.principal)
  return invalidateSessionAndRequireReentry()
if ('expectedPrincipal' in attempt.identity) {
  const proof = attempt.identity.expectedPrincipal
  if (typeof proof !== 'string' || !proof.trim()) return blockMissingIdentityProof()
  if (proof !== nextAccess.principal) return invalidateSessionAndRequireReentry()
} else if (attempt.identity.continuityVerified !== true) return blockMissingIdentityProof()
attempt.session.iamPrincipal ??= nextAccess.principal
nextSchema = await refreshSchema()
assertCurrent(attempt)
assertTrustedBinding(attempt, nextAccess, nextSchema)
advanceAccessGeneration(nextAccess, nextSchema)
closeOrRecomputeOpenSurfaces()
if (originalQueryAllowed() === true) refreshDataOnlyIfReadAllowed()`;

function snapshot(t, body, extra = '') {
  const root = mkdtempSync(join(tmpdir(), 'access test '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'skills/make-app-permission/references');
  mkdirSync(dir, { recursive: true });
  const section = [
    '##   Refresh generation',
    '',
    ' ~~~ js',
    body,
    ' ~~~',
    extra,
    '## Other',
    '```text',
    flow,
    '```',
  ];
  writeFileSync(join(dir, 'ui-permission-runtime.md'), section.join('\r\n'));
  return root;
}

const find = (id) => accessScenarios.find(([name]) => name === 'access.' + id);

test('完整刷新、手动放行与过期请求，忽略常见的文档格式差异', async (t) => {
  const root = snapshot(t, flow.replace('nextAccess =', 'const nextAccess ='));
  assert.equal(accessScenarios.length, 9);
  for (const [id, , expected, run] of accessScenarios) assert.deepEqual(await run(root), expected, id);
});

test('一次只移除一个行为时能观察到具体差异', async (t) => {
  for (const [id, before, after] of [
    ['iam-late', 'assertCurrent(attempt)', ''],
    ['schema-late', 'assertCurrent(attempt)\nassertTrustedBinding', 'assertTrustedBinding'],
    ['reentry', 'assertCurrent(attempt)\nassertTrustedBinding', 'assertTrustedBinding'],
    ['block', 'invalidateSchemaCache()', ''],
    ['query', 'if (originalQueryAllowed() === true)', ''],
    ['identity', 'attempt.session.iamPrincipal &&', 'false &&'],
    ['identity', 'if (proof !== nextAccess.principal)', 'if (false)'],
    ['identity', 'attempt.identity.continuityVerified !== true', 'false'],
    [
      'stale-failure',
      'await refreshPermissions()',
      'await refreshPermissions().catch(e => { invalidateSessionAndRequireReentry(); throw e })',
    ],
    ['ready', 'advanceAccessGeneration(nextAccess, nextSchema)', 'advanceAccessGeneration(nextAccess, {})'],
    ['failure', 'await refreshSchema()', 'await refreshSchema().catch(() => ({ scope: nextAccess.scope }))'],
    [
      'stale-failure',
      'await refreshSchema()',
      'await refreshSchema().catch(e => { invalidateSessionAndRequireReentry(); throw e })',
    ],
  ]) {
    const [, , expected, run] = find(id);
    const candidate = snapshot(t, flow.replace(before, after));
    assert.notDeepEqual(await run(candidate), expected, id);
  }
});

test('重试、范围、原查询与重算各自验证行为，不能靠成功发布掩盖', async (t) => {
  for (const [id, before, after] of [
    ['identity', 'attempt.session.iamPrincipal ??= nextAccess.principal', ''],
    ['identity', 'assertKnownScope(attempt, nextAccess)', ''],
    ['identity', 'assertTrustedBinding(attempt, nextAccess, nextSchema)', ''],
    [
      'identity',
      'return invalidateSessionAndRequireReentry()',
      '{ await refreshSchema(); return invalidateSessionAndRequireReentry() }',
    ],
    ['identity', '!proof.trim()', '!proof'],
    ['ready', 'closeOrRecomputeOpenSurfaces()', ''],
  ]) {
    const [, , expected, run] = find(id);
    const observed = await run(snapshot(t, flow.replace(before, after)));
    assert.notDeepEqual(observed, expected, id + ' ' + before);
  }
});

test('仅以实测的身份匹配和查询授权变化判定，不要求另一条身份通路或特定布尔判断写法', async (t) => {
  const root = snapshot(
    t,
    flow.replace('if (attempt.identity.continuityVerified !== true) ', '')
      .replace('originalQueryAllowed() === true', 'originalQueryAllowed()'),
  );
  for (const id of ['identity', 'query', 'ready']) {
    const [, , expected, run] = find(id);
    assert.deepEqual(await run(root), expected, id);
  }
});

test('缺失、歧义、程序异常与运行环境访问均不得成为通过证据', async (t) => {
  const [, , , run] = find('ready');
  for (const root of [
    snapshot(t, 'unrelated()'),
    snapshot(t, flow, ['```text', flow, '```'].join('\n')),
    snapshot(t, 'unknown();\n' + flow),
    snapshot(t, 'fetch("https://example.invalid");\n' + flow),
    snapshot(t, 'process.cwd();\n' + flow),
  ]) {
    await assert.rejects(run(root));
  }
});
