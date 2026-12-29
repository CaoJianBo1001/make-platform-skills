import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkDistribution } from '../check-distribution.mjs';

function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'distribution fixture '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, contents) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };
  const unit = (directory, body = '', name = directory) =>
    write(`skills/${directory}/SKILL.md`, `---\nname: ${name}\n---\n${body}\n`);
  return { root, write, unit, scan: (policy) => checkDistribution(root, policy) };
}

test('最低保留清单不限制新单元，完整分发可解析跨单元链接、引用式锚点和随包文件', (t) => {
  const { unit, write, scan } = repository(t);
  unit('reader', '[说明][spec]\n\n[spec]: ../new-skill/references/guide.md#用法-1');
  unit('new-skill', '[脚本](scripts/run.mjs)\n\n~~~\n[示意](absent.md)\n~~~');
  write('skills/new-skill/references/guide.md', '## 用法\n\n## 用法\n');
  write('skills/new-skill/scripts/run.mjs', 'throw new Error("检查分发不应执行随包脚本")');
  const result = scan({
    requiredUnits: ['reader'],
    requiredAssets: ['skills/new-skill/scripts/run.mjs'],
    dependencies: { reader: ['new-skill'] },
  });
  assert.deepEqual(result.units, ['new-skill', 'reader']);
  assert.equal(result.documents, 3);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('#170 回放：提供方仅改标题时发现未改消费者的断链，修正链接后恢复', (t) => {
  const { unit, write, scan } = repository(t);
  unit('make-app-service');
  unit('make-ai-assistant');
  const consumer = 'skills/make-app-service/references/service-api-contracts.md';
  const provider = 'skills/make-ai-assistant/references/make-app-protocol.md';
  const target = '../../make-ai-assistant/references/make-app-protocol.md#响应';
  write(consumer, `[协议](${target})`);
  write(provider, '## 响应\n');
  assert.deepEqual(scan().issues, []);
  write(provider, '## 响应与错误边界\n');
  const { issues } = scan();
  assert.equal(issues.length, 1);
  assert.equal(issues[0].reason, 'missing_link_anchor');
  assert.equal(issues[0].location, `${consumer}:1`);
  assert.equal(issues[0].target, target);
  write(consumer, `[协议](${target}与错误边界)`);
  assert.deepEqual(scan().issues, []);
});

test('指纹不依赖临时目录或行号，相同源目标多次失效逐次保留，新增可区分', (t) => {
  const { unit, scan } = repository(t);
  const link = '[说明](missing.md)';
  unit('reader', link);
  const [first] = scan().issues;
  assert.ok(first.id);
  unit('reader', `\n\n${link} ${link}\n${link}`);
  const { issues } = scan();
  assert.equal(issues.length, 3);
  assert.equal(issues[0].id, first.id);
  assert.notEqual(issues[0].location, first.location);
  assert.equal(new Set(issues.map((issue) => issue.id)).size, 3);
  assert.deepEqual(scan().issues, issues);
});

test('声明单元被删除、硬依赖断开、未声明的反向链接断裂均可见', (t) => {
  const { root, unit, scan } = repository(t);
  unit('reader');
  unit('other', '[入口](../provider/SKILL.md)');
  unit('provider');
  const policy = { requiredUnits: ['provider'], dependencies: { reader: ['provider'] } };
  assert.deepEqual(scan(policy).issues, []);
  fs.rmSync(path.join(root, 'skills/provider'), { recursive: true });
  const { issues } = scan(policy);
  assert.ok(issues.some((issue) => issue.reason === 'missing_unit' && issue.target === 'provider'));
  assert.ok(
    issues.some(
      (issue) => issue.reason === 'missing_dependency' && issue.location === 'skills/reader/SKILL.md',
    ),
  );
  assert.ok(
    issues.some(
      (issue) => issue.reason === 'missing_link_target' && issue.location === 'skills/other/SKILL.md:4',
    ),
  );
});

test('缺少分发根、空目录、无入口、空名和重名不能静默漏掉', (t) => {
  const { root, unit, write, scan } = repository(t);
  assert.equal(scan().issues[0].reason, 'missing_skills_root');
  fs.mkdirSync(path.join(root, 'skills'));
  assert.equal(scan().issues[0].reason, 'empty_distribution');
  write('skills/partial/references/info.md', '# 无入口');
  unit('incomplete', '', '""');
  unit('original');
  unit('second', '', '"original" # 名称');
  const reasons = scan().issues.map((issue) => issue.reason);
  assert.ok(reasons.includes('missing_entry'));
  assert.ok(reasons.includes('missing_name'));
  assert.ok(reasons.includes('duplicate_name'));
});

test('声明资产须为分发内真实文件，仓库级资源不能填补缺失，链接也不得越界', (t) => {
  const { unit, write, scan } = repository(t);
  unit('reader', '[外部](../../README.md)\n[引用](assets/%E5%90%88%E5%90%8C.md)');
  write('README.md', '仓库根');
  write('skills/reader/assets/合同.md', '# 合同');
  const { issues } = scan({
    requiredAssets: [
      'skills/reader/assets/合同.md',
      'skills/reader/assets',
      'skills/reader/scripts/absent.mjs',
      'skills/reader/../../README.md',
    ],
  });
  assert.deepEqual(
    issues
      .filter((issue) => issue.reason === 'missing_asset')
      .map((issue) => issue.target)
      .sort(),
    ['skills/reader/assets', 'skills/reader/scripts/absent.mjs'],
  );
  assert.ok(issues.some((issue) => issue.reason === 'invalid_asset_path'));
  assert.ok(issues.some((issue) => issue.reason === 'outside_skills_root'));
  assert.equal(issues.length, 4);
});

test('分发根、单元目录、子目录和单个文件的软链均不跟随至外部', (t) => {
  const { root, unit, write, scan } = repository(t);
  const link = (source, destination) => fs.symlinkSync(source, path.join(root, destination));
  write('outside/SKILL.md', '---\nname: hidden\n---\n[未分发](missing.md)');
  link('outside', 'skills');
  assert.equal(scan().issues[0].reason, 'unsupported_symlink');
  fs.unlinkSync(path.join(root, 'skills'));
  unit('reader');
  link('../outside', 'skills/alias');
  link('../../outside', 'skills/reader/assets');
  link('../../outside/SKILL.md', 'skills/reader/guide.md');
  const result = scan();
  assert.deepEqual(result.units, ['reader']);
  assert.equal(result.documents, 1);
  assert.equal(result.issues.length, 3);
  assert.ok(result.issues.every((issue) => issue.reason === 'unsupported_symlink'));
});

test('配置类型错误须显式中止，不可默认为已检查', (t) => {
  const { unit, scan } = repository(t);
  unit('reader');
  for (const policy of [
    { requiredUnits: 'reader' },
    { requiredAssets: [false] },
    { dependencies: { reader: 'provider' } },
  ])
    assert.throws(() => scan(policy), TypeError);
});

test('提供方入口被删除后，残留的引用文件无法在实际分发布局中使用', (t) => {
  const { root, unit, write, scan } = repository(t);
  unit('reader', '[说明](../provider/references/guide.md)');
  unit('provider');
  write('skills/provider/references/guide.md', '# 说明');
  assert.deepEqual(scan().issues, []);
  fs.unlinkSync(path.join(root, 'skills/provider/SKILL.md'));
  const { units, issues } = scan();
  assert.deepEqual(units, ['reader']);
  assert.ok(issues.some((issue) => issue.reason === 'missing_entry'));
  assert.ok(issues.some((issue) => issue.reason === 'missing_link_target'));
});

test('配对括号、转义括号、尖括号和嵌套标签不截断合法目标，缺失时指向同一文件', (t) => {
  const { unit, write, scan } = repository(t);
  const destination = 'references/route(v2).md#details';
  const samples = [
    '[guide](' + destination + ')',
    '[guide](<' + destination + '>)',
    '[see [guide]](references/route\\(v2\\).md#details)',
    '[see [guide]]( ' + destination + ' "title" )',
    '[see [guide]][route]',
  ];
  unit('reader', samples.join('\r\n') + '\r\n\r\n[route]: ' + destination);
  assert.deepEqual(
    scan().issues.map(({ target, location }) => [target, location]),
    samples.map((_, i) => [destination, 'skills/reader/SKILL.md:' + (4 + i)]),
  );
  write('skills/reader/references/route(v2).md', '## Details');
  assert.deepEqual(scan().issues, []);
});

test('标签配平不吞掉嵌套图片、独立相邻链接，忽略转义、代码示例和未闭合目的地', (t) => {
  const { unit, scan } = repository(t);
  unit(
    'reader',
    [
      '[see [guide]](../missing-module/SKILL.md)[also](next.md)',
      '[![photo](img.png)](album(1).md)',
      '\\[example](escaped.md)',
      '[broken](wrong(unclosed.md)',
      '[prefix [real](child.md)](not-a-link.md)',
      '`[see [example]](code.md)`',
    ].join('\n'),
  );
  assert.deepEqual(
    scan()
      .issues.map(({ target }) => target)
      .sort(),
    ['../missing-module/SKILL.md', 'album(1).md', 'child.md', 'img.png', 'next.md'],
  );
});

test('跨单元、目录名、文件名与声明资产逐段匹配真实大小写', (t) => {
  const { unit, write, scan } = repository(t);
  const targets = ['Provider/guides/doc.md', 'provider/Guides/doc.md', 'provider/guides/Doc.md'];
  unit('reader', [...targets, 'provider/guides/doc.md'].map((file) => '[guide](../' + file + ')').join('\n'));
  unit('provider');
  write('skills/provider/guides/doc.md', 'guide');
  write('skills/wrong/skill.md', '---\nname: wrong\n---');
  const { issues } = scan({
    requiredAssets: [...targets, 'provider/guides/doc.md'].map((f) => 'skills/' + f),
  });
  const reported = (code) => issues.filter((row) => row.reason === code).map((row) => row.target);
  assert.deepEqual(
    reported('missing_link_target'),
    targets.map((f) => '../' + f),
  );
  assert.deepEqual(
    reported('missing_asset'),
    targets.map((f) => 'skills/' + f),
  );
  assert.deepEqual(reported('missing_entry'), ['wrong']);
});

test('不可分发缓存内文件不满足链接和契约，即便磁盘上存在', (t) => {
  const { unit, write, scan } = repository(t);
  const file = 'assets/.tmp/example.md';
  unit('reader', '[guide](' + file + ')');
  write('skills/reader/' + file, 'not a packaged asset');
  const { issues } = scan({ requiredAssets: ['skills/reader/' + file] });
  assert.deepEqual(issues.map((row) => row.reason).sort(), ['missing_asset', 'missing_link_target']);
});

test('Markdown 扩展名不区分大小写，文档中的目标地址和锚点仍区分大小写', (t) => {
  const { unit, write, scan } = repository(t);
  unit('reader', '[see\n[guide]](doc.MD#details (title))');
  write('skills/reader/doc.MD', '## Details\n\n[next](missing.md)');
  assert.deepEqual(
    scan().issues.map((issue) => issue.target),
    ['missing.md'],
  );
  write('skills/reader/doc.MD', '## Renamed');
  assert.deepEqual(
    scan().issues.map((issue) => issue.reason),
    ['missing_link_anchor'],
  );
  write('skills/reader/doc.MD', '## Details');
  assert.deepEqual(scan().issues, []);
});

test('标签可跨行，但不可越过空段落或围栏连接下一段文字', (t) => {
  const { unit, scan } = repository(t);
  unit(
    'reader',
    '[first\r\n\r\n](not-a-link.md)\n[second\n \t\n](another.md)\n[third\n~~~\ncode\n~~~\n](sample.md)',
  );
  assert.deepEqual(scan().issues, []);
});

test('换行的引用定义无需强制缩进，孤立缩进代码不能当作分发链接', (t) => {
  const { unit, scan } = repository(t);
  for (const indent of ['', '  ']) {
    unit('guide', '[guide][g]\n\n[g]:\n' + indent + 'missing.md');
    assert.deepEqual(
      scan().issues.map((row) => row.target),
      ['missing.md'],
    );
  }
  unit('guide', '\n    [code](sample.md)\n\t[code](another.md)\n\n[real](missing.md)');
  assert.deepEqual(
    scan().issues.map((row) => row.target),
    ['missing.md'],
  );
  unit('guide', 'A continued paragraph\n    [real](continued.md)\n\n- List\n\n    [real](item.md)');
  assert.deepEqual(
    scan().issues.map((row) => row.target),
    ['continued.md', 'item.md'],
  );
});

test('嵌套列表按当前正文列区分真实续段与缩进代码，删除目标后保留准确行号', (t) => {
  const { root, unit, write, scan } = repository(t);
  const target = '../provider/references/guide.md';
  const link = '[指南](' + target + ')';
  const file = 'skills/provider/references/guide.md';
  unit('provider');
  write(file, '# 指南');
  unit('reader', [
    '1. 父项', '   - 子项', '', '    ' + link, '', '       [代码](missing.md)',
    '', '- 一级', '  - 二级', '    - 三级', '', '        ' + link, '', '          [代码](missing.md)',
    '', '    [参考][entry]', '', '    [entry]: ' + target, '', '\t' + link, '', '\t\t[代码](missing.md)',
    '', '已退出列表', '', '    [代码](missing.md)',
  ].join('\r\n'));
  assert.deepEqual(scan().issues, []);
  fs.unlinkSync(path.join(root, file));
  assert.deepEqual(
    scan().issues.map(({ reason, target, location }) => [reason, target, location]),
    [7, 15, 19, 23].map((line) => ['missing_link_target', target, 'skills/reader/SKILL.md:' + line]),
  );
});

test('列表围栏只遮蔽本级代码，短围栏、换项和返回父级时不吞掉真实链接', (t) => {
  const { unit, scan } = repository(t);
  for (const fence of ['~~~~', '````']) {
    unit('reader', [
      '- 父项', '  - 子项', '    ' + fence + 'md', '    [示例](sample.md)',
      '    ' + fence.slice(1), '    [仍在代码内](sample.md)', '    ' + fence,
      '    [子项](child.md)', '  - ' + fence, '    [示例](sample.md)',
      '  [父项](parent.md)', '', '-     [缩进代码](sample.md)', '', '[正文](real.md)',
    ].join('\n'));
    assert.deepEqual(scan().issues.map(({ target }) => target), ['child.md', 'parent.md', 'real.md']);
  }
});

test('列表中的未缩进段落续行保留父级，不能中断段落的编号不另起层级', (t) => {
  const { unit, scan } = repository(t);
  unit('reader', [
    '- 一级', '  - 二级', '段落延续', '', '      [真实](nested.md)',
    '', '  父级', '  9. 编号说明', '', '      [示例](sample.md)',
  ].join('\n'));
  assert.deepEqual(scan().issues.map(({ target }) => target), ['nested.md']);
});

test('同级有序项可继续编号，分隔线不会被解析为多级列表', (t) => {
  const { unit, scan } = repository(t);
  unit('reader', [
    '1. 一级', '   1. 子项', '   2. 同级子项', '', '       [真实](sibling.md)',
    '', '   3. ~~~md', '      [代码](sample.md)', '      ~~~', '',
    '   * * *', '', '       [仍是代码](sample.md)', '', '[正文](real.md)',
  ].join('\n'));
  assert.deepEqual(scan().issues.map(({ target }) => target), ['sibling.md', 'real.md']);
});

test('裸列表标记不打断正文，空项后的空行结束该项，真实子项仍可续段', (t) => {
  const { unit, scan } = repository(t);
  for (const marker of ['-', '+', '*', '1.', '1)', '2.']) {
    for (const gap of ['\n', '\n\n']) {
      unit('reader', '- 一级\n  - 二级' + gap + '    ' + marker + '\n\n        [代码](sample.md)');
      assert.deepEqual(scan().issues, [], JSON.stringify({ marker, gap }));
    }
  }
  unit('reader', '- 一级\n  - 二级\n    -\n        [代码](sample.md)');
  assert.deepEqual(scan().issues, []);
  unit('reader', '- 一级\n  - 二级\n    - 三级\n\n        [链接](real.md)\n\n-\n    [链接](next.md)');
  assert.deepEqual(scan().issues.map(({ target }) => target), ['real.md', 'next.md']);
});

test('引用标题后未继续引用的缩进代码不算链接，正文可延续并保留真实引用', (t) => {
  const { unit, scan } = repository(t);
  for (const quote of ['> ### 标题', '>## 标题', '> > # 标题']) {
    unit('reader', [
      '- 一级', '  - 二级', '', '    ' + quote, '        [代码](sample.md)',
      '', '    ' + quote, '       [列表正文](real.md)',
      '', '    > 引用正文', '        [延续](lazy.md)',
      '', '    ' + quote, '    > [仍在引用](quoted.md)',
    ].join('\n'));
    assert.deepEqual(scan().issues.map(({ target }) => target), ['real.md', 'lazy.md', 'quoted.md'], quote);
  }
});

test('引用结束后可直接另起任意编号的列表，续段链接与代码按新层级区分', (t) => {
  const { unit, write, scan } = repository(t);
  const file = 'skills/reader/references/steps.md';
  unit('reader', '[安装](references/steps.md)');
  for (const [prefix, marker, indent] of [
    ['1. 准备\n\n> 注意版本', '2.', ''],
    ['1. 准备\n\n> 注意版本\n', '2.', ''],
    ['> 注意版本\n省略引用标记的续行', '12)', ''],
    ['- 父项\n  > > 引用', '3.', '  '],
  ]) {
    const body = indent + ' '.repeat(marker.length + 1);
    const lines = [
      ...prefix.split('\n'), indent + marker + ' 安装依赖', '',
      body + ' [说明](guide.md)', '', body + '    [代码](sample.md)',
    ];
    write(file, lines.join('\r\n'));
    assert.deepEqual(
      scan().issues.map(({ reason, target, location }) => [reason, target, location]),
      [['missing_link_target', 'guide.md', file + ':' + (lines.length - 2)]],
      prefix,
    );
  }
  write('skills/reader/references/guide.md', '# 指南');
  assert.deepEqual(scan().issues, []);
});

test('引用中的懒续行保留真实链接，同段编号不新开列表，引用内外代码互不干扰', (t) => {
  const { unit, scan } = repository(t);
  unit('reader', [
    '> 说明', '    [续行](lazy.md)', '> 2. 同一段中的编号', '>', '>     [引用内代码](sample.md)',
    '', '- 已结束的列表', '> 新引用', '', '    [引用外代码](sample.md)',
    '', '> > 嵌套说明', '> 8) 引用中的列表', '>', '>     [链接](item.md)',
    '>', '>        [列表内代码](sample.md)',
    '', '> ~~~md', '> [引用围栏](sample.md)', '2. 引用结束', '', '    [链接](real.md)',
    '', '普通段落', '2. 仍属段落', '', '    [代码](sample.md)',
  ].join('\n'));
  assert.deepEqual(scan().issues.map(({ target }) => target), ['lazy.md', 'item.md', 'real.md']);
});
