import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Expectations are independent of the registration and of the simulated answers.
const count = { aggregate: 'count', alias: 'records' };
const totals = [count, { aggregate: 'sum', alias: 'amount', fieldKey: 'metric_a' },
  { aggregate: 'avg', alias: 'average', fieldKey: 'metric_a' }];
const expectedRequest = field => ({
  appKey: 'test', entityKey: 'sample_record', group: [], sort: [], pagination: { page: 1, size: 10 },
  aggregates: field ? [count] : totals,
  ...(field && { filter: { expression: '((' + field + ' != null))' } }),
});

// Exercise the distributed registration with the published server, not a copy of its planner.
export async function verifyAggregatePlan({ createDashboardService, createAnalysisService }, adaptDecision = value => value) {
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
  const events = [];
  let deliveryAnswer = true;
  // Count at the simulated IAM port, separately from the server's guard callbacks.
  const readAccess = (stage, signal) => {
    events.push({ stage, signal });
    if (!allowed || (revokeDuringQuery && queries.length > 0)) return false;
    return stage === 'delivery' ? deliveryAnswer : true;
  };
  let samples, workbench;
  // Each version uses one signal per source, plus the workbench signal for final delivery.
  // Compare each source independently so concurrent sources may interleave.
  const checkExecution = fields => {
    assert.deepEqual([sessions, entityReads, queries.length], [1, 1, fields.length],
      workbench ? 'workbench budget' : 'independent source budget');
    const byFilter = body => body.filter?.expression ?? '';
    const order = (a, b) => byFilter(a).localeCompare(byFilter(b));
    assert.deepEqual(queries.toSorted(order), fields.map(expectedRequest).sort(order), 'aggregate request');
    assert.equal(events[0]?.stage, 'open');
    if (workbench) assert.equal(events.at(-1)?.stage, 'delivery', 'delivery verification order');
    const sourceEvents = events.slice(1, workbench ? -1 : undefined);
    assert.ok(sourceEvents.every(e => e.signal && e.stage !== 'delivery'), 'delivery verification count');
    const sources = Map.groupBy(sourceEvents, e => e.signal);
    assert.equal(sources.size, fields.length, 'source verification count');
    for (const trace of sources.values()) {
      assert.deepEqual(trace.map(e => e.stage), ['check', 'check', 'send', 'receive', 'check', 'check'],
        'source verification order');
    }
  };
  const host = {
    async openSession(dashboardSignal) {
      sessions++;
      const initial = readAccess('open');
      return {
        identity: { tenantId: 'test', appKey: 'test', principal: 'reader', permissionVersion: '1' },
        timeZone: scope.timeZone,
        async assertActive(signal) {
          const stage = workbench && signal === dashboardSignal ? 'delivery' : 'check';
          return initial && !signal.aborted && adaptDecision(readAccess(stage, signal));
        },
        async getEntity() {
          entityReads++;
          return { canRead: allowed, fields, filterFields: fields };
        },
        async aggregate(body, signal) {
          events.push({ stage: 'send', signal });
          queries.push(structuredClone(body));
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
          await Promise.resolve();
          events.push({ stage: 'receive', signal });
          return { code: 200, data: [row], pagination: { ...body.pagination, total: 1 } };
        },
      };
    },
  };
  const options = {
    scopes: [scope], host,
    limits: { pageSize: 10, maxGroups: 100, timeoutMs: 3000 }, logger: { info() {}, error() {} },
  };
  const service = createDashboardService({ ...options, analyses, registrations: [dashboard] });
  const single = createAnalysisService({ ...options, registrations: analyses });
  const execute = (executor = service, definition = dashboard) => {
    sessions = entityReads = 0;
    workbench = executor === service;
    events.length = queries.length = 0;
    return executor.execute(definition.id, { definitionVersion: definition.definitionVersion });
  };
  // Independent answers for each new execution, including null vs zero.
  for (const expected of [
    { metricA: [0, 10, 20, null], metricB: [null, 0, null, null],
      total: { records: 4, amount: 30, average: 10 }, a: [3, 1, 25], b: [1, 3, 75] },
    { metricA: [0, 10, 20, 18], metricB: [null, 0, null, null],
      total: { records: 4, amount: 48, average: 12 }, a: [4, 0, 0], b: [1, 3, 75] },
    { metricA: [null, null], metricB: [0, 1],
      total: { records: 2, amount: null, average: null }, a: [0, 2, 100], b: [2, 0, 0] },
    { metricA: [], metricB: [],
      total: { records: 0, amount: null, average: null }, a: [0, 0, null], b: [0, 0, null] },
  ]) {
    samples = { metricA: expected.metricA, metricB: expected.metricB };
    const result = await execute();
    checkExecution([null, 'metric_a', 'metric_b']);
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
    // Replay the same sources as independent executions, including the repeated total.
    for (const { key, analysisId } of dashboard.sources) {
      const { definition } = analyses.find(item => item.definition.id === analysisId);
      const source = await execute(single, definition);
      checkExecution([{ valid_a: 'metric_a', valid_b: 'metric_b' }[key] ?? null]);
      assert.deepEqual(source.rows, result.sources[key].rows);
      assert.deepEqual(source.coverage, result.sources[key].coverage);
    }
  }
  allowed = false;
  await assert.rejects(execute(), { code: 'CONTEXT_CHANGED' });
  assert.equal(queries.length, 0);
  allowed = true;
  revokeDuringQuery = true;
  await assert.rejects(execute(), { code: 'CONTEXT_CHANGED' });
  assert.ok(queries.length > 0, 'the guard must also discard results after work has started');
  revokeDuringQuery = false;
  for (deliveryAnswer of [false, 'false', 'true', 1, {}, null, undefined]) {
    await assert.rejects(execute(), { code: 'CONTEXT_CHANGED' });
    checkExecution([null, 'metric_a', 'metric_b']);
  }
}
