function expectEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`[跨端编辑] ${message}`);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameJson(actual, expected) {
  if (actual === expected) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length
      && expected.every((value, index) => sameJson(actual[index], value));
  }
  if (!isObject(actual) || !isObject(expected)) return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length
    && keys.every((key) => Object.hasOwn(actual, key) && sameJson(actual[key], expected[key]));
}

/**
 * 给宿主测试调用。先完成加载、查询及编辑输入；read 读取真实 View 和同一份请求计数。
 * resize 等待 View 切换及宿主请求观察结束，save 返回真实普通写入与重新读取的证据。
 */
export async function assertResponsiveRecordEdit({ resize, read, save, expected }) {
  if (typeof expected?.recordId !== 'string' || !expected.recordId.trim()
    || typeof expected.query !== 'string' || typeof expected.draft !== 'string') {
    throw new Error('[跨端编辑] 需要测试用例独立提供记录 ID、已应用查询和未保存输入');
  }
  if (!isObject(expected.payload) || !Object.keys(expected.payload).length
    || !isObject(expected.persisted) || !Object.keys(expected.persisted).length) {
    throw new Error('[跨端编辑] 需要测试用例独立提供预期请求载荷与回读字段');
  }
  const { reads, writes } = read();
  if (![reads, writes].every((count) => Number.isSafeInteger(count) && count >= 0)) {
    throw new Error('[跨端编辑] 需要实际读取和写入计数');
  }
  function check(width, mode) {
    const snapshot = read();
    expectEqual(snapshot.width, width, `实际容器宽度应为 ${width}px`);
    expectEqual(snapshot.mode, mode, `实际 View 应为 ${mode}`);
    expectEqual(snapshot.recordId, expected.recordId, '应保留同一条记录');
    expectEqual(snapshot.query, expected.query, '应保留已应用查询');
    expectEqual(snapshot.draft, expected.draft, '应保留未保存输入');
    expectEqual(snapshot.reads, reads, '宽度切换不应重复业务读取');
    expectEqual(snapshot.writes, writes, '宽度切换不应触发写入');
  }
  check(767, 'mobile');
  await resize(768);
  check(768, 'tablet');
  await resize(767);
  check(767, 'mobile');
  const evidence = await save();
  expectEqual(read().writes, writes + 1, '普通保存应触发一次写入');
  if (!evidence) throw new Error('[跨端编辑] 需要实际普通保存证据');
  expectEqual(evidence.recordId, expected.recordId, '保存目标应为正在编辑的记录');
  expectEqual(sameJson(evidence.payload, expected.payload), true, '实际请求载荷应与预期修改一致');
  expectEqual(evidence.succeeded, true, '普通保存应得到实际业务成功结果');
  const { readback } = evidence;
  expectEqual(readback?.recordId, expected.recordId, '回读记录应为已保存的同一条记录');
  if (!isObject(readback?.fields)) throw new Error('[跨端编辑] 需要实际回读字段');
  for (const [key, value] of Object.entries(expected.persisted)) {
    expectEqual(Object.hasOwn(readback.fields, key) && sameJson(readback.fields[key], value),
      true, `回读字段 ${key} 应与预期记录值一致`);
  }
}
