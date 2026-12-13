import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('AGENTS.md 不包含按日期追加的变更记录', async () => {
  const guidance = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8');
  const entry = /^\s*(?:#{1,6}\s+|[-*+]\s+)?\d{4}-\d{2}-\d{2}(?:[：:]|\s|$)/;
  const index = guidance.split(/\r?\n/).findIndex(line => entry.test(line));
  assert.equal(index, -1, `AGENTS.md 第 ${index + 1} 行含日期条目，请将变更记录写入 CHANGELOG.md`);
});
