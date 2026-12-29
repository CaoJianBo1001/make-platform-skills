import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { reviewSkill } from '../skill-review/checker.mjs';

const description =
  'Use when reviewing sample inventory columns, labels, filtering, paging, layout and detail navigation. Does not own the storage adapter.';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill checker '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  const unit = (name, body = '', info = description) => {
    write(
      name + '/SKILL.md',
      `---\nname: ${name}\nmetadata:\n  version: 1.0.0\ndescription: ${info}\n---\n${body}`,
    );
    write(
      name + '/agents/openai.yaml',
      `interface:\n  short_description: "Check inventory column details"\n  default_prompt: "Use $${name} for this inventory"`,
    );
    return path.join(root, name);
  };
  return { root, write, unit };
}
const codes = (dir, relatedDirs) => reviewSkill(dir, { relatedDirs }).findings.map((row) => row.code);

test('保留公司版本元数据，支持多行描述、中文边界和正文引用', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit(
    'reader',
    'Read `references/chart.md`',
    '>\n  ' + description.replace(' Does not', '\n  Does not'),
  );
  write('reader/references/chart.md', '# Chart');
  assert.deepEqual(codes(dir), []);
  unit(
    'reader',
    '见 `references/chart.md`',
    '适用于选择和展示统计报表，范围包含名称、过滤项、查询分组和日期区间。若需要修改原始记录或调用存储服务，交给有明确授权的编辑功能实现。本工具不负责写入、删除及撤销业务记录。',
  );
  assert.deepEqual(codes(dir), []);
});

test('识别入口缺失、目录名不符、非标准字段和触发信息缺失', (t) => {
  const { root, unit, write } = fixture(t);
  const dir = unit('reader');
  fs.rmSync(path.join(dir, 'SKILL.md'));
  assert.deepEqual(codes(dir), ['skill-md-missing']);
  write('reader/SKILL.md', '---\nname: altered\nversion: 1.0.0\ntags: tests\n---\n');
  const report = reviewSkill(dir);
  assert.equal(report.summary.Critical, 2);
  assert.deepEqual(
    report.findings.filter((r) => r.code === 'frontmatter-nonstandard-key').map((r) => r.evidence),
    ['tags'],
  );
  assert.ok(codes(dir).includes('skill-name-folder-mismatch'));
  assert.ok(codes(dir).includes('frontmatter-description-missing'));
  unit('reader', '', 'A small helper');
  for (const code of [
    'description-too-short',
    'description-missing-trigger',
    'description-missing-boundary',
  ]) {
    assert.ok(codes(dir).includes(code));
  }
  assert.deepEqual(codes(path.join(root, 'absent')), ['skill-dir-missing']);
});

test('跨 Skill 相对路径、代码块与外部 URL 不截为本地孤立引用，本地明确缺项另报', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit(
    'reader',
    [
      '[命令](../writer/references/guide.md#读取)',
      '`../writer/references/chart.md`',
      '[网页](https://example.org/references/guide.md)',
      '~~~',
      '示例 `references/absent.md`',
      '~~~',
      '<!-- `references/draft.md` -->',
      '[说明](references/doc.md)',
    ].join('\n'),
  );
  write('reader/references/doc.md', '[跨目录](../../writer/references/guide.md#读取)');
  unit('writer', '`references/guide.md`');
  write('writer/references/guide.md', '## 读取');
  assert.deepEqual(codes(dir), []);
  unit('reader', '`references/absent.md#读取`');
  assert.deepEqual(
    reviewSkill(dir)
      .findings.filter((f) => f.code === 'broken-local-reference')
      .map((f) => f.evidence),
    ['references/absent.md'],
  );
  assert.ok(codes(dir).includes('unlinked-reference'));
});

test('检查随包脚本的使用方式，不执行脚本，不要求 node 入口和数据文件可直接启动', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit('reader', '```bash\nnode ./scripts/check.mjs\n```');
  const file = write('reader/scripts/check.mjs', 'throw Error("not for execution")');
  fs.chmodSync(file, 0o644);
  write('reader/scripts/sample.json', '{}');
  assert.deepEqual(codes(dir), []);
  unit('reader', '```sh\n./scripts/check.mjs\n```');
  assert.deepEqual(codes(dir), ['script-not-executable']);
  write('reader/scripts/check.mjs', '#!/usr/bin/env node\nthrow Error("not for execution")');
  fs.chmodSync(file, 0o755);
  assert.deepEqual(codes(dir), []);
  write('reader/scripts/check.mjs', ' ');
  assert.deepEqual(codes(dir), ['empty-script']);
});

