import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  evaluateReleaseCommands,
  releaseCommandCases,
  releaseCommands,
  releaseSpecs,
  workspaceTests,
  testOutcome,
} from '../probes/release-command.mjs';

const sample = (command, fence = '```json') =>
  [fence, JSON.stringify({ scripts: { 'check:example': command } }), fence.slice(0, 3)].join('\r\n');

function docs(t, body) {
  const root = mkdtempSync(join(tmpdir(), 'release docs '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'skills', 'different-unit', 'references');
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'other.md'), body);
  const work = join(root, 'work');
  mkdirSync(work);
  return { root, work };
}

test('提取结构化脚本，识别不同包名、参数顺序与换行，忽略注释及非测试步骤', () => {
  const one = sample('corepack pnpm --filter "@example/backend" test -- test/order.test.mjs', '~~~JSON');
  const two = sample('pnpm --fail-if-no-match --filter=worker run test');
  const body = [one, two, '<!--', one, '-->', sample('pnpm --filter worker build')].join('\n');
  assert.deepEqual(workspaceTests(body), [
    { name: '@example/backend', strict: false, selector: 'test/order.test.mjs' },
    { name: 'worker', strict: true },
  ]);
});

test('无示例和未能验证的命令分别报告，不执行文档附带的命令和用户参数', async (t) => {
  for (const [body, expected] of [
    ['pnpm --filter <package> test', 'unsupported'],
    [sample('pnpm --filter @demo/api test -- example'), 'incomplete'],
    [sample('pnpm --filter worker test -- ../../outside'), 'incomplete'],
    [sample('pnpm --filter worker test -- --import=other'), 'incomplete'],
    [sample('pnpm --filter worker test && touch marker'), 'incomplete'],
    [sample('pnpm --filter worker test').replace('}}', '}'), 'incomplete'],
  ]) {
    const { root, work } = docs(t, body);
    const [row] = await releaseCommands(root, work, {});
    assert.equal(row.id, 'release.filtered-test');
    assert.deepEqual(releaseCommandCases, [{ id: row.id, expected: row.expected }]);
    assert.equal(row.status, expected);
    assert.equal(existsSync(join(work, 'marker')), false);
  }
});

test('拒绝未知路径、脚本拼接、动态过滤、额外命令参数和重定向', () => {
  for (const suffix of ['../../x', '-x', 'a;echo', '$(id)', 'x && echo ok', 'a > file', 'a|true', 'a\nb']) {
    assert.deepEqual(workspaceTests(sample('pnpm --filter pkg test -- ' + suffix)), [null], suffix);
  }
  for (const filter of ['*', '${pkg}', './pkg', '../foo', '@demo/..', '-r']) {
    assert.deepEqual(workspaceTests(sample('pnpm --filter ' + filter + ' test')), [null]);
  }
});

test('只有指定真实测试成功并完整结束才视作执行，退出码、标记、跳过和无关用例不够', () => {
  const success = { type: 'test:pass', data: { name: 'target', details: { type: 'test' } } };
  const summary = {
    type: 'test:summary',
    data: { success: true, counts: { passed: 1, failed: 0, cancelled: 0 } },
  };
  assert.equal(testOutcome(0, [success, summary], 'target'), 'executed');
  assert.equal(testOutcome(0, [success, summary], 'another'), 'wrong-test');
  for (const events of [
    ['TEST RAN'],
    [success],
    [success, { ...summary, data: { ...summary.data, file: 'nested' } }],
    [{ ...success, data: { ...success.data, skip: true } }, summary],
    [{ ...success, data: { ...success.data, todo: true } }, summary],
    [{ ...summary, data: { success: true, counts: { passed: 0, failed: 0, cancelled: 0 } } }],
  ])
    assert.notEqual(testOutcome(0, events, 'target'), 'executed');
  assert.notEqual(testOutcome(1, [success, summary], 'target'), 'executed');
});

if (process.env.CI_PLATFORM_MODULES) {
  test('固定 pnpm 实跑有匹配和无匹配的工作区，严格参数能消除漏跑', async (t) => {
    const modules = process.env.CI_PLATFORM_MODULES;
    for (const [strict, ending] of [
      [false, ' -- local-case'],
      [true, ' -- test/order.test.mjs'],
      [true, ''],
    ]) {
      const option = strict ? ' --fail-if-no-match' : '';
      const { root, work } = docs(
        t,
        sample('corepack pnpm --filter @demo/worker' + option + ' test' + ending),
      );
      const [row] = await releaseCommands(root, work, { modules });
      assert.equal(row.status, strict ? 'pass' : 'fail', JSON.stringify(row));
      assert.deepEqual(row.actual.commands[0].spec, releaseSpecs(root)[0]);
      assert.equal(row.actual.commands[0].matched, 'executed');
      assert.equal(row.actual.commands[0].unmatched, strict ? 1 : 0);
    }
  });
}

