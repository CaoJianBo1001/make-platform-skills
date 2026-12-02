import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const guide = 'skills/makeui/references/numeric-display-contract.md';

test('数值展示主合同从入口、控件、手机和列模式指导直接可达', () => {
  for (const file of ['skills/makeui/SKILL.md', 'skills/makeui/references/component-usage.md',
    'skills/makeui/references/mobile-form-controls.md',
    'skills/canvas-table-integration/references/column-patterns.md']) {
    assert.ok(read(file).includes('numeric-display-contract.md'), `${file}缺少主合同交接`);
  }
  assert.ok(fs.existsSync(new URL(guide, root)));
});

test('数值入口按既有规则区分超限拒写和明确约定的可见舍入', () => {
  const entry = read('skills/makeui/SKILL.md').split('\n')
    .find(line => line.includes('numeric-display-contract.md'));
  assert.ok(entry, '缺少数值主合同交接');
  assert.match(entry, /默认拒写[^。]*超限[^。]*阻止保存/);
  assert.match(entry, /明确[^。]*舍入合同[^。]*提交前[^。]*显示[^。]*保存[^。]*回读/);
});

test('详情表逐类型交接具体数值属性，不保留笼统formatted number指导', () => {
  const text = read('skills/makeui/references/component-usage.md');
  const table = text.slice(text.indexOf('Default detail display by Make field type:'));
  const properties = { Number: ['precision'], Currency: ['decimalPlaces', 'symbol', 'useGrouping'], Percent: ['decimalPlaces'] };
  for (const [type, keys] of Object.entries(properties)) {
    const row = table.split('\n').find(line => line.startsWith(`| \`Make.Field.${type}\` |`));
    assert.ok(row, `缺少${type}详情行`);
    for (const key of keys) assert.ok(row.includes(key), `${type}详情遗漏${key}`);
  }
});

test('宿主验收说明明确复制语义工具与声明', () => {
  const text = read('skills/makeui/references/mobile-form-acceptance.md');
  for (const target of ['numeric-display-contract.md', 'numeric-field-acceptance.mjs', 'numeric-field-acceptance.d.mts']) {
    assert.ok(text.includes(target), `缺少${target}交接`);
  }
});

test('新合同资源可在安装布局解析，范围不包含新组件或通用计算实现', () => {
  const text = read(guide);
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    assert.ok(fs.existsSync(new URL(target, new URL(guide, root))), `资源不存在：${target}`);
  }
  assert.doesNotMatch(text, /make-app-datetime|\.SSS|decimal\.js|big\.js/);
});
