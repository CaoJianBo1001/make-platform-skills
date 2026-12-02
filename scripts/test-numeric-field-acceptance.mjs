import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as numericAcceptance from '../skills/makeui/scripts/numeric-field-acceptance.mjs';
import {
  numericFieldAcceptanceCases,
  assertNumericFieldDisplay,
  assertNumericFieldPreservation,
} from '../skills/makeui/scripts/numeric-field-acceptance.mjs';

// 手写固定期望；不从待测 formatter 计算，也不从小数位上限推导补零。
const expectedCases = [
  { id: 'number-zero', fieldType: 'Make.Field.Number', properties: { precision: 0 }, values: { number: 0, 'numeric-string': '0' }, expectedText: '0' },
  { id: 'number-integer', fieldType: 'Make.Field.Number', properties: { precision: 0 }, values: { number: 12, 'numeric-string': '12' }, expectedText: '12' },
  { id: 'number-decimal', fieldType: 'Make.Field.Number', properties: { precision: 2 }, values: { number: 12.34, 'numeric-string': '12.34' }, expectedText: '12.34' },
  { id: 'number-negative', fieldType: 'Make.Field.Number', properties: { precision: 2 }, values: { number: -12.34, 'numeric-string': '-12.34' }, expectedText: '-12.34' },
  { id: 'currency-zero', fieldType: 'Make.Field.Currency', properties: { decimalPlaces: 0, symbol: '¥', useGrouping: false }, values: { number: 0, 'numeric-string': '0' }, expectedText: '¥0' },
  { id: 'currency-integer-grouped', fieldType: 'Make.Field.Currency', properties: { decimalPlaces: 0, symbol: '¥', useGrouping: true }, values: { number: 1234, 'numeric-string': '1234' }, expectedText: '¥1,234' },
  { id: 'currency-decimal-plain', fieldType: 'Make.Field.Currency', properties: { decimalPlaces: 2, symbol: '¥', useGrouping: false }, values: { number: 1234.56, 'numeric-string': '1234.56' }, expectedText: '¥1234.56' },
  { id: 'currency-decimal-grouped', fieldType: 'Make.Field.Currency', properties: { decimalPlaces: 2, symbol: '¥', useGrouping: true }, values: { number: 1234.56, 'numeric-string': '1234.56' }, expectedText: '¥1,234.56' },
  { id: 'currency-dollar', fieldType: 'Make.Field.Currency', properties: { decimalPlaces: 2, symbol: '$', useGrouping: false }, values: { number: 1234.56, 'numeric-string': '1234.56' }, expectedText: '$1234.56' },
  { id: 'percent-integer', fieldType: 'Make.Field.Percent', properties: { decimalPlaces: 0 }, values: { number: 85, 'numeric-string': '85' }, expectedText: '85%' },
  { id: 'percent-fraction', fieldType: 'Make.Field.Percent', properties: { decimalPlaces: 2 }, values: { number: 0.85, 'numeric-string': '0.85' }, expectedText: '0.85%' },
  { id: 'percent-zero', fieldType: 'Make.Field.Percent', properties: { decimalPlaces: 0 }, values: { number: 0, 'numeric-string': '0' }, expectedText: '0%' },
  { id: 'percent-negative', fieldType: 'Make.Field.Percent', properties: { decimalPlaces: 0 }, values: { number: -85, 'numeric-string': '-85' }, expectedText: '-85%' },
];
// 宿主已有排版的独立手写期望；Intl 仅在下面生成真实观测，不生成期望。
const frenchExpectedTexts = {
  'number-zero': '0',
  'number-integer': '12',
  'number-decimal': '12,34',
  'number-negative': '-12,34',
  'currency-zero': '0\u00a0¥',
  'currency-integer-grouped': '1\u202f234\u00a0¥',
  'currency-decimal-plain': '1234,56\u00a0¥',
  'currency-decimal-grouped': '1\u202f234,56\u00a0¥',
  'currency-dollar': '1234,56\u00a0$',
  'percent-integer': '85\u00a0%',
  'percent-fraction': '0,85\u00a0%',
  'percent-zero': '0\u00a0%',
  'percent-negative': '-85\u00a0%',
};
const germanExpectedTexts = {
  'number-zero': '0',
  'number-integer': '12',
  'number-decimal': '12,34',
  'number-negative': '-12,34',
  'currency-zero': '0\u00a0¥',
  'currency-integer-grouped': '1.234\u00a0¥',
  'currency-decimal-plain': '1234,56\u00a0¥',
  'currency-decimal-grouped': '1.234,56\u00a0¥',
  'currency-dollar': '1234,56\u00a0$',
  'percent-integer': '85\u00a0%',
  'percent-fraction': '0,85\u00a0%',
  'percent-zero': '0\u00a0%',
  'percent-negative': '-85\u00a0%',
};

