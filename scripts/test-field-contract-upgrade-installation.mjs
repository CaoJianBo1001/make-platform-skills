import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkInstalledSkillLinks } from './check-installed-skill-links.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(repository, relative), 'utf8');
const names = ['makeui', 'makedsl', 'canvas-table-integration'];
const consumers = ['makedsl', 'canvas-table-integration'];
const contracts = ['date-format-contract.md', 'numeric-display-contract.md'];
const tooling = ['date-field-acceptance.mjs', 'date-field-acceptance.d.mts',
  'numeric-field-acceptance.mjs', 'numeric-field-acceptance.d.mts'];
const version = name => {
  const match = read(`skills/${name}/SKILL.md`).match(/^  version: (\d+\.\d+\.\d+)$/m);
  assert.ok(match, `${name} 缺少合法版本`);
  return match[1];
};
const readmeSection = () => {
  const section = read('README.md').match(/### 字段展示合同的配套升级\n([\s\S]*?)(?=\n### |\n## |$)/)?.[1];
  assert.ok(section, 'README 必须提供字段展示合同的配套升级说明');
  return section;
};

test('配套升级表使用各Skill当前源码版本并要求核验目标通道，避免版本升级后仍引用旧组合', () => {
  const section = readmeSection();
  for (const name of names) {
    assert.ok(section.includes(`| ${name} | \`${version(name)}\` |`), `${name} 配套版本未与源码同步`);
  }
  assert.match(section, /配套基线/);
  assert.match(section, /以目标通道实际发布为准/);
  assert.match(section, /未[\s\S]{0,20}发布[\s\S]{0,60}不[\s\S]{0,30}(?:取得|获取)/);
});

test('makecli 全局配套升级按名安装三份，并限定到既有默认 Agent 范围', () => {
  const section = readmeSection();
  const command = section.match(/```bash\n([\s\S]*?)\n```/)?.[1].trim();
  assert.equal(command, `makecli skills install ${names.join(' ')}`, '按名安装三份，不能以全量同步替代');
  assert.match(section, /原先[\s\S]{0,60}makecli[\s\S]{0,50}默认 Agent 范围[\s\S]{0,20}全局安装/);
  assert.match(section, /按名安装[\s\S]{0,80}沿用当前通道[\s\S]{0,30}不修改角色/);
});

test('特定 Agent 或项目级安装保留原来源、Agent 及安装范围', () => {
  const section = readmeSection();
  assert.match(section, /特定 Agent 或项目级安装[\s\S]{0,60}沿用原/);
  for (const term of ['仓库／分支', '--agent', '--global']) assert.ok(section.includes(term), `缺少${term}边界`);
  assert.ok(section.includes(`--skill ${names.join(' ')}`), '手工 npx 路径必须显式选择配套三份');
  assert.match(section, /项目级安装[\s\S]{0,90}(?:省略|不加)[^。\n]*--global/);
});

test('配套升级区分全量角色同步和实际所需的前端安装，并保留角色设置', () => {
  const section = readmeSection();
  assert.match(section, /makecli skills update[\s\S]{0,100}未设角色[^。\n]*全量[^。\n]*role=user[^。\n]*只同步/);
  assert.match(section, /role=user[\s\S]{0,100}确实需要[^。\n]*前端展示交接[^。\n]*显式安装/);
  assert.doesNotMatch(section, /makecli settings set/);
});

test('三份Skill升级入口都交接配套说明，不再单独更新后声称展示合同就绪', () => {
  const readme = read('README.md');
  for (const name of names) {
    const section = readme.match(new RegExp(`### ${name}\\n([\\s\\S]*?)(?=\\n### |$)`))?.[1];
    assert.ok(section, `缺少${name}说明`);
    assert.match(section, /\]\(#字段展示合同的配套升级\)/, `${name}升级入口缺少配套交接`);
    assert.doesNotMatch(section, new RegExp(`npx skills update ${name}\\b`), `${name}不应保留孤立升级指令`);
  }
});

test('DSL和Canvas入口明确仅相关前端交接需要makeui资源，并保留同通道与安装范围', () => {
  for (const name of consumers) {
    const entry = read(`skills/${name}/SKILL.md`);
    assert.match(entry, /前端展示交接[\s\S]{0,180}makeui[\s\S]{0,160}配套/);
    assert.match(entry, /同一[\s\S]{0,12}通道/);
    assert.match(entry, /安装范围/);
    assert.match(entry, /(?:纯建模|非 Make 表格)[^\n]{0,70}不要求[^\n]{0,30}安装 UI Skill/);
    assert.match(entry, /资源缺失[\s\S]{0,100}仅[\s\S]{0,40}交接/);
  }
});

const withInstallation = callback => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'field skill installation '));
  const installed = path.join(directory, 'skills');
  try {
    // 携带完整的分发布局，以保留其他既有跨Skill链接；不读取本机安装或运行网络安装。
    fs.cpSync(path.join(repository, 'skills'), installed, { recursive: true });
    return callback(installed);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};
const inspectLinks = (installed, selected) => {
  const issues = [];
  const valid = checkInstalledSkillLinks(installed, selected, {
    info() {}, error(message, detail) { issues.push({ message, ...detail }); },
  });
  return { valid, issues };
};

test('隔离混装：新版DSL/Canvas与缺少新合同的旧makeui必须识别断链，配套更新后恢复', () => withInstallation(installed => {
  const makeui = path.join(installed, 'makeui');
  // 旧版本夹具只建模尚未分发这两份合同及四份工具的能力差异，不伪造全部历史内容。
  fs.writeFileSync(path.join(makeui, 'SKILL.md'), '---\nname: makeui\nmetadata:\n  version: 0.4.99\n---\n\n# makeui\n');
  for (const name of contracts) fs.rmSync(path.join(makeui, 'references', name));
  for (const name of tooling) fs.rmSync(path.join(makeui, 'scripts', name));
  const mixed = inspectLinks(installed, consumers);
  assert.equal(mixed.valid, false, '不能因源仓库链接完好就放行混装后的缺失依赖');
  assert.ok(mixed.issues.length > 0);
  assert.ok(mixed.issues.every(issue => issue.reason === 'missing_link_target'
    && contracts.some(name => issue.target.endsWith(`makeui/references/${name}`))), JSON.stringify(mixed.issues));
  for (const name of contracts) assert.ok(mixed.issues.some(issue => issue.target.endsWith(name)), `未识别${name}缺失`);
  fs.rmSync(makeui, { recursive: true, force: true });
  fs.cpSync(path.join(repository, 'skills', 'makeui'), makeui, { recursive: true });
  const matched = inspectLinks(installed, names);
  assert.equal(matched.valid, true, JSON.stringify(matched.issues));
}));

test('配套安装必须同时携带两份合同和相邻mjs/d.mts，不能只更新入口版本', () => withInstallation(installed => {
  assert.equal(inspectLinks(installed, names).valid, true);
  for (const name of tooling) {
    const target = path.join(installed, 'makeui', 'scripts', name);
    fs.rmSync(target);
    const broken = inspectLinks(installed, names);
    assert.equal(broken.valid, false, `遗漏${name}时应拒绝`);
    assert.ok(broken.issues.some(issue => issue.reason === 'missing_link_target' && issue.target.endsWith(name)));
    fs.copyFileSync(path.join(repository, 'skills', 'makeui', 'scripts', name), target);
  }
}));