test('同域词汇重叠只提示人工核对，显式交接可消除，关联入口缺失单列', (t) => {
  const { unit, root } = fixture(t);
  const dir = unit('reader');
  const peer = unit('catalog');
  assert.deepEqual(codes(dir, [peer]), ['related-skill-overlap-without-handoff']);
  unit('catalog', 'Delegate reading to $reader.');
  assert.deepEqual(codes(dir, [peer]), []);
  assert.deepEqual(codes(dir, [path.join(root, 'missing')]), ['related-skill-missing-skill-md']);
});

test('只读当前树内的普通文件，不跟随资源、入口或关联目录的软链', (t) => {
  const { unit, root, write } = fixture(t);
  const dir = unit('reader');
  const other = unit('other');
  const alias = path.join(root, 'alias');
  fs.symlinkSync(other, alias);
  fs.symlinkSync(other, path.join(dir, 'references'));
  write('other/guide.md', '`references/outside.md`');
  assert.deepEqual(codes(dir, [alias]), ['related-skill-missing-skill-md']);
  const entry = path.join(dir, 'SKILL.md');
  fs.rmSync(entry);
  fs.symlinkSync(path.join(other, 'SKILL.md'), entry);
  assert.deepEqual(codes(dir), ['skill-md-missing']);
});

test('Agent 元数据中的 Skill 名必须完整匹配，兼容单引号和普通标量', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit('reader');
  write(
    'reader/agents/openai.yaml',
    "interface:\n  short_description: Tiny\n  default_prompt: 'Use $reader-addon for this'\n",
  );
  assert.deepEqual(codes(dir), [
    'openai-yaml-default-prompt-missing-skill',
    'openai-yaml-short-description-length',
  ]);
});

test('同一段落中禁止和必须指向不同动作时不提示，同一动作的相反约束需要核对', (t) => {
  const { unit } = fixture(t);
  const key = 'possible-conflicting-modals';
  for (const body of [
    'Must save changes. Do not remove records.',
    '必须保留表单值，禁止重复提交。',
    'You must not publish. Never publish.',
  ]) {
    assert.equal(codes(unit('reader', body)).includes(key), false, body);
  }
  for (const body of [
    'Must save changes. Do not save changes.',
    '必须保留表单值。禁止保留表单值。',
    'You must publish. You must not publish.',
  ]) {
    assert.ok(codes(unit('reader', body)).includes(key), body);
  }
});

test('关联目录只从同一安装树的同级目录读取，注释不能改变声明名和触发条件', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit('reader');
  const elsewhere = unit('nested/peer');
  write('reader/SKILL.md', `---\nname: reader # not the name\ndescription: ${description}\n---\n`);
  assert.deepEqual(codes(dir, [elsewhere]), ['related-skill-missing-skill-md']);
});

test('大小写不一致的入口文件不能充当 SKILL.md', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'skill case '));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  fs.writeFileSync(path.join(temp, 'skill.md'), '---\nname: sample\n---');
  assert.ok(codes(temp).includes('skill-md-missing'));
});

test('Agent 配置按 interface 的 YAML 值核对，缺省、空值、错误类型与错误调用分开处理', (t) => {
  const { unit, write } = fixture(t);
  const dir = unit('reader');
  const check = (yaml) => {
    write('reader/agents/openai.yaml', yaml);
    return codes(dir);
  };
  assert.deepEqual(check('interface:\n  default_prompt: >- # menu\n    Use $reader now\n'), []);
  assert.deepEqual(check('interface: { default_prompt: "Use $reader now" }'), []);
  assert.deepEqual(check('interface: {}\nother: {default_prompt: "$other"}'), []);
  for (const prompt of ['""', 'null', '[]', '"    "'])
    assert.deepEqual(check('interface:\n  default_prompt: ' + prompt), [
      'openai-yaml-default-prompt-invalid',
    ]);
  for (const prompt of ['$reader-tools', '$$reader', '$reader_2', '$other'])
    assert.deepEqual(check('interface: {default_prompt: "' + prompt + '"}'), [
      'openai-yaml-default-prompt-missing-skill',
    ]);
  assert.deepEqual(check('interface: [\n'), ['openai-yaml-invalid']);
  assert.deepEqual(
    check('interface:\n  short_description: >- # note\n    Review inventory records and fields'),
    [],
  );
});
