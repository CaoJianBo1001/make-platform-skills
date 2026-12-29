#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const checker = path.join(scriptDir, 'check-installed-skill-sync.mjs');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'make-app-permission-sync-'));
const source = path.join(tempRoot, 'source');
const installed = path.join(tempRoot, 'installed');

try {
  write(path.join(source, 'SKILL.md'), '# source\n');
  write(path.join(source, 'references', 'contract.md'), '# contract\n');
  write(path.join(installed, 'SKILL.md'), '# source\n');
  write(path.join(installed, 'references', 'contract.md'), '# contract\n');

  const matching = run(source, installed);
  assert.equal(matching.status, 0, matching.output);
  assert.match(matching.output, /installed skill sync: PASS/);

  write(path.join(installed, 'references', 'contract.md'), '# stale\n');
  const stale = run(source, installed);
  assert.notEqual(stale.status, 0);
  assert.match(stale.output, /content_mismatch: references\/contract\.md/);

  write(path.join(installed, 'references', 'contract.md'), '# contract\n');
  write(path.join(installed, 'references', 'extra.md'), '# extra\n');
  const extra = run(source, installed);
  assert.notEqual(extra.status, 0);
  assert.match(extra.output, /installed_only: references\/extra\.md/);

  fs.rmSync(path.join(installed, 'references', 'extra.md'));
  fs.rmSync(path.join(installed, 'SKILL.md'));
  const missing = run(source, installed);
  assert.notEqual(missing.status, 0);
  assert.match(missing.output, /source_only: SKILL\.md/);

  // 相同版本和入口不能证明依赖相同。完整目录摘要保留相对路径，忽略安装位置。
  const tools = path.join(installed, 'host tools');
  const original = path.join(source, 'scripts');
  const entry = 'audit-make-app-permission.mjs';
  write(path.join(original, entry), '// make-app-permission contract version: 0.1.0\n');
  write(path.join(original, 'lib', 'access.mjs'), 'export const version = 1;\n');
  fs.cpSync(original, tools, {recursive: true});
  const recorded = run('--scripts-sha256', original);
  assert.equal(recorded.status, 0, recorded.output);
  const expected = recorded.output.trim();
  // 固定跨版本口径，按相对路径排序，逐项拼接 UTF-8 路径、NUL 和文件 SHA-256 原始字节。
  assert.equal(expected, 'a6ca34506890534f5ffb8ba00ecebffd0e58a07c23ca1e08800677575f166c6a');
  assert.equal(run('--scripts-sha256', tools, expected).status, 0);
  write(path.join(tools, 'fixtures', 'extra.json'), '{}');
  assert.equal(run('--scripts-sha256', tools, expected).status, 1);
  fs.rmSync(path.join(tools, 'fixtures', 'extra.json'));
  const dependency = path.join(tools, 'lib', 'access.mjs');
  write(dependency, 'export const version = 2;\n');
  assert.equal(run('--scripts-sha256', tools, expected).status, 1);
  fs.copyFileSync(path.join(original, 'lib', 'access.mjs'), dependency);
  fs.renameSync(dependency, path.join(tools, 'access.mjs'));
  assert.equal(run('--scripts-sha256', tools, expected).status, 1);
  assert.equal(run('--scripts-sha256', original, '').status, 2);
  fs.rmSync(path.join(tools, entry));
  assert.equal(run('--scripts-sha256', tools).status, 2);

  console.log('installed-skill-sync tests: PASS');
} finally {
  fs.rmSync(tempRoot, { force: true, recursive: true });
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function run(...args) {
  const result = spawnSync(process.execPath, [checker, ...args], {
    encoding: 'utf8',
  });
  return {
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    status: result.status,
  };
}
