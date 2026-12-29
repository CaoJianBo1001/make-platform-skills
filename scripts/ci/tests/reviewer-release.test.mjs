import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { reviewSnapshots } from '../skill-review/scan.mjs';
import { skillPolicy } from '../skill-review/manifest.mjs';

const root = resolve(import.meta.dirname, '../../..');
const name = 'qfei-review-skills';
const unit = 'skills/' + name;
const copy = (base) => cpSync(join(root, unit), join(base, unit), { recursive: true });
const source = (file) => import(pathToFileURL(join(root, file)));
function sandbox(t) {
  const folder = mkdtempSync(join(tmpdir(), 'reviewer release '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('仓库入口、独立安装和组织评审共用 Skill 内的实现和规则', async (t) => {
  for (const entry of [
    'check-installed-skill-links',
    'ci/check-distribution',
    ...[
      'checker',
      'installation',
      'manifest',
      'organization',
      'routing',
      'policy',
      'scan',
      'scope',
      'versioning',
      'releases',
    ].map((file) => 'ci/skill-review/' + file),
  ]) {
    const file = 'scripts/' + entry + '.mjs';
    const bundled = await source(unit + '/' + file);
    const exposed = await source(file);
    assert.deepEqual(Object.keys(exposed), Object.keys(bundled), file);
    for (const key of Object.keys(bundled)) assert.equal(exposed[key], bundled[key], file + '#' + key);
  }
  const folder = sandbox(t);
  const installed = join(folder, name);
  cpSync(join(root, unit), installed, { recursive: true });
  const run = (script, arg) =>
    spawnSync(process.execPath, [join(installed, 'scripts', script), arg], {
      cwd: folder,
      env: { PATH: '' },
      encoding: 'utf8',
    });
  const rules = run('review_skill.mjs', '--rules');
  assert.equal(rules.status, 0, rules.stderr);
  const { engine, version, digest } = JSON.parse(rules.stdout);
  assert.deepEqual({ engine, version, digest }, skillPolicy);
  const check = run('check_ci_snapshot.mjs', root);
  assert.equal(check.status, 0, check.stderr);
});

test('评审器在两版之间变化时依旧使用受信工具，保留全仓范围和自身升版检查', (t) => {
  const folder = sandbox(t);
  const base = join(folder, 'base');
  const candidate = join(folder, 'candidate');
  copy(base);
  mkdirSync(join(base, 'skills/sibling'), { recursive: true });
  writeFileSync(
    join(base, 'skills/sibling/SKILL.md'),
    '---\nname: sibling\ndescription: Reads lists.\nmetadata:\n  version: "1.0.0"\n---\n',
  );
  cpSync(base, candidate, { recursive: true });
  const path = unit + '/scripts/ci/skill-review/policy.mjs';
  writeFileSync(join(candidate, path), 'throw Error("candidate is data")');
  const { review } = reviewSnapshots(base, candidate, {});
  assert.deepEqual(review.changed, [path]);
  assert.equal(review.digest, skillPolicy.digest);
  assert.equal(review.expanded, true);
  assert.ok(review.affected.includes('sibling'));
  assert.ok(review.coverage[0].rules.includes('skill.versioning'));
  assert.ok(
    review.versions.checks.find((row) => row.unit === name).issues.some((issue) => issue.code === 'VER-003'),
  );
});
