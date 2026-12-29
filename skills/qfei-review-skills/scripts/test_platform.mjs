import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { reviewSkill } from './review_skill.mjs';
import { readVersion } from './ci/skill-review/versioning.mjs';

const root = path.dirname(import.meta.dirname);
const script = path.join(root, 'scripts/review_skill.mjs');
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};
const put = (folder, name, body = '', version = 'metadata:\n  version: 1.2.3') => {
  const unit = path.join(folder, name);
  write(
    path.join(unit, 'SKILL.md'),
    [
      '---',
      'name: ' + name,
      'description: >',
      '  Use when deciding ownership for ' + name + ' in Make workflows.',
      '  Does not own the data adapter or execute the task.',
      version,
      '---',
      body,
    ].join('\n'),
  );
  write(
    path.join(unit, 'agents/openai.yaml'),
    'interface:\n  short_description: "Review the applicable skill standards"\n  default_prompt: "Use $' +
      name +
      ' to help."',
  );
  return unit;
};
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'qfei review '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function cli(file, ...args) {
  const out = spawnSync(process.execPath, [file, ...args, '--json'], {
    cwd: tmpdir(),
    env: { PATH: '' },
    encoding: 'utf8',
  });
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.trim(), 'installed command returned no data');
  return JSON.parse(out.stdout);
}

test('installation name, invocation and rule version agree through a symlink', (t) => {
  const parent = fixture(t);
  const link = path.join(parent, 'qfei-review-skills');
  fs.symlinkSync(root, link, 'dir');
  const program = path.join(link, 'scripts/review_skill.mjs');
  const out = cli(program, link);
  assert.equal(out.summary.Critical, 0);
  assert.deepEqual(out.findings, []);
  assert.equal(out.engine, 'qfei-review-skills');
  const rules = cli(program, '--rules');
  assert.equal(rules.engine, out.engine);
  assert.equal(rules.rules.length, 13);
  assert.ok(rules.rules.every((rule) => rule.evidence && rule.counterexample));
  assert.match(fs.readFileSync(path.join(link, 'SKILL.md'), 'utf8'), /^name: qfei-review-skills$/m);
  assert.match(fs.readFileSync(path.join(link, 'agents/openai.yaml'), 'utf8'), /\$qfei-review-skills\b/);
});

test('preserve cross-directory related units, valid multiline description and interpreter commands', (t) => {
  const dir = fixture(t);
  const unit = put(
    dir,
    'orders',
    'Do not publish. You must verify.\nnode scripts/run.mjs\n[guide](../shared/references/a.md#hello)',
  );
  write(path.join(unit, 'scripts/run.mjs'), "throw Error('do not execute')");
  const peer = put(path.join(dir, 'other root'), 'shared');
  write(path.join(peer, 'references/a.md'), '# Hello');
  const before = cli(script, unit, '--related', peer);
  assert.deepEqual(before.findings, []);
  assert.deepEqual(before.pending, []);
  assert.equal(cli(script, unit).pending[0].code, 'peer-not-provided');
  write(path.join(peer, 'references/a.md'), '# Renamed');
  const after = cli(script, unit, '--related', peer);
  assert.deepEqual(
    after.findings.map((f) => f.code),
    ['missing_link_anchor'],
  );
  assert.equal(after.findings[0].file, path.join(unit, 'SKILL.md'));
  assert.ok(after.findings[0].line > 0);
});

test('differentiate metadata deletion, YAML migration and a code example even without Git', (t) => {
  const dir = fixture(t);
  const before = put(path.join(dir, 'from'), 'orders', '', 'version: 1.0');
  const next = put(path.join(dir, 'to'), 'orders');
  const removed = () =>
    cli(script, next, '--base', before).findings.some(
      (f) => f.code === 'frontmatter-version-metadata-deleted',
    );
  assert.equal(removed(), false);
  put(
    path.dirname(next),
    'orders',
    '```yaml\nversion: retained-in-example\n```',
    'metadata:\n  homepage: https://example.org',
  );
  assert.equal(removed(), true);
  put(path.dirname(next), 'orders', '', 'metadata:\n  version: ""');
  assert.equal(removed(), true);
});

