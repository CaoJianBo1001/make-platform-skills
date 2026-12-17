import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

for (const layout of ['runtime only', 'makecli 0.7.9', 'old guide present', 'paired Skills']) {
  test(`runtime delivery handoff: ${layout}`, t => {
    const root = mkdtempSync(join(tmpdir(), 'runtime delivery '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const entry = join(root, 'make-app-runtime', 'SKILL.md');
    mkdirSync(dirname(entry));
    cpSync(new URL('../skills/make-app-runtime/SKILL.md', import.meta.url), entry);
    const cli = join(root, 'makecli');
    if (layout === 'paired Skills') {
      cpSync(new URL('../skills/makecli/', import.meta.url), cli, { recursive: true });
    } else if (layout !== 'runtime only') {
      mkdirSync(cli);
      const old = layout === 'old guide present';
      writeFileSync(join(cli, 'SKILL.md'), `---\nname: makecli\nmetadata:\n  version: ${old ? '0.7.14' : '0.7.9'}\n---\n`);
      if (old) {
        mkdirSync(join(cli, 'references'));
        writeFileSync(join(cli, 'references/app-code-delivery.md'), '# Older delivery guide\n');
      }
    }
    const runtime = readFileSync(entry, 'utf8');
    const target = runtime.match(/\]\(([^)]+\/app-code-delivery\.md)\)/)?.[1];
    assert.ok(target, 'runtime must link to the distributed guide');
    const available = existsSync(resolve(dirname(entry), target));
    assert.equal(available, layout === 'paired Skills' || layout === 'old guide present');
    assert.match(runtime, /skills read[^\n]*(?:embedded|snapshot)/i);
    const minimum = runtime.match(/makecli[^\n]*?\b(0\.7\.\d+) or later\b/i)?.[1];
    assert.ok(minimum, '已有旧指南时也要核对交付合同版本');
    const installed = existsSync(join(cli, 'SKILL.md')) ? readFileSync(join(cli,'SKILL.md'),'utf8').match(/version: (\S+)/)?.[1] : '';
    const usable = available && installed.localeCompare(minimum, 'en', {numeric:true}) >= 0;
    assert.equal(usable, layout === 'paired Skills');
    if (!usable) {
      assert.match(runtime, /if [^.!?\n]{0,60}(?:missing|absent|unavailable)/i);
      assert.match(runtime, /same channel[^.!?\n]*same installation scope/i);
      assert.match(runtime, /`makecli skills install makecli`/);
      assert.match(runtime, /non.interactive[^.]*`--yes`/i);
      assert.match(runtime, /--skill makecli/);
      assert.match(runtime, /--global` only for (?:an? )?global install/i);
    }
  });
}
