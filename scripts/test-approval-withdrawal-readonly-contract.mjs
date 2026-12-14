import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getOrdinaryRecordWriteRestriction } from '../skills/make-app-approval/assets/record-write-policy.mjs';

const lifecycleUrl = new URL('../skills/make-app-approval/references/record-lifecycle.md', import.meta.url);
const lifecycle = readFileSync(lifecycleUrl, 'utf8');
const policyUrl = new URL('../skills/make-app-approval/assets/record-write-policy.mjs', import.meta.url);

function assertWithdrawalReadOnlyContract(content) {
  const section = /^## 撤回交互与请求\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(content)?.[1];
  assert.ok(section, '缺少撤回交互与请求章节');
  const route = /\[[^\]]+\]\((status-display\.md#锁与范围)\)/.exec(section)?.[1];
  assert.ok(route, '撤回成功必须交接统一禁编合同');
  const [path, anchor] = route.split('#');
  const target = readFileSync(new URL(path, lifecycleUrl), 'utf8');
  assert.ok(target.includes(`## ${anchor}\n`), '统一禁编合同的安装内章节必须存在');
  assert.match(section, /复用[^。\n]*getOrdinaryRecordWriteRestriction/, '撤回后复用宿主既有共享禁编函数');
  assert.match(section, /CANCELLED[^。\n]*即使[^。\n]*解锁[^。\n]*普通 IAM 允许[^。\n]*只读/, '读回已撤回后不能以解锁和 IAM 允许恢复编辑');
  assert.doesNotMatch(section, /重新读取后按真实锁与普通 IAM 决定编辑资格/, '不能保留遗漏终态禁编的旧指导');
  assert.match(section, /解锁可能异步[^。\n]*不能把[^。\n]*qfei_is_locked[^。\n]*强改 false/, '保留异步解锁与不伪造锁的边界');
  assert.match(section, /最终授权[^。\n]*后端校验/, '后端仍负责最终授权');
  assert.match(section, /删除资格[^。\n]*独立判断/, '普通禁编不能决定删除资格');
  assert.match(section, /不匹配或响应不完整属于结果待核查[^。\n]*不能按成功关闭或直接重发/, '不完整响应仍须核查');
  assert.match(section, /网络失败保留原因[^。\n]*重查流程[^。\n]*不能自动重发/, '网络失败仍须先查后操作');
}

function assertWithdrawalRemainsReadOnly(getRestriction) {
  const packageRestriction = record => record.qfei_is_locked === true
    ? { reason: 'locked', message: '原始锁定提示' }
    : null;
  const beforeUnlock = Object.freeze({ qfei_process_instance_status: 'CANCELLED', qfei_is_locked: true });
  const afterUnlock = Object.freeze({ ...beforeUnlock, qfei_is_locked: false });
  const ordinaryIamAllowsUpdate = true;
  assert.equal(getRestriction(beforeUnlock, packageRestriction)?.reason, 'locked');
  const restriction = getRestriction(afterUnlock, packageRestriction);
  assert.deepEqual(restriction, { reason: 'ended', message: '该数据审批已撤回，不可编辑' });
  assert.equal(ordinaryIamAllowsUpdate && restriction === null, false, '解锁和 IAM 允许不能恢复普通编辑');
}

test('撤回成功指导交接共享禁编合同，并保留锁、授权及未知结果边界', () => {
  assertWithdrawalReadOnlyContract(lifecycle);
});

test('撤回段移除禁编路由或恢复锁与 IAM 旧指导时回归失败', () => {
  const faults = [
    content => content.replace(/\[[^\]]+\]\(status-display\.md#锁与范围\)(?=[^。\n]*getOrdinaryRecordWriteRestriction)/, '普通编辑规则'),
    content => content.replace(/读回 `CANCELLED` 后[^。]+。/, '重新读取后按真实锁与普通 IAM 决定编辑资格。'),
  ];
  for (const fault of faults) {
    const faulty = fault(lifecycle);
    assert.notEqual(faulty, lifecycle, '故障注入必须命中撤回交接');
    assert.throws(() => assertWithdrawalReadOnlyContract(faulty), assert.AssertionError);
  }
});

test('撤回记录从异步锁定变为解锁时，普通 IAM 允许仍保持只读', () => {
  assertWithdrawalRemainsReadOnly(getOrdinaryRecordWriteRestriction);
});

test('丢失 CANCELLED 兼容分支时解锁回归失败，不改动真实适配器', async () => {
  const policy = readFileSync(policyUrl, 'utf8');
  const faulty = policy.replace("case 'CANCELLED':", "case 'REMOVED_CANCELLED':");
  assert.notEqual(faulty, policy, '故障注入必须命中已撤回分支');
  const module = await import(`data:text/javascript;base64,${Buffer.from(faulty).toString('base64')}`);
  assert.throws(() => assertWithdrawalRemainsReadOnly(module.getOrdinaryRecordWriteRestriction), assert.AssertionError);
});
