import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COMPARISON_CASE_IDS } from '../compare.mjs';
import { applicabilityFor } from '../comparison-contract.mjs';
import { pocCases } from '../probes/poc.mjs';
import { reuse } from '../probes/reuse.mjs';

const cases = [...pocCases, reuse];
const registry = new URL('../../../ci/poc-evidence.json', import.meta.url);
const readEvidence = () => JSON.parse(readFileSync(registry, 'utf8'));

// Object key order and editorial changes do not change the behavior under test.
function contractHash({ id, output, control }, recordSha256) {
  const canonical = (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value;
  const json = JSON.stringify({ id, output, control, rule: applicabilityFor(id), recordSha256 }, canonical);
  return createHash('sha256').update(json).digest('hex');
}

function checkEvidence(rows) {
  const ids = cases.map(({ id }) => id).sort();
  assert.deepEqual(rows.map(({ id }) => id).sort(), ids, '真实应用证据必须和场景一一对应');
  const records = new Set();
  for (const scenario of cases) {
    const { id } = scenario;
    const row = rows.find((entry) => entry.id === id);
    assert.equal(row.contractSha256, contractHash(scenario, row.recordSha256), id + ' 的预期、适用范围或记录变化，需核对实测证据');
    assert.match(row.recordSha256, /^[a-f0-9]{64}$/, id);
    assert.ok(!records.has(row.recordSha256), id + ' 缺少独立的场景记录');
    records.add(row.recordSha256);
    for (const key of ['application', 'observed', 'fault']) {
      assert.ok(typeof row[key] === 'string' && row[key].trim(), id + ' 缺少 ' + key);
    }
  }
}

test('每条受控应用对照和条件订阅均须有对应的真实 POC 实测记录', () => {
  const registered = COMPARISON_CASE_IDS.filter((id) => id.startsWith('poc.') || id === reuse.id);
  assert.deepEqual(registered.sort(), cases.map(({ id }) => id).sort());
  checkEvidence(readEvidence());
});

test('漏项、复用其他场景的证据、预期变化和缺少反例都不能通过登记检查', () => {
  const rows = readEvidence();
  assert.throws(() => checkEvidence(rows.slice(1)), /一一对应/);
  const swapped = structuredClone(rows);
  [swapped[0].recordSha256, swapped[1].recordSha256] = [rows[1].recordSha256, rows[0].recordSha256];
  assert.throws(() => checkEvidence(swapped), { code: 'ERR_ASSERTION' });
  for (const key of ['recordSha256', 'contractSha256', 'fault']) {
    const changed = structuredClone(rows);
    changed[1][key] = key === 'fault' ? ' ' : rows[0][key];
    assert.throws(() => checkEvidence(changed), { code: 'ERR_ASSERTION' });
  }
});
