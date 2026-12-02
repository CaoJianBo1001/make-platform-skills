/** 来源：makeui；和相邻 .mjs 一起复制，不依赖仓库或其他包。 */
export type DateFieldAcceptanceCaseId =
  | 'date-dash'
  | 'date-slash'
  | 'date-dash-single-month'
  | 'date-slash-single-month'
  | 'datetime-dash-seconds'
  | 'datetime-slash-seconds'
  | 'datetime-dash-minutes'
  | 'datetime-slash-minutes';

export type DateFieldAcceptanceCase = Readonly<{
  id: DateFieldAcceptanceCaseId;
  fieldType: 'Make.Field.Date' | 'Make.Field.DateTime';
  format: 'yyyy-MM-dd' | 'yyyy/MM/dd' | 'yyyy-M-dd' | 'yyyy/M/dd'
    | 'yyyy-MM-dd HH:mm:ss' | 'yyyy/MM/dd HH:mm:ss'
    | 'yyyy-MM-dd HH:mm' | 'yyyy/MM/dd HH:mm';
  value: string;
  expectedText: string;
  /** 分钟格式仅表示宿主历史展示兼容，不新增 DSL 格式。 */
  source: 'schema-format' | 'host-minute-compatibility';
}>;

export const dateFieldAcceptanceCases: readonly DateFieldAcceptanceCase[];

/** 宿主从真实字段值区提取 actualText；期望由独立固定样例提供。 */
export function assertDateFieldDisplay(input: Readonly<{
  caseId: DateFieldAcceptanceCaseId;
  actualText: unknown;
}>): void;

/** 每项是一次真实持久化请求中该日期字段的观测，不能丢弃未含该字段的请求。 */
export type DateFieldWriteObservation =
  | Readonly<{ fieldPresent: false; value?: never }>
  | Readonly<{ fieldPresent: true; value: unknown }>;

export type DateFieldPreservationObservation = Readonly<{
  caseId: DateFieldAcceptanceCaseId;
  operation: 'confirm-unchanged' | 'cancel' | 'save-other-field';
  /** 交互后、外层保存前从真实受控表单 store 读取的字段值；按宿主已有适配转换，不能拿样例或 Service 值替代。 */
  formValue: unknown;
  /** 取消要求零次；只改其他字段要求一次；确认不变允许零或一次。 */
  writes: readonly DateFieldWriteObservation[];
  /** 操作后同一记录的真实 Service 字段。固定 Date 样例接受 value（规范化）或 expectedText（配置格式的 DISPLAY）；DateTime 仅接受完整 value。不能用样例或请求值替代回读。 */
  readBackValue: unknown;
}>;

/** 只核对观测，不证明控件接线、日期解析、时区或线上验收。 */
export function assertDateFieldPreservation(input: DateFieldPreservationObservation): void;
