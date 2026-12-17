import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const skill = await readFile(new URL('../skills/makecli/SKILL.md', import.meta.url), 'utf8');
const command = skill.match(/`(makecli configure verify[^`]+)`/)?.[1];
assert.ok(command, '远端预检须提供可执行的命令形状');

// CLI 是外部边界：只记录文档实际传入的选择，不访问凭据或 Make 环境。
const recorder = `
  const args = process.argv.slice(1);
  const option = (flag, fallback) => {
    const index = args.indexOf(flag);
    return index < 0 ? fallback : args[index + 1];
  };
  process.stdout.write(JSON.stringify({
    context: option('--context', 'production'),
    profile: option('--profile', 'default'),
    operation: args.slice(0, 2),
  }));
`;

for (const selection of [
  { context: 'dev', profile: 'analytics_review' },
  { context: 'test', profile: 'qa_review' },
]) {
  test(`文档预检沿用任务选择 ${selection.context}/${selection.profile}`, () => {
    const argv = command.replaceAll('<context>', selection.context)
      .replaceAll('<profile>', selection.profile).trim().split(/\s+/).slice(1);
    const result = spawnSync(process.execPath, ['-e', recorder, '--', ...argv], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ...selection, operation: ['configure', 'verify'] });
  });
}

test('预检示例在精简 JSON 时保留升级提示，过滤凭据', t => {
  const filter = skill.match(/`jq '([^']+)'`/)?.[1];
  assert.ok(filter?.includes('._notice.update'), '预检示例须保留顶层更新提示');
  const update = { current: '0.5.21', latest: '0.5.24', command: 'makecli update' };
  for (const [valid, source, notice] of [[true, 'credentials'], [false, 'env', { update }], [false, 'flag']]) {
    const input = JSON.stringify({ valid, source, token: 'test-only', message: 'local diagnostic', _notice: notice });
    const result = spawnSync('jq', [filter], { input, encoding: 'utf8' });
    if (result.error?.code === 'ENOENT') return t.skip('未安装可选工具 jq');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { valid, source, update: notice?.update ?? null });
  }
});

test('过期凭据按 verify 的有效来源恢复', () => {
  for (const [source, action] of [
    ['flag', /(?:replace|remove|drop)[^\n]*--access-token/i],
    ['env', /(?:replace|remove|unset)[^\n]*MAKE_ACCESS_TOKEN/i],
    ['credentials', /makecli login --context <context> --profile <profile>/],
  ]) {
    const row = skill.split('\n').find(line => line.startsWith('| `' + source + '` |'));
    assert.match(row ?? '', action, `source=${source} 应修复实际生效的凭据`);
  }
});

test('环境准备只为 profile 凭据进入引导登录', async () => {
  const setup = await readFile(new URL('../skills/make-env-setup/SKILL.md', import.meta.url), 'utf8');
  const section = setup.split('## Verify Token With Guided Login')[1].split('## Initialize App Project Folder')[0];
  const beforeLogin = section.split('makecli login')[0];
  assert.match(beforeLogin, /(?:supplied|explicit) token override/i);
  assert.match(beforeLogin, /(?:network|connection)[^.!?]*keep[^.!?]*credentials/i);
  assert.match(beforeLogin, /`flag`.*`env`/);
  assert.match(beforeLogin, /only (?:when|for).*profile credentials/i);
});

test('列表拒绝与失效凭据分开，目标权限仍须核验', async () => {
  const setup = await readFile(new URL('../skills/make-env-setup/SKILL.md', import.meta.url), 'utf8');
  assert.doesNotMatch(skill, /Continue remote operations only when `valid` is true/i);
  assert.match(skill, /403[^\n]*(?:list|列表)/i);
  assert.match(skill, /makecli whoami --context <context> --profile <profile> --output json/);
  assert.match(skill, /目标[^\n]*403[^\n]*(?:停止|拒绝)|403[^\n]*target[^\n]*stop/i);
  assert.match(setup, /403[^\n]*(?:pre-flight-check|whoami)/i);
});
