import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, compare, COMPARISON_CASE_IDS } from '../compare.mjs';

const baseRoot = fileURLToPath(new URL('../../../', import.meta.url));

test('separate regressions, existing problems, fixes and new contracts; missing evidence never passes', () => {
  for (const [before, after, expected] of [
    ['pass', 'pass', 'pass'],
    ['pass', 'fail', 'regression'],
    ['fail', 'fail', 'existing'],
    ['fail', 'pass', 'fixed'],
    ['unsupported', 'unsupported', 'unsupported'],
    ['unsupported', 'pass', 'pass'],
    ['unsupported', 'fail', 'new-failure'],
    ['pass', 'unsupported', 'regression'],
    ['incomplete', 'pass', 'incomplete'],
    ['fail', 'incomplete', 'incomplete'],
    ['incomplete', 'fail', 'incomplete'],
    ['pass', 'unknown', 'incomplete'],
  ])
    assert.equal(classify({ status: before }, { status: after }), expected, before + ' → ' + after);
});

function revision(t) {
  const root = mkdtempSync(join(tmpdir(), 'ci revision '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(baseRoot, 'skills'), join(root, 'skills'), { recursive: true });
  return root;
}

function change(root, path, from, to) {
  const file = join(root, path);
  const source = readFileSync(file, 'utf8');
  assert.ok(source.includes(from));
  writeFileSync(file, source.replace(from, to));
}

test('a clean self-comparison runs installed commands, audit controls and unrelated date observations', async () => {
  const { cases } = await compare({ baseRoot, candidateRoot: baseRoot, policy: {} });
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
  for (const id of COMPARISON_CASE_IDS) {
    const result = cases.find((item) => item.id === id);
    assert.ok(result?.command && result.expected, id);
    if (
      (id === 'reuse.subscription' || id.startsWith('permission.readonly.')) &&
      result.before.status === 'unsupported'
    ) {
      assert.equal(result.classification, 'unsupported');
    } else if (result.before.reason === 'before_contract') {
      assert.equal(result.classification, 'unsupported');
      assert.ok(result.applicability?.since);
      assert.deepEqual(result.after, result.before);
    } else if (result.before.status === 'pending') {
      assert.ok(readOnlyPairs.some(([, variant]) => variant === id));
      assert.equal(result.classification, 'pending');
      assert.ok(result.after.reason);
    } else assert.equal(result.classification, 'pass', JSON.stringify(result));
  }
  for (const id of [
    'permission.install',
    'permission.fields.multiline',
    'permission.fields.declaration',
    'permission.navigation.as-const',
    'permission.navigation.logical',
    'permission.readonly.clean',
    'permission.readonly.write',
    'date.save',
    'date.cancel',
    'date.unexpected-write',
  ]) {
    assert.ok(COMPARISON_CASE_IDS.includes(id), id);
  }
});

test('identical fixtures expose broken cancellation, a stale command and link churn without mutating either revision', async (t) => {
  const beforeRoot = revision(t);
  const candidateRoot = revision(t);
  const entry = 'skills/make-integration/SKILL.md';
  for (const root of [beforeRoot, candidateRoot]) {
    const text = readFileSync(join(root, entry), 'utf8');
    writeFileSync(join(root, entry), text + '\n[shared](./missing-both.md)\n');
  }
  change(beforeRoot, entry, '[shared]', '[removed](./only-before.md)\n[shared]');
  change(candidateRoot, entry, '[shared]', '\n\n[added](./only-after.md)\n[shared]');
  change(
    candidateRoot,
    'skills/makeui/scripts/date-field-acceptance.mjs',
    'writes.length === 0',
    'writes.length <= 1',
  );
  change(
    candidateRoot,
    'skills/make-app-permission/references/testing-and-audit.md',
    'node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"',
    'node "<skill-dir>/scripts/renamed.mjs" "<project-root>"',
  );
  const { cases } = await compare({ baseRoot: beforeRoot, candidateRoot, policy: {} });
  const byId = (id) => cases.find((item) => item.id === id);
  assert.equal(byId('date.save').classification, 'pass');
  assert.equal(byId('date.cancel').classification, 'pass');
  assert.equal(byId('date.unexpected-write').classification, 'regression');
  assert.equal(byId('permission.install').classification, 'regression');
  for (const [target, classification] of [
    ['only-before.md', 'fixed'],
    ['missing-both.md', 'existing'],
    ['only-after.md', 'regression'],
  ]) {
    assert.equal(
      cases.find((item) => (item.before.target ?? item.after.target)?.endsWith(target))?.classification,
      classification,
    );
  }
});

test('audit probes require observed work and distinguish unsupported mode from an invocation error', async () => {
  const { auditResult, permissions } = await import('../probes/permission.mjs');
  const probe = (id) => permissions.find((item) => item.id === 'permission.' + id);
  const clean = probe('readonly.clean');
  const cli = (status, stdout, stderr = '') => ({ status, stdout, stderr });
  assert.equal(auditResult(cli(0, 'status: PASS\n'), clean).status, 'incomplete');
  assert.equal(
    auditResult(cli(2, '', 'Unknown audit config key: recordWriteMode\n'), clean).status,
    'unsupported',
  );
  assert.equal(
    auditResult(cli(2, '', 'Unknown audit config key: recordWriteModel'), clean).status,
    'incomplete',
  );
  assert.equal(auditResult(cli(2, '', 'Cannot read config\n'), clean).status, 'incomplete');
  assert.equal(
    auditResult(cli(1, 'status: FAIL\n- wrong_check: expected error'), probe('readonly.write')).status,
    'fail',
  );
  assert.equal(auditResult(cli(0, 'status: PASS\n'), probe('install')).status, 'incomplete');
  assert.equal(
    auditResult(cli(0, 'status: PASS\nrecord write mode: read-only'), probe('readonly.write')).status,
    'fail',
  );
  const candidate = auditResult(
    cli(1, 'status: FAIL\n- read_only_host_has_write_surface: unexpected'),
    clean,
  );
  assert.equal(classify({ status: 'unsupported' }, candidate), 'new-failure');
});

test('navigation controls keep the paired entity collection and access props required by the shared contract', async () => {
  const { baselineFixture, permissions } = await import('../probes/permission.mjs');
  for (const probe of permissions.filter((item) => item.id.startsWith('permission.navigation.'))) {
    const { shell } = probe.change(baselineFixture(baseRoot));
    if (shell) assert.match(shell, /AppShell = \(\{ entities, access \}\)/);
  }
});

test('missing baseline fixture does not hide unrelated measurements or turn them into fixes', async (t) => {
  const before = revision(t);
  rmSync(join(before, 'skills/make-app-permission/scripts'), { recursive: true });
  const { cases } = await compare({ baseRoot: before, candidateRoot: baseRoot });
  assert.equal(cases.find((c) => c.id === 'permission.install').classification, 'incomplete');
  assert.equal(cases.find((c) => c.id === 'date.save').classification, 'pass');
});

const readOnlyPairs = [
  ['preset.inline', 'preset.options'],
  ['cache.local', 'cache.member'],
  ['foundation.tabs', 'foundation.make-tabs'],
  ['tabs.named', 'tabs.namespace'],
  ['state.direct', 'state.alias'],
].map((pair) => pair.map((name) => 'permission.readonly.' + name));

test('register five distinct read-only variants and their positive controls independently of discovery', async () => {
  const { permissions } = await import('../probes/permission.mjs');
  for (const [control, variant] of readOnlyPairs) {
    assert.ok(COMPARISON_CASE_IDS.includes(control), control);
    assert.ok(COMPARISON_CASE_IDS.includes(variant), variant);
    const left = permissions.find((item) => item.id === control);
    const right = permissions.find((item) => item.id === variant);
    assert.equal('permission.' + right.control, control);
    assert.notDeepEqual(left.change(), right.change());
  }
});

test('an unsupported capability is probed once, rejects need valid controls and an approved expectation', async (t) => {
  const legacy = revision(t),
    current = revision(t);
  const audit = 'skills/make-app-permission/scripts/audit-make-app-permission.mjs';
  const counter = join(legacy, 'attempts.txt');
  // Synthetic CLI isolates scheduling from whichever audit the checkout ships.
  const common = "import fs from 'node:fs'; const host=process.argv[2];";
  const accept =
    "console.log('create calls: checked=1; filtered=1; unproven=0; review=0\\nrecord write mode: read-only\\nstatus: PASS');";
  writeFileSync(
    join(legacy, audit),
    common +
      'if(process.argv.includes("--config")){fs.appendFileSync(' +
      JSON.stringify(counter) +
      ', "checked");console.error("Unknown audit config key: recordWriteMode");process.exit(2);}' +
      accept,
  );
  writeFileSync(
    join(current, audit),
    common +
      [
        "if (host.includes('readonly.foundation.')) {",
        "  const entry = fs.readFileSync(host+'/apps/ui/src/foundation/index.tsx','utf8');",
        "  if (!entry.includes('MakeTabs')) process.exit(3);",
        '}',
        'if (/readonly\\.(preset.options|cache.member|foundation.make-tabs|tabs.namespace|state.alias|state.direct)$/.test(host)) {',
        "  const file = /readonly\\.(cache|preset)\\./.test(host) ? 'service/src/example.js' : host.includes('readonly.foundation.') ? 'ui/src/AnalysisTabs.tsx' : 'ui/src/example.jsx';",
        "  console.log('status: FAIL\\n- read_only_host_has_write_surface: apps/'+file+':5: controlled refusal'); process.exit(1);",
        '}',
        accept,
      ].join('\n'),
  );
  const confirmedReadOnlyVariants = [readOnlyPairs[0][1]];
  const { cases } = await compare({
    baseRoot: legacy,
    candidateRoot: current,
    policy: { comparison: { confirmedReadOnlyVariants } },
  });
  const item = (id) => cases.find((c) => c.id === id);
  assert.equal(readFileSync(counter, 'utf8'), 'checked');
  for (const [control, variant] of readOnlyPairs) {
    assert.equal(item(control).before.capability, 'permission.readonly.clean');
    assert.equal(item(variant).before.status, 'unsupported');
    if (variant.endsWith('state.alias')) {
      assert.equal(item(variant).classification, 'incomplete');
    } else {
      assert.equal(item(control).after.status, 'pass');
      assert.equal(
        item(variant).classification,
        confirmedReadOnlyVariants.includes(variant) ? 'new-failure' : 'pending',
      );
      assert.equal(item(variant).after.exit, 1);
      if (item(variant).classification === 'pending') assert.ok(item(variant).after.reason);
    }
  }
});

test('confirmations are limited to unique variant identifiers', async () => {
  const id = 'permission.readonly.preset.options';
  for (const confirmedReadOnlyVariants of [id, ['*'], ['permission.readonly.clean'], [id, id]]) {
    await assert.rejects(
      compare({ baseRoot, candidateRoot: baseRoot, policy: { comparison: { confirmedReadOnlyVariants } } }),
      /confirmedReadOnlyVariants/,
    );
  }
});

test('a changed error needs confirmation before being treated as the same historical failure', () => {
  const failure = { status: 'fail', diagnostics: ['field_key_missing'] };
  assert.equal(classify(failure, { ...failure, diagnostics: ['unrelated'] }), 'incomplete');
  assert.equal(classify(failure, { ...failure }), 'existing');
});

test('等价的拒绝措辞和命令排版不会误报回归', async (t) => {
  const candidateRoot = revision(t);
  change(
    candidateRoot,
    'skills/makeui/scripts/date-field-acceptance.mjs',
    '取消不得产生任何持久化请求',
    '操作已取消，请勿保存',
  );
  change(
    candidateRoot,
    'skills/make-app-permission/references/testing-and-audit.md',
    'node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"',
    '# validate\n  node  \'<skill-dir>/scripts/audit-make-app-permission.mjs\' \\\n  "<project-root>" # cwd contains spaces',
  );
  const result = await compare({ baseRoot, candidateRoot });
  assert.deepEqual(
    result.cases
      .filter((row) => ['date.unexpected-write', 'permission.install'].includes(row.id))
      .map((row) => row.classification),
    ['pass', 'pass'],
  );
});

test('取消的正常对照也被拒绝时，不把意外写入拒绝当成有效证据', async (t) => {
  const candidateRoot = revision(t);
  change(candidateRoot, 'skills/makeui/scripts/date-field-acceptance.mjs', 'writes.length === 0', 'false');
  const { cases } = await compare({ baseRoot, candidateRoot });
  assert.equal(cases.find((row) => row.id === 'date.cancel').classification, 'regression');
  assert.equal(cases.find((row) => row.id === 'date.unexpected-write').classification, 'incomplete');
});

test('安装命令只匹配独立参数，不能用注释、其他命令、额外参数、错误路径充当有效说明', async () => {
  const { documentsAudit } = await import('../probes/permission.mjs');
  const cmd = 'node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"';
  const block = (body) => '```bash\n' + body + '\n```';
  for (const ok of [cmd, '# example\n' + cmd, cmd + '  # explanation', cmd.replace('node ', 'node\t  ')])
    assert.equal(documentsAudit(block(ok)), true, ok);
  for (const bad of [
    '# ' + cmd,
    'echo ' + cmd,
    cmd + ' --wrong',
    cmd.replace('scripts/', 'old/'),
    cmd.replaceAll('"', ''),
    cmd + ' && echo ok',
    'false\n' + cmd,
    cmd + ' #x\nexit 1',
    cmd.replace('node ', 'node# '),
  ])
    assert.equal(documentsAudit(block(bad)), false, bad);
});

test('安装实跑与前后对照共用可见命令，兼容围栏空格和行尾注释，不能用隐藏命令补缺', async (t) => {
  const { documentsAudit } = await import('../probes/permission.mjs');
  const { spawnSync } = await import('node:child_process');
  const candidateRoot = revision(t);
  const ref = 'skills/make-app-permission/references/testing-and-audit.md';
  const cmd = 'node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"';
  const guide = '```bash\n' + cmd + '\n```';
  const verify = () =>
    spawnSync(
      process.execPath,
      [
        join(baseRoot, 'scripts/test-permission-installed-guidance.mjs'),
        join(candidateRoot, 'skills/make-app-permission'),
      ],
      { cwd: candidateRoot, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 30000 },
    );
  const formatted = '``` bash\n' + cmd + ' # example\n```';
  change(candidateRoot, ref, guide, formatted);
  assert.equal(documentsAudit(formatted), true);
  const valid = verify();
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  const hidden = '<!--\n' + guide + '\n-->\n' + guide.replace('/scripts/', '/old/');
  change(candidateRoot, ref, formatted, hidden);
  assert.equal(documentsAudit(hidden), false);
  const broken = verify();
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /遗漏验证入口/);
  change(
    candidateRoot,
    ref,
    hidden,
    hidden.replace('old/audit-make-app-permission.mjs', 'scripts/renamed.mjs'),
  );
  const removed = verify();
  assert.equal(removed.status, 1);
  assert.match(removed.stdout, /遗漏验证入口/);
});
