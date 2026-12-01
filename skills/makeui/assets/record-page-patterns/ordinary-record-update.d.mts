type JsonValue = null | string | number | boolean | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export function buildOrdinaryRecordUpdate({
  changedValues,
  visibleKeys,
  editableKeys,
  encodeFieldValue,
}: {
  changedValues: ReadonlyMap<string, unknown>;
  visibleKeys: ReadonlySet<string>;
  editableKeys: ReadonlySet<string>;
  /** 返回可直接传输的 JSON 值，数字包括嵌套数字都必须有限。 */
  encodeFieldValue: (key: string, value: unknown) => JsonValue;
}): { data: Record<string, JsonValue> } | undefined;
