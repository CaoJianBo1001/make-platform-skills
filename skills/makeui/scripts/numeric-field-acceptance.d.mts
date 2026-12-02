/** 来源：makeui；和相邻 .mjs 一起复制，不依赖仓库或其他包。 */
export type NumericFieldAcceptanceCaseId =
  | 'number-zero'
  | 'number-integer'
  | 'number-decimal'
  | 'number-negative'
  | 'currency-zero'
  | 'currency-integer-grouped'
  | 'currency-decimal-plain'
  | 'currency-decimal-grouped'
  | 'currency-dollar'
  | 'percent-integer'
  | 'percent-fraction'
  | 'percent-zero'
  | 'percent-negative';

export type NumericFieldRepresentation = 'number' | 'numeric-string';

export type NumericFieldAcceptanceCase = Readonly<{
  id: NumericFieldAcceptanceCaseId;
  fieldType: 'Make.Field.Number' | 'Make.Field.Currency' | 'Make.Field.Percent';
  properties: Readonly<{
    precision?: number;
    decimalPlaces?: number;
    symbol?: string;
    useGrouping?: boolean;
  }>;
  /** 独立固定的两种表示；不表示任意写 API 都接受字符串。 */
  values: Readonly<{ number: number; 'numeric-string': string }>;
  /** 仅属于 baseline profile；非全平台默认。小数样例已满位，不推导固定补零。 */
  expectedText: string;
}>;

export const numericFieldAcceptanceCases: readonly NumericFieldAcceptanceCase[];

/** 按宿主既有排版合同手写全部样例的期望，不从待测 formatter 生成。 */
export type NumericDisplayProfile = Readonly<{
  id: string;
  expectedTexts: Readonly<Record<NumericFieldAcceptanceCaseId, string>>;
}>;

/** 校验完整期望并复制冻结；不解析 locale，也不实现生产 formatter。 */
export function createNumericDisplayProfile(input: NumericDisplayProfile): NumericDisplayProfile;

/** 仅适用于已确认点小数、逗号分组、符号前缀的宿主，须显式选择。 */
export const baselineNumericDisplayProfile: NumericDisplayProfile;

export function assertNumericFieldDisplay(input: Readonly<{
  caseId: NumericFieldAcceptanceCaseId;
  actualText: unknown;
  profile: NumericDisplayProfile;
}>): void;

/** 表示由调用方按该层现有合同显式给出，不从观测值类型推断或转换。 */
export type NumericFieldValueObservation = Readonly<{
  representation: NumericFieldRepresentation;
  value: unknown;
}>;

export type NumericFieldPreservationObservation = Readonly<{
  caseId: NumericFieldAcceptanceCaseId;
  /** 从真实表单状态读取，而非显示字符串。 */
  formValue: NumericFieldValueObservation;
  /** 从实际序列化后的保存请求中提取该字段，不限定业务 payload 结构。 */
  serializedValue: NumericFieldValueObservation;
  /** 同一记录的真实 Service 回读字段，可与表单及写值使用不同的已确认类型。 */
  readBackValue: NumericFieldValueObservation;
}>;

/** 只核对观测，不实现格式化、解析、计算，也不证明宿主实际接线或线上验收。 */
export function assertNumericFieldPreservation(input: NumericFieldPreservationObservation): void;

export type NumericFieldPrecisionCaseId = 'number-decimal' | 'currency-decimal-plain' | 'percent-fraction';

export type NumericFieldPrecisionCase = Readonly<{
  id: NumericFieldPrecisionCaseId;
  fieldType: NumericFieldAcceptanceCase['fieldType'];
  values: NumericFieldAcceptanceCase['values'];
  /** 两种精度均实际输入同一原文。 */
  rawText: string;
  /** 显式 0 位与 2 位上限用于区分配置和默认。 */
  lowerProperties: NumericFieldAcceptanceCase['properties'];
  higherProperties: NumericFieldAcceptanceCase['properties'];
}>;

export const numericFieldPrecisionCases: readonly NumericFieldPrecisionCase[];

/** 按宿主已有展示策略写定两种不同期望。actualTexts 来自两个真实值区。 */
export function assertNumericPrecisionDisplay(input: Readonly<{
  caseId: NumericFieldPrecisionCaseId;
  actualTexts: Readonly<{ lower: unknown; higher: unknown }>;
  expectedTexts: Readonly<{ lower: string; higher: string }>;
}>): void;

export type NumericPrecisionEditAttempt = Readonly<{
  /** 从控件或其原文输入边界观测的完整本次输入。 */
  rawText: unknown;
  /** 真实字段错误文字。确认无错误时显式记录 null。 */
  fieldError: unknown;
  /** 记录本次操作的全部持久化请求。缺字段的请求项保留为 undefined。 */
  writes: readonly (NumericFieldValueObservation | undefined)[];
}>;

/** 仅验收默认拒写策略。已获准舍入的宿主独立验证可见归一、保存与回读。 */
export function assertNumericPrecisionEdit(input: Readonly<{
  caseId: NumericFieldPrecisionCaseId;
  expectedLowerFieldError: string;
  lower: NumericPrecisionEditAttempt;
  higher: NumericPrecisionEditAttempt & Readonly<{
    formValue: NumericFieldValueObservation;
    readBackValue: NumericFieldValueObservation;
  }>;
}>): void;