test('full repository comparison detects an unchanged caller, with precise historical attribution', (t) => {
  const dir = fixture(t);
  const a = path.join(dir, 'base'),
    b = path.join(dir, 'candidate');
  for (const repo of [a, b]) {
    const skills = path.join(repo, 'skills');
    put(skills, 'reader', '[Guide](../owner/references/page.md#details)');
    const owner = put(skills, 'owner', '[Details](references/page.md)');
    write(path.join(owner, 'references/page.md'), repo === a ? '## Details' : '## Renamed');
  }
  const pair = cli(script, '--compare', a, b);
  assert.deepEqual(pair.review.affected, ['owner', 'reader']);
  assert.deepEqual(pair.review.added, []);
  assert.equal(pair.links.added.length, 1);
  assert.equal(pair.links.added[0].reason, 'missing_link_anchor');
  assert.match(pair.links.added[0].location, /reader\/SKILL.md:\d+$/);
  assert.equal(cli(script, '--compare', b, b).links.existing.length, 1);
  assert.equal(cli(script, '--compare', b, a).links.fixed.length, 1);
  const missing = spawnSync(process.execPath, [script, '--compare', dir, b, '--json'], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
});

test('a target symlink works without following nested links or accepting a longer agent invocation', (t) => {
  const dir = fixture(t);
  const unit = put(dir, 'sample');
  const link = path.join(dir, 'installed', 'sample');
  fs.mkdirSync(path.dirname(link));
  fs.symlinkSync(unit, link, 'dir');
  write(path.join(unit, 'agents/openai.yaml'), 'interface:\n  default_prompt: "Use $sample-other"');
  write(path.join(dir, 'outside.md'), 'hidden private data');
  fs.symlinkSync(path.join(dir, 'outside.md'), path.join(unit, 'page.md'));
  const result = reviewSkill(link);
  assert.ok(result.findings.some((x) => x.code === 'openai-yaml-default-prompt-missing-skill'));
  assert.ok(result.findings.some((x) => x.code === 'unsupported_symlink'));
  assert.ok(!JSON.stringify(result).includes('hidden private data'));
});

test('the portable CI mirror check detects drift, including changed policy text', (t) => {
  const dir = fixture(t);
  const mirror = path.join(dir, 'reference repo');
  const canonical = path.join(mirror, 'skills/qfei-review-skills');
  fs.cpSync(root, canonical, { recursive: true });
  const check = () =>
    spawnSync(process.execPath, [path.join(root, 'scripts/check_ci_snapshot.mjs'), mirror], {
      encoding: 'utf8',
      env: { PATH: '' },
    });
  assert.equal(check().status, 0);
  write(path.join(canonical, '.cache/local.txt'), 'ignored');
  assert.equal(check().status, 0);
  const extra = path.join(canonical, 'scripts/ci/new-runtime.mjs');
  write(extra, 'throw Error("do not execute")');
  assert.equal(check().status, 1);
  fs.rmSync(extra);
  fs.symlinkSync(path.join(root, 'SKILL.md'), extra);
  assert.match(check().stderr, /new-runtime/);
  fs.rmSync(extra);
  fs.rmSync(path.join(canonical, 'references/pr-self-review.md'));
  assert.match(check().stderr, /pr-self-review\.md/);
  write(path.join(canonical, 'scripts/ci/skill-review/policy.mjs'), 'throw Error("do not execute")');
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /policy\.mjs/);
  assert.doesNotMatch(result.stderr, /do not execute/);
  fs.rmSync(canonical, { recursive: true });
  fs.symlinkSync(root, canonical, 'dir');
  assert.equal(check().status, 1);
});

test('collapse unavailable peers without losing any reference location', (t) => {
  const dir = fixture(t);
  const unit = put(dir, 'reader', '[one](../peer/a.md)\n[two](../peer/b.md)\n[three](../other/page.md)');
  const report = cli(script, unit);
  assert.deepEqual(report.findings, []);
  assert.equal(report.pending.length, 2);
  const peer = report.pending.find((r) => r.unit === 'peer');
  assert.deepEqual(
    peer.references.map((r) => r.evidence),
    ['../peer/a.md', '../peer/b.md'],
  );
  assert.ok(peer.references[0].line < peer.references[1].line);
});

