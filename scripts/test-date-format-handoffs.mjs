#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const files = {
  canvas: 'skills/canvas-table-integration/SKILL.md',
  display: 'skills/canvas-table-integration/references/make-field-display-patterns.md',
  editor: 'skills/canvas-table-integration/references/field-editor-patterns.md',
  dsl: 'skills/makedsl/SKILL.md',
  fields: 'skills/makedsl/references/FieldDesign.md',
};
const docs = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, fs.readFileSync(path.join(repoRoot, file), 'utf8')]));
const matches = (text, pattern, message) => assert.ok(pattern.test(text), message ?? `缺少合同：${pattern}`);
const doesNotMatch = (text, pattern, message) => assert.ok(!pattern.test(text), message ?? `出现冲突合同：${pattern}`);
const handoff = /\]\((?:\.\.\/)+makeui\/references\/date-format-contract\.md\)/;

function versionAtLeast(text, minimum) {
  const match = /^\s+version:\s*(\d+)\.(\d+)\.(\d+)\s*$/m.exec(text);
  assert.ok(match, 'Skill必须保留合法版本');
  const actual = match.slice(1).map(Number);
  const expected = minimum.split('.').map(Number);
  const differing = actual.findIndex((value, index) => value !== expected[index]);
  return differing === -1 || actual[differing] > expected[differing];
}

test('日期展示交接更新对应Canvas和DSL的patch版本', () => {
  assert.ok(versionAtLeast(docs.canvas, '0.1.28'));
  assert.ok(versionAtLeast(docs.dsl, '0.2.16'));
});

for (const [key, file] of Object.entries(files)) {
  test(`${file} 路由到同一份日期format主合同`, () => {
    matches(docs[key], handoff);
  });
}

test('Canvas展示必须优先使用字段format，缺失时沿用宿主或平台已有统一默认', () => {
  matches(docs.display, /Date\/DateTime[\s\S]{0,100}必须优先[\s\S]{0,80}field\.properties\.format/);
  doesNotMatch(docs.display, /field\.properties\.format` or host date(?:-time)? format/);
});

for (const key of ['display', 'editor', 'fields']) {
  test(`${files[key]} 不发明缺省格式或覆盖已有格式`, () => {
    matches(docs[key], /仅[\s\S]{0,20}(?:缺少|未提供)[\s\S]{0,15}format[\s\S]{0,70}(?:宿主|平台)[\s\S]{0,25}明确记录[\s\S]{0,25}统一默认/);
    matches(docs[key], /不发明默认值[\s\S]{0,30}不覆盖[\s\S]{0,20}format/);
    doesNotMatch(docs[key], /(?:统一回退为|统一回退\s*Date[\s\S]{0,12})[\s\S]{0,80}yyyy-MM-dd HH:mm:ss/);
  });
}

test('已配置但不支持的格式必须报告，不能默认分钟', () => {
  matches(docs.display, /不支持[\s\S]{0,50}格式[\s\S]{0,70}报告[\s\S]{0,100}不能[\s\S]{0,25}分钟/);
});

test('Canvas renderer、详情与editor复用同一宿主日期适配', () => {
  matches(docs.display, /renderer[\s\S]{0,40}详情[\s\S]{0,40}editor[\s\S]{0,70}同一[\s\S]{0,30}宿主[\s\S]{0,30}适配/);
});

test('编辑器把format用于真实控件显示和typed解析，而非只传配置', () => {
  matches(docs.editor, /真实控件[\s\S]{0,40}显示[\s\S]{0,60}typed[\s\S]{0,25}解析[\s\S]{0,60}field\.properties\.format/);
});

test('提交按字段类型区分Date和DateTime，禁止格式字符串不相等就裁日期', () => {
  matches(docs.editor, /format[\s\S]{0,30}不是[\s\S]{0,25}wire[\s\S]{0,100}field\.type[\s\S]{0,80}Date[\s\S]{0,30}DateTime/);
  matches(docs.editor, /禁止[\s\S]{0,100}默认[\s\S]{0,100}slice\(0,\s*10\)/);
});

test('隐藏非零秒必须保留，确认取消及修改其他字段不得丢秒', () => {
  matches(docs.editor, /隐藏[\s\S]{0,30}非零秒[\s\S]{0,45}保留/);
  matches(docs.editor, /确认[\s\S]{0,30}取消[\s\S]{0,35}其他字段[\s\S]{0,40}不得丢秒/);
});

test('DSL明确format是展示输入元数据，UI实现交给makeui', () => {
  matches(docs.fields, /format[\s\S]{0,40}展示[\s\S]{0,20}输入[\s\S]{0,30}元数据/);
  matches(docs.fields, /field\.type[\s\S]{0,80}Date[\s\S]{0,30}DateTime[\s\S]{0,100}控件[\s\S]{0,60}makeui/);
});

test('DSL声明的日期格式与makeui的Schema验收矩阵一致', async () => {
  const { dateFieldAcceptanceCases } = await import(pathToFileURL(path.join(repoRoot,
    'skills/makeui/scripts/date-field-acceptance.mjs')).href);
  for (const type of ['Date', 'DateTime']) {
    const section = docs.fields.match(new RegExp(`^## ${type}Field \\|[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'))?.[1];
    const formats = section?.match(/^  format: String # (.+)$/m)?.[1].split(' | ');
    assert.ok(formats, `DSL未列出${type}格式`);
    const expected = dateFieldAcceptanceCases.filter(item => item.fieldType === `Make.Field.${type}`
      && item.source === 'schema-format').map(item => item.format);
    assert.deepEqual([...formats].sort(), expected.sort(), `${type}的DSL格式存在重复或未覆盖项`);
  }
});

test('新增交接只限定Date/DateTime，保留既有DateRange及筛选分析职责', () => {
  matches(docs.fields, /仅[\s\S]{0,30}Date[\s\S]{0,10}DateTime[\s\S]{0,80}不[\s\S]{0,20}DateRange[\s\S]{0,80}筛选[\s\S]{0,20}分析/);
});

test('本轮交接不新增更高时间精度或日期包能力', () => {
  for (const [key, text] of Object.entries(docs)) {
    doesNotMatch(text, /\.SSS|make-app-datetime|毫秒/, files[key]);
  }
});
