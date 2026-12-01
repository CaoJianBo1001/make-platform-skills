import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOrdinaryRecordUpdate } from './ordinary-record-update.mjs';

const recordUrl = 'https://makeui-fixture.invalid/api/make/app/entities/contracts/records/contract-1';
const initialRecord = {
  title: '原合同',
  owner: 'person-42',
  approvedAt: '2026-11-08 14:07:59',
  period: { begin: '2026-11-01', end: '2026-12-31' },
  note: '原备注',
  reviewers: ['person-12', 'person-15'],
  quantity: 3,
  lockedValue: '只读值',
  hiddenValue: '不可见值',
};

// Explicitly local fixture for a verified sparse PATCH contract. No fetch or external writes.
function localService() {
  let record = structuredClone(initialRecord);
  const writes = [];
  const serverWritable = new Set(['title', 'owner', 'approvedAt', 'period', 'note', 'reviewers', 'quantity']);
  return {
    writes,
    async handle(request) {
      assert.equal(request.url, recordUrl);
      if (request.method === 'GET') return Response.json(record);
      assert.equal(request.method, 'PATCH');
      assert.equal(request.headers.get('content-type'), 'application/json');
      const body = await request.text();
      const { data } = JSON.parse(body);
      for (const key of Object.keys(data)) assert.ok(serverWritable.has(key), `不允许写入 ${key}`);
      writes.push(body);
      record = { ...record, ...data };
      return Response.json({ ok: true });
    },
  };
}

function update(changedValues, overrides = {}) {
  return buildOrdinaryRecordUpdate({
    changedValues: new Map(changedValues),
    visibleKeys: new Set(['title', 'owner', 'approvedAt', 'period', 'note', 'reviewers', 'quantity', 'lockedValue']),
    editableKeys: new Set(['title', 'owner', 'approvedAt', 'period', 'note', 'reviewers', 'quantity']),
    encodeFieldValue: (key, value) => {
      if (value !== null) return value;
      if (key === 'note') return '';
      if (key === 'reviewers') return [];
      return null;
    },
    ...overrides,
  });
}

async function save(service, body) {
  if (body === undefined) return;
  const response = await service.handle(new Request(recordUrl, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  assert.deepEqual(await response.json(), { ok: true });
}

async function read(service) {
  const response = await service.handle(new Request(recordUrl));
  return response.json();
}

test('仅修改合同名称，已有人员 ID、非零秒和日期区间在请求及回读均无变化', async () => {
  const service = localService();
  const encodeCalls = [];
  const body = update([['title', '改名后的合同']], {
    encodeFieldValue: (key, value) => {
      encodeCalls.push(key);
      return value;
    },
  });
  await save(service, body);
  assert.deepEqual(encodeCalls, ['title']);
  assert.deepEqual(service.writes.map(JSON.parse), [{ data: { title: '改名后的合同' } }]);
  assert.deepEqual(await read(service), { ...initialRecord, title: '改名后的合同' });
});

test('最新授权排除撤权、隐藏、只读字段，不传给值适配器', async () => {
  const service = localService();
  const encodeCalls = [];
  const body = update([
    ['title', '更新名称'], ['owner', null], ['lockedValue', '伪造'], ['hiddenValue', '伪造'],
  ], {
    // owner 刚失去写权限；故意传入仍含隐藏字段的旧可编辑项。
    editableKeys: new Set(['title', 'hiddenValue']),
    encodeFieldValue: (key, value) => {
      encodeCalls.push(key);
      return value;
    },
  });
  await save(service, body);
  assert.deepEqual(encodeCalls, ['title']);
  assert.deepEqual(service.writes.map(JSON.parse), [{ data: { title: '更新名称' } }]);
  assert.deepEqual(await read(service), { ...initialRecord, title: '更新名称' });
});

test('主动清空保留各字段允许的出参，0 不被当作空值', async () => {
  const service = localService();
  await save(service, update([['owner', null], ['note', null], ['reviewers', null], ['quantity', 0]]));
  assert.deepEqual(service.writes.map(JSON.parse), [{
    data: { owner: null, note: '', reviewers: [], quantity: 0 },
  }]);
  assert.deepEqual(await read(service), { ...initialRecord, owner: null, note: '', reviewers: [], quantity: 0 });
});

test('无有效编辑时不发请求，编码丢失明确意图时停止提交', async () => {
  const service = localService();
  await save(service, update([]));
  await save(service, update([['lockedValue', null]]));
  assert.deepEqual(service.writes, []);
  assert.deepEqual(await read(service), initialRecord);
  assert.throws(
    () => update([['owner', null]], { encodeFieldValue: () => undefined }),
    /owner/,
  );
});

test('编码出口拒绝顶层和嵌套非有限数值，防止被 JSON 序列化为清空', () => {
  for (const encoded of [NaN, Infinity, -Infinity, { nested: [0, { amount: NaN }] }]) {
    assert.throws(
      () => update([['quantity', encoded]]),
      /quantity.*有限/,
    );
  }
});
