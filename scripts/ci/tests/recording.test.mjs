import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyResults } from '../verify-results.mjs';

const file = 'scripts/test-trigger.mjs';
const suite = 'filtered';
const plan = { scope: {}, problems: [], tasks: [{ file, suite, tests: ['real case'] }] };
function sample(t, code, pattern = 'real', flags = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'ci recording '));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, 'scripts'));
  writeFileSync(join(cwd, file), code);
  const reporter = fileURLToPath(new URL('../case-reporter.mjs', import.meta.url));
  const env = {
    ...process.env,
    CI_SUITE: suite,
    CI_EVIDENCE_DIR: cwd,
    NODE_OPTIONS: '--import=' + new URL('../record-entry.mjs', import.meta.url).href,
  };
  delete env.NODE_TEST_CONTEXT;
  const args = pattern ? ['--test', '--test-reporter=' + reporter, '--test-name-pattern=' + pattern] : [];
  const r = spawnSync(process.execPath, [...args, file, ...flags], { cwd, env, encoding: 'utf8' });
  assert(!r.error);
  const path = join(cwd, 'events.jsonl');
  const events = existsSync(path)
    ? readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];
  return { events, r, status: verifyResults(plan, { scope: {}, events }).status };
}

test('a real Node test reporter distinguishes empty, filtered, skipped, failed and successful cases', (t) => {
  const ok = "import test from 'node:test'; test('real case',()=>{});";
  const success = sample(t, ok);
  assert.equal(success.r.status, 0, success.r.stderr);
  assert.equal(success.status, 'pass');
  for (const value of [
    sample(t, ''),
    sample(t, ok, 'other'),
    sample(t, ok.replace(' test(', ' test.skip(')),
  ]) {
    assert.equal(value.r.status, 0);
    assert.equal(value.status, 'incomplete');
  }
  const failed = sample(t, ok.replace('=>{}', "=>{ throw Error('assertion') }"));
  assert.notEqual(failed.r.status, 0);
  assert.equal(failed.status, 'fail');
  assert.match(failed.r.stdout, /assertion/);
});

test('normal script exit is recorded once and nested children do not count as original calls', (t) => {
  const script =
    "import { spawnSync } from 'node:child_process'; if (!process.argv[2]) spawnSync(process.execPath,[process.argv[1], 'nested']);";
  const { r, events } = sample(t, script, null);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(events, [{ suite, file, status: 'pass' }]);
});

test('Node suite ancestry identifies required tests and cannot be replaced by a different suite', (t) => {
  const code = `
    import { describe, it } from 'node:test';
    describe('billing', () => {
      describe('Invoice', () => it.skip('real case', () => {}));
      describe('Payments', () => it('real case', () => {}));
    });
    describe('real case', () => {});
  `;
  const { events, r, status } = sample(t, code);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(status, 'incomplete');
  const check = (name, results) =>
    verifyResults({ ...plan, tasks: [{ suite, file, tests: [name] }] }, { scope: {}, events: results })
      .status;
  assert.equal(check('billing::Invoice::real case', events), 'incomplete');
  assert.equal(check('billing::Payments::real case', events), 'pass');
  const retry = sample(t, code.replace('it.skip', 'it')).events;
  assert.equal(check('billing::Invoice::real case', [...events, ...retry]), 'pass');
  assert.equal(
    sample(t, "import { describe } from 'node:test'; describe('real case', () => {});").status,
    'incomplete',
  );
  assert.equal(
    sample(t, "import { describe, it } from 'node:test'; describe('only', () => it('real case', () => {}));")
      .status,
    'incomplete',
  );
});

