import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../skills/${path}`, import.meta.url), 'utf8');
const emptyValueHeading = '新项目表单空值的保存与回显';

test('新项目的表单、编辑、默认值和 Service 组包共用空值指引', () => {
  for (const file of [
    'makeui/SKILL.md',
    'makeui/references/mobile-form-controls.md',
    'makeui/references/record-drafts-and-defaults.md',
    'makeui/references/record-page-patterns.md',
    'make-app-service/SKILL.md',
    'make-app-approval/references/initiation-contract.md',
  ]) {
    assert.ok(read(file).includes(`component-usage.md#${emptyValueHeading}`),
      `${file} 缺少统一空值指引的链接`);
  }
});

test('生成指引的 JSON 示例区分文本、非文本、主动清空和未改字段', () => {
  const guide = read('makeui/references/component-usage.md');
  const section = guide.split(`### ${emptyValueHeading}\n`)[1]?.split('\n##')[0];
  assert.ok(section, '缺少新项目表单空值指引');
  assert.match(section, /只有 `Text`、`TextArea`、`RichText` 允许传空字符串 `""`[^\n]*其余字段提交空值时传 JSON `null`/);
  assert.match(section, /仍沿用[^\n]*必填校验/);
  assert.match(section, /多选[^\n]*缺少字段[^\n]*\[\]/);
  assert.match(section, /存量项目[^\n]*原有/);

  const data = [...section.matchAll(/^\| [^|]+ \| `(\{.*\})` \|$/gm)]
    .map(([, example]) => JSON.parse(example));
  assert.deepEqual(data, [
    { title: '', notes: '', description: '' },
    { endDate: null, amount: null, website: null, tags: null },
    { attachments: null },
    { tags: null },
    { title: '改名' },
    { tags: ['active'], amount: 0, enabled: false },
  ]);
});

test('审批新建附件区分可选留空和有值预上传', () => {
  const fields = read('makeui/references/component-usage.md');
  const approval = read('make-app-approval/references/initiation-contract.md');
  const fileDesign = read('makedsl/references/FileFieldDesign.md');
  assert.match(fields, /File fields are mode-sensitive\.[^\n]*optional[^\n]*`null`/);
  assert.match(approval, /可选附件留空[^\n]*`null`[^\n]*有附件[^\n]*附件数组/);
  assert.match(fileDesign, /创建或单条更新 Record 时[^\n]*允许留空的 FileField[^\n]*显式传 JSON `null`/);
  assert.match(fileDesign, /文件上传接口的响应仍为附件数组/);
  assert.doesNotMatch(fileDesign, /公开值始终是附件数组/);
});

