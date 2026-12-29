import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { reviewScope } from '../skill-review/scope.mjs';

function snapshots(t, names = ['owner', 'reader', 'other']) {
  const temp = fs.mkdtempSync(join(tmpdir(), 'review scope '));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const base = join(temp, 'base');
  const candidate = join(temp, 'candidate');
  function write(file, content, root) {
    for (const folder of root ? [root] : [base, candidate]) {
      fs.mkdirSync(dirname(join(folder, file)), { recursive: true });
      fs.writeFileSync(join(folder, file), content);
    }
  }
  for (const name of names) write('skills/' + name + '/SKILL.md', '---\nname: ' + name + '\n---');
  return { base, candidate, temp, write, scope: (policy) => reviewScope(base, candidate, policy) };
}

test('两版交接取并集，声明和引用边去重，逆向传递在环中终止', (t) => {
  const { write, scope, candidate } = snapshots(t, ['owner', 'reader', 'ui', 'dashboard', 'other']);
  const spec = 'skills/owner/references/report spec.md';
  write(spec, '## 旧规则');
  write(spec, '## 新规则', candidate);
  write('skills/reader/SKILL.md', '[说明][guide]\n\n[guide]: <../owner/references/report spec.md#旧规则>');
  write('skills/ui/references/detail.md', '[示例](../../reader/SKILL.md "指引")');
  write('skills/dashboard/SKILL.md', '[消费](../ui/SKILL.md)\n[重复](../ui/SKILL.md)');
  assert.deepEqual(scope({ dependencies: { owner: ['dashboard'], ui: ['reader'] } }), {
    changed: [spec],
    affected: ['dashboard', 'owner', 'reader', 'ui'],
    edges: [
      { from: 'dashboard', to: 'ui' },
      { from: 'owner', to: 'dashboard' },
      { from: 'reader', to: 'owner' },
      { from: 'ui', to: 'reader' },
    ],
    expanded: false,
  });
});

test('编码路径与锚点正确归属，代码、外链、注释和未启用的引用不建边', (t) => {
  const { write, scope, candidate } = snapshots(t, ['alpha one', 'reader', 'other']);
  write(
    'skills/reader/SKILL.md',
    [
      '[说明](../alpha%20one/references/a%20b.md?mode=1#标题)',
      '`[示例](../other/SKILL.md)`',
      '~~~md',
      '[示例](../other/SKILL.md)',
      '~~~',
      '<!-- [注释](../other/SKILL.md) -->',
      '[外链](https://example.org/other/SKILL.md)',
      '[静态](//example.org/other/SKILL.md)',
      '[未用]: ../other/SKILL.md',
    ].join('\n'),
  );
  const file = 'skills/alpha one/references/a b.md';
  write(file, '# 标题');
  write(file, '# 重命名', candidate);
  assert.deepEqual(scope(), {
    changed: [file],
    affected: ['alpha one', 'reader'],
    edges: [{ from: 'reader', to: 'alpha one' }],
    expanded: false,
  });
});

test('提供者改名与入口删除保留旧名称、旧边及新边，入口变更扩大范围', (t) => {
  const { write, scope, base, candidate } = snapshots(t);
  const ref = 'skills/reader/references/contract.md';
  write(ref, '[说明](../../owner/SKILL.md)', base);
  fs.renameSync(join(candidate, 'skills/owner'), join(candidate, 'skills/provider'));
  write(ref, '[说明](../../provider/SKILL.md)', candidate);
  assert.deepEqual(scope(), {
    changed: ['skills/owner/SKILL.md', 'skills/provider/SKILL.md', ref],
    affected: ['other', 'owner', 'provider', 'reader'],
    edges: [
      { from: 'reader', to: 'owner' },
      { from: 'reader', to: 'provider' },
    ],
    expanded: true,
  });
});

