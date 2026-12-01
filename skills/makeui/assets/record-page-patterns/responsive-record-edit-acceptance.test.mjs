import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertResponsiveRecordEdit } from './responsive-record-edit-acceptance.mjs';

function harness(fault) {
  const expected = {
    recordId: 'contract-1',
    query: '在履行',
    draft: '修改后的名称',
    payload: { data: { title: '修改后的名称' } },
    persisted: { title: '修改后的名称', period: { begin: '2026-11-01', end: '2026-12-31' } },
  };
  const state = {
    recordId: expected.recordId, query: expected.query, draft: expected.draft,
    width: 767, mode: 'mobile', reads: 3, writes: 0,
  };

  return {
    async resize(width) {
      state.width = fault === 'wrong-container' ? width + 1 : width;
      state.mode = width === 768 ? 'tablet' : 'mobile';
      if (fault === 'lost-draft') state.draft = '旧名称';
      if (fault === 'lost-query') state.query = '';
      if (fault === 'wrong-record') state.recordId = 'contract-2';
      if (fault === 'duplicate-query') state.reads++;
      if (fault === 'write-on-resize') state.writes++;
    },
    read: () => state,
    async save() {
      state.writes += fault === 'duplicate-save' ? 2 : fault === 'omitted-save' ? 0 : 1;
      state.reads++; // 保存完成后允许重新读取。
      if (fault === 'no-evidence') return undefined;
      return {
        recordId: fault === 'wrong-save-target' ? 'contract-2' : 'contract-1',
        payload: fault === 'stale-payload' ? { data: { title: '旧名称' } } : { data: { title: '修改后的名称' } },
        succeeded: fault !== 'failed-save',
        readback: {
          recordId: fault === 'wrong-readback-target' ? 'contract-2' : 'contract-1',
          fields: {
            title: fault === 'stale-readback' ? '旧名称' : '修改后的名称',
            period: { end: '2026-12-31', begin: '2026-11-01' },
            owner: 'person-1',
          },
        },
      };
    },
    expected,
  };
}

test('767→768→767 保留同一记录、查询与未保存名称，普通保存只发一次写入', async () => {
  await assertResponsiveRecordEdit(harness());
});

for (const key of ['recordId', 'query', 'draft']) {
  test(`预期与实测同时漏掉 ${key} 时仍拒绝验收`, async () => {
    const scenario = harness();
    delete scenario.expected[key];
    delete scenario.read()[key];
    const save = scenario.save;
    scenario.save = async () => {
      const evidence = await save();
      if (key === 'recordId') {
        delete evidence.recordId;
        delete evidence.readback.recordId;
      }
      return evidence;
    };
    await assert.rejects(assertResponsiveRecordEdit(scenario), /独立提供.*记录 ID.*查询.*输入/);
  });
}

for (const [fault, message] of [
  ['wrong-container', /容器宽度/],
  ['lost-draft', /未保存输入/],
  ['lost-query', /查询/],
  ['wrong-record', /记录/],
  ['duplicate-query', /读取/],
  ['write-on-resize', /写入/],
  ['duplicate-save', /一次/],
  ['omitted-save', /一次/],
  ['no-evidence', /保存证据/],
  ['wrong-save-target', /保存目标/],
  ['stale-payload', /请求载荷/],
  ['failed-save', /业务成功/],
  ['wrong-readback-target', /回读记录/],
  ['stale-readback', /回读字段.*title/],
]) {
  test(`断点组合验收拒绝 ${fault}`, async () => {
    await assert.rejects(assertResponsiveRecordEdit(harness(fault)), message);
  });
}
