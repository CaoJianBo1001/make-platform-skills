import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { loadPolicy } from '../plan.mjs';

function fixture(t, bootstrap = false) {
  const root = mkdtempSync(join(tmpdir(), 'distribution policy '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, 'base');
  const candidate = join(root, 'candidate');
  const put = (dir, file, contents) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), contents);
  };
  const save = (dir, distribution) =>
    put(
      dir,
      'ci/contracts.yml',
      JSON.stringify({
        version: 1,
        distribution,
        matrices: { contracts: { files: ['scripts/test-demo.mjs'] } },
      }),
    );
  const approved = { requiredUnits: ['demo'], requiredAssets: ['skills/demo/legacy.txt'] };
  if (!bootstrap) save(base, approved);
  put(candidate, 'skills/demo/SKILL.md', '---\nname: demo\n---\n');
  const check = (distribution) => {
    save(candidate, distribution);
    const { policy } = loadPolicy(base, candidate);
    if (!bootstrap) assert.deepEqual(policy.distribution, approved);
    return policy.policyProblems;
  };
  return { check, approved, write: (file, contents) => put(candidate, file, contents) };
}

test('新增必需资源必须随候选分发，既有缺项不归责本轮', (t) => {
  const { check, approved, write } = fixture(t);
  const asset = 'skills/demo/assets/lib.js';
  const proposed = { ...approved, requiredAssets: [...approved.requiredAssets, asset] };
  assert.deepEqual(check(approved), []);
  const problems = check(proposed);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /missing_asset.*assets\/lib\.js/);
  write(asset, 'export default 42');
  assert.deepEqual(check(proposed), []);
  assert.match(
    check({ ...proposed, requiredAssets: [...proposed.requiredAssets, '../x'] }).join(),
    /invalid_asset_path/,
  );
});

test('依赖双方、新单元和初次接入清单都需要验证，不能降低原有要求', (t) => {
  const { check, approved, write } = fixture(t);
  const deps = { ...approved, dependencies: { consumer: ['provider'] } };
  const problems = check(deps).join();
  assert.match(problems, /missing_unit.*consumer/);
  assert.match(problems, /missing_dependency.*provider/);
  assert.match(check({ ...approved, requiredUnits: ['demo', 'provider'] }).join(), /missing_unit.*provider/);
  for (const unit of ['provider', 'consumer'])
    write('skills/' + unit + '/SKILL.md', '---\nname: ' + unit + '\n---\n');
  assert.deepEqual(check(deps), []);
  assert.match(check({ ...approved, requiredAssets: [] }).join(), /removed requiredAssets/);
  const first = fixture(t, true);
  assert.match(first.check(approved).join(), /missing_asset.*legacy/);
  first.write('skills/demo/legacy.txt', 'ready');
  assert.deepEqual(first.check(approved), []);
});