test('Service 和审批 Skill 在 makeui 未安装或缺少章节时各自有可用指引', () => {
  const service = read('make-app-service/SKILL.md');
  const standalone = service.split('\n').find(line => line.startsWith('生成新 App 的记录保存链路时'));
  assert.ok(standalone, '缺少 Service 单独安装的交接');
  assert.match(standalone, /显式 `null`[^\n]*文本空串[^\n]*缺 key/);
  const approval = read('make-app-approval/references/initiation-contract.md');
  const approvalFile = approval.split('\n').find(line => line.startsWith('- File：'));
  assert.ok(approvalFile, '缺少审批附件的独立指引');
  for (const [file, guidance] of [
    ['make-app-service/SKILL.md', standalone],
    ['make-app-approval/references/initiation-contract.md', approvalFile],
  ]) {
    assert.match(guidance, /makeui 的[^\n]*component-usage\.md#[^\n]*章节可读/);
    assert.match(guidance, /makeui 未安装或缺少该章节时，按本段/);
    const relativePath = guidance.match(/(?:\.\.\/)+makeui\/references\/component-usage\.md/)?.[0];
    assert.ok(relativePath, `${file} 应引用同通道安装的 makeui Skill`);
    const sourceFile = new URL(`../skills/${file}`, import.meta.url);
    const target = readFileSync(new URL(relativePath, sourceFile), 'utf8');
    assert.ok(target.split('\n').includes(`### ${emptyValueHeading}`), `${file} 引用的章节不存在`);
  }
});

test('新项目从回读到编辑请求均区分空数值与 0', () => {
  const fields = read('makeui/references/component-usage.md');
  const acceptance = read('makeui/references/record-page-patterns.md');
  assert.match(fields, /数值回显[^\n]*缺 key[^\n]*`null`[^\n]*保持空[^\n]*`0`/);
  assert.match(acceptance, /数值[^\n]*缺 key[^\n]*`null`[^\n]*`0`[^\n]*省略未改的数值字段/);
});

test('草稿验收明确区分未参与字段与新项目留空字段', () => {
  const guide = read('make-app-service/references/draft-host-verification.md');
  const scenario = guide.split('\n').find(line => line.startsWith('| numeric-record'));
  assert.match(guide, /`newProjectFormEmptyValues: true`/);
  assert.match(scenario, /`absent`[^|]*不参与[^|]*`blank`[^|]*参与提交/);
  assert.match(scenario, /`absent` 缺 key[^|]*`blank`[^|]*`quantity: null`/);
});

function verifyMultiSelectClearHandoffs({ entry, batchFlow, acceptance }) {
  const heading = '### 多选清空\n';
  const clearRule = batchFlow.split(heading)[1]?.split(/\n#{1,3} /)[0];
  assert.ok(clearRule, '缺少多选清空的统一规则');

  const handoffs = [
    ['SKILL.md', entry, 'references/batch-edit-flow.md#多选清空'],
    ['batch-edit-flow.md', batchFlow.replace(heading + clearRule, ''), '#多选清空'],
    ['testing-and-pitfalls.md', acceptance, 'batch-edit-flow.md#多选清空'],
  ];
  for (const [file, content, target] of handoffs) {
    assert.ok(!content.includes('resolveBatchEditClearValue'),
      `${file} 不应在统一规则外要求直接调用清空辅助函数`);
    assert.ok(content.includes(`](${target})`), `${file} 缺少多选清空的统一规则链接`);
  }
  assert.match(clearRule,
    /`0\.3\.1` 和 `0\.3\.2`[^\n]*`resolveBatchEditClearValue`[^\n]*`\[\]`[^\n]*宿主必须[^\n]*`null`/,
    '统一规则须要求 0.3.1 和 0.3.2 的宿主写入 null');
  assert.match(acceptance,
    /^- [^\n]*\]\(batch-edit-flow\.md#多选清空\)[^\n]*`0\.3\.1` 或 `0\.3\.2`[^\n]*宿主适配[^\n]*字段 key[^\n]*`null`/m,
    '验收清单须核对 0.3.1 和 0.3.2 适配后的 JSON');
}

const multiSelectClearDocs = {
  entry: read('make-app-actions/SKILL.md'),
  batchFlow: read('make-app-actions/references/batch-edit-flow.md'),
  acceptance: read('make-app-actions/references/testing-and-pitfalls.md'),
};

test('多选批量清空向旧包提供窄适配，并验收单条与批量的升序结果', () => {
  const forms = read('makeui/references/component-usage.md');
  const { batchFlow: actions, acceptance } = multiSelectClearDocs;
  verifyMultiSelectClearHandoffs(multiSelectClearDocs);
  assert.match(forms, /batch-edit-flow\.md#多选清空/);
  assert.match(actions, /### 多选清空/);
  assert.match(actions, /单条编辑[^\n]*批量清空[^\n]*`null`/);
  assert.match(actions, /JSON\.stringify|最终 JSON/);
  assert.match(acceptance, /升序[^\n]*有值[^\n]*两个空记录[^\n]*末尾/);
  assert.match(acceptance, /历史[^\n]*`\[\]`[^\n]*后端/);
});

test('多选清空回归拒绝在保留统一规则时恢复旧的直调指引', () => {
  const { batchFlow, acceptance } = multiSelectClearDocs;
  assert.throws(() => verifyMultiSelectClearHandoffs({
    ...multiSelectClearDocs,
    batchFlow: 'Use `resolveBatchEditClearValue` for clear mode.\n' + batchFlow,
  }), /batch-edit-flow\.md 不应在统一规则外要求直接调用/);
  assert.throws(() => verifyMultiSelectClearHandoffs({
    ...multiSelectClearDocs,
    acceptance: '- clear mode uses `resolveBatchEditClearValue`\n' + acceptance,
  }), /testing-and-pitfalls\.md 不应在统一规则外要求直接调用/);
});

test('多选清空回归拒绝统一规则或验收清单只覆盖 0.3.1', () => {
  for (const [file, versionList, error] of [
    ['batchFlow', '`0.3.1` 和 `0.3.2`', /统一规则须要求 0\.3\.1 和 0\.3\.2/],
    ['acceptance', '`0.3.1` 或 `0.3.2`', /验收清单须核对 0\.3\.1 和 0\.3\.2/],
  ]) {
    const regression = multiSelectClearDocs[file].replace(versionList, '`0.3.1`');
    assert.notEqual(regression, multiSelectClearDocs[file], '故障注入必须实际移除 0.3.2');
    assert.throws(() => verifyMultiSelectClearHandoffs({
      ...multiSelectClearDocs,
      [file]: regression,
    }), error);
  }
});
