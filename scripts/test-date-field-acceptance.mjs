import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  dateFieldAcceptanceCases,
  assertDateFieldDisplay,
  assertDateFieldPreservation,
} from '../skills/makeui/scripts/date-field-acceptance.mjs';

// 独立固定期望，不调用宿主或待测工具的日期 formatter。
const expectedCases = [
  { id: 'date-dash', fieldType: 'Make.Field.Date', format: 'yyyy-MM-dd', value: '2026-02-27', expectedText: '2026-02-27', source: 'schema-format' },
  { id: 'date-slash', fieldType: 'Make.Field.Date', format: 'yyyy/MM/dd', value: '2026-02-27', expectedText: '2026/02/27', source: 'schema-format' },
  { id: 'date-dash-single-month', fieldType: 'Make.Field.Date', format: 'yyyy-M-dd', value: '2026-02-27', expectedText: '2026-2-27', source: 'schema-format' },
  { id: 'date-slash-single-month', fieldType: 'Make.Field.Date', format: 'yyyy/M/dd', value: '2026-02-27', expectedText: '2026/2/27', source: 'schema-format' },
  { id: 'datetime-dash-seconds', fieldType: 'Make.Field.DateTime', format: 'yyyy-MM-dd HH:mm:ss', value: '2026-02-27 15:08:05', expectedText: '2026-02-27 15:08:05', source: 'schema-format' },
  { id: 'datetime-slash-seconds', fieldType: 'Make.Field.DateTime', format: 'yyyy/MM/dd HH:mm:ss', value: '2026-02-27 15:08:05', expectedText: '2026/02/27 15:08:05', source: 'schema-format' },
  { id: 'datetime-dash-minutes', fieldType: 'Make.Field.DateTime', format: 'yyyy-MM-dd HH:mm', value: '2026-02-27 15:08:05', expectedText: '2026-02-27 15:08', source: 'host-minute-compatibility' },
  { id: 'datetime-slash-minutes', fieldType: 'Make.Field.DateTime', format: 'yyyy/MM/dd HH:mm', value: '2026-02-27 15:08:05', expectedText: '2026/02/27 15:08', source: 'host-minute-compatibility' },
];
const original = '2026-02-27 15:08:05';
const observation = (overrides = {}) => ({
  caseId: 'datetime-dash-seconds', operation: 'confirm-unchanged',
  formValue: original, writes: [{ fieldPresent: true, value: original }], readBackValue: original,
  ...overrides,
});

test('固定八例区分 Schema 格式与宿主历史分钟兼容，期望与原值不可改写', () => {
  assert.deepEqual(dateFieldAcceptanceCases, expectedCases);
  assert.ok(Object.isFrozen(dateFieldAcceptanceCases));
  assert.ok(dateFieldAcceptanceCases.every(Object.isFrozen));
  assert.throws(() => { dateFieldAcceptanceCases[0].expectedText = '伪造期望'; }, TypeError);
});

for (const fixture of expectedCases) {
  test(`${fixture.id} 按独立固定期望检查实际展示与三条保存路径`, () => {
    assertDateFieldDisplay({ caseId: fixture.id, actualText: fixture.expectedText });
    assertDateFieldPreservation({ caseId: fixture.id, operation: 'confirm-unchanged', formValue: fixture.value, writes: [], readBackValue: fixture.value });
    assertDateFieldPreservation({ caseId: fixture.id, operation: 'confirm-unchanged', formValue: fixture.value, writes: [{ fieldPresent: true, value: fixture.value }], readBackValue: fixture.value });
    assertDateFieldPreservation({ caseId: fixture.id, operation: 'cancel', formValue: fixture.value, writes: [], readBackValue: fixture.value });
    assertDateFieldPreservation({ caseId: fixture.id, operation: 'save-other-field', formValue: fixture.value, writes: [{ fieldPresent: false }], readBackValue: fixture.value });
    assertDateFieldPreservation({ caseId: fixture.id, operation: 'save-other-field', formValue: fixture.value, writes: [{ fieldPresent: true, value: fixture.value }], readBackValue: fixture.value });
  });
}

