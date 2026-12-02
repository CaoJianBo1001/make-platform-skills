import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
const guide = 'skills/makeui/references/date-format-contract.md';

test('日期格式合同可从Skill入口和两端控件指导发现', () => {
  for (const file of ['skills/makeui/SKILL.md', 'skills/makeui/references/component-usage.md',
    'skills/makeui/references/mobile-form-controls.md']) {
    assert.match(read(file), /date-format-contract\.md/, `${file}缺少日期格式合同路由`);
  }
  assert.ok(fs.existsSync(new URL(guide, root)));
});

test('详情默认表不再以无条件分钟样例替代字段format', () => {
  const text = read('skills/makeui/references/component-usage.md');
  const table = text.slice(text.indexOf('Default detail display by Make field type:'));
  for (const type of ['Date', 'DateTime']) {
    const row = table.split('\n').find(line => line.startsWith(`| \`Make.Field.${type}\` |`));
    assert.ok(row, `缺少${type}详情行`);
    assert.match(row, /field\.properties\.format/, `${type}必须优先元数据格式`);
  }
});

test('日期验收说明交接独立的语义断言而非仅布局检查', () => {
  const text = read('skills/makeui/references/mobile-form-acceptance.md');
  assert.match(text, /date-format-contract\.md/);
  assert.match(text, /date-field-acceptance\.mjs/);
  assert.match(text, /date-field-acceptance\.d\.mts/);
});

test('新合同的本地文件链接可解析且不扩展到新日期包能力', () => {
  const text = read(guide);
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    assert.ok(fs.existsSync(new URL(target, new URL(guide, root))), `不存在的合同资源：${target}`);
  }
  assert.doesNotMatch(text, /\.SSS|make-app-datetime/);
});