test('distinguish mechanical comparison with and without a baseline distribution policy', (t) => {
  const root = fixture(t);
  for (const name of ['before', 'after']) put(path.join(root, name, 'skills'), 'unit');
  const before = path.join(root, 'before'),
    after = path.join(root, 'after');
  const compare = () => cli(script, '--compare', before, after);
  const unconfigured = compare();
  assert.equal(unconfigured.verification.distributionPolicy, 'unavailable');
  assert.equal(unconfigured.verification.semanticReview, 'not-run');
  assert.equal(unconfigured.verification.behaviorTests, 'not-run');
  write(
    path.join(before, 'ci/contracts.yml'),
    JSON.stringify({ version: 1, distribution: { requiredUnits: ['missing'] } }),
  );
  const configured = compare();
  assert.equal(configured.verification.distributionPolicy, 'baseline');
  assert.ok(configured.links.existing.some((item) => item.reason === 'missing_unit'));
});

test('single package checks its entire distribution, handles warnings and enforces only on explicit --check', (t) => {
  const dir = fixture(t);
  const base = put(path.join(dir, 'base'), 'reader');
  const next = put(path.join(dir, 'after'), 'reader');
  write(path.join(next, 'references/guide.md'), 'new content');
  const result = cli(script, next, '--base', base);
  assert.equal(result.versions.status, 'fail');
  assert.equal(result.versions.checks[0].issues[0].code, 'VER-003');
  assert.ok(result.findings.some((row) => row.code === 'VER-003'));
  const check = () =>
    spawnSync(process.execPath, [script, next, '--base', base, '--check', '--json'], { encoding: 'utf8' });
  assert.equal(check().status, 1);
  put(path.dirname(next), 'reader', '', 'metadata:\n  version: 1.2.4');
  assert.equal(check().status, 2);
  assert.equal(JSON.parse(check().stdout).versions.history.status, 'unavailable');
  fs.rmSync(path.join(next, 'references'), { recursive: true });
  const warn = cli(script, next, '--base', base);
  assert.equal(warn.versions.checks[0].issues[0].code, 'VER-006');
  assert.equal(warn.versions.errors, 0);
  assert.equal(cli(script, next).versions.status, 'incomplete');
});
test('the default single-package Git baseline includes working changes to resources outside the entry', (t) => {
  const dir = fixture(t);
  const unit = put(dir, 'reader');
  const git = (...args) => {
    const res = spawnSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout.trim();
  };
  git('init', '--quiet');
  const blob = git('hash-object', '-w', path.join(unit, 'SKILL.md'));
  const object = (type, input) => {
    const p = spawnSync('git', ['-C', dir, 'hash-object', '-t', type, '-w', '--stdin'], {
      input,
      encoding: 'utf8',
    });
    assert.equal(p.status, 0, p.stderr);
    return p.stdout.trim();
  };
  const tree = (mode, name, id) =>
    object('tree', Buffer.concat([Buffer.from(mode + ' ' + name + '\0'), Buffer.from(id, 'hex')]));
  const root = tree('40000', 'reader', tree('100644', 'SKILL.md', blob));
  const author = 'Example <test@example.com> 1700000000 +0000';
  const head = object(
    'commit',
    'tree ' + root + '\nauthor ' + author + '\ncommitter ' + author + '\n\nfixture\n',
  );
  write(path.join(dir, '.git/HEAD'), head + '\n');
  const report = reviewSkill(unit);
  assert.equal(report.baseline, 'HEAD');
  assert.equal(report.versions.status, 'fail');
  assert.deepEqual(report.versions.checks[0].changed, ['agents/openai.yaml']);
});
test('unversioned generic Skills do not opt in to Make enforcement', (t) => {
  const root = fixture(t),
    previous = put(path.join(root, 'previous'), 'sample', '', ''),
    target = put(root, 'sample', 'guide', '');
  const generic = reviewSkill(target);
  assert.equal(generic.versions.errors, 0);
  assert.equal(generic.versions.status, 'incomplete');
  assert.equal(reviewSkill(target, { baseDir: previous }).versions.errors, 0);
  assert.equal(reviewSkill(target, { make: true }).versions.checks[0].issues[0].code, 'VER-001');
});
test('a temporary snapshot directory cannot hide the published identity', (t) => {
  const root = fixture(t),
    baseDir = put(root, 'sample'),
    next = path.join(root, 'after');
  fs.renameSync(put(path.join(root, 'new'), 'sample', 'updated', 'metadata:\n  version: 1.2.4'), next);
  const result = reviewSkill(next, {
    baseDir,
    make: true,
    history: (units) => ({
      refs: { main: 'a'.repeat(40), beta: 'b'.repeat(40) },
      records: units.includes('sample')
        ? [
            {
              unit: 'sample',
              version: '1.2.4',
              digest: '2'.repeat(64),
              channel: 'beta',
              commit: 'c'.repeat(40),
            },
          ]
        : [],
    }),
  });
  assert.ok(result.findings.some((x) => x.code === 'VER-007'));
});
test('a removed entry with remaining files cannot pass --check, complete removals remain distribution decisions', (t) => {
  const root = fixture(t),
    a = path.join(root, 'base'),
    b = path.join(root, 'next');
  for (const dir of [a, b]) for (const name of ['first', 'second']) put(path.join(dir, 'skills'), name);
  const unit = path.join(b, 'skills', 'second');
  fs.unlinkSync(path.join(unit, 'SKILL.md'));
  const check = () =>
    spawnSync(process.execPath, [script, '--compare', a, b, '--check', '--json'], { encoding: 'utf8' });
  assert.equal(check().status, 2);
  fs.rmSync(unit, { recursive: true });
  assert.equal(check().status, 0);
});

