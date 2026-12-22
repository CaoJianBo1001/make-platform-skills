import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL('../skills/makecli/' + path, import.meta.url), 'utf8');
const skill = read('SKILL.md');
const path = 'references/event-subscriptions.md';

test('事件意图有独立入口，禁止从连接推导跨应用授权', () => {
  assert.match(skill.split('\n').find(line => line.startsWith('description:')), /事件与回调/);
  assert.ok(skill.includes(path));
  assert.match(skill, /跨应用.*授权/);
});

// Static guidance checks. Replay prompts and tool-call criteria: fixtures/makecli-event-tasks.md.
const guide = read(path);
const cases = [
  ['订阅操作限于来源应用', /来源应用.*event subscription create.*event subscription update/, /app secret.*app variable.*apply.*app deploy/],
  ['开加密保留现有凭据', /--rotate-encrypt-key.*--from-stdin.*保留原 Token/],
  ['查询不触发配置', /只读.*不.*写/],
  ['首次配置', /首次.*操作手册/, /KSgmwW8uoiAzcIkGz8bcvCMlnrz/],
  ['已有组只增加对象', /完整替换.*保留/, /--expected-version/, /--confirm-removed/],
  ['看到同租户旧地址', /同租户.*克隆.*部署/],
  ['没有接收端', /未就绪.*停/],
  ['配置加密', /Verification Token.*必填/, /Encrypt Key.*可选/, /地址验证.*正式通知.*验签.*解密/, /app secret/],
  ['已开启加密', /已开启.*不.*轮换/],
  ['凭据交付', /保存位置.*备份/, /--from-stdin/],
  ['验证失败', /验证失败.*不.*关闭加密/],
  ['请求超时', /超时.*原.*--client-request-id.*版本/],
  ['仅验证地址', /地址验证.*不代表.*送达/],
  ['人工重试', /人工重试.*通知 ID.*重复/],
];
for (const [name, ...checks] of cases) {
  test(name, () => {
    for (const check of checks) assert.match(guide, check);
  });
}