test('独立工作目录只允许固定 node --test 和受约束的文件路径', () => {
  const run = (sub, exe = 'node', path = 'tests/validation.test.mjs') =>
    workspaceTests(sample('pnpm --dir ' + sub + ' exec ' + exe + ' --test ' + path));
  assert.deepEqual(run('services/orders'), [
    { dir: 'services/orders', selector: 'tests/validation.test.mjs' },
  ]);
  for (const args of [
    ['../app'],
    ['/opt/app'],
    ['app', 'other'],
    ['app', 'node', '../x.mjs'],
    ['app', 'node', 'x.mjs;echo'],
  ]) {
    assert.deepEqual(run(...args), [null]);
  }
});

if (process.env.CI_PLATFORM_MODULES) {
  test('实际 pnpm 直接文件调用覆盖匹配、缺文件、缺目录、错误用例与空文件', async (t) => {
    const { root, work } = docs(
      t,
      sample('corepack pnpm --dir apps/api exec node --test cases/positive.test.mjs'),
    );
    const [row] = await releaseCommands(root, work, { modules: process.env.CI_PLATFORM_MODULES });
    assert.equal(row.status, 'pass', JSON.stringify(row));
    const [entry] = row.actual.commands;
    assert.deepEqual(entry.spec, releaseSpecs(root)[0]);
    assert.equal(entry.matched, 'executed');
    assert.ok(entry.missing > 0);
    assert.ok(entry.misplaced > 0);
    assert.equal(entry.wrongCase, 'wrong-test');
    assert.notEqual(entry.empty, 'executed');
  });
}

test('汇总端按原始观测重判，缺正对照、缺失路径结果和伪造状态不得通过', () => {
  const evaluate = (actual) => evaluateReleaseCommands(actual)[0].status;
  const direct = {
    matched: 'executed',
    wrongCase: 'wrong-test',
    empty: 'wrong-test',
    missing: 1,
    misplaced: 1,
  };
  assert.equal(evaluate({ commands: [direct] }), 'pass');
  assert.equal(evaluate({ commands: [{ ...direct, missing: 0 }] }), 'fail');
  assert.equal(evaluate({ commands: [{ matched: 'executed', unmatched: 0 }] }), 'fail');
  assert.equal(evaluate({ reason: 'no_workspace_test_example' }), 'unsupported');
  for (const actual of [
    null,
    undefined,
    [],
    { commands: [] },
    { commands: [null] },
    { commands: [{ matched: 'executed' }] },
    { commands: [{ ...direct, missing: null }] },
    { commands: [{ ...direct, misplaced: -1 }] },
    { commands: [{ ...direct, unmatched: 1 }] },
    { commands: [{ matched: 'executed', unmatched: '1' }] },
    { commands: [{ matched: 'failed', unmatched: 1 }] },
    { commands: [direct], reason: 'no_workspace_test_example' },
  ])
    assert.equal(evaluate(actual), 'incomplete', JSON.stringify(actual));
});

test('本目录前缀不改变直接执行的语义，越出目录仍拒绝', () => {
  const read = (dir, file) => workspaceTests(sample('pnpm --dir ' + dir + ' exec node --test ' + file));
  assert.deepEqual(read('./src/api', './tests/work.test.mjs'), read('src/api', 'tests/work.test.mjs'));
  assert.deepEqual(read('./../outer', 'file.mjs'), [null]);
});

test('不完整事件和不可信统计不能证明目标执行', () => {
  const target = { type: 'test:pass', data: { name: 'ok', details: { type: 'test' } } };
  const finish = {
    type: 'test:summary',
    data: { success: true, counts: { passed: -1, failed: 0, cancelled: 0 } },
  };
  for (const stream of [undefined, [null], [{ type: 'test:summary' }], [target, finish]]) {
    assert.equal(testOutcome(0, stream, 'ok'), 'unverified');
  }
});

test('短筛选参数整体加引号与无引号等价，测试入口和选择器仍按字面量校验', () => {
  for (const flag of ['-F', '"-F"', "'-F'", '"--filter"', "'--filter'"]) {
    const prefix = 'corepack pnpm ' + flag + ' "@scope/catalog" ';
    assert.deepEqual(workspaceTests(sample(prefix + 'test')), [{ name: '@scope/catalog', strict: false }]);
    assert.deepEqual(workspaceTests(sample(prefix + '"--fail-if-no-match" run test -- "spec/unit.mjs"')), [
      { name: '@scope/catalog', strict: true, selector: 'spec/unit.mjs' },
    ]);
    assert.deepEqual(workspaceTests(sample('pnpm ' + flag + ' "$PACKAGE" test')), [null]);
    assert.deepEqual(workspaceTests(sample(prefix + 'test -- "../outside"')), [null]);
    assert.deepEqual(workspaceTests(sample(prefix + 'test').replace('}}', '}')), [null]);
  }
});

