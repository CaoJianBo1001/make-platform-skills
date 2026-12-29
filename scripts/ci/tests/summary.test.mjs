import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonSummary } from '../comparison-summary.mjs';

test('大量既有差异和提示不能淹没末尾的新失败，复验命令不得截断', () => {
  const row = {
    id: 'release.filtered-test',
    before: { status: 'unsupported' },
    after: { status: 'fail', diagnostics: ['unmatched=0'] },
    classification: 'new-failure',
    expected: 'test',
    reproduce: 'node scripts/ci/replay.mjs "$BASE" "$CANDIDATE" release.filtered-test',
  };
  const many = Array.from({ length: 60 }, () => ({
    ...row,
    id: 'runtime.outdir',
    classification: 'existing',
    reproduce: 'x'.repeat(10100),
  }));
  const text = comparisonSummary([...many, row], ['<test>']);
  assert.ok(text.includes('new-failure release.filtered-test'));
  assert.ok(text.includes(row.reproduce));
  assert.ok(text.includes('unmatched=0'));
  assert.ok(text.includes('&lt;test&gt;'));
  assert.ok(text.includes('省略'));
  assert.ok(!text.includes('xxxx'));
});
