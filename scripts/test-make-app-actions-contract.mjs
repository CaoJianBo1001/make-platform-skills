#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(process.argv[2] ?? path.join(scriptDir, '..'));

const read = (relativePath) => {
  const filePath = path.join(repoRoot, relativePath);
  assert.ok(
    fs.existsSync(filePath),
    `Expected ${relativePath} under repo root ${repoRoot}`,
  );
  return fs.readFileSync(filePath, 'utf8');
};

const skill = read('skills/make-app-actions/SKILL.md');
const packageIntegration = read(
  'skills/make-app-actions/references/package-integration.md',
);
const permissionModel = read(
  'skills/make-app-actions/references/action-permission-model.md',
);
const selectionFlow = read(
  'skills/make-app-actions/references/selection-and-operation-snapshot.md',
);
const serviceContract = read(
  'skills/make-app-actions/references/service-contract.md',
);
const batchEdit = read(
  'skills/make-app-actions/references/batch-edit-flow.md',
);
const mobileCardActions = read(
  'skills/make-app-actions/references/mobile-card-actions.md',
);
const testing = read(
  'skills/make-app-actions/references/testing-and-pitfalls.md',
);
const openai = read('skills/make-app-actions/agents/openai.yaml');
const readme = read('README.md');
const canvasSkill = read('skills/canvas-table-integration/SKILL.md');
const permissionSkill = read('skills/make-app-permission/SKILL.md');
const permissionRuntime = read(
  'skills/make-app-permission/references/ui-permission-runtime.md',
);
const serviceSkill = read('skills/make-app-service/SKILL.md');
const makeDataAdapter = read(
  'skills/make-app-service/references/make-data-adapter.md',
);
const serviceTesting = read(
  'skills/make-app-service/references/testing-and-safety.md',
);
const makeuiSkill = read('skills/makeui/SKILL.md');
const makeuiListLayout = read('skills/makeui/references/list-page-layout.md');
const makeuiDrawerLayout = read('skills/makeui/references/drawer-layout.md');
const makeuiComponentUsage = read('skills/makeui/references/component-usage.md');
const makeuiStyling = read(
  'skills/makeui/references/styling-and-responsive.md',
);
const canvasCoreContract = read(
  'skills/canvas-table-integration/references/core-props-methods-events.md',
);
const canvasCommonPitfalls = read(
  'skills/canvas-table-integration/references/common-pitfalls.md',
);
const canvasTrackWorkflows = read(
  'skills/canvas-table-integration/references/track-workflows.md',
);
const canvasRowHeadContract = read(
  'skills/canvas-table-integration/references/row-head-action-patterns.md',
);
const canvasEditLifecycle = read(
  'skills/canvas-table-integration/references/edit-interaction-lifecycle.md',
);
const filterSkill = read('skills/make-app-filter/SKILL.md');
const sortSkill = read('skills/make-app-sort/SKILL.md');
const groupSkill = read('skills/make-app-group/SKILL.md');
const groupCanvasFlow = read(
  'skills/make-app-group/references/canvas-table-flow.md',
);
const skillBundle = [
  skill,
  packageIntegration,
  permissionModel,
  selectionFlow,
  serviceContract,
  batchEdit,
  mobileCardActions,
  testing,
].join('\n');
const frontmatter = skill.split('---')[1] ?? '';
assert.match(skill, /references\/package-integration\.md#makedesign-action-theme/,
  'batch-action generation must discover the MakeDesign adapter');
const actionTheme = packageIntegration.split('\n## MakeDesign action theme\n')[1]?.split('\n## ', 1)[0];
assert.ok(actionTheme, 'action package integration must describe the MakeDesign theme scope');
assert.match(actionTheme, /@qfei-design\/make-app-actions@0\.3\.1/);
assert.match(actionTheme, /`\/react` declarations[^.]*`Bundler`/);
assert.match(actionTheme, /`NodeNext`[^.]*extensionless declaration\s+re-exports[^.]*`TS2305`/);
assert.match(actionTheme, /existing type check with its current `tsconfig`/);
assert.match(actionTheme, /public declaration\s+compatibility gap/);
assert.match(actionTheme, /toActionsTheme/);
assert.match(actionTheme, /record-tools\.css/);
assert.match(actionTheme, /RecordSelectionActionBar\.className/);
assert.match(actionTheme, /RecordBatchEditModal[\s\S]*portal root/i);
assert.match(actionTheme, /no-plan[\s\S]*package defaults/i);
assert.match(testing, /light, dark, and no-plan[\s\S]*action bar[\s\S]*batch modal/i);


const readScenarioTable = (markdown, heading) => {
  const headingIndex = markdown.indexOf(`## ${heading}`);
  assert.notEqual(headingIndex, -1, `missing scenario table: ${heading}`);
  const section = markdown.slice(headingIndex).split(/\n## /, 1)[0];
  return section
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^\|.*\|$/.test(line) && !/^\|\s*:?-/.test(line))
    .slice(1)
    .map((line) => line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim().replaceAll('`', '')));
};