const numericObservation = (value) => ({ representation: 'number', value });
const preservation = (overrides = {}) => ({
  caseId: 'currency-decimal-plain',
  formValue: numericObservation(1234.56),
  serializedValue: numericObservation(1234.56),
  readBackValue: numericObservation(1234.56),
  ...overrides,
});

test('独立固定矩阵覆盖显式 0、false、不同币种和直接百分数，且不可改写', () => {
  assert.deepEqual(numericFieldAcceptanceCases, expectedCases);
  assert.ok(Object.isFrozen(numericFieldAcceptanceCases));
  for (const fixture of numericFieldAcceptanceCases) {
    assert.ok(Object.isFrozen(fixture));
    assert.ok(Object.isFrozen(fixture.properties));
    assert.ok(Object.isFrozen(fixture.values));
  }
  assert.throws(() => { numericFieldAcceptanceCases[0].properties.precision = 2; }, TypeError);
  assert.throws(() => { numericFieldAcceptanceCases[0].values.number = 100; }, TypeError);
});

for (const fixture of expectedCases) {
  test(`${fixture.id} 核对真实展示和宿主显式声明的两种既有数值表示`, () => {
    assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: fixture.id, actualText: fixture.expectedText });
    for (const representation of ['number', 'numeric-string']) {
      const observed = { representation, value: fixture.values[representation] };
      assertNumericFieldPreservation({ caseId: fixture.id, formValue: observed, serializedValue: observed, readBackValue: observed });
    }
    // 读写可有不同的已确认类型；不能因为回读是字符串就要求或推导字符串写入。
    assertNumericFieldPreservation({ caseId: fixture.id,
      formValue: { representation: 'numeric-string', value: fixture.values['numeric-string'] },
      serializedValue: { representation: 'number', value: fixture.values.number },
      readBackValue: { representation: 'numeric-string', value: fixture.values['numeric-string'] },
    });
  });
}

test('展示验收必须显式选择有效 profile，不能把固定排版当全平台默认', () => {
  const observation = { caseId: 'number-decimal', actualText: '12.34' };
  assert.throws(() => assertNumericFieldDisplay(observation), /profile/);
  for (const profile of [undefined, null, 'baseline', {}, {
    id: 'unknown', expectedTexts: { missing: '未登记样例' },
  }]) assert.throws(() => assertNumericFieldDisplay({ ...observation, profile }), /profile/);
});

test('baseline profile 明示点小数、逗号分组与符号前缀，且期望来自独立固定样例', () => {
  const profile = numericAcceptance.baselineNumericDisplayProfile;
  assert.equal(profile.id, 'dot-decimal-comma-grouping-symbol-prefix');
  assert.deepEqual(profile.expectedTexts, Object.fromEntries(expectedCases.map(sample => [sample.id, sample.expectedText])));
  assert.ok(Object.isFrozen(profile));
  assert.ok(Object.isFrozen(profile.expectedTexts));
});

for (const [locale, expectedTexts] of [['fr-FR', frenchExpectedTexts], ['de-DE', germanExpectedTexts]]) {
  test(`${locale} 已有本地化排版通过显式手写 profile，不改生产 formatter`, () => {
    const profile = numericAcceptance.createNumericDisplayProfile({ id: locale, expectedTexts });
    for (const sample of expectedCases) {
      const currency = sample.fieldType === 'Make.Field.Currency';
      const percent = sample.fieldType === 'Make.Field.Percent';
      const actualText = new Intl.NumberFormat(locale, {
        minimumFractionDigits: 0,
        maximumFractionDigits: sample.properties.precision ?? sample.properties.decimalPlaces,
        useGrouping: currency ? sample.properties.useGrouping : false,
        ...(currency ? { style: 'currency', currency: sample.properties.symbol === '$' ? 'USD' : 'CNY', currencyDisplay: 'narrowSymbol' } : {}),
        ...(percent ? { style: 'unit', unit: 'percent' } : {}),
      }).format(sample.values.number);
      assert.equal(actualText, expectedTexts[sample.id]);
      assertNumericFieldDisplay({ caseId: sample.id, actualText, profile });
    }
  });

  test(`${locale} profile 仍拒绝错误分组、百分数缩放和货币符号`, () => {
    const profile = numericAcceptance.createNumericDisplayProfile({ id: locale, expectedTexts });
    for (const [caseId, actualText] of [
      ['currency-decimal-grouped', '1234,56\u00a0¥'],
      ['currency-decimal-plain', expectedTexts['currency-decimal-grouped']],
      ['currency-dollar', '1234,56\u00a0¥'],
      ['currency-dollar', '$1234.56'],
      ['percent-fraction', '85\u00a0%'],
      ['currency-zero', '0,00\u00a0¥'],
    ]) assert.throws(() => assertNumericFieldDisplay({ caseId, actualText, profile }), /展示/);
  });
}

