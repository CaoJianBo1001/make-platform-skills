import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadPolicy } from '../plan.mjs';
import { verifyResults } from '../verify-results.mjs';

const root = resolve(import.meta.dirname, '../../..');
const file = 'scripts/test-makeui-antd-foundation.mjs';
const compile =
  'a copied foundation compiles against official Ant Design and keeps Form.Item contracts and Tabs selection';
const dom = 'StrictMode verifies live foundation DOM contracts';
const workflow = readFileSync(join(root, '.github/workflows/skill-metadata-lint.yml'), 'utf8');

test('the foundation dependency matrices require the actual compile and StrictMode DOM checks', () => {
  const { policy } = loadPolicy(root, root);
  for (const suite of ['foundation', 'react18']) {
    const step = workflow
      .split(/^ +- name:/m)
      .find((block) => block.replace(/\s+/g, ' ').includes('source scripts/ci/observe.sh ' + suite + ' '));
    const commands = step
      .replace(/\\\r?\n/g, ' ')
      .split('\n')
      .map((line) => line.trim().split(/\s+/));
    for (const entry of policy.matrices[suite].files) {
      assert.ok(
        commands.some(
          ([node, ...args]) =>
            node === 'node' &&
            args.includes(entry) &&
            args.includes('--test-reporter=./scripts/ci/case-reporter.mjs'),
        ),
      );
      assert.ok(policy.matrices[suite].cases[entry].length);
    }
    const task = policy.suites.find((v) => v.file === file && v.suite === suite);
    assert.deepEqual(task.tests, [compile, compile + '::' + dom]);
    const events = [{ file, suite, packages: task.packages, status: 'pass' }];
    const decide = () =>
      verifyResults({ scope: {}, problems: [], tasks: [task] }, { scope: {}, events }).status;
    assert.equal(decide(), 'incomplete');
    events.push({ ...events[0], test: compile });
    assert.equal(decide(), 'incomplete');
    events.push({ ...events[0], test: dom, parents: [compile] });
    assert.equal(decide(), 'pass');
  }
});

test('React peer matrix refuses unrelated passes or an empty name filter', (t) => {
  const task = loadPolicy(root, root).policy.suites.find(({ suite }) => suite === 'react18');
  const modules = mkdtempSync(join(tmpdir(), 'ci peer '));
  t.after(() => rmSync(modules, { recursive: true, force: true }));
  for (const flags of [[], ['--test-name-pattern=does not select a case']]) {
    const dir = mkdtempSync(join(modules, 'events-'));
    const env = {
      ...process.env,
      CI_SUITE: task.suite,
      CI_EVIDENCE_DIR: dir,
      NODE_OPTIONS: '--import=' + new URL('../record-entry.mjs', import.meta.url).href,
    };
    delete env.NODE_TEST_CONTEXT;
    const processResult = spawnSync(
      process.execPath,
      [...flags, '--test-reporter=./scripts/ci/case-reporter.mjs', file],
      { cwd: root, env, encoding: 'utf8' },
    );
    assert.equal(processResult.status, 0, processResult.stderr);
    const records = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    const events = records.map((event) => ({ ...event, packages: task.packages }));
    assert.equal(
      verifyResults({ scope: {}, problems: [], tasks: [task] }, { scope: {}, events }).status,
      'incomplete',
    );
  }
});