assert.deepEqual(
  readScenarioTable(mobileCardActions, '手机单记录操作场景矩阵'),
  [
    ['both-allowed', '允许', '允许', '卡片与详情均显示编辑、删除'],
    ['edit-only', '允许', '拒绝', '卡片与详情只显示编辑'],
    ['delete-only', '拒绝', '允许', '卡片与详情只显示删除'],
    ['neither-allowed', '拒绝', '拒绝', '卡片无编辑/删除操作区；详情无编辑/删除按钮'],
    ['stale-precheck', '任意', '任意', '丢弃结果，不打开任务页且不删除记录'],
  ],
  'phone card and detail actions must preserve independent permission scenarios',
);

assert.doesNotMatch(
  skillBundle,
  /\b[A-Za-z][A-Za-z0-9]*(?:Poc|Workbench)\b|\/(?:Users|home|var\/folders)(?:\/|$)/i,
  'make-app-actions skill must not contain project, business, or local-machine names',
);

assert.match(
  frontmatter,
  /(CanvasTable|canvas-table)[^"\n]*(操作|actions?)[^"\n]*(默认|default)|(?:默认|default)[^"\n]*(CanvasTable|canvas-table)[^"\n]*(操作|actions?)/i,
  'frontmatter must make record actions a default for Make CanvasTable record lists',
);
assert.match(
  frontmatter,
  /(编辑|edit)[^"\n]*(删除|delete)[^"\n]*(批量|bulk)|(?:批量|bulk)[^"\n]*(编辑|edit)/i,
  'frontmatter must trigger for edit, delete, and batch-edit actions',
);
assert.match(
  frontmatter,
  /(手机|mobile|phone)[^"\n]*(卡片|card)[^"\n]*(编辑|edit)[^"\n]*(删除|delete)/i,
  'frontmatter must route phone-card single-record actions to make-app-actions',
);
assert.match(
  skill,
  /references\/mobile-card-actions\.md/,
  'make-app-actions must route phone-card work to its dedicated contract',
);
assert.match(
  mobileCardActions,
  /(手机|Phone)[\s\S]{0,220}(不支持|不提供|不得)[^\n]*(多选|全选)[^\n]*(批量|batch)/i,
  'standard phone lists must not expose selection or batch operations',
);
assert.match(
  mobileCardActions,
  /resolveRecordSelectionActionState[\s\S]{0,320}selectedRecords[^\n]*\[record\][\s\S]{0,220}selectedCount[^\n]*1/,
  'phone cards must reuse the package headless core for one-record action resolution',
);
assert.match(
  mobileCardActions,
  /(单条编辑|single edit)[\s\S]{0,360}(record-write-permission)[\s\S]{0,360}(全屏任务|task route)/i,
  'phone edit must precheck the frozen record before opening the task route',
);
assert.match(
  mobileCardActions,
  /(单条删除|single delete)[\s\S]{0,360}(确认|confirm)[\s\S]{0,360}(delete Service|删除 Service|删除接口)[\s\S]{0,260}(最终|authoritative)[^\n]*(鉴权|authorization)/i,
  'phone delete must confirm and retain authoritative endpoint authorization',
);
assert.match(
  mobileCardActions,
  /(详情|detail)[^\n]*(MobileBottomActionBar)[\s\S]{0,260}(编辑|edit)[^\n]*(删除|delete)[\s\S]{0,260}(独立|independent)[^\n]*(权限|permission)/i,
  'phone detail must render independently permissioned edit and delete actions',
);
assert.match(
  mobileCardActions,
  /(卡片|card)[^\n]*(操作|actions)[^\n]*(不能|不得|must not)[^\n]*(替代|取消|eliminate)[^\n]*(详情|detail)[^\n]*(操作|actions)/i,
  'card actions must not eliminate the phone detail action bar',
);
assert.match(
  mobileCardActions,
  /(编辑|edit)[^\n]*(删除|delete)[^\n]*(都不可用|neither available)[^\n]*(整条|whole)[^\n]*(操作栏|action bar)[^\n]*(不渲染|remove)/i,
  'the detail action bar must disappear only when neither action is available',
);

assert.match(
  skill,
  /@qfei-design\/make-app-actions@\^0\.3\.1[\s\S]*package\.ai\.json[\s\S]*readOrder[\s\S]*(public|公开)/i,
  'skill must require package 0.3.1+ and read its declared public docs',
);
assert.match(
  skill,
  /package\.json[\s\S]{0,280}(resolved|installed|实际|已安装|version|版本)[\s\S]{0,280}package\.ai\.json[\s\S]{0,180}readOrder/i,
  'top-level workflow must verify the resolved package version before reading the AI manifest',
);
assert.match(
  skill,
  /package\.json[^\n]*(authoritative|source of truth|唯一版本依据|权威版本)[\s\S]{0,260}package\.ai\.json[\s\S]{0,100}(stale|过期)[\s\S]{0,180}(must not downgrade|do not downgrade|不得降级|不能降级)/i,
  'top-level invariants must reject stale AI-manifest versions instead of merely documenting read order',
);
assert.match(
  packageIntegration,
  /@qfei-design\/make-app-actions@\^0\.3\.1/,
  'package integration must require the generic batch-modal release',
);
assert.match(
  `${skill}\n${packageIntegration}`,
  /@qfei-design\/canvas-table@\^1\.3\.1/,
  'action integration must require the published row-color cleanup release',
);
assert.match(
  canvasSkill,
  /CanvasTable 1\.3\.1[\s\S]{0,420}(?:business|业务)[^\n]*(?:row|行)[^\n]*(?:color|颜色)[\s\S]{0,320}clearRowColors/i,
  'canvas integration must document the published 1.3.1 row-color contract',
);
assert.doesNotMatch(
  `${skill}\n${packageIntegration}\n${selectionFlow}\n${testing}\n${canvasSkill}\n${canvasCoreContract}\n${groupSkill}\n${groupCanvasFlow}`,
  /CanvasTable 1\.3\.0|canvas-table@\^1\.3\.0|installed 1\.3\.0 grouped-table contract/i,
  'action-related grouping guidance must not retain the pre-row-color 1.3.0 baseline',
);
assert.match(
  packageIntegration,
  /(resolved|installed|实际|已安装)[\s\S]{0,180}(satisfy|satisfies|符合|满足)[^\n]*\^0\.3\.1/i,
  'package integration must validate the resolved version against the compatible semver range',
);
assert.match(
  packageIntegration,
  /(manifest|package\.ai\.json)[\s\S]{0,220}(lower|低于|0\.3\.0)[\s\S]{0,220}(do not downgrade|不得降级|ignore|忽略)/i,
  'skill minimum must override stale lower-version install examples in a published manifest',
);
assert.match(
  packageIntegration,
  /(package\.json)[\s\S]{0,220}(resolved|installed|实际|已安装)[\s\S]{0,160}(0\.3\.1|minimum|最低)[\s\S]{0,220}(package\.ai\.json)[\s\S]{0,180}(stale|过期|不得降级|do not downgrade)/i,
  'integration must verify the resolved package version before interpreting a stale AI manifest',
);
assert.match(
  readme,
  /@qfei-design\/make-app-actions@\^0\.3\.1/,
  'README must recommend the generic batch-modal release',
);
assert.match(
  packageIntegration,
  /(styles\.css)[\s\S]*(once|一次)[\s\S]*(do not|不得|禁止)[\s\S]*(copy|复制|hand-write|手写)/i,
  'package integration must import styles once and forbid host reimplementation',
);
assert.match(
  packageIntegration,
  /(Ant Design|AntD)[\s\S]*(non-AntD|Arco|shadcn)[\s\S]*(RecordBatchEditModal)[\s\S]*(do not mix|不得混用|禁止混入)/i,
  'package integration must branch by host UI library and use the generic modal without mixing AntD',
);
assert.match(
  packageIntegration,
  /MakeAppBatchEditComponents[\s\S]*(Modal)[\s\S]*(FieldSelect)[\s\S]*(ModeControl)/i,
  'generic batch modal must inject the required host design-system components',
);
assert.match(
  packageIntegration,
  /renderValueControl\s*\(\s*field\s*,\s*control\s*\)[\s\S]*(value)[\s\S]*(onChange)[\s\S]*(disabled)[\s\S]*(invalid)[\s\S]*(ariaDescribedBy)/i,
  'generic batch modal must document the controlled field-editor contract',
);
assert.doesNotMatch(
  `${skill}\n${packageIntegration}\n${batchEdit}\n${testing}`,
  /(missing|缺少)[^\n]*(batch[- ]modal|批量编辑弹窗)[^\n]*(blocker|阻断)|(?:non-AntD|Arco|shadcn)[\s\S]{0,300}(do not\s+expose|不得展示|不展示)[^\n]*(batch[- ]edit|批量编辑)/i,
  '0.3.1 generic modal must replace the obsolete non-AntD delivery blocker',
);

assert.match(
  permissionModel,
  /data\.record\.update[\s\S]*data\.record\.delete[\s\S]*data\.record\.bulkUpdate[\s\S]*(independent|独立|不可耦合)/i,
  'single edit, delete, and bulk edit permission keys must stay independent',
);
assert.match(
  permissionModel,
  /(principal)[\s\S]*(cache|缓存)[\s\S]*(初始化|initialization)[\s\S]*(身份|identity|租户|tenant|显式刷新|explicit refresh)/i,
  'principal permissions must use the bounded cache lifecycle',
);
assert.doesNotMatch(
  permissionModel,
  /(每次|every)[^\n]*(点击|click|提交|submit)[^\n]*(刷新|refetch|reload)[^\n]*principal/i,
  'permission guidance must not refetch principal for each action',
);
assert.match(
  permissionModel,
  /(暂无可用的操作|no available actions?)[\s\S]*(方案二|scheme two|selected|已选)/i,
  'no-action state must use scheme two',
);
assert.match(
  permissionModel,
  /(batchEditableFields\.length|可批量编辑字段)[\s\S]*(visible|可见|隐藏|hide)/i,
  'batch-edit action visibility must require at least one editable field',
);

assert.match(
  selectionFlow,
  /selectionIntent[\s\S]*include[\s\S]*exclude/i,
  'selection flow must preserve include/exclude intent',
);
assert.match(
  selectionFlow,
  /(Shift|手动|manual)[\s\S]*(include)[\s\S]*(表头|header)[\s\S]*(exclude)/i,
  'manual and Shift selection must differ from header select-all',
);
assert.match(
  selectionFlow,
  /selectedCount\s*===\s*totalCount[\s\S]*(不得|禁止|do not|must not)/i,
  'selection flow must forbid inferring select-all from counts',
);
assert.match(
  selectionFlow,
  /include[\s\S]*(200)[\s\S]*(excludedRecordIDList|排除)[\s\S]*(200)/i,
  'selection flow must document explicit and exclusion-list limits',
);
assert.match(
  selectionFlow,
  /(不可变|immutable)[^\n]*(快照|snapshot)[\s\S]*(预检|precheck)[\s\S]*(filter)[\s\S]*(groupFilter)[\s\S]*(同一|same|reuse|复用)/i,
  'selection flow must freeze and reuse one operation snapshot',
);
assert.match(
  `${skill}\n${selectionFlow}`,
  /(不得|do not|禁止)[^\n]*(snapshotToken|snapshot token|快照令牌|opaque token|不透明令牌)|(snapshotToken|snapshot token|快照令牌|opaque token|不透明令牌)[^\n]*(不得|do not|禁止)/i,
  'hosts must not invent an undocumented snapshot token instead of reusing the frozen target',
);
assert.match(
  selectionFlow,
  /(filter|筛选)[\s\S]*(sort|排序)[\s\S]*(group|分组)[\s\S]*(object|entity|对象)[\s\S]*(清空|clear)[^\n]*(选择|selection)/i,
  'query-context changes must clear selection',
);
assert.match(
  selectionFlow,
  /(group|分组)[\s\S]*(selection:change)[\s\S]*(once|一次|single|唯一)[\s\S]*(重复|duplicate|both|同时订阅)/i,
  'grouped tables must report each selection once without duplicate subscriptions',
);
assert.match(
  selectionFlow,
  /(?:(GroupTableComponent|分组表格)[\s\S]{0,120}(不支持|unsupported|does not support)[\s\S]{0,80}Shift|(GroupTableComponent|分组表格)[\s\S]{0,120}Shift[\s\S]{0,80}(不支持|unsupported|不得|do not))/i,
  'grouped tables must explicitly record that CanvasTable 1.3.1 does not support Shift ranges',
);
assert.match(
  `${skill}\n${selectionFlow}\n${canvasSkill}\n${canvasCoreContract}`,
  /(?:单次|single|one)[^\n]*Shift[^\n]*(?:上限|最多|at most|limit)[^\n]*200|Shift[^\n]*(?:单次|single|one)[^\n]*(?:上限|最多|at most|limit)[^\n]*200/i,
  'one Shift range-selection gesture must be limited to at most 200 records',
);
assert.match(
  `${selectionFlow}\n${canvasSkill}\n${canvasCoreContract}`,
  /Shift[\s\S]{0,320}(?:public|公开)[^\n]*(?:contract|API|能力)[\s\S]{0,320}(?:blocker|阻断|不得模拟|do not emulate)/i,
  'Shift range limiting must use the installed public CanvasTable contract or report a blocker',
);
assert.match(
  skill,
  /(CanvasTable 1\.3\.1|GroupTableComponent)[^\n]*(不支持|does not support|unsupported)[^\n]*Shift[^\n]*(不得|do not|禁止)[^\n]*(模拟|emulate)/i,
  'the main workflow must make the grouped Shift non-capability impossible to miss',
);
assert.match(
  selectionFlow,
  /(effectiveFilter|最终.*filter|有效.*filter)[\s\S]*(keyword|search|搜索)[\s\S]*(status|快捷筛选|quick filter|列表范围)[\s\S]*(precheck|预检)[\s\S]*(mutation|更新|写入)/i,
  'select-all must freeze one effective filter containing every membership condition',
);
assert.match(
  selectionFlow,
  /(CanvasTable|表格)[^\n]*(重建|recreat|replace)[\s\S]{0,700}(空选择快照|empty selection snapshot)/i,
  'CanvasTable recreation must publish an empty selection snapshot',
);
assert.match(
  selectionFlow,
  /(重建|recreat|replace)[\s\S]{0,520}(代次|generation|失效|invalidate)[\s\S]{0,520}(exactly one|一次)[^\n]*(空选择快照|empty selection snapshot)|(?:exactly one|一次)[^\n]*(空选择快照|empty selection snapshot)[\s\S]{0,520}(代次|generation|失效|invalidate)/i,
  'CanvasTable recreation must invalidate action work and emit the empty snapshot exactly once',
);
assert.match(
  selectionFlow,
  /(totalCount|总数)[^\n]*(增加|增长|grow|increase)[\s\S]{0,420}(public|公开)[^\n]*(selection|选择)[^\n]*(snapshot|快照)[\s\S]{0,300}(resolveCanvasSelectedRecordSnapshot|normalize|归一化)/i,
  'same-query total growth must re-normalize the current public selection snapshot',
);
assert.match(
  selectionFlow,
  /(totalCount|总数)[^\n]*(减少|收缩|shrink|decrease)[\s\S]{0,420}clearSelection\(\)[\s\S]{0,320}(一次|exactly one|sole|唯一)[^\n]*(selection:change|空选择快照|empty selection snapshot)/i,
  'same-query total shrink must clear through the public API with one canonical notification',
);
assert.match(
  canvasEditLifecycle,
  /(make-app-actions|操作选择|action-owned)[\s\S]{0,320}(重建|recreat|replace)[\s\S]{0,320}(不得|do not|must not)[^\n]*(恢复|reapply|restore|replay)[\s\S]{0,120}(选择|selection)/i,
  'Canvas recreation guidance must not restore action-owned selection',
);
assert.match(
  canvasCoreContract,
  /setRowColors\s*\([^)]*rowKeys[^)]*color[^)]*\)/i,
  'CanvasTable public-method guidance must expose whole-row color feedback',
);
assert.match(
  canvasCoreContract,
  /clearRowColors\s*\([^)]*rowKeys[^)]*\)/i,
  'CanvasTable public-method guidance must expose explicit row-color cleanup',
);
assert.match(
  `${canvasCoreContract}\n${canvasCommonPitfalls}`,
  /(?:业务|business)[^\n]*(?:行|row)[^\n]*(?:颜色|colou?r)[\s\S]{0,260}(?:优先|above|higher)[^\n]*(?:选中|selection|selected)[^\n]*(?:悬浮|hover)/i,
  'business row colors must remain visible above selection and hover backgrounds',
);
assert.match(
  `${canvasCoreContract}\n${canvasCommonPitfalls}`,
  /setRowColors\s*\([^)]*undefined[^)]*\)[\s\S]{0,220}(?:不是|不表示|does not)[^\n]*(?:清除|clear)/i,
  'undefined row color must not be documented as a cleanup command',
);
assert.match(
  `${canvasSkill}\n${canvasCommonPitfalls}`,
  /(?:clearRowColors|业务行颜色)[\s\S]{0,420}(?:已安装|installed)[^\n]*(?:公开|public)[^\n]*(?:契约|contract|API)[\s\S]{0,260}(?:升级|upgrade|阻断|blocker)/i,
  'missing row-color precedence or cleanup capabilities must require a package upgrade/blocker',
);
assert.match(
  canvasTrackWorkflows,
  /(?:selected|选中)[^\n]*(?:hover|悬浮)[\s\S]{0,260}clearRowColors[\s\S]{0,260}(?:rowStyleOptions|默认|default)/i,
  'row-color workflow tests must cover selected, hover, and cleanup restoration states',
);

