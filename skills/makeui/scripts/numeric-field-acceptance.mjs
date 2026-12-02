// 来源：makeui/scripts/numeric-field-acceptance.mjs；复制时保留相邻 .d.mts。
// 无运行时依赖；固定观测对照，不负责格式化、解析、换算或生产数值计算。
// 基础小数样例已满声明位数，另用精度对照检查上限是否真正生效。
export const numericFieldAcceptanceCases = Object.freeze([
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
].map(fixture => Object.freeze({
  ...fixture,
  properties: Object.freeze(fixture.properties),
  values: Object.freeze(fixture.values),
})));

function ensure(condition, message) {
  if (!condition) throw new Error(`[numeric-field] ${message}`);
}

function fixtureFor(input, cases = numericFieldAcceptanceCases) {
  ensure(input && typeof input === 'object' && !Array.isArray(input), '需要数值字段真实观测');
  const fixture = cases.find(candidate => candidate.id === input.caseId);
  ensure(fixture, '未知数值验收样例，不能跳过对应元数据验收');
  return fixture;
}

function validateDisplayProfile(profile) {
  ensure(profile && typeof profile === 'object' && !Array.isArray(profile)
    && typeof profile.id === 'string' && profile.id.trim().length > 0,
  '需要显式选择带非空 id 的数值展示 profile');
  const expectedTexts = profile.expectedTexts;
  ensure(expectedTexts && typeof expectedTexts === 'object' && !Array.isArray(expectedTexts),
    '数值展示 profile 需要完整的固定期望');
  ensure(Reflect.ownKeys(expectedTexts).length === numericFieldAcceptanceCases.length
    && numericFieldAcceptanceCases.every(fixture => Object.hasOwn(expectedTexts, fixture.id)
      && typeof expectedTexts[fixture.id] === 'string' && expectedTexts[fixture.id].trim().length > 0),
  '数值展示 profile 必须包含全部13个已知样例的非空文本，不能缺失或增加样例');
  return profile;
}

/** 期望由宿主按已有排版合同手写；不调用或推导生产 formatter。 */
export function createNumericDisplayProfile(input) {
  const profile = validateDisplayProfile(input);
  return Object.freeze({
    id: profile.id,
    expectedTexts: Object.freeze(Object.fromEntries(
      numericFieldAcceptanceCases.map(fixture => [fixture.id, profile.expectedTexts[fixture.id]]),
    )),
  });
}

/** 仅用于已有点小数、逗号分组、符号前缀合同的宿主，不是全平台默认。 */
export const baselineNumericDisplayProfile = createNumericDisplayProfile({
  id: 'dot-decimal-comma-grouping-symbol-prefix',
  expectedTexts: Object.fromEntries(numericFieldAcceptanceCases.map(fixture => [fixture.id, fixture.expectedText])),
});

/** actualText 来自真实值区；展示期望必须由调用方显式选择 profile。 */
export function assertNumericFieldDisplay(input) {
  const fixture = fixtureFor(input);
  const profile = validateDisplayProfile(input.profile);
  ensure(input.actualText === profile.expectedTexts[fixture.id],
    `展示不符合字段元数据及 profile=${profile.id}（${fixture.id}）`);
}

/** 三层各自声明当前已核实的类型；回读字符串不能作为写 API 支持字符串的证据。 */
export function assertNumericFieldPreservation(input) {
  const fixture = fixtureFor(input);
  for (const name of ['formValue', 'serializedValue', 'readBackValue']) {
    const observed = input[name];
    ensure(Object.hasOwn(input, name) && observed && typeof observed === 'object' && !Array.isArray(observed)
      && Object.hasOwn(observed, 'representation') && Object.hasOwn(observed, 'value'),
    `缺少完整的 ${name} 真实观测`);
    ensure(observed.representation === 'number' || observed.representation === 'numeric-string',
      `${name} 必须显式声明宿主既有数值表示`);
    ensure(observed.value === fixture.values[observed.representation],
      `${name} 必须保留原值和已声明类型，不能包含展示符号、分组或隐式百分数缩放`);
  }
}

/** 同一原值配 0 位和 2 位上限，区分显式 0 与默认值。 */
export const numericFieldPrecisionCases = Object.freeze(numericFieldAcceptanceCases
  .filter(sample => ['number-decimal', 'currency-decimal-plain', 'percent-fraction'].includes(sample.id))
  .map(sample => {
    const precisionKey = sample.fieldType === 'Make.Field.Number' ? 'precision' : 'decimalPlaces';
    return Object.freeze({
      id: sample.id,
      fieldType: sample.fieldType,
      values: sample.values,
      rawText: sample.values['numeric-string'],
      lowerProperties: Object.freeze({ ...sample.properties, [precisionKey]: 0 }),
      higherProperties: sample.properties,
    });
  }));

/** 期望由宿主按已有展示合同独立写定，必须区分两种精度。 */
export function assertNumericPrecisionDisplay(input) {
  const sample = fixtureFor(input, numericFieldPrecisionCases);
  const { actualTexts, expectedTexts } = input;
  ensure(typeof expectedTexts?.lower === 'string' && expectedTexts.lower.trim().length > 0
    && typeof expectedTexts.higher === 'string' && expectedTexts.higher.trim().length > 0
    && expectedTexts.lower !== expectedTexts.higher,
  '两种精度必须提供独立且不同的非空展示期望');
  ensure(actualTexts?.lower === expectedTexts.lower && actualTexts.higher === expectedTexts.higher,
    `展示不符合精度变化的独立期望（${sample.id}）`);
}

/** 仅用于默认拒写策略，检查低上限拒写和高上限完整保存。 */
export function assertNumericPrecisionEdit(input) {
  const sample = fixtureFor(input, numericFieldPrecisionCases);
  const { lower, higher, expectedLowerFieldError } = input;
  ensure(lower?.rawText === sample.rawText && higher?.rawText === sample.rawText,
    '两种精度必须观测到同一完整输入原文');
  ensure(Array.isArray(lower.writes) && lower.writes.length === 0,
    '低精度超限不得发出任何保存请求');
  ensure(typeof expectedLowerFieldError === 'string' && expectedLowerFieldError.trim().length > 0
    && lower.fieldError === expectedLowerFieldError, '低精度须显示对应字段的超限错误');
  ensure(Array.isArray(higher.writes) && higher.writes.length === 1,
    '高精度合法输入须发出一次保存请求');
  ensure(higher.fieldError === null, '高精度合法输入不得显示字段错误');
  assertNumericFieldPreservation({
    caseId: sample.id,
    formValue: higher.formValue,
    serializedValue: higher.writes[0],
    readBackValue: higher.readBackValue,
  });
}