test('安装版与双版本比较使用真实的 YAML 调用名、安装清单和链接', (t) => {
  const dir = fixture(t);
  const unit = put(path.join(dir, 'new/skills'), 'reader', '[route](references/a(v2).md)');
  const asset = path.join(unit, 'references/a(v2).md');
  write(asset, '# Route');
  for (const cache of ['.tmp', 'node_modules']) write(path.join(unit, cache, 'note.md'), '[no](absent.md)');
  put(path.join(dir, 'old/skills'), 'reader');
  const config = path.join(unit, 'agents/openai.yaml');
  write(config, 'interface:\n  default_prompt: >- # menu\n    Use $reader now\n');
  const compare = () => cli(script, '--compare', path.join(dir, 'old'), path.join(dir, 'new'));
  assert.deepEqual(cli(script, unit).findings, []);
  assert.deepEqual(compare().links.added, []);
  assert.deepEqual(compare().review.added, []);
  write(config, 'interface: {default_prompt: ""}');
  assert.ok(cli(script, unit).findings.some((row) => row.code === 'openai-yaml-default-prompt-invalid'));
  fs.appendFileSync(path.join(unit, 'SKILL.md'), '\n[see [link]](references/A(v2).md)\n');
  assert.equal(compare().links.added.length, 1);
  assert.ok(cli(script, unit).findings.some((row) => row.evidence === 'references/A(v2).md'));
});

test('独立评审在新增声明当轮指出候选未交付的资产', (t) => {
  const dir = fixture(t);
  const asset = 'skills/reader/assets/icon.svg';
  const check = () => cli(script, '--compare', path.join(dir, 'old'), path.join(dir, 'new')).verification;
  for (const rev of ['old', 'new']) {
    put(path.join(dir, rev, 'skills'), 'reader');
    write(
      path.join(dir, rev, 'ci/contracts.yml'),
      JSON.stringify({
        version: 1,
        distribution: { requiredUnits: ['reader'], requiredAssets: rev === 'old' ? [] : [asset] },
      }),
    );
  }
  assert.match(check().declarationProblems.join(), /missing_asset.*icon\.svg/);
  write(path.join(dir, 'new', asset), '<svg/>');
  assert.deepEqual(check().declarationProblems, []);
});