assert.match(
  serviceContract,
  /POST\s+\/api\/make\/app\/entities\/:objectKey\/record-write-permission[\s\S]*\/data\/v1\/permission/i,
  'service contract must define the row-write precheck route and upstream',
);
assert.match(
  serviceContract,
  /(一次|one|single)[^\n]*(Make|upstream|上游)[^\n]*(预检|permission)[\s\S]*(不得|禁止|do not|must not)[^\n]*(逐条|per-record|per-ID|分片|split)/i,
  'precheck must use one complete upstream request without diagnostics',
);
assert.match(
  serviceContract,
  /selectAllMode\s*=\s*false[\s\S]{0,520}HTTP\s*200[\s\S]{0,240}20000032[\s\S]{0,240}noPermissionRecordIds[\s\S]{0,320}unauthorizedRecordIDList/i,
  'explicit precheck denial must map the new HTTP 200 business response and exact IDs',
);
assert.match(
  serviceContract,
  /(?:numeric|数字)[^\n]*noPermissionRecordIds[\s\S]{0,1100}(?:string|字符串|row[- ]key|行键)[\s\S]{0,320}(?:order|顺序)/i,
  'backend numeric denial IDs must normalize to canonical row keys without reordering',
);
assert.match(
  serviceContract,
  /20000032[^\n]*(?:alone|itself)[\s\S]{0,140}allowed:\s*false/i,
  'the known refusal code alone must determine allowed:false independently of row metadata',
);
assert.match(
  serviceContract,
  /noPermissionRecordIds[^\n]*(?:decimal strings|十进制字符串)[^\n]*(?:numeric|数字)/i,
  'denial row feedback must accept both string and numeric backend IDs',
);
assert.match(
  serviceContract,
  /(?:missing|malformed)[\s\S]{0,260}unauthorizedRecordIDList[^\n]*\[\][\s\S]{0,180}(?:502|contract error)/i,
  'missing or unusable optional denial IDs must fall back to no row highlights rather than 502',
);
assert.doesNotMatch(
  `${serviceContract}\n${testing}\n${serviceTesting}`,
  /(?:malformed|out-of-target)[^\n]*(?:remains? an operational|fail as a contract error)|values as operational contract errors/i,
  'invalid denial metadata must not override an already confirmed permission refusal',
);
assert.match(
  `${serviceContract}\n${makeDataAdapter}`,
  /noPermissionRecordIds[\s\S]{0,520}(?:lossless|无损)[\s\S]{0,320}(?:raw (?:JSON|response)|原始(?: JSON)?响应|number coercion|Number 强制转换|BigInt|任意精度)/i,
  'permission denial IDs must be decoded losslessly before JavaScript Number coercion',
);
assert.doesNotMatch(
  serviceContract,
  /Require positive safe integers|要求正安全整数|必须(?:为|是)[^\n]*安全整数/i,
  'permission denial IDs must not depend on an undocumented JavaScript safe-integer limit',
);
assert.match(
  `${testing}\n${serviceTesting}`,
  /9007199254740993|Number\.MAX_SAFE_INTEGER[\s\S]{0,160}(?:above|超过|\+\s*1)/i,
  'tests must cover a permission-denial Record ID above Number.MAX_SAFE_INTEGER',
);
assert.match(
  serviceContract,
  /selectAllMode\s*=\s*true[\s\S]{0,420}403[\s\S]{0,260}(?:不返回|without|empty|空)[^\n]*(?:noPermissionRecordIds|unauthorizedRecordIDList|ID)/i,
  'select-all denial must retain the opaque 403 response without row IDs',
);
assert.match(
  makeDataAdapter,
  /permission[\s\S]{0,420}20000032[\s\S]{0,320}(?:expected|预期|业务拒绝|permission denial)[\s\S]{0,320}(?:generic|通用)[^\n]*(?:code\s*!==\s*200|error|failure|错误|失败)/i,
  'Make adapter guidance must preserve the permission-specific 20000032 payload before generic error handling',
);
assert.match(
  serviceContract,
  /POST\s+\/api\/make\/app\/entities\/:objectKey\/records\/bulk[\s\S]*\/data\/v1\/field[\s\S]*(一次|one|single)[\s\S]*(不得|禁止|do not|must not)[^\n]*(单条|single-record|\/data\/v1\/record)/i,
  'Make batch edit must use one Service and one field API request',
);
assert.doesNotMatch(
  `${permissionModel}\n${serviceContract}`,
  /(highlight|标红)[^\n]*(complete|full|全部|完整)[^\n]*(explicit|selection|显式|选择)/i,
  'opaque backend denial must not mark the complete explicit selection as unauthorized',
);
assert.match(
  `${permissionModel}\n${serviceContract}`,
  /(without exact|no exact|没有准确|无法确定|不返回|opaque)[\s\S]{0,100}(unauthorized|无权限)[\s\S]{0,80}(ID|行)[\s\S]{0,200}(toast|提示)[\s\S]{0,160}(不标红|do not highlight|without row highlight)/i,
  'opaque backend denial must use toast-only feedback when exact row IDs are unavailable',
);
assert.match(
  permissionModel,
  /(?:Service|服务端|预检)[\s\S]{0,220}(?:exact|准确|精确)[^\n]*(?:ID|row key|行键)[\s\S]{0,260}(?:整行|whole row|full row)[^\n]*(?:爆红|错误红|error red|red)[\s\S]{0,220}(?:CanvasTable|row-color|setRowColors)/i,
  'authoritative explicit denial IDs must drive exact whole-row error-red feedback',
);
assert.match(
  permissionModel,
  /勾选范围中存在无权限数据，请检查勾选范围/,
  'denial feedback must keep the canonical toast',
);
assert.match(
  permissionModel,
  /(?:remove|移除|清除)[^\n]*(?:row|行)[^\n]*(?:deselect|取消选中)|(?:deselect|取消选中)[^\n]*(?:remove|移除|清除)/i,
  'denial feedback must clear one row error on deselect',
);
assert.match(
  permissionModel,
  /(?:block|阻止|拦截)[^\n]*(?:without clearing|不清空|保留)[^\n]*(?:selection|选择)/i,
  'denial feedback must preserve selection so denied rows can be deselected',
);
assert.match(
  permissionModel,
  /(?:clear|清除)[^\n]*(?:all|全部)[^\n]*(?:highlight|alert|标红|提示)[^\n]*(?:action bar|操作栏)[^\n]*(?:closed|关闭)|(?:action bar|操作栏)[^\n]*(?:closed|关闭)[^\n]*(?:clear|清除)/i,
  'denial feedback must clear all row errors when the action bar closes',
);
assert.match(
  permissionModel,
  /(?:无权限|denied|error-red)[\s\S]{0,180}(?:选中|selected)[\s\S]{0,100}(?:悬浮|hover)[\s\S]{0,100}(?:仍|remain|保持|must)[^\n]*(?:可见|visible)/i,
  'permission-denial row color must stay visible while the row is selected or hovered',
);
assert.match(
  permissionModel,
  /clearRowColors\s*\([^)]*\)[\s\S]{0,260}(?:恢复|restore)[^\n]*(?:rowStyleOptions|选中|selection|默认|default)/i,
  'permission-denial cleanup must use clearRowColors and restore the underlying row state',
);

