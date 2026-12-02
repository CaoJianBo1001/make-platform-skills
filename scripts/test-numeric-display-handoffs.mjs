#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const files = {
  canvas: 'skills/canvas-table-integration/SKILL.md',
  display: 'skills/canvas-table-integration/references/make-field-display-patterns.md',
  editor: 'skills/canvas-table-integration/references/field-editor-patterns.md',
  dsl: 'skills/makedsl/SKILL.md',
  fields: 'skills/makedsl/references/FieldDesign.md',
};
const docs = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, fs.readFileSync(path.join(repoRoot, file), 'utf8')]));
const cellDefaults = fs.readFileSync(path.join(
  repoRoot, 'skills/canvas-table-integration/references/make-cell-edit-defaults.md',
), 'utf8');
const matches = (text, pattern) => assert.ok(pattern.test(text), `缺少合同：${pattern}`);
const excludes = (text, pattern) => assert.ok(!pattern.test(text), `出现冲突合同：${pattern}`);
const versionAtLeast = (text, minimum) => {
  const match = text.match(/^  version: (\d+)\.(\d+)\.(\d+)$/m);
  assert.ok(match, '需要合法的Skill语义版本');
  const actual = match.slice(1).map(Number);
  const expected = minimum.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] !== expected[index]) return actual[index] > expected[index];
  }
  return true;
};

test('Canvas与DSL达到数值展示交接最低版本，允许后续patch继续演进', () => {
  assert.ok(versionAtLeast(docs.canvas, '0.1.29'), 'Canvas最低版本为0.1.29');
  assert.ok(versionAtLeast(docs.dsl, '0.2.17'), 'DSL最低版本为0.2.17');
});

for (const [key, file] of Object.entries(files)) {
  test(`${file} 路由到同一份数值展示主合同`, () => {
    matches(docs[key], /\]\((?:\.\.\/)+makeui\/references\/numeric-display-contract\.md\)/);
  });
}

test('Canvas展示按Number、Currency、Percent各自元数据优先适配', () => {
  matches(docs.display, /Number[\s\S]{0,50}precision[\s\S]{0,70}Currency[\s\S]{0,50}decimalPlaces[\s\S]{0,50}symbol[\s\S]{0,50}useGrouping[\s\S]{0,70}Percent[\s\S]{0,50}decimalPlaces[\s\S]{0,70}元数据优先/);
});

for (const key of ['display', 'editor', 'fields']) {
  test(`${files[key]} 保留有效0/false，仅缺失时使用已有默认`, () => {
    matches(docs[key], /`0`[\s\S]{0,20}`false`[\s\S]{0,30}有效[\s\S]{0,60}\|\|/);
    matches(docs[key], /仅[\s\S]{0,20}未提供[\s\S]{0,70}明确记录[\s\S]{0,25}默认/);
  });
}

test('Currency分组开关必须实际生效，不能依formatter能力忽略', () => {
  matches(docs.display, /useGrouping[\s\S]{0,45}true[\s\S]{0,45}分组[\s\S]{0,45}false[\s\S]{0,45}不分组/);
  for (const text of [docs.display, docs.editor, cellDefaults]) {
    excludes(text, /when the host formatter supports grouping|optional\s+grouping|optional\s+`(?:field\.properties\.)?useGrouping`/);
  }
  matches(cellDefaults, /`field\.properties\.useGrouping` may be omitted[^\n]+when provided[^\n]+must apply both `true` and `false`/i);
});

test('Percent沿用85表示85%的直接百分数尺度', () => {
  matches(docs.display, /Percent[\s\S]{0,80}85[\s\S]{0,30}85%[\s\S]{0,70}不[\s\S]{0,20}乘除[\s\S]{0,15}100/);
});

for (const key of ['display', 'editor', 'fields']) {
  test(`${files[key]} 将最大位数与固定补零及写值舍入分开`, () => {
    matches(docs[key], /最大[\s\S]{0,35}小数位[\s\S]{0,80}不[\s\S]{0,35}强制补零/);
    matches(docs[key], /固定补零[\s\S]{0,50}已有明确[\s\S]{0,20}产品合同/);
    matches(docs[key], /不[\s\S]{0,15}自动[\s\S]{0,15}舍入[\s\S]{0,20}写值/);
  });
}

test('符号和千分位只影响展示，不进入store或payload', () => {
  matches(docs.editor, /符号[\s\S]{0,25}千分位[\s\S]{0,30}仅[\s\S]{0,20}展示[\s\S]{0,50}store[\s\S]{0,25}payload/);
});

test('无效元数据与空symbol应按平台合同反馈，不能用默认币种掩盖', () => {
  for (const key of ['display', 'fields']) {
    matches(docs[key], /无效配置[\s\S]{0,50}反馈[\s\S]{0,50}不[\s\S]{0,15}静默[\s\S]{0,15}默认/);
    matches(docs[key], /空[\s\S]{0,10}symbol[\s\S]{0,50}平台[\s\S]{0,50}非法[\s\S]{0,30}报错/);
  }
});

test('DSL示例的小数位注释不把最大位数解释成固定padding', () => {
  assert.equal((docs.fields.match(/decimalPlaces: 2 # 最大允许两位小数；不要求固定补零/g) ?? []).length, 2);
  excludes(docs.fields, /decimalPlaces: 2 # 表示2 个小数位数 12\.00/);
  matches(docs.fields, /只[\s\S]{0,20}既有[\s\S]{0,20}元数据[\s\S]{0,50}不新增[\s\S]{0,20}属性[\s\S]{0,30}数值接口/);
});

test('本轮数值交接不引入新时间精度、数值接口或计算能力', () => {
  for (const text of Object.values(docs)) {
    excludes(text, /\.SSS|make-app-datetime|毫秒|13\s*\+\s*10|decimal\.js|全字符串接口/);
  }
});