test('自定义 profile 要求非空 id 和完整13项非空文本，拒绝未知样例键', () => {
  for (const id of [undefined, null, 0, '', '   ']) {
    assert.throws(() => numericAcceptance.createNumericDisplayProfile({ id, expectedTexts: frenchExpectedTexts }), /profile/);
  }
  for (const expectedTexts of [undefined, null, [], {}, { ...frenchExpectedTexts, extra: '未知样例' }]) {
    assert.throws(() => numericAcceptance.createNumericDisplayProfile({ id: 'fr-FR', expectedTexts }), /profile/);
  }
  for (const caseId of Object.keys(frenchExpectedTexts)) {
    const missing = { ...frenchExpectedTexts }; delete missing[caseId];
    assert.throws(() => numericAcceptance.createNumericDisplayProfile({ id: 'fr-FR', expectedTexts: missing }), /profile/);
    for (const text of [undefined, null, 0, '', '   ', {}]) {
      assert.throws(() => numericAcceptance.createNumericDisplayProfile({ id: 'fr-FR', expectedTexts: { ...frenchExpectedTexts, [caseId]: text } }), /profile/);
    }
  }
});

test('profile 复制并冻结手写期望，不能受调用方后续修改影响', () => {
  const expectedTexts = { ...frenchExpectedTexts };
  const profile = numericAcceptance.createNumericDisplayProfile({ id: 'fr-FR', expectedTexts });
  expectedTexts['currency-dollar'] = '$1234.56';
  assert.equal(profile.expectedTexts['currency-dollar'], '1234,56\u00a0$');
  assert.ok(Object.isFrozen(profile));
  assert.ok(Object.isFrozen(profile.expectedTexts));
  assert.throws(() => { profile.expectedTexts['currency-dollar'] = '$1234.56'; }, TypeError);
  assert.throws(() => { profile.id = 'changed'; }, TypeError);
});

test('故障注入：precision/decimalPlaces 为 0 不能被默认 2 覆盖', () => {
  for (const [caseId, actualText] of [['number-zero', '0.00'], ['number-integer', '12.00'], ['currency-zero', '¥0.00'], ['percent-integer', '85.00%']]) {
    assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId, actualText }), /展示/);
  }
});

const precisionExamples = [
  { id: 'number-decimal', lower: '12', higher: '12.34' },
  { id: 'currency-decimal-plain', lower: '¥1235', higher: '¥1234.56' },
  { id: 'percent-fraction', lower: '1%', higher: '0.85%' },
];
const overflowMessage = '最多保留 0 位小数';

// 这里的 Intl 是隔离宿主的只读 formatter，期望由 precisionExamples 独立写定。
function renderPrecisionCase(sample, properties, { ignoreLimit = false, defaultZeroLimit = false } = {}) {
  const currency = sample.fieldType === 'Make.Field.Currency';
  const percent = sample.fieldType === 'Make.Field.Percent';
  let limit = properties.precision ?? properties.decimalPlaces;
  if (ignoreLimit) limit = 20;
  else if (defaultZeroLimit) limit ||= 2;
  const actualText = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: limit,
    minimumFractionDigits: 0,
    useGrouping: currency && properties.useGrouping,
  }).format(sample.values.number);
  return `${currency ? properties.symbol : ''}${actualText}${percent ? '%' : ''}`;
}

function observePrecisionDisplay(sample, options) {
  return {
    lower: renderPrecisionCase(sample, sample.lowerProperties, options),
    higher: renderPrecisionCase(sample, sample.higherProperties, options),
  };
}