assert.match(
  batchEdit,
  /data\.record\.bulkUpdate[\s\S]*resolveBatchEditableFields[\s\S]*(AntdRecordBatchEditModal)[\s\S]*(RecordBatchEditModal)/i,
  'batch modal fields must pass permission and package capability filtering',
);
assert.match(
  batchEdit,
  /AntdRecordBatchEditModal[\s\S]*renderValueControl\s*\(\s*field\s*,\s*(?:control|\{\s*disabled\s*\})\s*\)[\s\S]*(disabled)[\s\S]*RecordBatchEditModal[\s\S]*renderValueControl\s*\(\s*field\s*,\s*control\s*\)/i,
  'batch flow must document the 0.3.1 AntD disabled control and generic controlled-value signatures',
);
assert.match(
  batchEdit,
  /(Select|下拉)[\s\S]*(Input|输入)[\s\S]*(DatePicker|日期)[\s\S]*(User|人员)[\s\S]*(Department|部门)/i,
  'batch edit must use field-type controls',
);
assert.match(
  batchEdit,
  /resolveBatchEditClearValue[\s\S]*(自动化|automation)[\s\S]*(不得|不包含|must not|do not)/i,
  'batch modal must normalize clear values and omit automation controls',
);
assert.match(
  batchEdit,
  /(默认标题|default title)[^\n]*(批量编辑)[\s\S]{0,160}(不得|不要|must not|do not)[^\n]*(批量修改)/i,
  'batch modal must standardize the default title as 批量编辑',
);
assert.match(
  batchEdit,
  /(FieldSelect|Select|DatePicker|DateRangePicker)[\s\S]{0,420}(portal|getPopupContainer|挂载容器)[\s\S]{0,320}(overflow|裁剪|clipping)/i,
  'host batch field controls must portal overlays outside clipping containers',
);
assert.match(
  batchEdit,
  /(design system|组件库|framework)[\s\S]{0,240}(public|公开)[^\n]*(portal|overlay|popup|浮层|挂载)[\s\S]{0,320}(不得|do not|must not)[^\n]*(AntD|getPopupContainer)[^\n]*(通用|generic|统一)/i,
  'generic popup guidance must use each design system public API instead of imposing an AntD-shaped contract',
);