test('只安装本 Skill 也能独立复核平台仓库，规则版本与入口一致', (t) => {
  const temp = fixture(t);
  const installed = path.join(temp, 'reviewer/qfei-review-skills');
  fs.cpSync(root, installed, { recursive: true });
  const entry = path.join(installed, 'scripts/review_skill.mjs');
  const rules = cli(entry, '--rules');
  const header = fs.readFileSync(path.join(installed, 'SKILL.md'), 'utf8');
  assert.match(header, /独立.*评审/);
  assert.match(rules.version, /^\d+\.\d+\.\d+$/);
  assert.equal(readVersion(header, { make: true }), rules.version);
  for (const rev of ['before', 'after']) put(path.join(temp, rev, 'skills'), 'orders');
  write(path.join(temp, 'after/skills/orders/references/notes.md'), '[missing](gone.md)');
  const result = cli(entry, '--compare', path.join(temp, 'before'), path.join(temp, 'after'));
  assert.equal(result.review.version, rules.version);
  assert.equal(result.review.versions.errors, 1);
  assert.equal(result.links.added[0].reason, 'missing_link_target');
  assert.equal(result.verification.semanticReview, 'not-run');
});

test('a clean install ships the full organization policy alongside the 13 Skill rules', (t) => {
  const install = path.join(fixture(t), 'qfei-review-skills');
  fs.cpSync(root, install, {recursive:true});
  const result = cli(path.join(install, 'scripts/review_skill.mjs'), '--rules');
  assert.equal(result.rules.length, 13);
  assert.equal(result.organization?.id, result.engine);
  assert.equal(result.organization.version, result.version);
  assert.match(result.organization.general, /ruleChecks/);
  assert.ok(result.organization.nonCode.trim());
  assert.equal(Object.keys(result.organization.scoped).length, 12);
  assert.ok(Object.values(result.organization.scoped).every(body => body.includes('反例')));
  assert.ok(result.routing.styles.length);
  const snapshot = path.join(install, 'scripts/ci/skill-review/organization.mjs');
  const source = fs.readFileSync(snapshot, 'utf8');
  fs.writeFileSync(snapshot, source.replace('反例', '对照'));
  const drift = cli(path.join(install, 'scripts/review_skill.mjs'), '--rules');
  assert.notEqual(result.digest, drift.digest);
});

test('按变更职责下发分阶段验收和历史归因规则并核实未改调用方', (t) => {
  const dir = fixture(t);
  const from = path.join(dir, 'base');
  const to = path.join(dir, 'candidate');
  for (const repo of [from, to]) {
    const units = path.join(repo, 'skills');
    put(units, 'reader', '[limits](../writer/references/contract.md#范围)');
    const owner = put(units, 'writer');
    write(path.join(owner, 'references/contract.md'), repo === from ? '## 范围' : '## 范围与例外');
  }
  write(path.join(to, 'skills/writer/scripts/check.mjs'), 'throw Error("data only")');
  write(path.join(to, 'skills/writer/assets/brand.svg'), '<svg/>');
  const report = cli(script, '--compare', from, to);
  const assigned = (suffix) => report.review.coverage.find((r) => r.path.endsWith(suffix)).rules;
  assert.ok(assigned('contract.md').includes('skill.navigation'));
  assert.ok(assigned('check.mjs').includes('skill.validator'));
  assert.ok(assigned('check.mjs').includes('skill.execution'));
  assert.ok(!assigned('brand.svg').includes('skill.validator'));
  assert.deepEqual(report.review.affected, ['reader', 'writer']);
  assert.equal(report.links.added[0].reason, 'missing_link_anchor');
  assert.match(report.links.added[0].location, /reader\/SKILL\.md/);
  const active = cli(script, '--rules');
  assert.equal(active.digest, report.review.digest);
  const contract = (id) => Object.values(active.rules.find((r) => r.id === 'skill.' + id)).join(' ');
  assert.match(contract('navigation'), /未改.*锚点/);
  assert.match(contract('validator'), /配置来源.*等价/);
  assert.match(contract('execution'), /静态预检.*构建.*交付/);
  assert.match(contract('portability'), /生产依赖.*动态/);
  assert.match(active.organization.general, /扩大/);
  assert.match(active.organization.nonCode, /交付/);
});
