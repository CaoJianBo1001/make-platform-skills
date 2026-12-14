import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

for (const layout of ['runtime only', 'makecli 0.7.9', 'paired Skills']) {
  test(`runtime delivery handoff: ${layout}`, t => {
    const root = mkdtempSync(join(tmpdir(), 'runtime delivery '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const entry = join(root, 'make-app-runtime', 'SKILL.md');
    mkdirSync(dirname(entry));
    cpSync(new URL('../skills/make-app-runtime/SKILL.md', import.meta.url), entry);
    const cli = join(root, 'makecli');
    if (layout === 'paired Skills') {
      cpSync(new URL('../skills/makecli/', import.meta.url), cli, { recursive: true });
    } else if (layout === 'makecli 0.7.9') {
      mkdirSync(cli);
      writeFileSync(join(cli, 'SKILL.md'), '---\nname: makecli\nmetadata:\n  version: 0.7.9\n---\n');
    }
    const runtime = readFileSync(entry, 'utf8');
    const target = runtime.match(/\]\(([^)]+\/app-code-delivery\.md)\)/)?.[1];
    assert.ok(target, 'runtime must link to the distributed guide');
    const available = existsSync(resolve(dirname(entry), target));
    assert.equal(available, layout === 'paired Skills');
    if (!available) {
      assert.match(runtime, /if [^.!?\n]{0,60}(?:missing|absent|unavailable)/i);
      assert.match(runtime, /same channel[^.!?\n]*same installation scope/i);
      assert.match(runtime, /`makecli skills install makecli`/);
      assert.match(runtime, /non.interactive[^.]*`--yes`/i);
      assert.match(runtime, /--skill makecli/);
      assert.match(runtime, /--global` only for (?:an? )?global install/i);
    }
  });
}