test('Date 的格式化回读和规范化回读均保持原值，单月格式不接受其他展示格式', () => {
  const samples = [
    { caseId: 'date-slash', display: '2026/02/27', wrongDisplay: '2026/2/27' },
    { caseId: 'date-dash-single-month', display: '2026-2-27', wrongDisplay: '2026-2-28' },
    { caseId: 'date-slash-single-month', display: '2026/2/27', wrongDisplay: '2026/02/27' },
  ];
  for (const { caseId, display, wrongDisplay } of samples) {
    for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
      const input = {
        caseId, operation, formValue: '2026-02-27',
        writes: operation === 'cancel' ? [] : [{ fieldPresent: true, value: '2026-02-27' }],
      };
      for (const value of [display, '2026-02-27']) {
        const observation = { ...input, readBackValue: value };
        const snapshot = JSON.stringify(observation);
        assertDateFieldPreservation(observation);
        assert.equal(JSON.stringify(observation), snapshot);
      }
      assert.throws(() => assertDateFieldPreservation({ ...input, readBackValue: wrongDisplay }), /回读/);
    }
  }
});

test('Date回读仅兼容对应样例的完整日期，错日、错格式、空白和非字符串仍拒绝', () => {
  for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
    for (const readBackValue of ['2026/02/28', '2026-02-28', '2026/03/27', '2026/02/27 00:00:00',
      '2026/2/27', '2026/02/27 ', ' 2026/02/27', '', null, undefined, 20260227, new Date('2026-02-27T00:00:00Z')]) {
      assert.throws(() => assertDateFieldPreservation({
        caseId: 'date-slash', operation, formValue: '2026-02-27',
        writes: operation === 'cancel' ? [] : [{ fieldPresent: false }], readBackValue,
      }), /回读/);
    }
  }
  assert.throws(() => assertDateFieldPreservation({
    caseId: 'date-dash', operation: 'cancel', formValue: '2026-02-27', writes: [], readBackValue: '2026/02/27',
  }), /回读/);
});

test('合法斜杠Date回读不能放宽真实表单值、写值或取消请求的检查', () => {
  const valid = {
    caseId: 'date-slash', operation: 'confirm-unchanged', formValue: '2026-02-27',
    writes: [{ fieldPresent: true, value: '2026-02-27' }], readBackValue: '2026/02/27',
  };
  for (const formValue of ['2026/02/27', '2026-02-28', null]) {
    assert.throws(() => assertDateFieldPreservation({ ...valid, formValue }), /表单/);
  }
  for (const value of ['2026/02/27', '2026-02-28', null]) {
    assert.throws(() => assertDateFieldPreservation({ ...valid, writes: [{ fieldPresent: true, value }] }), /写入/);
  }
  assert.throws(() => assertDateFieldPreservation({ ...valid, operation: 'cancel' }), /取消/);
  const missingReadBack = { ...valid }; delete missingReadBack.readBackValue;
  assert.throws(() => assertDateFieldPreservation(missingReadBack), /回读/);
  assert.throws(() => assertDateFieldPreservation(Object.assign(
    Object.create({ readBackValue: '2026/02/27' }), missingReadBack,
  )), /回读/);
});

test('Date回读兼容不得扩展到DateTime展示串或丢失非零秒的回读', () => {
  for (const caseId of ['datetime-slash-seconds', 'datetime-dash-minutes', 'datetime-slash-minutes']) {
    for (const readBackValue of ['2026/02/27 15:08:05', '2026-02-27 15:08', '2026/02/27 15:08',
      '2026-02-27 15:08:00', '2026-02-27']) {
      assert.throws(() => assertDateFieldPreservation(observation({ caseId, readBackValue })), /回读/);
    }
    assertDateFieldPreservation(observation({ caseId }));
  }
});

test('故障注入：默认分钟不能覆盖声明的秒格式，斜线不能被硬编码横线覆盖', () => {
  assert.throws(() => assertDateFieldDisplay({ caseId: 'datetime-dash-seconds', actualText: '2026-02-27 15:08' }), /format/);
  assert.throws(() => assertDateFieldDisplay({ caseId: 'date-slash', actualText: '2026-02-27' }), /format/);
  assert.throws(() => assertDateFieldDisplay({ caseId: 'date-dash-single-month', actualText: '2026-02-27' }), /format/);
  assert.throws(() => assertDateFieldDisplay({ caseId: 'date-slash-single-month', actualText: '2026/02/27' }), /format/);
  assert.throws(() => assertDateFieldDisplay({ caseId: 'datetime-slash-seconds', actualText: '2026-02-27 15:08:05' }), /format/);
});

