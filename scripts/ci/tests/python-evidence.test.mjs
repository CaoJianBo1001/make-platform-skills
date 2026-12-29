import { verifyResults } from '../verify-results.mjs';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('Python entry records only successful test bodies, not skipped methods', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ci-unittest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dep = join(root, 'node_modules', '@example', 'cli');
  mkdirSync(dep, { recursive: true });
  writeFileSync(join(dep, 'package.json'), JSON.stringify({ name: '@example/cli', version: '1.2.3' }));
  const sample = join(root, 'sample.py');
  writeFileSync(
    sample,
    "import unittest\nclass Sample(unittest.TestCase):\n def test_ok(self): pass\n @unittest.skip('later')\n def test_skip(self): pass\nif __name__=='__main__': unittest.main()\n",
  );
  const run = spawnSync('python3', [resolve(import.meta.dirname, '../record-unittest.py'), sample, '-v'], {
    cwd: root,
    env: {
      ...process.env,
      CI_EVIDENCE_DIR: root,
      CI_SUITE: 'schema',
      CI_PACKAGES: '@example/cli',
      PATH: join(root, 'node_modules', '.bin') + ':' + process.env.PATH,
    },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const records = readFileSync(join(root, 'events.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x));
  for (const row of records) assert.deepEqual(row.packages, { '@example/cli': '1.2.3' });
  assert.deepEqual(
    records.map((t) => [t.file, t.test, t.status]),
    [
      ['sample.py', 'test_ok', 'pass'],
      ['sample.py', 'test_skip', 'skip'],
      ['sample.py', undefined, 'pass'],
    ],
  );
});

test('Python records class-qualified outcomes, preserves script bootstrap and accepts a same-class retry', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci python test '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'scripts'));
  const file = 'scripts/test-orders.py';
  const suite = 'schema';
  writeFileSync(join(cwd, 'scripts/helper.py'), 'def amount(): return 4\n');
  const source = `import unittest, sys
from helper import amount
assert sys.argv[0].endswith("test-orders.py")
class Invoice(unittest.TestCase):
    @unittest.skip("unavailable")
    def test_total(self): self.assertEqual(amount(), 4)
class Payments(unittest.TestCase):
    def test_total(self): self.assertEqual(amount(), 4)
if __name__ == "__main__":
    print("running main")
    unittest.main()
`;
  function run(contents) {
    writeFileSync(join(cwd, file), contents);
    const result = spawnSync('python3', [resolve(import.meta.dirname, '../record-unittest.py'), file, '-v'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI_EVIDENCE_DIR: cwd, CI_SUITE: suite },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /running main/);
    return readFileSync(join(cwd, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  }
  const check = (events, name) =>
    verifyResults({ scope: {}, problems: [], tasks: [{ suite, file, tests: [name] }] }, { scope: {}, events })
      .status;
  const events = run(source);
  assert.equal(check(events, 'test_total'), 'incomplete');
  assert.equal(check(events, 'Invoice::test_total'), 'incomplete');
  assert.equal(check(events, 'Payments::test_total'), 'pass');
  assert.equal(
    check(run(source.replace('@unittest.skip("unavailable")', '')), 'Invoice::test_total'),
    'pass',
  );
});

test('Python 同一批次的同类同名用例不能替代被跳过的断言', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-python-duplicate-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = 'duplicate.py';
  writeFileSync(
    join(cwd, file),
    `import unittest
class Receipt(unittest.TestCase):
    def test_total(self):
        if self.skip:
            self.skipTest("no source")
        self.assertEqual(4, 2 + 2)
def load_tests(loader, standard, pattern):
    first, second = Receipt("test_total"), Receipt("test_total")
    first.skip, second.skip = True, False
    return unittest.TestSuite([first, second])
if __name__ == "__main__":
    unittest.main()
`,
  );
  const suite = 'schema';
  const run = spawnSync('python3', [resolve(import.meta.dirname, '../record-unittest.py'), file], {
    cwd,
    env: { ...process.env, CI_EVIDENCE_DIR: cwd, CI_SUITE: suite },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const events = readFileSync(join(cwd, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const named = events.filter((e) => e.test);
  assert.deepEqual(
    named.map((e) => e.status),
    ['skip', 'pass'],
  );
  const plan = { scope: {}, problems: [], tasks: [{ suite, file, tests: ['Receipt::test_total'] }] };
  assert.equal(verifyResults(plan, { scope: {}, events }).status, 'incomplete');
  assert.ok(named[0].invocation);
  assert.equal(named[0].invocation, named[1].invocation);
});

test('Python 子用例与预期失败只按实际父方法记录一次，不能被同名方法补足', (t) => {
  const suite = 'schema',
    file = 'sample.py';
  const plan = { scope: {}, problems: [], tasks: [{ suite, file, tests: ['Orders::test_total'] }] };
  for (const [kind, body, expected] of [
    ['subskip', 'self.skipTest("unavailable")', 'skip'],
    ['xfail', 'self.fail("known failure")', 'skip'],
    ['subpass', 'self.assertEqual(n, n)', 'pass'],
    ['subfail', 'self.assertEqual(n, n+1)', 'fail'],
    ['xpass', 'self.assertEqual(n, n)', 'fail'],
  ]) {
    const cwd = mkdtempSync(join(tmpdir(), 'ci-python-subtest-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(
      join(cwd, file),
      `import unittest
class Orders(unittest.TestCase):
    ${kind.startsWith('x') ? '@unittest.expectedFailure' : ''}
    def test_total(self):
        for n in (1, 2):
            with self.subTest(index=n):
                ${body}
Original = Orders
class Orders(unittest.TestCase):
    def test_total(self): pass
def load_tests(loader, standard, pattern):
    return unittest.TestSuite([Original('test_total'), Orders('test_total')])
if __name__ == '__main__': unittest.main()
`,
    );
    const run = spawnSync('python3', [resolve(import.meta.dirname, '../record-unittest.py'), file], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI_EVIDENCE_DIR: cwd, CI_SUITE: suite },
    });
    assert.equal(run.status, expected === 'fail' ? 1 : 0, run.stderr);
    const events = readFileSync(join(cwd, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const verdict = verifyResults(plan, { scope: {}, events });
    assert.equal(verdict.status, expected === 'fail' ? 'fail' : 'incomplete', kind);
    assert.deepEqual(
      events.filter((e) => e.test).map((r) => [r.parents, r.test, r.status]),
      [
        [['Orders'], 'test_total', expected],
        [['Orders'], 'test_total', 'pass'],
      ],
      kind,
    );
  }
});

test('Python 导入或继承的同名方法按来源登记，不能补足入口文件的必测用例', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-python-origin-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const suite = 'payments';
  const file = 'scripts/test-ledger.py';
  const local = 'Ledger::test_total';
  const imported = 'scripts/shared.py::' + local;
  mkdirSync(join(cwd, 'scripts'));
  writeFileSync(
    join(cwd, 'scripts/shared.py'),
    `import unittest, functools
class Ledger(unittest.TestCase):
    def test_total(self): self.assertTrue(True)
def decorate(method):
    @functools.wraps(method)
    def wrapped(self): return method(self)
    return wrapped
`,
  );
  function run(body) {
    writeFileSync(join(cwd, file), 'import unittest, shared\n' + body + '\n');
    const output = mkdtempSync(join(cwd, 'run-'));
    const result = spawnSync('python3', [resolve(import.meta.dirname, '../record-unittest.py'), file], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI_EVIDENCE_DIR: output, CI_SUITE: suite },
    });
    assert.equal(result.status, 0, result.stderr);
    const events = readFileSync(join(output, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const check = (...tests) =>
      verifyResults({ scope: {}, problems: [], tasks: [{ suite, file, tests }] }, { scope: {}, events });
    return check;
  }
  const alias = 'from shared import Ledger as Backup';
  for (const body of [
    alias + '\nunittest.main()',
    'class Ledger(shared.Ledger): pass',
    'class Ledger(unittest.TestCase): test_total = shared.Ledger.test_total',
  ]) {
    const check = run(body);
    assert.equal(check(local).status, 'incomplete', body);
    assert.equal(check(imported).status, 'pass', body);
  }
  const normal = run(`${alias}
class Ledger(unittest.TestCase):
    @shared.decorate
    def test_total(self): self.assertEqual(1 + 1, 2)
class Report:
    class Ledger(unittest.TestCase):
        def test_total(self): self.assertEqual(2 + 2, 4)
Nested = Report.Ledger
`);
  assert.equal(normal(local, imported, 'Report.Ledger::test_total').status, 'pass');
  const skipped = run(`${alias}
class Ledger(unittest.TestCase):
    @unittest.skip("not available")
    def test_total(self): pass
`);
  assert.equal(skipped(local).status, 'incomplete');
  assert.equal(skipped(imported).status, 'pass');
});