// 隔离宿主使用同一原文、真实序列化边界和单独的回读替身；不代表某个真实 App。
function observePrecisionEdit(sample, properties, behavior = 'validate') {
  const { rawText } = sample;
  let limit = properties.precision ?? properties.decimalPlaces;
  if (behavior === 'default-zero-limit') limit ||= 2;
  const writes = [];
  const validatesLimit = behavior === 'validate' || behavior === 'default-zero-limit';
  if (validatesLimit && rawText.split('.')[1].length > limit) {
    return { rawText, fieldError: `最多保留 ${limit} 位小数`, writes };
  }
  const parsed = Number(rawText);
  const value = behavior === 'round-and-save' ? Number(parsed.toFixed(limit)) : parsed;
  const body = JSON.stringify({ value });
  writes.push(numericObservation(JSON.parse(body).value));
  return {
    rawText, fieldError: null, writes,
    formValue: { representation: 'numeric-string', value: rawText },
    readBackValue: numericObservation(JSON.parse(body).value),
  };
}

test('精度对照保留原13个排版样例，完全忽略精度的实现只在新增对照被拒绝', () => {
  for (const sample of numericFieldAcceptanceCases) {
    const actualText = renderPrecisionCase(sample, sample.properties, { ignoreLimit: true });
    assertNumericFieldDisplay({ caseId: sample.id, actualText, profile: numericAcceptance.baselineNumericDisplayProfile });
  }

  const cases = numericAcceptance.numericFieldPrecisionCases;
  assert.ok(Array.isArray(cases), '缺少能区分精度变化的对照样例');
  assert.deepEqual(cases.map(sample => sample.id), precisionExamples.map(example => example.id));
  for (const [index, sample] of cases.entries()) {
    const { lower, higher } = precisionExamples[index];
    const key = sample.fieldType === 'Make.Field.Number' ? 'precision' : 'decimalPlaces';
    assert.equal(sample.lowerProperties[key], 0);
    assert.deepEqual(sample.higherProperties, { ...sample.lowerProperties, [key]: 2 });
    assert.equal(sample.rawText, sample.values['numeric-string']);
    const expectedTexts = { lower, higher };
    numericAcceptance.assertNumericPrecisionDisplay({ caseId: sample.id, actualTexts: observePrecisionDisplay(sample), expectedTexts });
    for (const fault of [{ ignoreLimit: true }, { defaultZeroLimit: true }]) {
      assert.throws(() => numericAcceptance.assertNumericPrecisionDisplay({
        caseId: sample.id, actualTexts: observePrecisionDisplay(sample, fault), expectedTexts,
      }), /展示/);
    }
    assert.throws(() => numericAcceptance.assertNumericPrecisionDisplay({
      caseId: sample.id, actualTexts: { lower: higher, higher }, expectedTexts: { lower: higher, higher },
    }), /不同/);
    assert.throws(() => numericAcceptance.assertNumericPrecisionDisplay({
      caseId: sample.id, actualTexts: { higher }, expectedTexts,
    }), /展示/);
  }
});

test('同一输入在低精度显示字段错误且零保存，在高精度只保存一次并保留完整值', () => {
  const cases = numericAcceptance.numericFieldPrecisionCases;
  assert.ok(Array.isArray(cases), '缺少精度输入对照样例');
  for (const sample of cases) {
    const lower = observePrecisionEdit(sample, sample.lowerProperties);
    const higher = observePrecisionEdit(sample, sample.higherProperties);
    const observation = { caseId: sample.id, lower, higher, expectedLowerFieldError: overflowMessage };
    numericAcceptance.assertNumericPrecisionEdit(observation);

    for (const mode of ['ignore-limit', 'default-zero-limit', 'round-and-save']) {
      assert.throws(() => numericAcceptance.assertNumericPrecisionEdit({
        ...observation, lower: observePrecisionEdit(sample, sample.lowerProperties, mode),
      }), /保存/);
    }
    for (const badLower of [
      { ...lower, writes: [undefined] }, { ...lower, writes: undefined },
      { ...lower, fieldError: null }, { ...lower, fieldError: '字段必填' },
      { ...lower, rawText: lower.rawText.slice(0, -1) },
    ]) assert.throws(() => numericAcceptance.assertNumericPrecisionEdit({ ...observation, lower: badLower }), /保存|错误|输入/);
    for (const badHigher of [
      { ...higher, writes: [] }, { ...higher, writes: [...higher.writes, ...higher.writes] },
      { ...higher, writes: [undefined] }, { ...higher, writes: [numericObservation(0)] },
      { ...higher, fieldError: overflowMessage }, { ...higher, fieldError: undefined },
      { ...higher, readBackValue: undefined },
    ]) assert.throws(() => numericAcceptance.assertNumericPrecisionEdit({ ...observation, higher: badHigher }), /保存|错误|原值|观测/);
  }
});

