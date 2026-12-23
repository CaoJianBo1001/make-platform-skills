import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL('../skills/makecli/' + path, import.meta.url), 'utf8');
const skill = read('SKILL.md');
const path = 'references/automation.md';

test('自动化可独立触发，入口指向操作规范', () => {
  assert.match(skill.split('\n').find(line => line.startsWith('description:')), /自动化/);
  assert.ok(skill.includes(path));
});

// These checks cover the contract text. Replay tasks are in fixtures/makecli-automation-tasks.md.
for (const [name, ...checks] of [
  ['首次接入', /只问.*缺/, /Beta.*真实/],
  ['接收方与凭据', /不主动提议.*部署/, /不.*克隆/, /Secret.*引用/, /_context\.secrets\./, /明文/, /不用.*app secret/],
  ['启用需用户授权', /默认停用/, /--confirm.*授权/],
  ['全量修改', /get.*完整/, /保留.*步骤/, /validate --action update/],
  ['只查失败原因', /run list.*run get/, /只查.*不.*重试/],
  ['区分两种恢复', /run retry.*失败步骤.*当前.*密钥/, /run replay.*成功.*动作/],
  ['结果未知', /--confirm-uncertain-outcome/, /504.*停止.*再次确认.*复用.*--request-id/],
]) {
  test(name, () => {
    const guide = read(path);
    for (const check of checks) assert.match(guide, check);
  });
}
