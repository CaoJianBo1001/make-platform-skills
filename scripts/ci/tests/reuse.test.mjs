import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { validateObservations, COMPARISON_CASE_IDS } from '../compare.mjs';

const id = 'reuse.subscription';
// A different implementation of the public subscribeList example for detector self-tests.
const sample = `function subscribeList(map,key,load,current,publish) {
  let v=map.get(key);
  if(!v){
    const controller=new AbortController();
    v={controller, watchers:new Set()};
    map.set(key,v);
    load(controller.signal).then(value=>({value}),error=>({error})).then(r=>{
      if (map.get(key)===v) map.delete(key);
      for(const fn of v.watchers) fn(r);
    });
  }
  const fn=r=>{if(current()) publish(r)};
  v.watchers.add(fn);
  return ()=>{if (v.watchers.delete(fn)&&!v.watchers.size&&map.get(key)===v) {
    map.delete(key);
    v.controller.abort();
  }};
}`;
function run(t, body, version = '0.2.40', raw = false) {
  const root = mkdtempSync(join(tmpdir(), 'reuse fixture '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'skills/make-app-service/references');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '../SKILL.md'),
    '---\nname: make-app-service\nmetadata:\n  version: ' + version + '\n---\n',
  );
  if (body != null)
    writeFileSync(
      join(dir, 'request-reuse.md'),
      raw ? body : ['<!-- pending-list -->', '~~~js', body, '~~~'].join('\r\n'),
    );
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../probes/reuse.mjs'), root], {
    env: {},
    cwd: root,
    encoding: 'utf8',
    timeout: 4000,
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout)[id];
}

test('共享读取只在版本提供示例时验证，缺失和损坏区分处理', (t) => {
  assert.ok(COMPARISON_CASE_IDS.includes(id));
  const absent = run(t);
  assert.equal(absent.status, 'unsupported');
  assert.equal(run(t, 'other()').status, 'incomplete');
  const good = run(t, sample);
  assert.equal(good.status, 'pass', JSON.stringify(good));
  const pair = [{ id, before: absent, after: good }];
  assert.deepEqual(validateObservations(pair, [], { before: false, after: true }), []);
  assert.ok(validateObservations(pair, [], { before: true, after: true }).length > 0);
  assert.ok(
    validateObservations([{ id, before: good, after: { ...good, actual: {} } }], [], {
      before: true,
      after: true,
    }).length > 0,
  );
});

test('同键共享、版本隔离、过期回调、末位取消、迟到清理均能识别单点错误', (t) => {
  for (const [from, to] of [
    ['!v.watchers.size', 'true'],
    ['v.controller.abort();', ''],
    ['if(current())', ''],
    ['if (map.get(key)===v) map.delete(key);', 'map.delete(key);'],
    ['let v=map.get(key);', 'key="shared";let v=map.get(key);'],
    ['let v=map.get(key);', 'let v;'],
  ]) {
    const result = run(t, sample.replace(from, to));
    assert.equal(result.status, 'fail', from + ' ' + JSON.stringify(result));
  }
});

test('不同键的读取顺序和独立回调顺序不构成回归', (t) => {
  const alternative = sample.replace(
    'load(controller.signal).then',
    `
   const read=()=>load(controller.signal);
   (key.endsWith('@1') ? Promise.resolve().then(read) : read()).then`,
  );
  const observed = run(t, alternative);
  assert.equal(observed.status, 'pass', JSON.stringify(observed));
});

test('a pre-example Service guide can exist without an executable subscription', (t) => {
  assert.equal(run(t, '# Reuse', '0.2.40', true).status, 'unsupported');
  assert.equal(run(t, '# Reuse', '0.2.41', true).status, 'incomplete');
  assert.equal(run(t, undefined, '0.2.41').status, 'incomplete');
  assert.equal(run(t, undefined, 'not-a-version').status, 'incomplete');
  assert.equal(run(t, 'function subscribeList() {}', '0.2.40', true).status, 'incomplete');
  assert.equal(run(t, sample, '0.2.38').status, 'pass');
});

test('成功和失败必须分别送达每名仍有效的同键订阅者', (t) => {
  const notify = 'for(const fn of v.watchers) fn(r);';
  const first = 'v.watchers.values().next().value?.(r);';
  for (const condition of ['r.value', 'r.error']) {
    const dropped = sample.replace(
      notify,
      'if (' + condition + ') { ' + first + ' } else { ' + notify + ' }',
    );
    const result = run(t, dropped, '0.2.41');
    assert.equal(result.status, 'fail', condition + ' ' + JSON.stringify(result));
  }
  const reversed = sample.replace(notify, 'for(const fn of [...v.watchers].reverse()) fn(r);');
  assert.equal(run(t, reversed).status, 'pass');
});

test('结算后清理控制器不构成在途取消，仍有同伴时提前取消必须失败', (t) => {
  const notify = 'for(const fn of v.watchers) fn(r);';
  const cleaned = sample.replace(notify, notify + ' controller.abort();');
  const result = run(t, cleaned, '0.2.42');
  assert.equal(result.status, 'pass', JSON.stringify(result));
  assert.deepEqual(result.actual.cancelled, [false, false]);
  assert.equal(result.actual.lastCancelled, true);
  const early = sample.replace(
    'return ()=>{if (v.watchers.delete',
    'return ()=>{v.controller.abort();if (v.watchers.delete',
  );
  assert.equal(run(t, early).status, 'fail');
});
