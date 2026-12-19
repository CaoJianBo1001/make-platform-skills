import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Exercise the distributed registration with the published server, not a copy of its planner.
export async function verifyAggregatePlan({ createDashboardService }) {
  const file = new URL('../../skills/make-app-service/references/aggregate-query-planning.md', import.meta.url);
  const code = (await readFile(file, 'utf8')).match(/<!-- aggregate-query-plan -->\s*```js\n([\s\S]*?)```/)?.[1];
  assert.ok(code);
  const { scope, analyses, dashboard } = await import('data:text/javascript,' + encodeURIComponent(code));
  const fields = ['metric_a', 'metric_b'].map(key => ({
    key, type: 'Make.Field.Number', readable: true, capabilities: { aggregable: true },
  }));
  let allowed = true;
  let revokeDuringQuery = false;
  let sessions = 0;
  let entityReads = 0;
  const queries = [];
  let samples;
  const host = {
    async openSession() {
      sessions++;
      return {
        identity: { tenantId: 'test', appKey: 'test', principal: 'reader', permissionVersion: '1' },
        timeZone: scope.timeZone,
        async assertActive(signal) {
          return allowed && !signal.aborted && !(revokeDuringQuery && queries.length > 0);
        },
        async getEntity() {
          entityReads++;
          return { canRead: allowed, fields, filterFields: fields };
        },
        async aggregate(body) {
          queries.push(body);
          const { metricA, metricB } = samples;
          const filled = metricA.filter(value => value !== null);
          const amount = filled.length ? filled.reduce((sum, value) => sum + value, 0) : null;
          const values = {
            all: { records: metricA.length, amount, average: filled.length ? amount / filled.length : null },
            '((metric_a != null))': { records: filled.length },
            '((metric_b != null))': { records: metricB.filter(value => value !== null).length },
          };
          const row = values[body.filter?.expression ?? 'all'];
          assert.ok(row);
          return { code: 200, data: [row], pagination: { ...body.pagination, total: 1 } };
        },
      };
    },
  };
  const service = createDashboardService({
    scopes: [scope], analyses, registrations: [dashboard], host,
    limits: { pageSize: 10, maxGroups: 100, timeoutMs: 3000 }, logger: { info() {}, error() {} },
  });
  const execute = () => service.execute(dashboard.id, { definitionVersion: dashboard.definitionVersion });
  // Independent answers for each new execution, including null vs zero.
  for (const [index, expected] of [
    { metricA: [0, 10, 20, null], metricB: [null, 0, null, null],
      total: { records: 4, amount: 30, average: 10 }, a: [3, 1, 25], b: [1, 3, 75] },
    { metricA: [0, 10, 20, 18], metricB: [null, 0, null, null],
      total: { records: 4, amount: 48, average: 12 }, a: [4, 0, 0], b: [1, 3, 75] },
    { metricA: [null, null], metricB: [0, 1],
      total: { records: 2, amount: null, average: null }, a: [0, 2, 100], b: [2, 0, 0] },
    { metricA: [], metricB: [],
      total: { records: 0, amount: null, average: null }, a: [0, 0, null], b: [0, 0, null] },
  ].entries()) {
    samples = { metricA: expected.metricA, metricB: expected.metricB };
    queries.length = 0;
    const result = await execute();
    assert.equal(sessions, index + 1);
    assert.equal(entityReads, index + 1);
    assert.deepEqual(queries.map(q => q.filter?.expression ?? 'all').sort(),
      ['((metric_a != null))', '((metric_b != null))', 'all']);
    const count = { aggregate: 'count', alias: 'records' };
    for (const body of queries) {
      assert.equal(body.appKey, 'test');
      assert.equal(body.entityKey, 'sample_record');
      assert.deepEqual(body.group, []);
      assert.deepEqual(body.pagination, { page: 1, size: 10 });
      assert.deepEqual(body.aggregates, body.filter ? [count] : [count,
        { aggregate: 'sum', alias: 'amount', fieldKey: 'metric_a' },
        { aggregate: 'avg', alias: 'average', fieldKey: 'metric_a' },
      ]);
    }
    for (const [name, row] of Object.entries({
      total_a: expected.total, total_b: expected.total,
      valid_a: { records: expected.a[0] }, valid_b: { records: expected.b[0] },
    })) {
      const source = result.sources[name];
      assert.deepEqual(source.rows, [row]);
      assert.deepEqual(source.coverage, { kind: 'complete', returnedGroups: 1, totalGroups: 1 });
    }
    const metrics = new Map(result.metrics.map(m => [m.key, m]));
    assert.equal(result.metrics.length, 6);
    assert.equal(metrics.size, 6, 'duplicate metric key');
    for (const field of ['a', 'b']) {
      for (const [i, suffix] of ['valid', 'missing', 'missingRate'].entries()) {
        const metric = metrics.get('quality_' + field + '_' + suffix);
        const value = expected[field][i];
        assert.ok(metric);
        assert.equal(metric.value, value);
        assert.equal(metric.status, value === null ? 'unavailable' : 'ready');
      }
    }
  }
  queries.length = 0;
  allowed = false;
  await assert.rejects(execute(), { code: 'CONTEXT_CHANGED' });
  assert.equal(queries.length, 0);
  allowed = true;
  revokeDuringQuery = true;
  await assert.rejects(execute(), { code: 'CONTEXT_CHANGED' });
  assert.ok(queries.length > 0, 'the guard must also discard results after work has started');
}
