import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(
  new URL('../../../.github/workflows/skill-metadata-lint.yml', import.meta.url),
  'utf8',
);

test('覆盖检查、行为对照和汇总只调用目标提交中的启动脚本，收集阶段单独运行', () => {
  for (const [job, command] of [
    ['coverage', 'coverage'],
    ['compare', 'compare'],
    ['quality-gate', 'gate'],
  ]) {
    const section = workflow.split('\n  ' + job + ':\n')[1].split(/\n  \w/)[0];
    assert.match(section, /\{\{ env.SELECT_CI_RUNNER \}\}/);
    assert.ok(section.includes('bash "$RUNNER_TEMP/platform-ci/run.sh" ' + command));
  }
  assert.match(workflow, /bash scripts\/ci\/run.sh collect/);
});

test('实跑工作流选择器，缺少部分目标文件时不使用候选规则，首次接入明确标记观察', (t) => {
  const script = workflow.match(/  SELECT_CI_RUNNER: \|\n((?:    [^\n]*\n)+)/)?.[1];
  assert.ok(script);
  const cwd = mkdtempSync(join(tmpdir(), 'review launcher '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const event = join(cwd, 'event.json');
  const env = { ...process.env, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GITHUB_EVENT_PATH: event };
  const git = (args, input = '') => execFileSync('git', args, { cwd, input, encoding: 'utf8', env }).trim();
  git(['init', '-q', '--object-format=sha1']);
  // Temporary blobs and trees are enough to exercise git show. No staging or commits.
  const blob = git(['hash-object', '-w', '--stdin'], 'approved\n');
  const tree = (items) =>
    git(
      ['mktree'],
      items
        .map(([entry, id]) => (id ? '040000 tree ' + id : '100644 blob ' + blob) + '\t' + entry + '\n')
        .join(''),
    );
  const ci = tree([['contracts.yml']]);
  const scripts = tree([['ci', tree([['run.sh'], ['run.mjs']])]]);
  mkdirSync(join(cwd, 'scripts/ci'), { recursive: true });
  writeFileSync(join(cwd, 'scripts/ci/run.sh'), 'candidate\n');
  for (const [label, entries, expected] of [
    [
      'pr',
      [
        ['ci', ci],
        ['scripts', scripts],
      ],
      'approved',
    ],
    [
      'push',
      [
        ['ci', ci],
        ['scripts', scripts],
      ],
      'approved',
    ],
    ['missing-checker', [['ci', ci]], null],
    ['missing-contract', [['scripts', scripts]], null],
    ['missing-both', [['skills', tree([['qfei-review-skills', tree([])]])]], null],
    ['adoption', [], 'candidate'],
  ]) {
    const sha = tree(entries);
    const temp = join(cwd, label);
    mkdirSync(temp);
    writeFileSync(
      event,
      JSON.stringify(label === 'push' ? { before: sha } : { pull_request: { base: { sha } } }),
    );
    const result = spawnSync('bash', ['-c', script], {
      cwd,
      encoding: 'utf8',
      env: { ...env, RUNNER_TEMP: temp },
    });
    const selected = join(temp, 'platform-ci/run.sh');
    if (!expected) {
      assert.notEqual(result.status, 0, label);
      assert.ok(!existsSync(selected) || !readFileSync(selected, 'utf8').includes('candidate'));
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(selected, 'utf8').trim(), expected);
      if (label === 'adoption') assert.match(result.stdout, /bootstrap/i);
    }
  }
});