test('原样数值精度示例可独立验展示和默认拒写，保留已批准舍入的验收路径', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'numeric precision example '));
  try {
    await mkdir(join(directory, 'tooling'));
    await cp(new URL('../skills/makeui/scripts/numeric-field-acceptance.mjs', import.meta.url),
      join(directory, 'tooling', 'numeric-field-acceptance.mjs'));
    const guide = await readFile(new URL('../skills/makeui/references/numeric-display-contract.md', import.meta.url), 'utf8');
    const precisionGuide = guide.slice(guide.indexOf('## 精度变化对照'));
    assert.match(precisionGuide, /默认拒写[^。\n]*`assertNumericPrecisionEdit`/, '零写断言必须限定在默认拒写策略');
    assert.match(precisionGuide, /已有明确[^。\n]*舍入[^。\n]*独立验收/, '已有获准舍入合同需要独立验收');
    assert.match(precisionGuide, /提交前[^。\n]*显示[^。\n]*归一值/);
    assert.match(precisionGuide, /实际保存[^。\n]*回读/);
    const example = [...guide.matchAll(/```js\n([\s\S]*?)```/g)]
      .find(match => match[1].includes('export async function checkNumericPrecisionDisplay'))?.[1];
    assert.ok(example, '缺少可执行的精度对照验收驱动示例');
    await writeFile(join(directory, 'example.mjs'), example);
    const { checkNumericPrecisionDisplay, checkDefaultNumericPrecisionEdit } = await import(pathToFileURL(join(directory, 'example.mjs')).href);
    const expectedTexts = Object.fromEntries(precisionExamples.map(({ id, lower, higher }) => [id, { lower, higher }]));
    const readActualText = async (sample, properties) => renderPrecisionCase(sample, properties);
    const attemptSave = async (sample, properties) => observePrecisionEdit(sample, properties);
    await checkNumericPrecisionDisplay(readActualText, expectedTexts);
    await checkDefaultNumericPrecisionEdit(attemptSave, overflowMessage);
    await assert.rejects(() => checkNumericPrecisionDisplay(
      async (sample, properties) => renderPrecisionCase(sample, properties, { ignoreLimit: true }),
      expectedTexts,
    ), /展示/);
    await assert.rejects(() => checkDefaultNumericPrecisionEdit(
      async (sample, properties) => observePrecisionEdit(sample, properties, 'round-and-save'),
      overflowMessage,
    ), /保存/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('故障注入：useGrouping 的 true 和 false 都必须落实', () => {
  assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: 'currency-decimal-grouped', actualText: '¥1234.56' }), /展示/);
  assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: 'currency-decimal-plain', actualText: '¥1,234.56' }), /展示/);
});

test('故障注入：配置符号不能被默认币种覆盖', () => {
  assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: 'currency-dollar', actualText: '￥1234.56' }), /展示/);
});

test('故障注入：百分数不隐式乘除 100，也不能遗漏百分号', () => {
  for (const [caseId, actualText] of [['percent-integer', '0.85%'], ['percent-fraction', '85%'], ['percent-fraction', '0.0085%'], ['percent-negative', '-0.85%'], ['percent-zero', '0']]) {
    assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId, actualText }), /展示/);
  }
});

test('实际展示必须为完整固定文本，空值或格式化对象不能伪装通过', () => {
  for (const actualText of [undefined, null, 12.34, { text: '12.34' }, '', '12.34 ']) {
    assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: 'number-decimal', actualText }), /展示/);
  }
});

test('故障注入：表单、序列化字段、回读任一层带符号或分组即失败', () => {
  for (const name of ['formValue', 'serializedValue', 'readBackValue']) {
    for (const value of ['¥1234.56', '1,234.56', '1234.56元']) {
      assert.throws(() => assertNumericFieldPreservation(preservation({ [name]: { representation: 'numeric-string', value } })), /原值/);
    }
    assert.throws(() => assertNumericFieldPreservation({ caseId: 'percent-integer',
      formValue: numericObservation(85), serializedValue: numericObservation(85), readBackValue: numericObservation(85),
      [name]: { representation: 'numeric-string', value: '85%' },
    }), /原值/);
  }
});