test('故障注入：自定义 DateTime 展示被截成纯日期或额外格式化文本时失败', () => {
  for (const actualText of ['2026/02/27', '2026/02/27 15:08', '2026/02/27 15:08:05 ', '', null]) {
    assert.throws(() => assertDateFieldDisplay({ caseId: 'datetime-slash-seconds', actualText }), /format/);
  }
});

test('故障注入：确认时清零、截断非零秒，或把斜线展示串作为写值均失败', () => {
  for (const value of ['2026-02-27 15:08:00', '2026-02-27 15:08', '2026/02/27 15:08:05', null]) {
    assert.throws(() => assertDateFieldPreservation(observation({ writes: [{ fieldPresent: true, value }] })), /写入/);
  }
});

test('历史分钟展示可合法隐藏秒，但确认和其他字段保存仍保留完整非零秒', () => {
  assertDateFieldDisplay({ caseId: 'datetime-dash-minutes', actualText: '2026-02-27 15:08' });
  for (const operation of ['confirm-unchanged', 'save-other-field']) {
    assertDateFieldPreservation(observation({ caseId: 'datetime-dash-minutes', operation }));
    assert.throws(() => assertDateFieldPreservation(observation({ caseId: 'datetime-dash-minutes', operation, writes: [{ fieldPresent: true, value: '2026-02-27 15:08:00' }] })), /写入/);
  }
});

test('故障注入：取消不能发任何持久化请求，包括未含日期字段的请求', () => {
  for (const write of [{ fieldPresent: false }, { fieldPresent: true, value: original }]) {
    assert.throws(() => assertDateFieldPreservation(observation({ operation: 'cancel', writes: [write] })), /取消/);
  }
});

test('故障注入：取消错误更新受控表单并清零秒，即使没有请求且回读未变也必须失败', () => {
  assert.throws(() => assertDateFieldPreservation(observation({
    operation: 'cancel', formValue: '2026-02-27 15:08:00', writes: [], readBackValue: original,
  })), /表单/);
});

test('三种操作都必须保留外层保存前的真实表单原值，不能只依靠正确的请求或回读', () => {
  for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
    const writes = operation === 'cancel' ? [] : [{ fieldPresent: true, value: original }];
    for (const formValue of ['2026-02-27 15:08:00', '2026-02-27 15:08', '2026/02/27 15:08:05', null, undefined]) {
      assert.throws(() => assertDateFieldPreservation(observation({ operation, formValue, writes })), /表单/);
    }
  }
});

test('缺少真实表单观测不能用Service回读补齐，也不能使用继承的formValue通过', () => {
  for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
    const input = observation({ operation, writes: operation === 'cancel' ? [] : [{ fieldPresent: false }] });
    delete input.formValue;
    assert.throws(() => assertDateFieldPreservation(input), /表单/);
    assert.throws(() => assertDateFieldPreservation(Object.assign(Object.create({ formValue: original }), input)), /表单/);
  }
});

test('故障注入：回读值必须仍为原值，不能仅检查保存 payload', () => {
  for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
    const writes = operation === 'cancel' ? [] : [{ fieldPresent: false }];
    for (const readBackValue of ['2026-02-27 15:08:00', '2026-02-27 15:08', null, undefined]) {
      assert.throws(() => assertDateFieldPreservation(observation({ operation, writes, readBackValue })), /回读/);
    }
  }
});

test('故障注入：只改其他字段必须完成一次保存，确认不变允许省略保存但不得重复', () => {
  assert.throws(() => assertDateFieldPreservation(observation({ operation: 'save-other-field', writes: [] })), /一次/);
  for (const operation of ['confirm-unchanged', 'save-other-field']) {
    assert.throws(() => assertDateFieldPreservation(observation({ operation, writes: [{ fieldPresent: false }, { fieldPresent: false }] })), /请求/);
  }
});

test('未知样例、缺少展示或保存观测、未知操作均拒绝通过', () => {
  assert.throws(() => assertDateFieldDisplay({ caseId: 'missing', actualText: '' }), /样例/);
  assert.throws(() => assertDateFieldDisplay({ caseId: 'date-dash' }), /format/);
  assert.throws(() => assertDateFieldDisplay(), /观测/);
  assert.throws(() => assertDateFieldPreservation(observation({ caseId: 'missing' })), /样例/);
  assert.throws(() => assertDateFieldPreservation(observation({ operation: 'blur' })), /操作/);
  assert.throws(() => assertDateFieldPreservation(observation({ writes: undefined })), /请求/);
  assert.throws(() => assertDateFieldPreservation(), /观测/);
  const missingReadBack = observation(); delete missingReadBack.readBackValue;
  assert.throws(() => assertDateFieldPreservation(missingReadBack), /回读/);
});

