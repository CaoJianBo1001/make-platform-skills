import assert from 'node:assert/strict';
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createPlan, discover, loadPolicy } from '../plan.mjs';
import { skillPolicy } from '../skill-review/manifest.mjs';
import { reviewSnapshots } from '../skill-review/scan.mjs';
import { verifyResults } from '../verify-results.mjs';

const root = resolve(import.meta.dirname, '../../..');
const unit = 'qfei-review-skills';
const folder = 'skills/' + unit;
const belongs = (file) => file.startsWith(folder + '/');
const manifest = 'ci/contracts.yml';
const current = JSON.parse(readFileSync(join(root, manifest), 'utf8'));

// 模拟目标分支尚未内置评审 Skill，其他清单和执行要求全部保留。
function previousRelease(t) {
  const base = mkdtempSync(join(tmpdir(), 'review contracts '));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const prior = structuredClone(current);
  const { distribution } = prior;
  const { contracts } = prior.matrices;
  distribution.requiredUnits = distribution.requiredUnits.filter((name) => name !== unit);
  distribution.requiredAssets = distribution.requiredAssets.filter((file) => !belongs(file));
  contracts.files = contracts.files.filter((file) => !belongs(file));
  for (const file of Object.keys(contracts.cases ?? {})) if (belongs(file)) delete contracts.cases[file];
  mkdirSync(join(base, 'ci'));
  writeFileSync(join(base, manifest), JSON.stringify(prior));
  return base;
}

test('新增评审自测在原 contracts 步骤逐项执行，只有入口退出成功不足以证明用例通过', (t) => {
  const { policy } = loadPolicy(previousRelease(t), root);
  const candidate = discover(root, policy);
  const baseline = candidate.filter((file) => !belongs(file));
  const today = new Date().toISOString().slice(0, 10);
  const plan = createPlan({ scope: {}, baseline, candidate, policy, today });
  assert.deepEqual(plan.problems, []);
  assert.ok(!plan.distribution.requiredUnits.includes(unit));
  const files = candidate.filter(belongs);
  assert.ok(files.length);
  const tasks = plan.tasks.filter(({ file }) => belongs(file));
  assert.deepEqual(tasks.map(({ file }) => file).sort(), files);
  const workflow = readFileSync(join(root, '.github/workflows/skill-metadata-lint.yml'), 'utf8');
  const step = workflow.split('- name: Run skill contract tests\n')[1].split('\n      - name:')[0];
  const commands = step.split('source scripts/ci/observe.sh contracts\n')[1].trim().split('\n');
  const recorded = commands.map((line) => line.trim()).filter((line) => line.includes(folder + '/'));
  assert.deepEqual(
    recorded.sort(),
    files.map((file) => 'node --test-reporter=./scripts/ci/case-reporter.mjs ' + file),
  );
  for (const task of tasks) {
    const { suite, file, tests } = task;
    assert.equal(suite, 'contracts');
    assert.ok(tests.length, file);
    const result = verifyResults(
      { ...plan, tasks: [task] },
      { scope: plan.scope, events: [{ suite, file, status: 'pass' }] },
    );
    assert.equal(result.status, 'incomplete');
    assert.deepEqual(result.problems, tests.map((name) => 'not executed: contracts:' + file + ':' + name));
  }
});

test('评审运行资产随新增单元分发，候选缺少规则时预检拒绝且不执行候选脚本', (t) => {
  const base = previousRelease(t);
  assert.ok(current.distribution.requiredUnits.includes(unit));
  const runtime = globSync([folder + '/scripts/**/*.mjs', folder + '/scripts/**/js-yaml-LICENSE'], {
    cwd: root,
    exclude: [folder + '/scripts/test_*.mjs'],
  });
  for (const file of [...runtime, folder + '/agents/openai.yaml']) {
    assert.ok(current.distribution.requiredAssets.includes(file), file);
  }
  const candidate = join(base, 'candidate');
  cpSync(join(root, folder), join(candidate, folder), { recursive: true });
  mkdirSync(join(candidate, 'ci'));
  cpSync(join(root, manifest), join(candidate, manifest));
  const rules = folder + '/scripts/ci/skill-review/policy.mjs';
  writeFileSync(join(candidate, rules), 'throw Error("禁止加载候选规则")');
  for (const dir of [base, candidate]) {
    mkdirSync(join(dir, 'skills/control'), { recursive: true });
    writeFileSync(join(dir, 'skills/control/SKILL.md'), '---\nname: control\n---\n');
  }
  const { policy } = loadPolicy(base, candidate);
  assert.deepEqual(policy.policyProblems, []);
  const { review } = reviewSnapshots(base, candidate, policy.distribution);
  assert.equal(review.digest, skillPolicy.digest);
  assert.ok(review.changed.includes(rules));
  assert.ok(!review.before.includes(unit) && review.after.includes(unit));
  rmSync(join(candidate, rules));
  assert.deepEqual(loadPolicy(base, candidate).policy.policyProblems, [manifest + ' missing_asset ' + rules]);
});