test('故障注入：百分数各层缩放、零值丢失或负号丢失均失败', () => {
  for (const [caseId, value, wrong] of [['percent-integer', 85, 0.85], ['percent-fraction', 0.85, 85], ['percent-zero', 0, undefined], ['percent-negative', -85, 85]]) {
    for (const name of ['formValue', 'serializedValue', 'readBackValue']) {
      assert.throws(() => assertNumericFieldPreservation({ caseId,
        formValue: numericObservation(value), serializedValue: numericObservation(value), readBackValue: numericObservation(value),
        [name]: numericObservation(wrong),
      }), /原值/);
    }
  }
});

test('显式表示必须遵守原型别，不隐式把数字和数字字符串互转', () => {
  for (const name of ['formValue', 'serializedValue', 'readBackValue']) {
    assert.throws(() => assertNumericFieldPreservation(preservation({ [name]: { representation: 'number', value: '1234.56' } })), /原值/);
    assert.throws(() => assertNumericFieldPreservation(preservation({ [name]: { representation: 'numeric-string', value: 1234.56 } })), /原值/);
    for (const value of [NaN, Infinity, null, '', true]) {
      assert.throws(() => assertNumericFieldPreservation(preservation({ [name]: numericObservation(value) })), /原值/);
    }
  }
});

test('未知样例、缺观测或未声明的表示均不能通过', () => {
  assert.throws(() => assertNumericFieldDisplay(), /观测/);
  assert.throws(() => assertNumericFieldDisplay({ profile: numericAcceptance.baselineNumericDisplayProfile, caseId: 'missing', actualText: '' }), /样例/);
  assert.throws(() => assertNumericFieldPreservation(), /观测/);
  assert.throws(() => assertNumericFieldPreservation(preservation({ caseId: 'missing' })), /样例/);
  for (const name of ['formValue', 'serializedValue', 'readBackValue']) {
    const missing = preservation(); delete missing[name];
    assert.throws(() => assertNumericFieldPreservation(missing), /观测/);
    for (const value of [null, 1234.56, {}, { value: 1234.56 }, { representation: 'number' }, { representation: 'decimal', value: '1234.56' }]) {
      assert.throws(() => assertNumericFieldPreservation(preservation({ [name]: value })), /观测|表示/);
    }
  }
});

test('纯断言不改写宿主观测或其既有类型', () => {
  const observed = Object.freeze(numericObservation(1234.56));
  const input = Object.freeze(preservation({ formValue: observed, serializedValue: observed, readBackValue: observed }));
  const snapshot = JSON.stringify(input);
  assertNumericFieldPreservation(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('工具与声明可独立复制，无仓库、格式化器或数值计算库依赖', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'numeric field acceptance '));
  try {
    const source = new URL('../skills/makeui/scripts/numeric-field-acceptance.mjs', import.meta.url);
    const declaration = new URL('../skills/makeui/scripts/numeric-field-acceptance.d.mts', import.meta.url);
    await cp(source, join(directory, 'numeric-field-acceptance.mjs'));
    await cp(declaration, join(directory, 'numeric-field-acceptance.d.mts'));
    const copied = await import(pathToFileURL(join(directory, 'numeric-field-acceptance.mjs')).href);
    copied.assertNumericFieldDisplay({ profile: copied.baselineNumericDisplayProfile, caseId: 'percent-fraction', actualText: '0.85%' });
    const profile = copied.createNumericDisplayProfile({ id: 'fr-FR', expectedTexts: frenchExpectedTexts });
    copied.assertNumericFieldDisplay({ caseId: 'currency-dollar', actualText: '1234,56\u00a0$', profile });
    copied.assertNumericFieldDisplay({ caseId: 'percent-fraction', actualText: '0.85%', profile: numericAcceptance.baselineNumericDisplayProfile });
    copied.assertNumericFieldDisplay({ caseId: 'currency-dollar', actualText: '1234,56\u00a0$', profile: { id: 'host-fixed-expectations', expectedTexts: { ...frenchExpectedTexts } } });
    copied.assertNumericFieldPreservation(preservation());
    assert.deepEqual(copied.numericFieldAcceptanceCases, expectedCases);
    const content = await readFile(source, 'utf8');
    assert.doesNotMatch(content, /\b(?:import|require)\b|Number\s*\(|parseFloat\s*\(|parseInt\s*\(|Intl\.|\.toFixed\s*\(|\.toLocaleString\s*\(|process\.|\/Users\//);
    const types = await readFile(declaration, 'utf8');
    for (const name of ['numericFieldAcceptanceCases', 'assertNumericFieldDisplay', 'assertNumericFieldPreservation', 'baselineNumericDisplayProfile', 'createNumericDisplayProfile']) assert.ok(types.includes(name));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