test('命令定位区分并行选项、脚本参数和真正无法验证的测试', () => {
  for (const command of [
    'pnpm --filter @acme/test --parallel run build',
    'pnpm --parallel -F @acme/test build',
    'pnpm -F @acme/test run --parallel build',
    'pnpm --filter @acme/test run build -- --test',
    'pnpm --filter worker run lint --test',
    'corepack pnpm "-F" worker package -- --test',
  ])
    assert.deepEqual(workspaceTests(sample(command)), [], command);
  for (const command of [
    'pnpm --filter worker --parallel run test',
    'pnpm -F worker run --parallel test',
    'pnpm -F worker exec node --test',
    'pnpm -F worker node --test',
    'pnpm -F worker run "$ENTRY" --test',
    'pnpm -F worker run build && pnpm -F worker test',
    'pnpm -F worker run build\npnpm -F worker test',
    "pnpm '-F' worker test -- $(command)",
  ])
    assert.deepEqual(workspaceTests(sample(command)), [null], command);
});

test('工作区筛选、目录和构建参数中的 test 不能把构建脚本变成测试示例', () => {
  const commands = [
    'pnpm --filter @foo/test-ui build',
    'pnpm --filter @foo/test build',
    'pnpm --filter=test run build',
    'pnpm -F "@test/frontend" build',
    'pnpm --dir test exec node build.mjs',
    'pnpm --dir backend exec node test-env-build.mjs',
    'pnpm --filter worker build --mode test',
  ];
  for (const command of commands) {
    const script = JSON.stringify({ scripts: { build: command } });
    assert.deepEqual(workspaceTests(['```json', script, '```'].join('\n')), [], command);
  }
  assert.deepEqual(workspaceTests(sample('pnpm -F worker run --silent test')), [null]);
  assert.deepEqual(workspaceTests(sample('pnpm -F @foo/test run test')), [
    { name: '@foo/test', strict: false },
  ]);
});

test('按相同的规范化命令去重排序，无示例与无法解析的示例分别保留', (t) => {
  const { root } = docs(t, sample('pnpm --filter test build'));
  assert.deepEqual(releaseSpecs(root), []);
  const direct = sample('pnpm --dir unit exec node --test test/check.mjs');
  const one = sample('pnpm --filter x test');
  const same = sample('corepack pnpm -F x run test');
  const unknown = sample('pnpm -F worker test -- ../x');
  writeFileSync(join(root, 'skills', 'one.md'), [one, direct, unknown].join('\n'));
  writeFileSync(join(root, 'skills', 'two.md'), [same, unknown, direct].join('\n'));
  assert.deepEqual(releaseSpecs(root), [
    null,
    { dir: 'unit', selector: 'test/check.mjs' },
    { name: 'x', strict: false },
  ]);
});

if (process.env.CI_PLATFORM_MODULES) {
  test('观察结果与去重排序后的工作区命令逐一对应', async (t) => {
    const strict = sample('pnpm --filter z --fail-if-no-match test');
    const loose = sample("pnpm '-F' a test");
    const build = sample('pnpm --filter @acme/test --parallel run build -- --test');
    const { root, work } = docs(t, [strict, loose, strict, build].join('\n'));
    const [row] = await releaseCommands(root, work, { modules: process.env.CI_PLATFORM_MODULES });
    assert.deepEqual(row.actual.commands, [
      { spec: { name: 'a', strict: false }, matched: 'executed', unmatched: 0 },
      { spec: { name: 'z', strict: true }, matched: 'executed', unmatched: 1 },
    ]);
  });
}

test('从 Markdown 容器提取 JSON 围栏，保留列表缩进、引用和语言元数据', () => {
  const body = sample('pnpm --filter orders test', '```json title="package.json"');
  const lines = body.split('\r\n');
  const indent = (prefix) => lines.map((line) => prefix + line).join('\n');
  const expected = [{ name: 'orders', strict: false }];
  for (const doc of [
    body,
    '- 工作区\n\n' + indent('    '),
    '1. 工作区\n\n' + indent('\t'),
    '- 应用\n  1. 校验\n\n' + indent('      '),
    indent('> '),
    '> - 应用\n>\n' + indent('>     '),
    '- ' + lines[0] + '\n  ' + lines[1] + '\n  ' + lines[2],
    '- 应用\n\n' +
      indent('    ') +
      '\n\n    ' +
      body.replaceAll('\r\n', '\n    ').replace('orders', 'billing'),
  ])
    assert.deepEqual(
      workspaceTests(doc),
      doc.includes('billing') ? [...expected, { name: 'billing', strict: false }] : expected,
      doc,
    );
  const plain = body.replace(' title="package.json"', '');
  for (const doc of [
    plain.replace(/^/gm, '    '),
    '- 说明\n\n' + plain.replace(/^/gm, '      '),
    '````markdown\n' + plain + '\n````',
    '<!--\n' + plain + '\n-->',
    plain.replace('```json', '```text'),
  ])
    assert.deepEqual(workspaceTests(doc), [], doc);
});

