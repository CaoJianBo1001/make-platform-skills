import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { correctAdapterSource } from '../skills/make-app-permission/scripts/fixtures/correct-permission-adapter.mjs';
import { isRegisteredPermission } from '../skills/make-app-permission/scripts/permission-registry.mjs';
import { normalizeBpmFormMetadata } from '../skills/make-app-approval/assets/bpm-form-metadata.mjs';
import { assertReadStep } from '../skills/make-app-service/scripts/assert-read-step.mjs';

const read = name => readFileSync(new URL('../skills/' + name, import.meta.url), 'utf8');
const guide = (skill, name) => read('make-app-' + skill + '/references/' + name + '.md');

test('预设和排序共享普通 Schema，审批定义与本次授权独立核对', async () => {
  const example = guide('service', 'make-data-adapter').match(/<!-- ordinary-schema-views -->\s*```js\n([\s\S]*?)```/)?.[1];
  assert.ok(example, '缺少可执行的普通 Schema 读取示例');
  const { ordinarySchemaViews } = await import('data:text/javascript,' + encodeURIComponent(example));
  const { expected, response, taskResponse, instanceResponse } =
    JSON.parse(read('make-app-approval/scripts/fixtures/form-metadata.json'));
  const calls = [];
  const visible = [{ key: 'ordinaryOnly' }, { key: 'amount', name: '普通金额' }];
  const load = async () => {
    calls.push('meta');
    return { entities: [{ key: expected.entityKey, properties: { fields: structuredClone(visible), createFields: [] } }] };
  };
  // 夹具只有一次已授权的普通请求，预设和排序并行共享其快照。
  let pending;
  const ordinary = ordinarySchemaViews(() => pending ??= load());
  const check = () => assertReadStep({ stage: 'read', browser: ['list'], reads: ['list'],
    downstream: calls, expectedDownstream: ['meta'] });
  const fields = () => ordinary.getEntityFields(expected.entityKey);
  const [schema, preset, sort] = await Promise.all([ordinary.getAppSchema(), fields(), fields()]);
  assert.deepEqual(preset, visible);
  assert.deepEqual(sort, visible);
  await assert.rejects(ordinary.getEntityFields('absent'));
  await assert.rejects(ordinarySchemaViews(async () => { throw Error('revoked'); })
    .getEntityFields(expected.entityKey), /revoked/);
  // These are the exact grants of the three samples, not a general IAM evaluator.
  const startKeys = ['title', 'amount', 'category', 'requestNo', 'relatedName'];
  const view = ['amount', 'relatedName'];
  const grant = fields => ({ scope: 'field', fields });
  const task = taskResponse.data;
  const instance = instanceResponse.data;
  const checkForm = (kind, data) => {
    const start = kind === 'START';
    const node = normalizeBpmFormMetadata(data.formMetadata, expected);
    assert.equal(start ? data.processKey : data.bpmKey, expected.processKey);
    assert.deepEqual(node.fields.map(field => field.key), start ? startKeys : view);
    assert.equal(node.fields.find(field => field.key === 'amount').name, '申请金额');
    if (start) {
      assert.deepEqual(data.fields, startKeys.map(field => ({ field, readable: true, editable: true })));
    } else {
      assert.equal(data.processInstanceId, 'sample_instance');
      assert.equal(data.taskId, kind === 'TASK' ? 'sample_task' : undefined);
      assert.deepEqual(data.actions?.map(action => action.actionType) ?? [], kind === 'TASK' ? ['SUBMIT'] : []);
      assert.deepEqual(data.fieldPermission, kind === 'TASK'
        ? { viewPermission: grant(view), editPermission: grant(['amount']) }
        : { viewPermission: grant(view) });
    }
  };
  for (const [kind, data] of [['START', response.data], ['TASK', task], ['INSTANCE', instance]]) {
    checkForm(kind, data);
    assert.throws(() => normalizeBpmFormMetadata(data.formMetadata, { ...expected, nodeKey: 'other' }),
      { code: 'BPM_FORM_METADATA_INVALID' });
    assert.deepEqual(await fields(), visible);
    assert.deepEqual(schema.entities[0].properties.createFields, []);
  }
  // A resubmission may legitimately use start_. Check its own envelope, not just the node key.
  const empty = grant([]);
  for (const changed of [
    { ...task, formMetadata: response.data.formMetadata },
    { ...task, fieldPermission: { viewPermission: empty, editPermission: empty } },
    { ...task, fieldPermission: instance.fieldPermission },
    { ...task, fieldPermission: { viewPermission: grant(view), editPermission: grant(view) } },
    { ...task, actions: [] },
    { ...task, taskId: 'other' },
    { ...task, processInstanceId: 'other' },
  ]) assert.throws(() => checkForm('TASK', changed), { code: 'ERR_ASSERTION' });
  assert.throws(() => checkForm('INSTANCE', { ...instance, fieldPermission: task.fieldPermission }),
    { code: 'ERR_ASSERTION' });
  for (const missingOrWrong of [undefined, schema]) {
    assert.throws(() => normalizeBpmFormMetadata(missingOrWrong, expected), { code: 'BPM_FORM_METADATA_INVALID' });
  }
  check();
  await ordinarySchemaViews(load).getEntityFields(expected.entityKey);
  assert.throws(check, /unexpected downstream/);
});