test('explicitly registered JavaScript entry points record their actual exit', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci JS entry '));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, 'scripts'));
  const env = {
    ...process.env,
    CI_SUITE: suite,
    CI_EVIDENCE_DIR: cwd,
    NODE_OPTIONS: '--import=' + new URL('../record-entry.mjs', import.meta.url).href,
  };
  delete env.NODE_TEST_CONTEXT;
  for (const path of ['scripts/test-one.js', 'scripts/two.test.cjs']) {
    writeFileSync(join(cwd, path), 'process.exitCode=0;');
    const r = spawnSync(process.execPath, [path], { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  const events = readFileSync(join(cwd, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    events.map(({ file }) => file),
    ['scripts/test-one.js', 'scripts/two.test.cjs'],
  );
});

test('a skipped suite emits no child events and another group cannot fill a top-level slot', (t) => {
  const { events, status } = sample(
    t,
    `
    import {describe, it} from 'node:test';
    describe.skip('Invoice', () => it('real case', () => {}));
    describe('Payments', () => it('real case', () => {}));
  `,
  );
  assert.equal(status, 'incomplete');
  const check = (test) =>
    verifyResults({ ...plan, tasks: [{ suite, file, tests: [test] }] }, { scope: {}, events }).status;
  assert.equal(check('Invoice::real case'), 'incomplete');
  assert.equal(check('Payments::real case'), 'pass');
  assert.equal(
    sample(
      t,
      "import {describe, it} from 'node:test';it('real case',()=>{});describe('Payments',()=>it('real case',()=>{}));",
    ).status,
    'pass',
  );
});

test('empty skip and TODO reasons cannot count as completed named checks', (t) => {
  for (const declaration of [
    "test('real case', t => t.skip(''))",
    "test('real case', t => t.todo(''))",
    "test('real case', {skip: ''}, () => {})",
    "test('real case', {todo: ''}, () => {})",
  ]) {
    const { events, r, status } = sample(t, "import test from 'node:test'; " + declaration);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(events.find((e) => e.test === 'real case')?.status, 'skip', declaration);
    assert.equal(status, 'incomplete', declaration);
  }
  const enabled = sample(t, "import test from 'node:test'; test('real case',{skip:false,todo:false},()=>{})");
  assert.equal(enabled.status, 'pass');
});

test('同次执行的必跑用例须有唯一全名，另一进程可以真实补跑', (t) => {
  const prefix = "import test from 'node:test'; ";
  const run = "test('real case', () => {});";
  const skip = "test.skip('real case', () => {});";
  const todo = "test('real case', t => t.todo(''));";
  for (const code of [skip + run, run + skip, todo + run, run + run]) {
    const { events, r, status } = sample(t, prefix + code);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(status, 'incomplete', code);
    const named = events.filter((e) => e.test === 'real case');
    assert.equal(named.length, 2);
    assert.ok(named[0].invocation);
    assert.equal(named[0].invocation, named[1].invocation);
  }
  const skipped = sample(t, prefix + skip).events;
  const retried = sample(t, prefix + run).events;
  assert.notEqual(skipped.find((e) => e.test).invocation, retried.find((e) => e.test).invocation);
  assert.equal(verifyResults(plan, { scope: {}, events: [...skipped, ...retried] }).status, 'pass');
  const other = "test('real optional', () => {});";
  assert.equal(sample(t, prefix + other + other + run).status, 'pass');
});

test('跳过父套件时同次运行的同名分组不能代替它，独立补跑和相邻组不受影响', (t) => {
  const prefix = "import {describe,it} from 'node:test';";
  const skip = "describe.skip('orders',()=>it('total',()=>{}));";
  const run = "describe('orders',()=>it('total',()=>{}));";
  const record = (code) => sample(t, prefix + code, '.*').events;
  const check = (events) =>
    verifyResults({ ...plan, tasks: [{ suite, file, tests: ['orders::total'] }] }, { scope: {}, events })
      .status;
  assert.equal(check(record(skip + run)), 'incomplete');
  assert.equal(check(record(run + skip)), 'incomplete');
  assert.equal(check(record(skip.replace('orders', 'users') + run)), 'pass');
  assert.equal(check(record(run.replace('total', 'other') + run)), 'pass');
  assert.equal(check([...record(skip), ...record(run)]), 'pass');
});

if (process.env.CI_PLATFORM_MODULES) {
  test('JSX 和 TSX 入口经加载器执行后按真实文件记录成功与失败', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'ci JSX entries '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const loader = join(cwd, 'loader.mjs');
    writeFileSync(
      loader,
      String.raw`
      import { registerHooks } from 'node:module';
      import { readFileSync } from 'node:fs';
      const { transformSync } = await import(process.env.CI_PLATFORM_MODULES + '/esbuild/lib/main.js');
      registerHooks({
        load(url, context, next) {
          const loader = url.match(/\.(jsx|tsx)$/)?.[1];
          if (!loader) return next(url, context);
          const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader, jsxFactory: 'h' });
          return { format: 'module', shortCircuit: true, source: code };
        },
      });
    `,
    );
    const env = {
      ...process.env,
      CI_SUITE: suite,
      CI_EVIDENCE_DIR: cwd,
      NODE_OPTIONS: '--import=' + new URL('../record-entry.mjs', import.meta.url).href,
    };
    delete env.NODE_TEST_CONTEXT;
    for (const file of ['scripts/card.test.tsx', 'skills/grid/cell.spec.jsx']) {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      const task = { ...plan, tasks: [{ file, suite }] };
      const code = `
        import assert from 'node:assert/strict';
        const h = (tag) => tag;
        assert.equal(<section />, process.argv[2]);
      `;
      writeFileSync(join(cwd, file), code);
      for (const expected of ['section', 'span']) {
        const passed = expected === 'section';
        const r = spawnSync(process.execPath, ['--import', loader, file, expected], {
          cwd,
          env,
          encoding: 'utf8',
        });
        assert.equal(r.status, passed ? 0 : 1, r.stderr);
        if (!passed) assert.match(r.stderr, /ERR_ASSERTION/);
        const log = join(cwd, 'events.jsonl');
        const events = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
        const status = passed ? 'pass' : 'fail';
        assert.deepEqual(events, [{ file, suite, status }]);
        assert.equal(verifyResults(task, { scope: {}, events }).status, status);
        rmSync(log);
      }
    }
  });
}
