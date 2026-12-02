// 来源：makeui/scripts/date-field-acceptance.mjs；复制时保留相邻 .d.mts。
// 无运行时依赖；只核对宿主真实观测，不解析日期或生成展示期望。
// 分钟样例仅覆盖宿主已有展示兼容，不扩展 DSL 支持的格式。
export const dateFieldAcceptanceCases = Object.freeze([
  { id: 'date-dash', fieldType: 'Make.Field.Date', format: 'yyyy-MM-dd', value: '2026-02-27', expectedText: '2026-02-27', source: 'schema-format' },
  { id: 'date-slash', fieldType: 'Make.Field.Date', format: 'yyyy/MM/dd', value: '2026-02-27', expectedText: '2026/02/27', source: 'schema-format' },
  { id: 'date-dash-single-month', fieldType: 'Make.Field.Date', format: 'yyyy-M-dd', value: '2026-02-27', expectedText: '2026-2-27', source: 'schema-format' },
  { id: 'date-slash-single-month', fieldType: 'Make.Field.Date', format: 'yyyy/M/dd', value: '2026-02-27', expectedText: '2026/2/27', source: 'schema-format' },
  { id: 'datetime-dash-seconds', fieldType: 'Make.Field.DateTime', format: 'yyyy-MM-dd HH:mm:ss', value: '2026-02-27 15:08:05', expectedText: '2026-02-27 15:08:05', source: 'schema-format' },
  { id: 'datetime-slash-seconds', fieldType: 'Make.Field.DateTime', format: 'yyyy/MM/dd HH:mm:ss', value: '2026-02-27 15:08:05', expectedText: '2026/02/27 15:08:05', source: 'schema-format' },
  { id: 'datetime-dash-minutes', fieldType: 'Make.Field.DateTime', format: 'yyyy-MM-dd HH:mm', value: '2026-02-27 15:08:05', expectedText: '2026-02-27 15:08', source: 'host-minute-compatibility' },
  { id: 'datetime-slash-minutes', fieldType: 'Make.Field.DateTime', format: 'yyyy/MM/dd HH:mm', value: '2026-02-27 15:08:05', expectedText: '2026/02/27 15:08', source: 'host-minute-compatibility' },
].map(fixture => Object.freeze(fixture)));

function ensure(condition, message) {
  if (!condition) throw new Error(`[date-field] ${message}`);
}

function fixtureFor(input) {
  ensure(input && typeof input === 'object' && !Array.isArray(input), '需要日期字段真实观测');
  const fixture = dateFieldAcceptanceCases.find(candidate => candidate.id === input.caseId);
  ensure(fixture, '未知日期验收样例，不能跳过对应格式验收');
  return fixture;
}

/** actualText 由宿主提取真实值区；不能把展示函数本身的输出作为期望。 */
export function assertDateFieldDisplay(input) {
  const fixture = fixtureFor(input);
  ensure(input.actualText === fixture.expectedText, `展示不符合字段 format=${fixture.format}（${fixture.id}）`);
}

/** formValue 读取交互后、外层保存前的真实受控表单值；writes 保留所有真实持久化请求。 */
export function assertDateFieldPreservation(input) {
  const fixture = fixtureFor(input);
  const { operation, formValue, writes, readBackValue } = input;
  ensure(['confirm-unchanged', 'cancel', 'save-other-field'].includes(operation), '未知日期字段验收操作');
  ensure(Array.isArray(writes), '需要完整的持久化请求观测数组');
  if (operation === 'cancel') {
    ensure(writes.length === 0, '取消不得产生任何持久化请求');
  } else {
    ensure(writes.length <= 1, '同一次操作不得产生重复持久化请求');
    if (operation === 'save-other-field') ensure(writes.length === 1, '只修改其他字段必须完成一次持久化保存');
  }
  for (const write of writes) {
    ensure(write && typeof write === 'object' && !Array.isArray(write)
      && Object.hasOwn(write, 'fieldPresent')
      && ((write.fieldPresent === false && !Object.hasOwn(write, 'value'))
        || (write.fieldPresent === true && Object.hasOwn(write, 'value'))),
    '字段观测必须显式区分省略和写值');
    if (write.fieldPresent) ensure(write.value === fixture.value, '未修改日期字段的写入值必须保留原值，不能使用展示串或截断秒');
  }
  ensure(Object.hasOwn(input, 'formValue') && formValue === fixture.value,
    '需要交互后、外层保存前的真实受控表单值，且日期字段仍为完整原值');
  // Date 的公共 DISPLAY 回读按字段 format 输出；已有 Service 也可能返回规范化日期。
  // DateTime 的展示串不能证明完整值保留，仍须与完整原值严格相同。
  const readBackMatches = readBackValue === fixture.value
    || (fixture.fieldType === 'Make.Field.Date' && readBackValue === fixture.expectedText);
  ensure(Object.hasOwn(input, 'readBackValue') && readBackMatches,
    '需要同一记录的真实回读，Date须为已知等价日期表示，DateTime须保留完整原值');
}
