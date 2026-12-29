import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyDraftHostBoundaries } from '../../../skills/make-app-service/scripts/verify-draft-host-boundaries.mjs';
import { lookupScenarios, runReference } from '../probes/poc-lookup.mjs';

const root = resolve(import.meta.dirname, '../../..');
const scenario = (name) => lookupScenarios.find(([id]) => id === 'reference.' + name);

test('只将分发解析器和任务策略能实际改变的分支计入关联场景', async () => {
  assert.deepEqual(lookupScenarios.map(([name]) => name), ['reference.submit', 'reference.node-revoked']);
  for (const name of ['submit', 'node-revoked']) {
    const [, , expected, run, control] = scenario(name);
    const result = await run(root);
    assert.deepEqual(result, expected, name);
    assert.equal(
      result.requests.filter(({ target }) => target === 'MakeService.CreateResource').length,
      name === 'submit' ? 1 : 0,
      name,
    );
    if (name !== 'submit') assert.equal(control, 'reference.submit');
  }
});

async function verifyReference(mapping = {}) {
  const samples = {};
  const wire = [];
  const result = await verifyDraftHostBoundaries(
    async (input, capture) => {
      if (input.kind === 'task-action') {
        assert.equal(input.actionType, 'RETURN');
        capture({
          method: 'POST',
          url: '/workflow/v1/bpm-task',
          target: 'MakeService.CreateResource',
          body: JSON.stringify({
            ...input.reference,
            actionType: 'RETURN',
            comment: input.comment,
            targetNodeKey: input.task.actions.find((a) => a.actionType === 'RETURN').returnTargets[0].nodeKey,
            recordPatch: {},
          }),
        });
        return;
      }
      samples[input.kind] = input;
      return runReference(root, input, (request) => {
        wire.push({ ...request, body: JSON.parse(request.body) });
        capture(request);
      });
    },
    { intents: [], taskManagedFields: false, taskReferences: true, mapping },
  );
  return { samples, wire, result };
}

test('依赖映射由调用方提供，正常资格及关键词在分页前生效，最终捕获原始 JSON', async () => {
  const mapping = {
    sourceEntity: 'ticket',
    lookupField: 'customer',
    targetEntity: 'clients',
    targetTextField: 'caption',
    targetStateField: 'phase',
    targetNormal: 'approved',
    targetDraft: 'open',
  };
  const { result, wire } = await verifyReference(mapping);
  assert.equal(result.passed, 4);
  const list = wire.find(({ target }) => target === 'MakeService.ListResources');
  assert.equal(list.body.entityKey, 'clients');
  assert.match(list.body.filter.expression, /approved/);
  assert.equal(wire.filter(({ target }) => target === 'MakeService.CreateResource').length, 1);
});

function mutate(t, file, name, override) {
  const snapshot = mkdtempSync(join(tmpdir(), 'lookup snapshot '));
  t.after(() => rmSync(snapshot, { recursive: true, force: true }));
  const assets = 'skills/make-app-approval/assets';
  const folder = join(snapshot, assets);
  cpSync(join(root, assets), folder, { recursive: true });
  renameSync(join(folder, file), join(folder, 'original.mjs'));
  writeFileSync(
    join(folder, file),
    `import { ${name} as original } from './original.mjs';
    export function ${name}(...args) { ${override} }`,
  );
  return snapshot;
}

