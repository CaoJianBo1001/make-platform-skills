import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const skillRoot = new URL('skills/make-app-analytics/', root);

test('分发的分析指南只引用随 Skill 可取得的脚本', async () => {
  const files = [new URL('SKILL.md', skillRoot), ...(
    await readdir(new URL('references/', skillRoot))
  ).filter(name => name.endsWith('.md')).map(name => new URL(`references/${name}`, skillRoot))];
  for (const file of files) {
    const document = await readFile(file, 'utf8');
    for (const [script] of document.matchAll(/(?:[A-Za-z0-9_.-]+\/)*scripts\/[A-Za-z0-9_.-]+\.mjs\b/g)) {
      await assert.doesNotReject(access(new URL(script, skillRoot)),
        `${file.pathname}: ${script} 未随 Skill 交付，仓库维护命令应移出接入指南`);
    }
  }
});

test('仓库 CI 的实际制品与分析接入基线同版', async () => {
  const contract = await readFile(new URL('references/integration-contract.md', skillRoot), 'utf8');
  const baseline = contract.match(/@qfei-design\/make-app-analytics@(\d+\.\d+\.\d+)/)?.[1];
  assert.equal(baseline, '0.1.10');
  const workflow = await readFile(new URL('.github/workflows/skill-metadata-lint.yml', root), 'utf8');
  const checks = [...workflow.matchAll(
    /--package=@qfei-design\/make-app-analytics@(\S+).*\n\s*-- node --test-reporter=\.\/scripts\/ci\/case-reporter\.mjs scripts\/test-analytics-release-examples\.mjs (.*)/g,
  )];
  assert.deepEqual(checks.map(([, version, args]) => [version, args]), [
    [baseline, '--installed'],
    ['0.1.9', '--installed --legacy-019'],
  ]);
});

test('周展示独立命令须执行验收，缺少制品时明确跳过，错误路径不能返回成功', () => {
  const command = fileURLToPath(new URL('scripts/test-analytics-week-example.mjs', root));
  const run = directory => spawnSync(process.execPath, [command], {
    encoding: 'utf8',
    env: { ...process.env, MAKE_ANALYTICS_WEEK_PACKAGE_ROOT: directory },
  });
  const skipped = run('');
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.match(skipped.stdout, /跳过周展示运行时验收/);
  const missing = run(command + '.missing');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ENOENT/);
});