test('明确普通与审批隔离、独立预算来源以及多请求与单会话的交接', () => {
  const boundary = guide('service', 'request-reuse').split('## Service 边界')[1].split('## 验收矩阵')[0];
  assert.match(boundary, /START.*TASK.*实例.*workflow-api\.md.*formMetadata.*Lookup/);
  assert.match(boundary, /绑定.*必须.*可访问对象/);
  assert.match(boundary, /新建.*IAM.*START/);
  assert.match(boundary, /已有记录.*不.*START/);
  assert.match(boundary, /不得.*普通.*补齐.*审批/);
  assert.match(guide('service', 'request-reuse'), /实测.*基线.*不得.*预期/);
  assert.match(guide('service', 'testing-and-safety'), /同名字段权限相反.*两种打开顺序.*提交白名单.*拒绝/);
  assert.match(guide('service', 'aggregate-query-planning'), /独立请求.*目录.*分页.*复核/);
  assert.match(guide('analytics', 'query-performance'), /独立请求.*aggregate-query-planning.md#元数据复用与授权复核/);
});

test('入口直接交接应用级复用，覆盖普通 CRUD、分析和 Preset', () => {
  for (const skill of ['make-app-service', 'makeui', 'make-app-analytics', 'make-app-filter', 'make-app-sort', 'make-app-group', 'make-app-actions', 'canvas-table-integration']) {
    const entry = read(skill + '/SKILL.md');
    assert.ok(entry.includes('references/request-reuse.md'), skill);
  }
  assert.ok(read('makeui/references/list-page-layout.md').includes('request-reuse.md'));
  assert.doesNotMatch(read('canvas-table-integration/references/make-field-display-patterns.md'),
    /load the runtime schema fields from the host API/);
  assert.ok(guide('analytics', 'acceptance').includes('request-reuse.md'));
});

test('按浏览器实际请求选择进入阶段的计数验收，固定路由也可直接读取普通 Schema', () => {
  const matrix = guide('service', 'request-reuse').split('## 验收矩阵')[1].split('### 接入宿主测试')[0];
  assert.match(matrix, /浏览器直接读取普通完整 Schema.*固定路由.*`enter`/);
  assert.match(matrix, /独立能力接口.*fixed-service-verification\.md#验收顺序.*不套用 `enter`/);
  assert.match(matrix, /不得.*`capabilities`.*`schema`.*补发/);
  const fixed = guide('permission', 'fixed-service-verification').split('## 验收顺序')[1];
  assert.match(fixed, /权限.*1 次.*能力.*1 次.*权限代理.*IAM.*能力计算.*IAM.*Schema/);
  assert.match(fixed, /成功.*空授权.*权限.*1 次.*能力.*业务.*0 次.*permission-failed/);
  for (const source of [read('make-app-service/SKILL.md'), guide('service', 'testing-and-safety')]) {
    const instruction = source.split('\n').find(line => line.includes('assert-read-step.mjs'));
    assert.match(instruction, /request-reuse\.md#验收矩阵.*Schema.*`enter`.*fixed-service-verification\.md/);
  }
});

test('禁止把普通刷新当成访问恢复，禁止从 Schema 推导授权', () => {
  const ui = guide('permission', 'ui-permission-runtime');
  const rules = guide('permission', 'testing-and-audit');
  assert.doesNotMatch(rules, /page refresh without browser reload/);
  assert.doesNotMatch(read('make-app-permission/SKILL.md'), /one access generation before data refresh/);
  for (const term of ['pathname', 'StrictMode', '浏览器刷新', '拒绝', '下拉', 'createFields', 'editableFields', 'meta.entity.read']) {
    assert.ok(ui.includes(term), term);
  }
  assert.ok(rules.includes('request-reuse.md') && rules.includes('access_reload_requires_review'));
  const refresh = ui.match(/```text\n([^`]*refreshPermissions\(\)[^`]*)```/)?.[1];
  assert.ok(refresh);
  assert.match(refresh, /blockPreviousAccess[\s\S]+refreshPermissions\(\)[\s\S]+assertCurrent[\s\S]+refreshSchema\(\)[\s\S]+assertCurrent[\s\S]+advanceAccessGeneration/);
  assert.doesNotMatch(guide('permission', 'service-principal-permission'), /Only add a safe .*diagnostic/);
});

test('授权覆盖范围由可信请求合同确定，不能通过缺失授权行或字段触发补查', () => {
  const reuse = guide('service', 'request-reuse');
  for (const source of [read('makeui/SKILL.md'), read('make-app-permission/SKILL.md'),
    guide('permission', 'testing-and-audit'), guide('permission', 'ui-permission-runtime')]) {
    assert.match(source, /request-reuse\.md#按需补查/);
  }
  assert.match(guide('permission', 'service-principal-permission'), /未覆盖.*补查/);
  const rules = reuse.split('## 按需补查')[1]?.split('\n## ')[0] ?? '';
  assert.match(rules, /拒绝.*裁剪.*不补查/);
  assert.match(rules, /授权代次.*范围.*在途/);
  assert.match(rules, /不得.*拼接/);
  assert.match(rules, /撤权.*立即清理/);
  assert.match(guide('permission', 'ui-permission-runtime'), /已覆盖.*列表刷新、手机下拉/);
});

test('恢复先阻断并失效，不能让 IAM 等待期间继续使用旧 Schema', () => {
  const tests = guide('permission', 'testing-and-audit');
  const section = tests.split('## Refresh tests')[1].split('\n## ')[0];
  assert.doesNotMatch(section, /permission, Schema invalidation|断言 IAM 和 Schema 各新增 0 次/);
  assert.match(section, /普通业务刷新.*浏览器.*权限.*Schema.*0 次.*Service.*复核/);
  assert.match(guide('service', 'request-reuse'), /权限列只计浏览器.*Schema 列只计.*下游.*复核/);
  assert.match(section, /停用旧授权.*失效.*权限请求.*Schema 请求.*原子/);
  assert.match(guide('permission', 'ui-permission-runtime'),
    /blockPreviousAccessAndStartRecovery\(\)\s+invalidateSchemaCache\(\)\s+nextAccess = await refreshPermissions\(\)/);
  assert.match(guide('permission', 'ui-permission-runtime').split('## Refresh generation')[1],
    /forbidden.*sdk-integration\.md#startup-shape.*onRetry/);
});

test('首次和恢复均校验主体，字段收窄后不得自动放宽原查询', async t => {
  const flow = guide('permission', 'ui-permission-runtime').split('## Refresh generation')[1]
    .match(/```text\n([^`]*refreshPermissions\(\)[^`]*)```/)[1];
  async function recover(session, principal, stopAt, identity = { continuityVerified: true }, queryAllowed = true) {
    const calls = [];
    const attempt = { session, identity };
    const access = { principal, scope: 'make://tenant/meta/app/Example', permissions: [] };
    const run = runInNewContext('(async () => { let attempt, nextAccess, nextSchema;\n' + flow + '})()', {
      blockPreviousAccessAndStartRecovery() { calls.push('block'); return attempt; },
      invalidateSchemaCache() { calls.push('invalidate'); },
      refreshPermissions() { calls.push('iam'); return access; },
      assertCurrent(owner) {
        assert.equal(owner, attempt);
        if (calls.at(-1) === stopAt) throw Error('stale');
      },
      assertKnownScope(owner, dto) { assert.equal(dto, access); },
      blockMissingIdentityProof() { calls.push('blocked'); },
      invalidateSessionAndRequireReentry() { calls.push('reenter'); },
      refreshSchema() {
        calls.push('schema');
        if (stopAt === 'failure') throw Error('failure');
        return {};
      },
      assertTrustedBinding() { calls.push('bind'); },
      advanceAccessGeneration(dto) { calls.push(dto.principal); },
      closeOrRecomputeOpenSurfaces() {},
      originalQueryAllowed() { return queryAllowed; },
      refreshDataOnlyIfReadAllowed() { calls.push('check-read'); },
    });
    if (stopAt) await assert.rejects(run, stopAt === 'failure' ? /failure/ : /stale/);
    else await run;
    return calls;
  }
  const start = ['block', 'invalidate', 'iam'];
  const bound = {};
  const mapped = { expectedPrincipal: 'A' };
  assert.deepEqual(await recover(bound, 'B', null, mapped), [...start, 'reenter']);
  assert.equal(bound.iamPrincipal, undefined, '不能先用错配的 IAM 建立绑定');
  await t.test('标准登录身份本身不能证明 IAM 绑定，缺依据阻断，已知换人才重新认证', async () => {
    const bare = JSON.parse(guide('auth', 'service-fronted-mode').split('## Current-context consumption')[1]
      .match(/```json\n([^`]+)```/)[1]);
    for (const missing of [bare, null, {}, { continuityVerified: 'true' },
      ...[null, '', ' ', 1].map(expectedPrincipal => ({ expectedPrincipal, continuityVerified: true }))]) {
      assert.deepEqual(await recover(bound, 'A', null, missing), [...start, 'blocked']);
      assert.equal(bound.iamPrincipal, undefined);
    }
    assert.deepEqual(await recover({ iamPrincipal: 'B' }, 'A', null, bare), [...start, 'reenter']);
  });
  assert.deepEqual(await recover(bound, 'A', null, mapped), [...start, 'schema', 'bind', 'A', 'check-read']);
  await t.test('只有同步明确允许原查询才能继续核验读权', async () => {
    for (const denied of [false, 'false', Promise.resolve(false), 1, null]) {
      assert.deepEqual(await recover(bound, 'A', null, mapped, denied), [...start, 'schema', 'bind', 'A']);
    }
  });
  assert.deepEqual(await recover(bound, 'A', null, { expectedPrincipal: 'B' }), [...start, 'reenter']);
  const session = {};
  assert.deepEqual(await recover(session, 'A', 'failure'), [...start, 'schema']);
  assert.deepEqual(await recover(session, 'B'), [...start, 'reenter']);
  const next = {};
  assert.deepEqual(await recover(next, 'A', 'iam'), start);
  const accepted = [...start, 'schema', 'bind', 'B', 'check-read'];
  assert.deepEqual(await recover(next, 'B'), accepted);
  assert.deepEqual(await recover(next, 'B', 'schema'), [...start, 'schema']);
  assert.deepEqual(await recover(next, 'B'), accepted);
  assert.deepEqual(await recover(next, 'A'), [...start, 'reenter']);
});

test('普通业务读取发现换人时先清会话，不发布或缓存错配结果，旧代次响应不误清新会话', () => {
  const code = guide('permission', 'service-principal-permission')
    .match(/function acceptReadPrincipal\([\s\S]*?\n\}/)?.[0];
  assert.ok(code, '缺少已有业务复核结果的主体检查示例');
  const issued = { iamPrincipal: 'opaque:A' };
  let current = issued;
  const events = [];
  const accept = runInNewContext(code + '\nacceptReadPrincipal', {
    currentAccess: () => current,
    blockMissingIdentityProof() { current = undefined; events.push('blocked'); },
    invalidateSessionAndRequireReentry() { current = undefined; events.push('reenter'); },
  });
  for (const [other, expected] of [
    ['opaque:B', 'reenter'], ['opaque:A ', 'reenter'],
    ['', 'blocked'], [' ', 'blocked'], [null, 'blocked'], [undefined, 'blocked'], [1, 'blocked'],
  ]) {
    current = issued;
    events.length = 0;
    if (accept(issued, other)) events.push('cache', 'display');
    assert.deepEqual(events, [expected]);
    assert.equal(current, undefined);
  }
  current = { iamPrincipal: 'opaque:A' };
  events.length = 0;
  assert.equal(accept(issued, 'opaque:B'), false);
  assert.equal(accept(issued, 'opaque:A'), false);
  assert.deepEqual(events, []);
  assert.equal(accept(current, 'opaque:A'), true);
  current = {};
  assert.equal(accept(current, 'opaque:A'), false);
  assert.deepEqual(events, ['blocked'], '原会话缺绑定，无法认定换人');
});

test('筛选、排序、分组共用 Preset 读取、失效与失败处理规则', () => {
  const reuse = guide('service', 'request-reuse');
  const shared = reuse.split('## 共享 Entity Preset\n')[1]?.split('\n## ')[0];
  assert.ok(shared, '筛选、排序、分组需要共同的读取与保存规则');
  assert.match(shared, /GET \/api\/make\/app\/entities\/:entityKey\/preset/);
  assert.match(shared, /同一授权.*页面代次.*对象.*配置版本.*一次/);
  assert.match(shared, /保存失败.*保留.*重试.*仍有权/);
  assert.match(shared, /结果未知.*不得重发/);
  assert.match(reuse, /## Preset 读取失败/);
  for (const term of ['401', '403', '业务码', '零次', '未确认', '最后一次', '旧账号']) assert.ok(reuse.includes(term), term);
  for (const name of ['filter', 'sort', 'group']) {
    const flow = guide(name, name === 'filter' ? 'preset-integration' : 'preset-and-data-flow');
    assert.doesNotMatch(flow, /load normalized schema \+ GET|Schema and Preset may load concurrently/);
    assert.match(flow, /授权代次[^。\n]*(重建|重置|变更|变化)/);
    assert.match(flow, /旧[^。\n]*在途/);
    assert.doesNotMatch(flow, /On (?:the first Preset load|first-load Preset) failure,/);
    assert.ok(flow.includes('request-reuse.md#preset-读取失败'), name);
    assert.match(flow, /身份失效.*拒绝.*不得.*降级/);
    assert.ok(flow.includes('request-reuse.md#共享-entity-preset'), name);
    assert.match(flow, /空(筛选|排序|分组).*仍有效/);
    assert.ok(guide(name, 'testing-and-pitfalls').includes('request-reuse.md#preset-读取失败'), name);
  }
});

test('权限点精简的可执行对照是附加条件，不能代替授权或跳过独立门禁', () => {
  for (const source of [read('make-app-permission/SKILL.md'), guide('permission', 'testing-and-audit'),
    guide('permission', 'service-principal-permission')]) {
    assert.ok(source.includes('principal-filter-verification.md'));
  }
  const proof = guide('permission', 'principal-filter-verification');
  for (const term of ['--filter-adapter', 'currentTarget', 'comparisons', 'exerciseRoute', 'iamRevision',
    'policyRevision', '仅含 `scope`', '通配', '独立', '消费点', 'REVIEW_REQUIRED', '不能替代', '脱敏']) {
    assert.ok(proof.includes(term), term);
  }
});

test('普通排序仅影响记录和分组叶子，根组及子组按 group.order', () => {
  assert.match(guide('service', 'request-reuse'), /根组.*子组.*order.*不含.*sort/);
  const flow = guide('sort', 'preset-and-data-flow');
  assert.doesNotMatch(flow, /pass the same applied filter and sort to the group|filter\/sort \(plain records or desktop/);
  for (const name of ['sort', 'group']) {
    const text = guide(name, 'preset-and-data-flow');
    assert.match(text, /根组.*子组.*group.*order.*不传.*sort/);
    assert.match(text, /普通记录.*叶子.*sort/);
    assert.match(text, /仅.*排序.*根组.*重查/);
    const acceptance = guide(name, 'testing-and-pitfalls');
    assert.match(acceptance, /根组.*子组.*fieldKey.*order.*groupFilter.*分页/);
    assert.doesNotMatch(acceptance, /分组只传剩余层级/);
  }
  assert.match(guide('group', 'service-contract'), /sort` applies to ordinary records and grouped leaf records only/);
});

test('复用要有失效边界，统计合并须先核对独立基准结果', () => {
  const reuse = guide('service', 'request-reuse');
  for (const term of ['A → B → A', 'StrictMode', '显式刷新', '失效', '在途', '旧请求', '取消', '预检', '仅搜索', 'Trace', 'P95', 'assert-read-step.mjs']) {
    assert.ok(reuse.includes(term), term);
  }
  const plan = guide('service', 'aggregate-query-planning');
  for (const term of ['HAVING', 'NULL', '分母', '去重计数', '独立查询', '草稿', '最终复核', 'assertActive']) {
    assert.ok(plan.includes(term), term);
  }
  const ui = guide('analytics', 'query-performance');
  assert.ok(ui.includes('request-reuse.md') && ui.includes('execute'));
  assert.doesNotMatch(ui, /按需求重新查询该页业务结果/);
});

test('先授权和处理失效，再命中。业务时效与文档内的权限代次相互独立', () => {
  const guideText = guide('service', 'request-reuse');
  const rows = guideText.split('## 验收矩阵')[1].split('\n### ')[0].split('\n');
  for (const [action, access, business] of [
    ['首次进入', '1', /每个唯一请求一次/],
    ['切换到新对象', '0', /按需.*列表或根分组/],
    ['返回 A，条件一致', '0', /^0/],
    ['聚焦或重连，结果仍有效', '0', /^0/],
    ['返回或重连时缺少时效依据', '0', /校验或取新/],
    ['刷新列表', '0', /必须读到变更/],
    ['保存、删除或审批成功', '0', /受影响的可见查询/],
    ['浏览器刷新', '1', /新授权和新值/],
  ]) {
    const row = rows.find(line => line.startsWith('| ' + action));
    assert.ok(row, action);
    const [, , permission, schema, data] = row.split('|').map(cell => cell.trim());
    assert.deepEqual([permission, schema], [access, access], action);
    assert.match(data, business, action);
  }
  const steps = ['当前能读且确有消费者吗', '是同一查询吗', '必须取新值吗', '能证明有效吗', '已在请求或已有结果吗'];
  let index = -1;
  for (const step of steps) {
    const next = guideText.indexOf('| ' + step);
    assert.ok(next > index, '顺序错误或缺少 ' + step);
    index = next;
  }
  for (const term of ['其他用户', '其他标签页', '写入结果未知', '刷新失败', '过期', '跨页', '数据版本']) {
    assert.ok(guideText.includes(term), term);
  }
  assert.ok(guide('analytics', 'query-performance').includes('时效依据'));
  assert.ok(guide('permission', 'ui-permission-runtime').includes('业务结果'));
  const layout = read('makeui/references/list-page-layout.md');
  assert.match(layout, /关闭只读详情[^。]*仍有效/);
  assert.doesNotMatch(read('makeui/SKILL.md'), /refresh permission reload/);
  assert.match(guideText, /Preset[^。]*降级[^。]*拒绝/);
});

function listSubscription() {
  const source = guide('service', 'request-reuse').match(/<!-- pending-list -->\s*```js\n([\s\S]*?)```/)?.[1];
  assert.ok(source, '缺少列表在途复用与取消示例');
  return runInNewContext(source + '\nsubscribeList', { AbortController });
}

const settleList = () => new Promise(resolve => setImmediate(resolve));

test('同轮等价列表只发一次，区分数据版本，单独退出与正常完成互不干扰', async () => {
  const subscribe = listSubscription();
  const pending = new Map(), requests = [], results = [];
  const read = signal => {
    const reply = Promise.withResolvers();
    requests.push({ signal, ...reply });
    return reply.promise;
  };
  const listen = key => subscribe(pending, key, read, () => true, result => results.push(result));
  listen('abandoned')(); // 同轮卸载，不发无消费者的请求
  const leave = listen('A:v1');
  const done = listen('A:v1');
  listen('A:v2');
  leave();
  leave();
  await settleList();
  assert.equal(requests.length, 2);
  requests[0].resolve('v1');
  requests[1].reject(Error('unavailable'));
  await settleList();
  done();
  assert.deepEqual(results.map(r => r.error?.message ?? r.value).sort(), ['unavailable', 'v1']);
  assert.ok(requests.every(r => !r.signal.aborted));
  assert.equal(pending.size, 0);
});

test('切走即取消无消费者工作，旧成功和清理不影响回访，已确认的同代拒读仍优先', async () => {
  const subscribe = listSubscription();
  assert.match(guide('service', 'request-reuse'), /request-adapter\.md#tests.*复查.*网络.*不可用/);
  const binding = guide('permission', 'scoped-route-feedback').match(/```js\n(function bindReadDenial[\s\S]*?)```/)[1];
  for (const outcome of ['success', '503', 'offline', 'denied']) {
    const pending = new Map(), shown = [];
    const owner = { blockRead() { owner.blocked = true; }, clearData() { shown.length = 0; }, notify() {} };
    const bind = runInNewContext(binding + '\nbindReadDenial', { currentAccess: () => owner });
    const onDenied = bind('A', () => ({ kind: 'object' }));
    const old = Promise.withResolvers(), next = Promise.withResolvers();
    const refusal = { payload: { reason: 'permission_denied', permissionKey: 'data.record.read' } };
    let first;
    const listen = read => subscribe(pending, 'A', read, () => !owner.blocked, r => {
      if (r.error) shown.length = 0;
      else shown.push(r.value);
    });
    const leave = listen(signal => {
      first = signal;
      return old.promise.catch(error => {
        if (error === refusal) onDenied(error);
        throw error;
      });
    });
    await settleList();
    leave();
    assert.ok(first.aborted);
    assert.equal(pending.size, 0);
    listen(() => next.promise);
    if (outcome === 'offline') {
      next.resolve('new');
      await settleList();
      old.reject(new TypeError('offline'));
      await settleList();
      assert.deepEqual(shown, ['new'], '普通旧请求断网不得清除新结果');
      continue;
    }
    if (outcome === 'success') old.resolve('old');
    else old.reject(outcome === 'denied' ? refusal : { status: 503 });
    await settleList();
    assert.equal(pending.size, 1);
    next.resolve('new');
    await settleList();
    assert.deepEqual(shown, outcome === 'denied' ? [] : ['new']);
    assert.equal(pending.size, 0);
  }
});

test('切对象必须清理表格实例状态，返回有效结果可复用，手机不执行分组查询', () => {
  const service = guide('service', 'request-reuse');
  assert.match(service, /手机[^。\n]*普通[^。\n]*分组/);
  assert.match(service, /在途 PATCH[^。\n]+旧版/);
  assert.match(service, /旧页面[^。\n]+失效/);
  for (const name of ['preset-and-data-flow', 'canvas-table-flow']) {
    const doc = guide('group', name);
    assert.doesNotMatch(doc, /request root groups? page 1/i);
    assert.ok(doc.includes('request-reuse.md') && doc.includes('已完成'), name);
  }
  assert.doesNotMatch(read('make-app-group/SKILL.md'), /first request the root group page/);
  assert.doesNotMatch(guide('sort', 'preset-and-data-flow'), /-> request records\s*\n/);
  assert.doesNotMatch(guide('filter', 'preset-integration'), /save success updates applied state and reloads records/);
});

// Exercise the documented IAM body against the existing conformance model.
// Exact membership here simulates the filter only, never the IAM policy engine.
test('IAM 示例仅覆盖已登记的七类消费点，精确筛选不能静默丢掉通配拒绝或非法行', async () => {
  const doc = guide('permission', 'service-principal-permission');
  const json = doc.match(/<!-- app-permission-filter -->\s*```json\n([\s\S]*?)```/)?.[1];
  assert.ok(json, '缺少可执行的受约束请求示例');
  const { scope, filter } = JSON.parse(json);
  assert.equal(scope, 'make://<tenantId>/meta/app/<appKey>');
  const keys = ['meta.entity.read', 'meta.field.read', 'data.record.read', 'data.record.create',
    'data.record.update', 'data.record.delete', 'data.record.bulkUpdate'];
  assert.ok(keys.every(isRegisteredPermission));
  assert.deepEqual(JSON.parse(json), { scope, filter: { expression: "permissionKey in ['" + keys.join("', '") + "']" } });
  for (const term of ['等价', '通配', '未证明', '拒绝', '不可分类']) assert.ok(doc.includes(term), term);
  const model = await import('data:text/javascript,' + encodeURIComponent(correctAdapterSource));
  const app = 'make://tenant-1/meta/app/TestApp';
  const row = (permissionKey, overrides) => ({ resource: app, effect: 'allow', permissionKey, fieldAccess: {}, ...overrides });
  const decisions = permissions => {
    const access = model.normalizeAccess({ principal: 'fixture', scope: app, permissions });
    return ['orders', 'private'].map(entity => ({
      operations: keys.map(key => model.canUseEntityOperation(access, entity, key)),
      fields: ['title', 'cost'].map(field => [
        model.canReadEntityField(access, entity, field),
        model.canCreateEntityField(access, entity, field),
        model.canUpdateEntityField(access, entity, field),
        model.canUpdateEntityField(access, entity, field, 'data.record.bulkUpdate'),
      ]),
      states: access.permissions.map(p => p.fieldAccess),
    }));
  };
  const select = rows => rows.filter(row => keys.includes(row.permissionKey));
  const full = [
    ...keys.map(key => row(key, key === 'data.record.update' ? { fieldAccess: { title: ['readonly', 'editable'], '*': ['hidden'] } } : {})),
    row('data.record.delete', { resource: app + '/entity/private', effect: 'deny' }),
    row('iam.role.read'), row('meta.app.update'),
  ];
  const baseline = decisions(full);
  assert.deepEqual(baseline[0].fields, [[true, true, true, true], [true, true, false, true]]);
  assert.equal(baseline[1].operations[keys.indexOf('data.record.delete')], false);
  assert.deepEqual(decisions(select(full)), baseline);
  const noDeny = select(full).filter(row => row.effect !== 'deny');
  assert.notDeepEqual(decisions(noDeny), baseline);
  const missingState = select(full).map(p => p.permissionKey !== 'data.record.update' ? p :
    { ...p, fieldAccess: { title: ['readonly'], '*': ['hidden'] } });
  assert.notDeepEqual(decisions(missingState), baseline);
  for (const extra of [
    row('data.record.*', { effect: 'deny' }),
    row('*.record.update', { effect: 'deny', resource: app + '/entity/*' }),
    row('meta.field'), row('iam.role.read', { resource: '?' }),
  ]) {
    const raw = full.concat(extra);
    assert.notDeepEqual(decisions(select(raw)), decisions(raw), extra.permissionKey);
  }
  const createOnly = [row('data.record.create', { fieldAccess: { '*': ['hidden'] } })];
  assert.deepEqual(decisions(createOnly)[0].operations, keys.map(key => key === 'data.record.create'));
  assert.deepEqual(decisions(createOnly)[0].fields[0], [false, false, false, false]);
  const updateDenied = full.concat(row('data.record.update', { effect: 'deny' }));
  assert.deepEqual(decisions(select(updateDenied))[0].fields[0], [true, true, false, true]);
  assert.equal(decisions(select(updateDenied))[0].operations[keys.indexOf('data.record.update')], false);
  const wildcardAllow = [row('*.*.*')];
  assert.notDeepEqual(decisions(select(wildcardAllow)), decisions(wildcardAllow));
});

test('复用验收覆盖隐藏列表和审批恢复中的普通读取，保留独立授权', () => {
  const matrix = guide('service', 'request-reuse').split('## 验收矩阵')[1];
  assert.match(matrix, /手机直达.*隐藏列表.*0.*可见列表/);
  assert.match(matrix, /审批.*重试.*Workflow.*普通详情.*拒读.*0/);
  assert.match(matrix, /被拒记录.*总数.*聚合/);
});

test('隔离复制的计数断言校验实际发起次数、先后、命中与下游读放大', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'request steps '));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, 'assert-read-step.mjs');
  copyFileSync(new URL('../skills/make-app-service/scripts/assert-read-step.mjs', import.meta.url), file);
  const { assertReadStep } = await import(pathToFileURL(file));
  const zero = { stage: 'reuse', browser: [], reads: [], downstream: [], expectedDownstream: [] };
  const first = { stage: 'enter', browser: ['permission', 'schema', 'preset:A', 'records:A'], reads: ['preset:A', 'records:A'],
    downstream: ['iam', 'meta', 'preset:A', 'data:A'], expectedDownstream: ['iam', 'meta', 'preset:A', 'data:A'] };
  const report = { stage: 'read', browser: ['query:A'], reads: ['query:A'],
    downstream: ['iam:start', 'meta', 'aggregate:A', 'iam:finish'],
    expectedDownstream: ['iam:start', 'meta', 'aggregate:A', 'iam:finish'] };
  const failed = { ...zero, stage: 'permission-failed', browser: ['permission'], downstream: ['iam'], expectedDownstream: ['iam'] };
  const schemaFailed = { ...failed, stage: 'schema-failed', browser: ['permission', 'schema'],
    downstream: ['iam', 'meta'], expectedDownstream: ['iam', 'meta'] };
  const schemaEntry = { ...schemaFailed, stage: 'enter' };
  const matrix = guide('service', 'request-reuse').split('## 验收矩阵')[1].split('\n');
  assert.ok(matrix.some(line=>/进入或恢复.*权限请求失败.*Schema 请求失败/.test(line)));
  for (const [stage, prefix, checks] of [
    ['supplement-permission', ['permission'], ['iam']],
    ['supplement-schema', ['schema'], ['meta']],
    ['supplement-both', ['permission', 'schema'], ['iam', 'meta']],
  ]) {
    const row = matrix.find(line => line.startsWith('|') && line.includes('`' + stage + '`'));
    assert.deepEqual(row?.split('|').slice(2, 4).map(cell => cell.trim()),
      ['permission', 'schema'].map(label => prefix.includes(label) ? '1' : '0'));
    const step = { stage, browser: [...prefix, 'records:B'], reads: ['records:B'],
      downstream: [...checks, 'data:B'], expectedDownstream: [...checks, 'data:B'] };
    assertReadStep(step);
    assertReadStep({stage,browser:prefix,reads:[],downstream:checks,expectedDownstream:checks});
    for (const browser of [['records:B'], ['records:B', ...prefix], [...prefix, ...step.browser]]) {
      assert.throws(() => assertReadStep({ ...step, browser }), { name: 'AssertionError' });
    }
    assert.throws(() => assertReadStep({ ...step, stage: 'read' }), { name: 'AssertionError' });
  }
  // 补查被拒时不再读 Schema 或业务。已知被拒时连补查也不发起。
  const stopped = { ...failed, stage: 'supplement-permission' };
  assertReadStep(stopped);
  const parallel = { ...first, reads: ['preset:A', ['records:A', 'summary:A']],
    browser: ['permission', 'schema', 'preset:A', 'summary:A', 'records:A'],
    downstream: [...first.downstream, 'aggregate:A'],
    expectedDownstream: ['iam', 'meta', 'preset:A', ['aggregate:A', 'data:A']] };
  const deniedPreset = { ...zero, stage: 'read', reads: ['preset:A'], browser: ['preset:A'],
    downstream: ['preset:A'], expectedDownstream: ['preset:A'] };
  // 页面尚无撤权信号时允许发起读取。Service 已拒绝，不能继续下游数据查询。
  const deniedAtService = { stage: 'read', browser: ['records:A'], reads: ['records:A'],
    downstream: ['iam'], expectedDownstream: ['iam'] };
  const reorderedLeaf = { ...zero, stage: 'read', reads: ['leaf:A'], browser: ['leaf:A'],
    downstream: ['records:A'], expectedDownstream: ['records:A'] };
  for (const valid of [first, schemaEntry, zero, report, failed, schemaFailed, deniedPreset, deniedAtService, reorderedLeaf, { ...zero, stage: 'blocked' },
    parallel,
    { ...report, downstream: ['iam', 'meta', 'aggregate:A', 'iam'], expectedDownstream: ['iam', 'meta', 'aggregate:A', 'iam'] },
    { ...report, reads: ['records:B'], browser: ['records:B'], downstream: ['data:B'], expectedDownstream: ['data:B'] }]) {
    assertReadStep(valid);
  }
  for (const wrong of [
    { ...stopped, browser: ['permission', 'schema'] },
    { ...stopped, browser: ['permission', 'records:B'] }, { ...stopped, stage: 'blocked' },
    { ...first, stage: 'supplement-both', browser: ['schema', 'permission', ...first.reads] },
    // 固定页面的独立能力请求和成功空授权均不能当作普通 Schema 进入。
    { ...zero, stage: 'enter', browser: ['permission', 'capabilities'],
      downstream: ['iam', 'iam', 'meta'], expectedDownstream: ['iam', 'iam', 'meta'] },
    { ...zero, stage: 'enter', browser: ['permission'], downstream: ['iam'], expectedDownstream: ['iam'] },
    { ...deniedPreset, browser: ['preset:A', 'records:A'] },
    { ...deniedPreset, downstream: ['preset:A', 'groups:A'] },
    { ...deniedAtService, downstream: ['iam', 'data:A'] },
    { ...deniedAtService, downstream: [] },
    { ...reorderedLeaf, browser: ['root:A', 'child:A', 'leaf:A'] },
    { ...first, browser: ['schema', 'permission', ...first.reads] },
    { ...first, browser: ['permission', 'records:A', 'schema', 'preset:A'] },
    { ...first, browser: ['permission', 'schema', 'records:A', 'preset:A'] },
    { ...parallel, browser: ['permission', 'schema', 'summary:A', 'preset:A', 'records:A'] },
    { ...parallel, reads: ['preset:A', ['summary:A', 'preset:A']] },
    { ...zero, stage: 'read', reads: [[]] },
    { ...zero, stage: 'read', reads: [['permission']], browser: ['permission'] },
    { ...first, browser: [...first.browser, 'preset:A'] },
    { ...first, browser: [...first.browser, 'permission', 'schema'] },
    { ...first, reads: ['preset:A', 'records:A', 'records:A'], browser: [...first.browser, 'records:A'] },
    { ...failed, browser: ['permission', 'schema'] },
    { ...schemaFailed, browser: [...schemaFailed.browser, 'records:A'] },
    { ...zero, browser: ['permission'] }, { ...zero, browser: ['records:A'] },
    { ...zero, stage: 'blocked', browser: ['query:A'], reads: ['query:A'] },
    { ...zero, downstream: ['iam'], expectedDownstream: ['iam'] },
    { ...zero, stage: 'read' }, { ...zero, stage: 'unknown' },
    { ...report, browser: ['permission', ...report.browser] }, { ...report, browser: ['schema', ...report.browser] },
    { ...report, downstream: report.downstream.slice(1, -1) },
    { ...report, browser: [] }, { ...report, browser: ['query:A', 'query:A'] },
    { ...report, browser: ['query:B'] }, { ...report, reads: ['schema'], browser: ['schema'] },
    { ...report, downstream: [...report.downstream, 'iam'] },
    { ...report, downstream: ['iam:start', 'meta', 'aggregate:A'] },
    { ...report, downstream: ['iam:start', 'meta', 'aggregate:B', 'iam:finish'] },
    { ...report, downstream: ['aggregate:A', 'iam:start', 'meta', 'iam:finish'] },
    { ...report, downstream: ['iam:start', 'meta', 'iam:finish', 'aggregate:A'] },
    { ...parallel, downstream: ['iam', 'meta', 'aggregate:A', 'preset:A', 'data:A'] },
    { ...report, expectedDownstream: [...report.expectedDownstream, []] },
    { ...report, expectedDownstream: [[report.expectedDownstream]] },
    { ...report, expectedDownstream: undefined }, { ...report, browser: [null] },
  ]) assert.throws(() => assertReadStep(wrong), { name: 'AssertionError' });
});