test('带引号的过滤器字面量与独立参数一致，异常或动态参数拒绝', () => {
  for (const filter of [
    '--filter="@example/api"',
    "--filter='@example/api'",
    '--filter @example/api',
    '--filter "@example/api"',
    '-F "@example/api"',
  ]) {
    assert.deepEqual(workspaceTests(sample('pnpm ' + filter + ' --fail-if-no-match test')), [
      { name: '@example/api', strict: true },
    ]);
  }
  for (const filter of [
    '--filter="$NAME"',
    '--filter="pkg',
    '--filter="pkg"extra',
    '--filter=\\pkg',
    '--filter="pkg;echo"',
  ]) {
    assert.deepEqual(workspaceTests(sample('pnpm ' + filter + ' test')), [null], filter);
  }
});

test('目标用例跳过理由即使为空也不能用其他通过的用例抵消', () => {
  const pass = { type: 'test:pass', data: { name: 'target', details: { type: 'test' } } };
  const end = {
    type: 'test:summary',
    data: { success: true, counts: { passed: 1, failed: 0, cancelled: 0 } },
  };
  for (const flag of ['skip', 'todo']) {
    const outcome = (value) =>
      testOutcome(0, [{ ...pass, data: { ...pass.data, [flag]: value } }, end], 'target');
    assert.equal(outcome(''), 'wrong-test');
    assert.equal(outcome(false), 'executed');
  }
});

test('空列表项、引用结束和省略列表缩进的续段不混淆普通缩进代码', () => {
  const body = sample('pnpm --filter orders test').split('\r\n');
  const after = (head, prefix) => head + '\n' + body.map((line) => prefix + line).join('\n');
  for (const doc of [
    after('说明\n  2) 内容', '     '),
    after('-\n', '    '),
    after('> - 内容\n', '>     '),
    after('说明\n-', '    '),
  ])
    assert.deepEqual(workspaceTests(doc), [], doc);
  for (const doc of [
    after('  3.  ', '     '),
    after('- 说明\n续段', '    '),
    after('- 说明\n续段\n', '    '),
    after('> - 内容\n>', '>     '),
  ])
    assert.deepEqual(workspaceTests(doc), [{ name: 'orders', strict: false }], doc);
});

test('分隔线优先于同形列表标记，不把其后的缩进代码当作 JSON 围栏', () => {
  const body = sample('pnpm --filter reports test');
  const expected = [{ name: 'reports', strict: false }];
  for (const [prefix, indent] of [['', '    '], ['> ', '>     '], ['- 说明\n\n  ', '      ']]) {
    for (const rule of ['- - -', '* * *', '---', '_ _ _', '-  - - -']) {
      const doc = prefix + rule + '\n' + body.split('\r\n').map((line) => indent + line).join('\n');
      assert.deepEqual(workspaceTests(doc), [], doc);
    }
  }
  assert.deepEqual(workspaceTests('- - -\n' + body), expected);
  assert.deepEqual(workspaceTests('- * 条目\n\n' + body.replace(/^/gm, '    ')), expected);
});

test('原始 HTML 不生成工作区命令，结束标记、空行或容器结束后仍识别有效围栏', () => {
  const body = sample('pnpm --filter reports test');
  const expected = [{ name: 'reports', strict: false }];
  for (const name of ['pre', 'SCRIPT', 'style', 'textarea']) {
    const raw = '<' + name + ' class="example">\n\n' + body + '\n</' + name + '>';
    assert.deepEqual(workspaceTests(raw), []);
    assert.deepEqual(workspaceTests(raw + '\n' + body), expected);
  }
  for (const tag of ['<div>', '<details>\n<summary>包示例</summary>', '<table>']) {
    assert.deepEqual(workspaceTests(tag + '\n' + body), []);
    assert.deepEqual(workspaceTests(tag + '\n\n' + body), expected);
  }
  assert.deepEqual(workspaceTests('> <pre>\n' + body), expected);
  assert.deepEqual(workspaceTests('说明 <pre>\n' + body), expected);
});
