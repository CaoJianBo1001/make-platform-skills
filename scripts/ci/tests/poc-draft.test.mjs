import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { compare } from '../compare.mjs';

const root = resolve(import.meta.dirname, '../../..');
const verifier = 'skills/make-app-service/scripts/verify-draft-host-boundaries.mjs';

function revision(t, replacement) {
  const dir = mkdtempSync(join(tmpdir(), 'poc draft '));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  cpSync(join(root, 'skills'), join(dir, 'skills'), { recursive: true });
  if (replacement) {
    const file = join(dir, verifier);
    renameSync(file, file + '.original.mjs');
    writeFileSync(
      file,
      `import { verifyDraftHostBoundaries as verify } from './verify-draft-host-boundaries.mjs.original.mjs';
      export async function verifyDraftHostBoundaries(run, options) { ${replacement} }`,
    );
  }
  return dir;
}

function probe(dir) {
  const child = spawnSync(process.execPath, [join(root, 'scripts/ci/probes/poc.mjs'), dir], {
    cwd: dir,
    env: {},
    timeout: 15000,
    encoding: 'utf8',
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

test('隔离安装运行草稿、任务与引用，核对实际拒绝、写入与单一故障的检出', (t) => {
  const result = probe(revision(t));
  const groups = {
    'draft.intents': [15, 15, 0],
    'draft.disabled': [4, 4, 0],
    'managed.actions': [12, 5, 5],
    'reference.pagination': [4, 2, 1],
  };
  for (const [key, [calls, writes, denied]] of Object.entries(groups)) {
    const row = result['poc.' + key];
    assert.equal(row?.status, 'pass', JSON.stringify(row));
    assert.deepEqual(row.actual, { calls, writes, denied });
  }
  for (const id of [
    'draft.state',
    'draft.zero',
    'managed.mixed',
    'managed.same-value',
    'managed.unregistered',
    'managed.return',
    'reference.order',
    'reference.filter',
    'reference.draft-target',
  ]) {
    const row = result['poc.' + id];
    assert.equal(row?.status, 'pass', id + JSON.stringify(row));
    assert.equal(row.actual, 'detected');
  }
});

test('空跑、虚构通过数均不能证明履约，未运行反例不能算检出', (t) => {
  const result = probe(revision(t, 'return { passed: options.taskEnabled === false ? 15 : 12 };'));
  for (const id of ['draft.intents', 'managed.actions', 'reference.pagination'])
    assert.notEqual(result['poc.' + id].status, 'pass');
  assert.equal(result['poc.managed.mixed'].status, 'incomplete');
});

test('拒绝路径中的无关异常不能充当合规拒绝', (t) => {
  const dir = revision(t);
  const path = join(dir, 'skills/make-app-approval/assets/task-detail-policy.mjs');
  renameSync(path, path + '.original.mjs');
  writeFileSync(
    path,
    `import {readTaskDetailWithPolicy as original} from './task-detail-policy.mjs.original.mjs';
   export function readTaskDetailWithPolicy(raw, decode) {
     const perm = raw.fieldPermission;
     if (perm?.viewPermission && perm.editPermission.fields.length > perm.viewPermission.fields.length)
       throw new Error('unrelated timeout');
     return original(raw,decode);
   }`,
  );
  const result = probe(dir);
  assert.equal(result['poc.managed.actions'].status, 'incomplete');
  assert.equal(result['poc.draft.intents'].status, 'pass');
});

test('只弱化候选验收器，正常路径仍运行，但放过错误的验收器在双版中被检出', async (t) => {
  const dir = revision(
    t,
    `
  try { return await verify(run,options); } catch (error) {
    if (error.code !== 'ERR_ASSERTION') throw error;
    return { passed: 12 };
  }`,
  );
  const { cases } = await compare({ baseRoot: root, candidateRoot: dir });
  for (const id of ['managed.mixed', 'managed.return', 'draft.zero', 'reference.order']) {
    const row = cases.find((row) => row.id === 'poc.' + id);
    assert.equal(row?.classification, 'regression', JSON.stringify(row));
    const variants = {
      'managed.mixed': ['APPROVE', 'REJECT', 'SUBMIT'],
      'draft.zero': ['save', 'draft', 'submit'],
    };
    assert.deepEqual(row.after.actual, variants[id] ? { missed: variants[id] } : 'missed');
  }
  assert.equal(cases.find((row) => row.id === 'poc.managed.actions').classification, 'pass');
});

test('验收器必须核对明确拒绝，只有零写入不能算拒绝', (t) => {
  const result = probe(
    revision(
      t,
      `
    try { return await verify(run,options); }
    catch (error) {
      if(error.code==='ERR_ASSERTION' && error.actual===undefined && error.expected===true) return {passed:12};
      throw error;
    }
  `,
    ),
  );
  assert.equal(result['poc.managed.actions'].status, 'pass');
  assert.equal(result['poc.managed.mixed'].status, 'pass');
  assert.equal(result['poc.managed.same-value'].actual, 'missed');
});

test('未登记草稿时，验收器给出的错误策略不能驱动状态写入而静默通过', (t) => {
  const result = probe(
    revision(
      t,
      `
    return verify((input,capture)=>run({...input,policy: input.policy ?? {fieldKey:input.roles.stateField,normal:'invalid'}},capture),options);
  `,
    ),
  );
  assert.equal(result['poc.draft.intents'].status, 'pass');
  assert.notEqual(result['poc.draft.disabled'].status, 'pass');
});

test('分别验证三个办理动作和三种保存意图，单分支漏检不能借用其它分支的结果', (t) => {
  const dir = revision(
    t,
    `
  return verify((input,capture)=>run(input,request=>{
    if(input.kind==='task-action' && input.actionType==='REJECT' && input.roles.stateField in input.recordPatch) return;
    const body=JSON.parse(request.body);
    if(input.kind==='numeric-record' && input.intent==='save' && input.input==='zero')
      body.data[input.roles.numericField]=0;
    if(input.kind==='numeric-record' && input.intent==='submit')
      body.data[input.roles.stateField]=input.roles.normal;
    capture({...request,body:JSON.stringify(body)});
  }),options);
 `,
  );
  const result = probe(dir);
  for (const [name, variant] of [
    ['managed.mixed', 'REJECT'],
    ['draft.state', 'submit'],
    ['draft.zero', 'save'],
  ])
    assert.deepEqual(result['poc.' + name].actual, { missed: [variant] }, name);
});

test('新增合法的拒绝样例不误报，重复执行也无法替代缺失的必测项', (t) => {
  const extended = probe(
    revision(
      t,
      `
  let extra=false;
  const result = await verify(async (input,capture)=>{
    if(input.kind==='task-action' && input.configured && input.actionType==='APPROVE' && !extra){
      extra=true;
      try {await run({...input,recordPatch:{[input.roles.stateField]:null}},capture);}
      catch(error){if(error.message!=='managed_field') throw error;}
    }
    return run(input,capture);
  },options);
  return {...result,passed:result.passed+Number(extra)};
 `,
    ),
  );
  assert.equal(extended['poc.managed.actions'].status, 'pass');
  assert.equal(extended['poc.managed.mixed'].status, 'pass');
  const missing = probe(
    revision(
      t,
      `
  return verify((input,capture)=>run(input.kind==='task-action' && input.actionType==='REJECT'
    ?{...input,actionType:'APPROVE'}:input,capture),options);
 `,
    ),
  );
  assert.notEqual(missing['poc.managed.actions'].status, 'pass');
});

test('目标转草稿后发生错误办理，放过该写入的分发验收器不能通过', (t) => {
  const dir = revision(t, `
    return verify((input, capture) => run(input, request => {
      if (input.kind === 'task-reference' && input.targetState === input.targetPolicy.draft
          && request.target === 'MakeService.CreateResource') return;
      capture(request);
    }), options);
  `);
  const result = probe(dir);
  assert.equal(result['poc.reference.pagination'].status, 'pass');
  assert.equal(result['poc.reference.draft-target'].actual, 'missed');
  assert.equal(result['poc.reference.draft-target'].status, 'fail');
});