assert.match(
  testing,
  /(TDD|先.*失败|test first)[\s\S]*(include|显式)[\s\S]*(exclude|全选)[\s\S]*(stale|过期|旧响应)[\s\S]*(Service|服务)/i,
  'testing reference must cover TDD, selection modes, stale work, and Service calls',
);
assert.match(
  testing,
  /(fresh agent|新代理|新 Agent|前向测试)[\s\S]*(prompt|提示词|场景)[\s\S]*(全选|select-all)[\s\S]*(搜索|search)/i,
  'complex action skill must define reusable fresh-agent forward tests including select-all search',
);
assert.match(
  testing,
  /(下拉|dropdown|popup)[^\n]*(DOM|挂载)[\s\S]{0,220}(outside|外部|不在)[^\n]*(panel|面板|overflow|裁剪)[\s\S]{0,220}(视觉|browser|浏览器)/i,
  'batch modal tests must verify overlay DOM containment and browser visibility',
);
assert.match(
  testing,
  /(Arco)[\s\S]{0,220}(shadcn|Radix)[\s\S]{0,500}(focus|焦点)[\s\S]{0,220}(Escape)[\s\S]{0,220}(outside[- ]click|外部点击|点击外部)/i,
  'non-AntD popup tests must cover interaction semantics across Arco and shadcn/Radix',
);
assert.match(
  testing,
  /(重建|recreat)[\s\S]{0,280}(空选择快照|empty selection snapshot)[\s\S]{0,420}(totalCount|总数)[^\n]*(增加|增长|grow)[\s\S]{0,420}(totalCount|总数)[^\n]*(减少|收缩|shrink)[\s\S]{0,320}(一次|one|single|exactly one)[\s\S]{0,100}(通知|notification|selection:change)/i,
  'test matrix must cover recreation and both total-count transitions without duplicate notification',
);
assert.match(
  testing,
  /20000032[\s\S]{0,260}noPermissionRecordIds[\s\S]{0,360}(?:整行|whole[- ]row|full[- ]row)[\s\S]{0,100}(?:爆红|错误红|error[- ]red|red)/i,
  'test matrix must cover new explicit denial IDs and exact whole-row feedback',
);
assert.match(
  testing,
  /(?:真实|real)[^\n]*(?:CanvasTable|canvas table)[\s\S]{0,320}(?:选中|selected)[\s\S]{0,160}(?:错误红|error-red|red)[\s\S]{0,100}(?:可见|visible)[\s\S]{0,320}clearRowColors[\s\S]{0,260}(?:恢复|restore)/i,
  'test matrix must verify visible denial colors and cleanup restoration on a real CanvasTable path',
);
assert.match(
  testing,
  /(?:单次|single|one)[^\n]*Shift[^\n]*(?:199|200|201)[\s\S]{0,160}(?:199|200|201)/i,
  'test matrix must cover the Shift gesture 199/200/201 boundary',
);
assert.match(
  serviceTesting,
  /permission[\s\S]{0,420}20000032[\s\S]{0,260}noPermissionRecordIds[\s\S]{0,320}(?:select-all|全选)[\s\S]{0,220}403/i,
  'Service tests must cover both explicit exact-ID denial and select-all opaque denial',
);
for (const [dimension, relatedSkill] of [
  ['filter', filterSkill],
  ['sort', sortSkill],
]) {
  const relatedFrontmatter = relatedSkill.split('---')[1] ?? '';
  assert.match(
    relatedFrontmatter,
    /make-app-actions[^"\n]*(成功|success|applied)[^"\n]*(清空|clear|invalidate)[^"\n]*(选择|selection)/i,
    `${dimension} frontmatter must trigger the make-app-actions selection handoff`,
  );
  assert.match(
    relatedSkill,
    /make-app-actions[\s\S]{0,360}(成功应用|successfully applied|onApplied)[\s\S]{0,260}(清空|clear|invalidate)[^\n]*(选择|selection)[\s\S]{0,320}(草稿|draft)[\s\S]{0,160}(失败|failure|error)[^\n]*(?:(不得|不|do not|must not)[^\n]*(清空|clear|invalidate)|(preserve|保留)[^\n]*(选择|selection))/i,
    `${dimension} must clear action selection only after a successful apply`,
  );
}
assert.match(
  groupSkill,
  /make-app-actions[\s\S]{0,320}(applied|成功应用|确认应用)[\s\S]{0,220}(clear|清空|invalidate)[^\n]*(selection|选择)/i,
  'group skill must retain the same successful-apply action handoff',
);
assert.match(
  readme,
  /\|[^\n]*(操作按钮|行操作|批量编辑|record actions?)[^\n]*\|\s*`make-app-actions`/i,
  'README route table must include make-app-actions',
);
assert.match(
  readme,
  /(对象列表页|record list)[^\n]*make-app-actions/i,
  'README common combinations must include make-app-actions for record lists',
);
assert.match(
  canvasSkill,
  /(Make)[^\n]*(record|记录)[^\n]*(默认|default)[^\n]*(make-app-actions)/i,
  'CanvasTable skill must hand default Make record actions to make-app-actions',
);
assert.match(
  permissionSkill,
  /(data\.record\.update|update)[^\n]*(delete)[^\n]*(bulk[- ]?update|bulkUpdate)[^\n]*(独立|independent)|(独立|independent)[^\n]*(update)[^\n]*(delete)[^\n]*(bulk[- ]?update|bulkUpdate)/i,
  'permission skill must preserve independent action permissions',
);
assert.match(
  permissionSkill,
  /(Use|使用)[^\n]*make-app-actions[^\n]*(selection|选择|batch|批量)|(selection|选择|batch|批量)[^\n]*(Use|使用)[^\n]*make-app-actions/i,
  'permission skill must hand selection and batch-action behavior to make-app-actions',
);
assert.match(
  permissionRuntime,
  /(field-count|字段数量)[^\n]*(hide|隐藏)[^\n]*(create|新建)[^\n]*(normal edit|单条编辑|普通编辑)/i,
  'permission runtime must not hide normal edit by editable-field count',
);
assert.match(
  permissionSkill,
  /(selection|选择|batch|批量)[^\n]*make-app-actions|make-app-actions[^\n]*(selection|选择|batch|批量)/i,
  'permission skill must hand batch field availability to make-app-actions',
);
assert.match(
  serviceSkill,
  /record-write-permission[\s\S]*records\/bulk[\s\S]*make-app-actions/i,
  'service skill must expose action routes and hand behavior to make-app-actions',
);
assert.match(
  makeuiSkill,
  /(Make)[^\n]*(record|记录)[^\n]*(action|操作)[^\n]*(make-app-actions)/i,
  'makeui must hand Make record actions to make-app-actions',
);
assert.match(
  `${canvasCoreContract}\n${canvasRowHeadContract}`,
  /(writable|可写)[\s\S]{0,80}(Make)[\s\S]{0,80}(record|记录)[\s\S]{0,140}(selection|选择|selectable)[\s\S]{0,80}(default|默认)|(?:writable|可写)[\s\S]{0,80}(Make)[\s\S]{0,80}(record|记录)[\s\S]{0,140}(default|默认)[\s\S]{0,80}(selection|选择|selectable)/i,
  'CanvasTable references must enable selection by default for writable Make record lists',
);
assert.doesNotMatch(
  `${canvasCoreContract}\n${canvasRowHeadContract}`,
  /(Do not enable row selection by default for Make record lists|Row selection is not enabled by default)/i,
  'CanvasTable references must not retain the old opt-in selection rule for Make record lists',
);
assert.match(
  makeuiListLayout,
  /(make-app-actions)[\s\S]{0,180}(bottom|底部)[\s\S]{0,80}(center|居中)|(?:make-app-actions)[\s\S]{0,180}(center|居中)[\s\S]{0,80}(bottom|底部)/i,
  'makeui must place the standard selection action bar at the bottom center',
);
assert.doesNotMatch(
  `${makeuiListLayout}\n${makeuiComponentUsage}`,
  /(batch actions:[^\n]*above the table|row selection, only when requested)/i,
  'makeui must not retain old opt-in selection or above-table action placement',
);
assert.match(
  `${makeuiComponentUsage}\n${makeuiStyling}`,
  /(Select|DatePicker|Popover)[\s\S]{0,360}(portal|getPopupContainer|挂载)[\s\S]{0,360}(overflow:\s*(hidden|auto)|裁剪祖先|clipping ancestor)[\s\S]{0,360}(z-index|stacking context|层叠上下文)/i,
  'makeui must define the overlay portal and stacking contract for clipped containers',
);
assert.match(
  makeuiDrawerLayout,
  /(?:(make-app-actions|selection bar|选择操作栏)[\s\S]{0,160}(detail|详情)[\s\S]{0,120}(remove|移除|不展示|does not|do not)[\s\S]{0,80}(edit|编辑)[\s\S]{0,80}(delete|删除)|(make-app-actions|selection bar|选择操作栏)[\s\S]{0,160}(detail|详情)[\s\S]{0,120}(edit|编辑)[\s\S]{0,80}(delete|删除)[\s\S]{0,100}(remove|移除|不展示|does not|do not))/i,
  'makeui must remove detail edit/delete when the selection bar owns record actions',
);
assert.match(
  openai,
  /default_prompt:[^\n]*\$make-app-actions/i,
  'openai metadata must provide a skill invocation prompt',
);

console.log('make-app-actions skill contract passed');
