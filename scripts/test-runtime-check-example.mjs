import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const guide = readFileSync(new URL('../skills/make-app-runtime/SKILL.md', import.meta.url), 'utf8');
const examples = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)]
  .map(match => JSON.parse(match[1]))
  .filter(example => example.scripts?.['check:runtime']);
assert.equal(examples.length, 1, 'runtime Skill 必须提供唯一的 check:runtime JSON 示例');
const manifest = examples[0];
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;

const runExample = ({ nodeVersion = '', corepackVersion = '0.34.0' } = {}) => {
  const workspace = mkdtempSync(path.join(tmpdir(), 'runtime check example '));
  const bin = path.join(workspace, 'fixture bin');
  const trace = path.join(workspace, 'commands.log');
  const preload = path.join(workspace, 'fixture-node-version.cjs');
  try {
    mkdirSync(bin);
    writeFileSync(path.join(workspace, 'package.json'), JSON.stringify(manifest));
    // 仅在本次 node -e 子进程中模拟版本；实际文档 JS 和系统 Shell 仍完整执行。
    writeFileSync(preload, "Object.defineProperty(process.versions, 'node', { value: process.env.RUNTIME_CHECK_TEST_NODE_VERSION });\n");
    writeFileSync(path.join(bin, 'node'), `#!/bin/sh
if [ "$1" = "-e" ]; then
  printf '%s\\n' 'node -e' >> "$RUNTIME_CHECK_TEST_TRACE"
  if [ -n "$RUNTIME_CHECK_TEST_NODE_VERSION" ]; then
    exec ${shellQuote(process.execPath)} --require ${shellQuote(preload)} "$@"
  fi
fi
exec ${shellQuote(process.execPath)} "$@"
`, { mode: 0o755 });
    writeFileSync(path.join(bin, 'corepack'), `#!/bin/sh
printf '%s\\n' "corepack $*" >> "$RUNTIME_CHECK_TEST_TRACE"
[ "$#" -eq 1 ] && [ "$1" = "--version" ] || exit 89
printf '%s\\n' "$RUNTIME_CHECK_TEST_COREPACK_VERSION"
`, { mode: 0o755 });
    for (const command of ['Make', 'make', 'got']) {
      writeFileSync(path.join(bin, command), `#!/bin/sh
printf '%s\\n' 'unexpected ${command}' >> "$RUNTIME_CHECK_TEST_TRACE"
exit 99
`, { mode: 0o755 });
    }
    const result = spawnSync('npm', ['run', '--silent', 'check:runtime'], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        COREPACK_ENABLE_NETWORK: '0',
        RUNTIME_CHECK_TEST_TRACE: trace,
        RUNTIME_CHECK_TEST_NODE_VERSION: nodeVersion,
        RUNTIME_CHECK_TEST_COREPACK_VERSION: corepackVersion,
        npm_config_cache: path.join(workspace, '.npm-cache'),
        npm_config_script_shell: '/bin/sh',
        npm_config_update_notifier: 'false',
      },
    });
    assert.ifError(result.error);
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      commands: existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n') : [],
    };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
};

const assertAccepted = result => {
  assert.equal(result.status, 0, result.output);
  assert.equal(result.output.trim(), '', '正确版本不得产生 Make 命令、Shell 展开或 Node 错误');
  assert.deepEqual(result.commands, ['node -e', 'corepack --version']);
};

const assertNodeRejected = (result, actualVersion) => {
  assert.notEqual(result.status, 0, '不符合固定 Node 版本时必须失败');
  assert.ok(result.output.includes(`Make Apps require Node.js 22.20.0; got ${actualVersion}`), result.output);
  assert.doesNotMatch(result.output, /bad substitution|command not found|not found/);
  assert.deepEqual(result.commands, ['node -e'], 'Node 失败后不得执行 Corepack 或 JS 中的误识别命令');
};

test('文档 JSON 包脚本在含空格目录经真实 npm 和 Shell 接受固定版本，无提前展开错误', () => {
  assertAccepted(runExample({ nodeVersion: '22.20.0' }));
});

for (const nodeVersion of ['22.19.0', '22.21.0']) {
  test(`Node ${nodeVersion} 保留 expected/actual 诊断，并阻止 Corepack 执行`, () => {
    assertNodeRejected(runExample({ nodeVersion }), nodeVersion);
  });
}

for (const corepackVersion of ['0.33.0', '0.35.0']) {
  test(`Corepack ${corepackVersion} 不符合固定版本时包脚本非零退出`, () => {
    const result = runExample({ nodeVersion: '22.20.0', corepackVersion });
    assert.notEqual(result.status, 0);
    assert.equal(result.output.trim(), '', 'Corepack 不匹配不得掩盖 Shell 或 Node 语法错误');
    assert.deepEqual(result.commands, ['node -e', 'corepack --version']);
  });
}

test(`未经版本模拟的真实 Node ${process.versions.node} 也执行文档包脚本并保持固定版本门禁`, () => {
  const result = runExample();
  if (process.versions.node === '22.20.0') assertAccepted(result);
  else assertNodeRejected(result, process.versions.node);
});
