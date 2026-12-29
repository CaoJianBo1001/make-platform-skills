import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { reviewSnapshots } from '../skill-review/scan.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'review skills '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, 'base'),
    current = join(root, 'current');
  function put(dir, file, contents) {
    const path = join(dir, 'skills', file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  const entry = (
    name,
    version = 'metadata:\n  version: 1.2.3',
    description = 'Use when creating a sample. Does not own installation.',
  ) =>
    [
      '---',
      'name: ' + name,
      'description: ' + description,
      version,
      '---',
      '# Example',
      '[Guide](references/info.md)',
    ].join('\n');
  for (const dir of [base, current]) {
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    for (const name of ['orders', 'routing']) {
      put(dir, name + '/SKILL.md', entry(name));
      put(
        dir,
        name + '/references/info.md',
        name === 'orders' ? '[External](../../routing/references/info.md#details)' : '## Details',
      );
    }
  }
  const scan = () => reviewSnapshots(base, current, {});
  return { root, base, current, put, entry, scan };
}

test('the two isolated distributions use stable paths, verified cross-skill links and no local git or code execution', (t) => {
  const { base, current, put, root, scan } = fixture(t);
  for (const dir of [base, current]) put(dir, 'orders/scripts/effect.mjs', "throw Error('must never run')");
  const first = scan(),
    second = scan();
  assert.deepEqual(first, second);
  assert.deepEqual(first.distribution.after.issues, []);
  assert.deepEqual(first.review.added, []);
  assert.deepEqual(first.review.fixed, []);
  assert.ok(first.review.existing.some((r) => r.code === 'openai-yaml-missing'));
  assert.deepEqual(first.review.after, ['orders', 'routing']);
  assert.ok(!JSON.stringify(first).includes(root));
  assert.ok(!JSON.stringify(first).includes('must never run'));
  assert.equal(
    first.review.existing.some((row) => row.code === 'broken-local-reference'),
    false,
  );
  put(current, 'routing/references/info.md', '## Renamed');
  const { distribution, review } = scan();
  assert.equal(distribution.after.issues.length, 1);
  assert.equal(distribution.after.issues[0].location, 'skills/orders/references/info.md:1');
  assert.equal(distribution.after.issues[0].reason, 'missing_link_anchor');
  assert.ok(review.affected.includes('orders'));
  assert.equal(
    review.added.some((r) => r.code === 'broken-local-reference'),
    false,
  );
});

test('preserving or migrating a version is legal, losing it is visible and repaired scripts are distinguished', (t) => {
  const { base, current, put, entry, scan } = fixture(t);
  put(base, 'orders/SKILL.md', entry('orders', 'version: 1.0.0'));
  put(base, 'orders/scripts/empty.mjs', '');
  put(current, 'orders/scripts/empty.mjs', 'export const active = true;');
  const review = scan().review;
  assert.deepEqual(review.added, []);
  assert.deepEqual(
    review.fixed.map((e) => e.code),
    ['empty-script'],
  );
  put(current, 'orders/SKILL.md', entry('orders', '', 'sample'));
  const changed = scan().review;
  assert.ok(changed.added.some((r) => r.code === 'frontmatter-version-metadata-deleted'));
  assert.ok(changed.added.some((r) => r.code === 'description-missing-trigger'));
  assert.ok(changed.added.every((r) => r.file === 'skills/orders/SKILL.md'));
  assert.equal(changed.added.length, new Set(changed.added.map((r) => r.id)).size);
});

test('checker reads only the staged inventory and never follows links', (t) => {
  const { current, root, scan } = fixture(t);
  writeFileSync(join(root, 'outside'), 'private external marker');
  symlinkSync(join(root, 'outside'), join(current, 'skills/orders/references/outside.md'));
  const result = scan();
  assert.ok(result.distribution.after.issues.some((i) => i.reason === 'unsupported_symlink'));
  assert.ok(!JSON.stringify(result).includes('private external marker'));
});

test('standalone replay compares both distributions with no Git metadata or installed skills', async (t) => {
  const { base, current, put, entry } = fixture(t);
  put(current, 'orders/SKILL.md', entry('orders', '', 'sample'));
  const { spawnSync } = await import('node:child_process');
  const replay = spawnSync(process.execPath, ['scripts/ci/replay.mjs', base, current, '--skills'], {
    encoding: 'utf8',
    env: {},
  });
  assert.equal(replay.status, 0, replay.stderr);
  const { review, distribution } = JSON.parse(replay.stdout);
  assert.ok(review.added.some((r) => r.code === 'frontmatter-version-metadata-deleted'));
  assert.deepEqual(review.after, distribution.after.units);
});

test('the version audit follows physical changes per unit, independent from reverse consumers and unaffected units', (t) => {
  const { base, current, put, entry, scan } = fixture(t);
  put(current, 'routing/references/info.md', '## Details\nExtra text');
  const first = scan().review;
  assert.ok(first.affected.includes('orders'));
  assert.deepEqual(
    first.versions.checks.map((x) => x.unit),
    ['routing'],
  );
  assert.equal(first.versions.checks[0].issues[0].code, 'VER-003');
  put(current, 'routing/SKILL.md', entry('routing', 'metadata:\n  version: 1.2.4'));
  put(current, 'orders/agents/openai.yaml', 'interface: {}');
  const second = reviewSnapshots(base, current, {}, (units) => {
    assert.deepEqual(units, ['routing']);
    return { refs: { main: 'a'.repeat(40), beta: 'b'.repeat(40) }, records: [] };
  }).review.versions;
  assert.equal(second.status, 'fail');
  assert.deepEqual(
    second.checks.map((x) => [x.unit, x.issues.map((i) => i.code)]),
    [
      ['orders', ['VER-003']],
      ['routing', []],
    ],
  );
  assert.equal(second.history.status, 'verified');
});

test('版本被删只计一次，保留原始线索供已有调用方读取', async (t) => {
  const { current, put, entry, scan } = fixture(t);
  put(current, 'orders/SKILL.md', entry('orders', '', 'sample'));
  const { review } = scan();
  const { reviewSummary } = await import('../skill-review/manifest.mjs');
  const result = reviewSummary(review);
  assert.equal(result.versions.errors, 1);
  assert.equal(
    result.added,
    review.added.filter((x) => x.code !== 'frontmatter-version-metadata-deleted').length,
  );
  assert.ok(result.added > 0);
});

test('范围、版本、分发和机械检查忽略同一批缓存，正式资产仍须升版和检查链接', (t) => {
  const { current, put, scan } = fixture(t);
  for (const ignored of ['node_modules', '.tmp', '.cache', '__pycache__', '.pytest_cache', '.git']) {
    put(current, 'orders/assets/' + ignored + '/util/README.md', '[cache](missing.md)');
    put(current, ignored + '/one.md', '[cache](missing.md)');
  }
  put(current, 'orders/.DS_Store', 'irrelevant');
  const clean = scan();
  assert.deepEqual(clean.review.changed, []);
  assert.equal(clean.review.versions.status, 'pass');
  assert.deepEqual(clean.distribution.after, clean.distribution.before);
  assert.deepEqual(clean.review.added, []);
  put(current, 'orders/assets/cache/util/README.md', '[asset](missing.md)');
  const { review, distribution } = scan();
  assert.deepEqual(review.changed, ['skills/orders/assets/cache/util/README.md']);
  assert.equal(review.versions.checks[0].issues[0].code, 'VER-003');
  assert.deepEqual(
    distribution.after.issues.map((issue) => issue.reason),
    ['missing_link_target'],
  );
});

test('真实空的资源目录仍提示，只有缓存的目录不构造分发资源', (t) => {
  const { current, put, scan } = fixture(t);
  mkdirSync(join(current, 'skills/orders/scripts'));
  put(current, 'orders/assets/.cache/doc.md', '[ignored](absent.md)');
  assert.deepEqual(
    scan().review.added.map((row) => row.file),
    ['skills/orders/scripts'],
  );
});
