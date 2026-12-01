function assertFiniteNumbers(value, field) {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError(`普通编辑字段 ${field} 的数字必须有限`);
  }
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) assertFiniteNumbers(child, field);
  }
}

/** 接在宿主普通编辑保存路径。仅适用于已确认会保留缺失字段的局部更新合同。 */
export function buildOrdinaryRecordUpdate({ changedValues, visibleKeys, editableKeys, encodeFieldValue }) {
  const entries = [];
  for (const [key, value] of changedValues) {
    if (!visibleKeys.has(key) || !editableKeys.has(key)) continue;
    const encoded = encodeFieldValue(key, value);
    if (encoded === undefined) throw new TypeError(`普通编辑字段 ${key} 缺少有效提交值`);
    assertFiniteNumbers(encoded, key);
    entries.push([key, encoded]);
  }
  return entries.length === 0 ? undefined : { data: Object.fromEntries(entries) };
}