test('字段观测必须显式区分省略与写值，非法观测不能伪装为省略', () => {
  for (const write of [null, {}, { fieldPresent: 'false' }, { fieldPresent: true }, { fieldPresent: false, value: original }]) {
    assert.throws(() => assertDateFieldPreservation(observation({ writes: [write] })), /字段观测/);
  }
});

test('断言不修改宿主的持久化观测', () => {
  const input = Object.freeze(observation({ writes: Object.freeze([Object.freeze({ fieldPresent: true, value: original })]) }));
  const snapshot = JSON.stringify(input);
  assertDateFieldPreservation(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('工具及声明可独立复制到含空格目录，无仓库或其他包依赖', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'date field acceptance '));
  try {
    const source = new URL('../skills/makeui/scripts/date-field-acceptance.mjs', import.meta.url);
    const declaration = new URL('../skills/makeui/scripts/date-field-acceptance.d.mts', import.meta.url);
    await cp(source, join(directory, 'date-field-acceptance.mjs'));
    await cp(declaration, join(directory, 'date-field-acceptance.d.mts'));
    const copied = await import(pathToFileURL(join(directory, 'date-field-acceptance.mjs')).href);
    copied.assertDateFieldDisplay({ caseId: 'datetime-slash-seconds', actualText: '2026/02/27 15:08:05' });
    copied.assertDateFieldPreservation(observation());
    assert.deepEqual(copied.dateFieldAcceptanceCases, expectedCases);
    const content = await readFile(source, 'utf8');
    assert.doesNotMatch(content, /\b(?:import|require)\b|new\s+Date\s*\(|Date\.parse|process\.|\/Users\//);
    const types = await readFile(declaration, 'utf8');
    for (const name of ['dateFieldAcceptanceCases', 'assertDateFieldDisplay', 'assertDateFieldPreservation']) assert.ok(types.includes(name));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('原样文档驱动可直接传入Date的DISPLAY回读，错误日期仍被拒绝', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'date readback example '));
  try {
    await mkdir(join(directory, 'tooling'));
    for (const file of ['date-field-acceptance.mjs', 'date-field-acceptance.d.mts']) {
      await cp(new URL(`../skills/makeui/scripts/${file}`, import.meta.url), join(directory, 'tooling', file));
    }
    const guide = await readFile(new URL('../skills/makeui/references/date-format-contract.md', import.meta.url), 'utf8');
    const example = [...guide.matchAll(/```js\n([\s\S]*?)```/g)]
      .find(match => match[1].includes('export async function checkDatePreservation'))?.[1];
    assert.ok(example, '缺少可执行的日期验收驱动示例');
    await writeFile(join(directory, 'example.mjs'), example);
    const { checkDatePreservation } = await import(pathToFileURL(join(directory, 'example.mjs')).href);
    // 仅核对原样示例与工具的接线；独立写定的接口夹具不替代真实宿主验收。
    const serviceValues = {
      'date-dash': '2026-02-27', 'date-slash': '2026/02/27',
      'date-dash-single-month': '2026-2-27', 'date-slash-single-month': '2026/2/27',
      'datetime-dash-seconds': '2026-02-27 15:08:05', 'datetime-slash-seconds': '2026-02-27 15:08:05',
      'datetime-dash-minutes': '2026-02-27 15:08:05', 'datetime-slash-minutes': '2026-02-27 15:08:05',
    };
    const runOperation = async (sample, operation) => ({
      formValue: sample.value,
      writes: operation === 'cancel' ? [] : [{ fieldPresent: false }],
      readBackValue: serviceValues[sample.id],
    });
    await checkDatePreservation(runOperation);
    await checkDatePreservation(runOperation, expectedCases);
    await assert.rejects(() => checkDatePreservation(async (sample, operation) => ({
      ...await runOperation(sample, operation),
      readBackValue: sample.id === 'date-slash' ? '2026/02/28' : serviceValues[sample.id],
    })), /回读/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
