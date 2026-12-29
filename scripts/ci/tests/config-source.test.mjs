import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { configSourceCases, configSources, evaluateConfigSources } from '../probes/config-source.mjs';

const pass = "console.log('make-ai-assistant project audit: STATIC PREFLIGHT PASS; ok')";
const reject = `
  console.error('make-ai-assistant project audit: FAIL');
  console.error('- agent_id_external_source: apps/ui/src/entry.tsx');
  process.exitCode = 1;
`;
const read = `
  import { readFileSync } from 'node:fs';
  import { join } from 'node:path';
  const entry = readFileSync(join(process.argv[2], 'apps/ui/src/entry.tsx'), 'utf8');
`;

function fixture(t, body) {
  const root = mkdtempSync(join(tmpdir(), 'config audit '));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const scripts = join(root, 'skills/make-ai-assistant/scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'audit-make-ai-assistant-project.mjs'), body);
  const modules = join(root, 'trusted');
  for (const [name, version] of [
    ['@qfei-design/make-ai-assistant', '0.4.10'],
    ['typescript', '5.9.3'],
  ]) {
    mkdirSync(join(modules, name), { recursive: true });
    writeFileSync(join(modules, name, 'package.json'), JSON.stringify({ name, version }));
  }
  return async (options = {}) => {
    const work = mkdtempSync(join(root, 'work '));
    const rows = await configSources(root, work, { modules, ...options });
    assert.ok(!JSON.stringify(rows).includes(root));
    assert.equal(rows.length, configSourceCases.length);
    return Object.fromEntries(rows.map((row) => [row.id.slice('config.'.length), row.status]));
  };
}

test('显式传入的外部配置有多种等价写法，正常和无关输入都必须保留', async (t) => {
  const run = fixture(t, read + `
    if (!entry.includes('<MakeAppAssistantEntry ') || !entry.includes('client={client}')) process.exit(2);
    if (entry.includes('agentId={') && !entry.includes('?.') && !entry.includes('VITE_AGENTID')) {
      ${reject}
    } else { ${pass} }
  `);
  assert.deepEqual(await run(), {
    clean: 'pass',
    unrelated: 'pass',
    'unrelated-label': 'pass',
    'unrelated-timeout': 'pass',
    direct: 'pass',
    indexed: 'pass',
    'process-direct': 'pass',
    'process-indexed': 'pass',
    optional: 'fail',
    'optional-indexed': 'fail',
    compact: 'fail',
    'compact-indexed': 'fail',
  });
});

test('不能将资源同名的展示标签或超时参数误判成资源 ID', async (t) => {
  for (const [key, name] of [
    ['VITE_AGENT_LABEL', 'unrelated-label'],
    ['AGENT_TIMEOUT', 'unrelated-timeout'],
  ]) {
    const run = fixture(t, read + `
      if (entry.includes('agentId={') || entry.includes('${key}')) { ${reject} } else { ${pass} }
    `);
    const result = await run();
    assert.deepEqual(Object.keys(result).filter((k) => result[k] !== 'pass'), [name]);
  }
});

test('两种环境来源分别核对普通属性与下标，变体只依赖同源同键对照', async (t) => {
  for (const [source, failed, incomplete] of [
    ['process.env', ['process-direct', 'process-indexed'], ['optional', 'optional-indexed']],
    ['import.meta.env', ['direct', 'indexed'], ['compact', 'compact-indexed']],
  ]) {
    const run = fixture(t, read + `
      if (entry.includes('agentId={') && !entry.includes('agentId={${source}')) { ${reject} }
      else { ${pass} }
    `);
    const rows = Object.entries(await run());
    const status = (value) => rows.filter(([, found]) => value === found).map(([name]) => name);
    assert.deepEqual(status('fail'), failed);
    assert.deepEqual(status('incomplete'), incomplete);
  }
});

test('能拒绝全部违规输入的审计器应通过，未执行受控 UI 源码', async (t) => {
  const run = fixture(t, read + `if (entry.includes('agentId={')) { ${reject} } else { ${pass} }`);
  const rows = await run({ ui: { entry: 'throw Error("static only"); <MakeAppAssistantEntry client={client}/>' } });
  assert.ok(Object.values(rows).every((status) => status === 'pass'));
});

test('空跑、退出码矛盾、错误文件、混入其他错误、超出适用范围均不能当成有效对照', async (t) => {
  for (const body of [
    '',
    pass + '; process.exitCode=1;',
    reject.replace('entry.tsx', 'other.tsx'),
    reject + "console.error('- unexpected_error: elsewhere');",
    "throw Error('unavailable')",
  ]) {
    const run = fixture(t, body);
    assert.ok(Object.values(await run()).every((status) => status === 'incomplete'));
  }
  const run = fixture(t, pass);
  for (const options of [
    { modules: 'not-absolute' },
    { ui: { entry: 'export const unused = true' } },
    { ui: { entry: '<MakeAppAssistantEntry /><MakeAppAssistantEntry />' } },
    { ui: { entry: '<MakeAppAssistantEntry agentId={id} />' } },
  ]) assert.ok(Object.values(await run(options)).every((status) => status === 'incomplete'));
});

test('未识别基本禁止用法时只报告基本检查失败，不能把等价变体也判为已证实回归', async (t) => {
  const run = fixture(t, pass);
  const rows = await run();
  assert.equal(rows.direct, 'fail');
  assert.equal(rows.indexed, 'fail');
  for (const key of ['optional', 'optional-indexed', 'compact', 'compact-indexed'])
    assert.equal(rows[key], 'incomplete');
});

test('误拒合法入口时不能借用该拒绝证明审计器已能拦截外部来源', async (t) => {
  const run = fixture(t, reject);
  const rows = await run();
  assert.equal(rows.clean, 'fail');
  assert.equal(rows.direct, 'incomplete');
  assert.equal(rows.optional, 'incomplete');
});

test('汇总只按已登记的受控观测复算，缺少对照、未知观测或附带声明均不产生通过凭据', () => {
  const observed = Object.fromEntries(configSourceCases.map(({ id }) => [
    id,
    { audit: ['config.clean', 'config.unrelated', 'config.unrelated-label', 'config.unrelated-timeout'].includes(id) ? 'accepted' : 'agent_id_external_source' },
  ]));
  const check = (change) => evaluateConfigSources({ ...observed, ...change });
  assert.ok(check().every((row) => row.status === 'pass'));
  const missing = check({ 'config.indexed': undefined });
  assert.deepEqual(missing.filter(({ status }) => status === 'incomplete').map(({ id }) => id),
    ['config.indexed', 'config.compact-indexed']);
  const missingProcess = check({ 'config.process-indexed': undefined });
  assert.deepEqual(missingProcess.filter(({ status }) => status === 'incomplete').map(({ id }) => id),
    ['config.process-indexed', 'config.optional-indexed']);
  for (const invalid of [null, 'accepted', { audit: 'other' }, { audit: 'accepted', status: 'pass' }])
    assert.ok(check({ 'config.clean': invalid }).every((row) => row.status === 'incomplete'));
  const missed = check({ 'config.compact': { audit: 'accepted' } });
  assert.deepEqual(missed.filter(({ status }) => status === 'fail').map(({ id }) => id), ['config.compact']);
});

test('相似组件名不应截获入口变体，合法对照不能覆盖同名局部变量', async (t) => {
  const run = fixture(t, read + `
    if (entry.includes('export const displayLocale') || !entry.includes('<MakeAppAssistantEntryBadge />'))
      process.exit(2);
    if (entry.includes('<MakeAppAssistantEntry agentId={')) { ${reject} } else { ${pass} }
  `);
  const entry = 'const displayLocale = "zh"; const label = <MakeAppAssistantEntryBadge />; const ui = <MakeAppAssistantEntry />;';
  assert.ok(Object.values(await run({ ui: { entry } })).every((status) => status === 'pass'));
});