test('同字节改执行位、二进制改动及新增删除均可见，排除仓库外与缓存', (t) => {
  const { write, scope, base, candidate } = snapshots(t);
  const script = 'skills/owner/scripts/run.sh';
  write(script, 'echo ok');
  fs.chmodSync(join(base, script), 0o644);
  fs.chmodSync(join(candidate, script), 0o755);
  const icon = 'skills/owner/assets/icon.png';
  write(icon, Buffer.from([0xff]), base);
  write(icon, Buffer.from([0xfe]), candidate);
  write('skills/owner/old', 'old', base);
  write('skills/owner/new', 'new', candidate);
  for (const file of [
    '.git/HEAD',
    'docs/local.md',
    'scripts/.cache/info',
    'ci/node_modules/x',
    'skills/reader/.tmp/log',
  ]) {
    write(file, 'ignored', candidate);
  }
  assert.deepEqual(scope({ dependencies: { reader: ['owner'] } }), {
    changed: [icon, 'skills/owner/new', 'skills/owner/old', script],
    affected: ['owner', 'reader'],
    edges: [{ from: 'reader', to: 'owner' }],
    expanded: false,
  });
});

test('公共配置、入口或边界不清时覆盖所有单元，完全相同快照无受影响项', (t) => {
  const { write, scope, base, candidate } = snapshots(t);
  assert.deepEqual(scope(), { changed: [], affected: [], edges: [], expanded: false });
  for (const file of [
    'README.md',
    'scripts/release.mjs',
    'ci/contracts.yml',
    '.github/workflows/build.yml',
    'skills/shared.md',
    'skills/owner/SKILL.md',
  ]) {
    write(file, 'new', candidate);
    assert.deepEqual(scope(), {
      changed: [file],
      affected: ['other', 'owner', 'reader'],
      edges: [],
      expanded: true,
    });
    write(file, 'new', base);
  }
  for (const href of ['../bad%ZZ/doc.md', '../../outside.md', '../unknown/doc.md']) {
    write('skills/owner/guide.md', '[引用](' + href + ')', candidate);
    assert.equal(scope().expanded, true);
    assert.deepEqual(scope().affected, ['other', 'owner', 'reader']);
  }
});

test('不经软链读取其他目录或构造外部边，工作流祖先目录也受保护', (t) => {
  const { write, scope, temp, candidate, base } = snapshots(t);
  write('outside/workflows/external.yml', 'hidden', temp);
  write('outside/guide.md', '[外部](../other/SKILL.md)', temp);
  fs.symlinkSync(join(temp, 'outside'), join(candidate, '.github'));
  fs.symlinkSync(join(temp, 'outside'), join(candidate, 'skills/reader/leak'));
  fs.symlinkSync(join(temp, 'outside/guide.md'), join(candidate, 'skills/reader/trap.md'));
  assert.deepEqual(scope(), {
    changed: ['.github', 'skills/reader/leak', 'skills/reader/trap.md'],
    affected: ['other', 'owner', 'reader'],
    edges: [],
    expanded: true,
  });
  fs.symlinkSync(base, join(temp, 'root-link'));
  assert.throws(() => reviewScope(join(temp, 'root-link'), candidate));
});

test('根软链末尾的斜杠不能绕过边界，缺少入口的新目录不能缩小影响范围', (t) => {
  const { write, scope, temp, candidate, base } = snapshots(t);
  fs.symlinkSync(base, join(temp, 'directory-link'));
  assert.throws(() => reviewScope(join(temp, 'directory-link') + '/', candidate));
  write('skills/unregistered/guide.md', 'new', candidate);
  assert.equal(scope().expanded, true);
  assert.deepEqual(scope().affected, ['other', 'owner', 'reader', 'unregistered']);
});

test('嵌套标签与带括号的目标共用分发解析，保留未改动的引用方', (t) => {
  const { write, scope, candidate } = snapshots(t);
  const target = 'skills/owner/references/guide(v2).md';
  write(target, 'old');
  write(target, 'new', candidate);
  write('skills/reader/SKILL.md', '[see [guide]](../owner/references/guide(v2).md)');
  assert.deepEqual(scope().affected, ['owner', 'reader']);
});

test('未改动的多级列表消费方仍纳入评审，代码示例不影响范围', (t) => {
  const { write, scope, candidate } = snapshots(t);
  const file = 'skills/owner/references/guide.md';
  write(file, 'v1');
  fs.unlinkSync(join(candidate, file));
  write('skills/reader/SKILL.md', '1. 一级\n   - 二级\n\n    [交接](../owner/references/guide.md)');
  write('skills/other/SKILL.md', '- 外层\n  - 内层\n    ~~~\n    [示例](../owner/SKILL.md)\n    ~~~');
  assert.deepEqual(scope(), {
    changed: [file],
    affected: ['owner', 'reader'],
    edges: [{ from: 'reader', to: 'owner' }],
    expanded: false,
  });
});