test('真实分发模块的授权放宽及关联基数变化均能被识别，未知异常不能作为拒绝', async (t) => {
  const open = mutate(
    t,
    'task-detail-policy.mjs',
    'readTaskDetailWithPolicy',
    `
    const detail = original(...args);
    detail.fieldPermission.editPermission = detail.fieldPermission.viewPermission;
    return detail;`,
  );
  const [, , denied, submit] = scenario('node-revoked');
  const bad = await submit(open);
  assert.notDeepEqual(bad, denied);
  assert.equal(bad.requests.at(-1).target, 'MakeService.CreateResource');
  const wrong = mutate(
    t,
    'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    'return original(...args).map(r => ({ ...r, multiple: true }));',
  );
  const [, , normal, run] = scenario('submit');
  const result = await run(wrong);
  assert.notDeepEqual(result, normal);
  assert.ok(!result.requests.some(({ target }) => target === 'MakeService.CreateResource'));
  const wrongTarget = mutate(
    t,
    'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    "return original(...args).map(r => ({ ...r, targetEntityKey: 'other' }));",
  );
  const notListed = await run(wrongTarget);
  assert.equal(notListed.outcome, 'TARGET_FIELD_DENIED');
  assert.equal(notListed.candidates, null);
  assert.equal(notListed.requests.length, 1);
  const broken = mutate(
    t,
    'task-detail-policy.mjs',
    'readTaskDetailWithPolicy',
    "throw Object.assign(new Error('other fault'), {code: 'node-revoked'});",
  );
  await assert.rejects(submit(broken), /other fault/);
});

test('未登记草稿策略的同名业务字段不增加过滤或写入限制，已登记时未知状态不得写入', async () => {
  const { samples } = await verifyReference();
  const example = samples['task-reference'];
  const listCalls = [];
  const options = await runReference(root, { ...samples['task-lookup'], targetPolicy: undefined }, (r) =>
    listCalls.push(JSON.parse(r.body)),
  );
  assert.equal(options.total, 24);
  assert.ok(!listCalls.at(-1).filter.expression.includes(example.roles.targetStateField));
  const writes = [];
  const capture = (r) => {
    if (r.target === 'MakeService.CreateResource') writes.push(JSON.parse(r.body));
  };
  await assert.rejects(runReference(root, { ...example, targetState: 'unknown' }, capture), {
    code: 'DRAFT_REFERENCE_INVALID',
  });
  assert.deepEqual(writes, []);
  await runReference(root, { ...example, targetPolicy: undefined }, capture);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].recordPatch, example.recordPatch);
});

test('只接收当前字段唯一且与原始节点一致的关联定义，正反向都须在发起目标读取前核对', async (t) => {
  const [, , normal, run] = scenario('submit');
  const { samples } = await verifyReference({ relationKey: 'custom_relation', lookupField: 'chosen' });
  const forward = samples['task-lookup'];
  for (const change of [
    "return [{...link, fieldKey:'other'}]",
    "return [{...link, relationKey:'other'}]",
    "return [{...link, targetFieldType:'Make.Field.Number'}]",
    'return []',
    'return [link,link]',
    "args[0].fields.find(f=>f.key===link.fieldKey).properties.relationKey='other'; return [{...link,relationKey:'other'}]",
  ]) {
    const path = mutate(
      t,
      'bpm-lookup-metadata.mjs',
      'resolveBpmLookupDependencies',
      'const [link]=original(...args); ' + change,
    );
    const bad = await run(path);
    assert.equal(bad.outcome, 'LOOKUP_METADATA_MISMATCH', change);
    assert.deepEqual(bad.requests, normal.requests.slice(0, 1));
    const calls = [];
    await assert.rejects(
      runReference(path, forward, (request) => calls.push(request)),
      { code: 'LOOKUP_METADATA_MISMATCH' },
    );
    assert.deepEqual(
      calls.map((request) => request.url),
      ['/workflow/v1/bpm-task'],
    );
  }
  const reverse = mutate(
    t,
    'bpm-lookup-metadata.mjs',
    'resolveBpmLookupDependencies',
    `
    const [link]=original(...args);
    if (args[0].relations[0].properties.to.entityKey===args[0].entityKey && !link.multiple)
      link.fieldKey='unexpected';
    return [link];
  `,
  );
  assert.equal((await run(reverse)).outcome, 'LOOKUP_METADATA_MISMATCH');
  assert.equal((await runReference(reverse, forward, () => {})).total, 21);
});
