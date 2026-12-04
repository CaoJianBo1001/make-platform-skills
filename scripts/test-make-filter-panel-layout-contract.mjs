#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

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

const skill = read('skills/make-app-filter/SKILL.md');
const uiStyle = read('skills/make-app-filter/references/ui-style.md');
const testing = read('skills/make-app-filter/references/testing-and-pitfalls.md');
const packageIntegration = read('skills/make-app-filter/references/package-integration.md');
const filterModel = read('skills/make-app-filter/references/filter-model.md');
const operatorMatrix = read('skills/make-app-filter/references/operator-matrix.md');
const serviceTranslation = read('skills/make-app-filter/references/service-translation.md');
const headerTableLinkage = read('skills/make-app-filter/references/header-table-linkage.md');
const filterPreset = read('skills/make-app-filter/references/preset-integration.md');
const makeui = read('skills/makeui/SKILL.md');
const makeuiUsage = read('skills/makeui/references/component-usage.md');
const makeuiShell = read('skills/makeui/references/app-shell-layout.md');
const makeuiFoundation = read('skills/makeui/references/antd-foundation.md');
const makeuiQuality = read('skills/makeui/references/page-design-quality.md');
const publicComponentTheme = read('skills/makeui/references/public-component-theme.md');
const readme = read('README.md');

const section = (content, heading) => {
  const start = content.indexOf(`## ${heading}\n`);
  assert.notEqual(start, -1, `missing section: ${heading}`);
  return content.slice(start).split(/\n## /, 1)[0];
};

const desktopTheme = section(uiStyle, 'PC 深色主题');
assert.match(skill, /references\/ui-style\.md#pc-深色主题/);
assert.match(packageIntegration, /ui-style\.md#pc-深色主题/);
assert.match(desktopTheme, /@qfei-design\/make-app-filter@1\.1\.3/);
assert.match(desktopTheme, /--make-filter-desktop-panel-background/);
assert.match(desktopTheme, /--make-filter-desktop-secondary-color/);
assert.match(desktopTheme, /PUBLIC_API\.md/);
assert.match(desktopTheme, /theme\.useToken\(\)/);
assert.match(desktopTheme, /Popover[^\n]*content[^\n]*Portal/);
assert.match(desktopTheme, /未使用 MakeDesign[^\n]*默认/);
assert.match(desktopTheme, /手机[^\n]*仅同步品牌色/);
assert.match(desktopTheme, /新项目[^\n]*高级筛选[^\n]*MakeDesign PC／平板深色/);
assert.match(skill, /new Make Apps[^\n]*advanced filtering[^\n]*MakeDesign desktop\/tablet dark plan/);
const makeuiTheme = section(makeuiUsage, '完整方案应用与差异记录');
const filterRoute = makeuiTheme.split('\n').find((line) => line.includes('../../make-app-filter/references/ui-style.md#pc-深色主题')) ?? '';
assert.match(filterRoute, /新项目[^\n]*高级筛选[^\n]*MakeDesign PC／平板深色[^\n]*公开变量/);
assert.match(filterRoute, /存量项目[^\n]*已确认[^\n]*范围[^\n]*锁版/);
assert.match(filterRoute, /单独安装[^\n]*缺少该章节[^\n]*package\.ai\.json\.readOrder[^\n]*PUBLIC_API\.md/);
assert.match(filterRoute, /1\.1\.3[^\n]*无法核验公开能力[^\n]*报告[^\n]*缺口/);
for (const source of [makeuiShell, makeuiFoundation, makeuiQuality]) {
  assert.match(source, /引用包[^\n]*component-usage\.md#完整方案应用与差异记录/);
  assert.doesNotMatch(source, /引用包自有 UI 保留正式版现有外观/);
}

const publicPackageCapabilities = section(publicComponentTheme, '公共包能力与后续顺序');
const publicFilterRow = publicPackageCapabilities.split('\n').find((line) => line.startsWith('| 筛选 |'));
assert.ok(publicFilterRow, 'public theme guide must list the supported filter panel separately from deferred packages');
assert.match(publicFilterRow, /PC／平板深色[^\n]*\.\.\/\.\.\/make-app-filter\/references\/ui-style\.md#pc-深色主题/);
assert.match(publicFilterRow, /component-usage\.md#完整方案应用与差异记录[^\n]*手机仅同步品牌色/);
assert.doesNotMatch(publicPackageCapabilities, /^\|[^|\n]*筛选[^|\n]*\| 后续按各包公开适配接入/m);

const desktopThemeAcceptance = section(testing, 'PC 深色筛选验收');
assert.match(testing, /ui-style\.md#pc-深色主题/);
assert.match(desktopThemeAcceptance, /宿主已交付的布局和端/);
assert.match(desktopThemeAcceptance, /`default`[^\n]*`stacked`/);
assert.match(desktopThemeAcceptance, /错误边框[^\n]*结构错误提示/);
assert.match(desktopThemeAcceptance, /已有切换入口[^\n]*测试夹具/);
assert.match(desktopThemeAcceptance, /草稿[^\n]*请求/);
assert.match(desktopThemeAcceptance, /手机[^\n]*品牌色/);

const phoneStyle = section(uiStyle, 'Phone sheet');
assert.match(phoneStyle, /layout="mobile"/);
assert.match(phoneStyle, /MobileFilterSheet/);
assert.match(phoneStyle, /(不使用|不得|not|never)[^\n]*(Popover|桌面弹层)/i);
assert.match(phoneStyle, /(横向溢出|horizontal overflow)[\s\S]*(390px|767px)/i);
assert.match(skill, /(1\.0\.0.*1\.0\.3|1\.0\.0[–-]1\.0\.3)[^\n]*(mobile|移动)/i);
assert.match(skill, /(React declaration|公开类型|公开声明)[^\n]*mobile/i);
assert.match(testing, /(390px|390)[\s\S]{0,400}(layout="mobile"|mobile layout)[\s\S]{0,300}(Sheet|sheet)/i);
assert.doesNotMatch(section(uiStyle, 'Placement'), /phone[^\n]*刷新/i);

const filterDefaults = skill.split(/\r?\n/).find((line) => line.includes('advanced filter panel must keep its three regions explicit'));
assert.ok(filterDefaults, 'fixed panel regions must remain in the entrypoint');
assert.match(filterDefaults, /^- (On )?desktop\/tablet/i);
assert.match(filterDefaults, /筛选[\s\S]*确认/);
const fixedLayout = section(uiStyle, 'Fixed three-region panel layout baseline');
assert.match(fixedLayout, /Desktop\/tablet[^\n]*(筛选|确认)/i);
assert.match(phoneStyle, /设置筛选条件/);
assert.match(phoneStyle, /完成/);
assert.match(phoneStyle, /layout="mobile"[\s\S]{0,850}(设置筛选条件)[\s\S]{0,250}(完成)/);
const conditionBehavior = section(uiStyle, 'Condition and validation behavior');
const inlineRowRule = conditionBehavior.split(/\r?\n/).find((line) => line.includes('row controls share one connected line'));
assert.ok(inlineRowRule, 'desktop inline row contract must remain visible');
assert.match(inlineRowRule, /^- (On )?desktop\/tablet/i);
assert.match(testing, /phone[^\n]*(设置筛选条件)[^\n]*(完成)/i);

assert.doesNotMatch(
  skill,
  /\b[A-Za-z][A-Za-z0-9]*(?:Poc|Workbench)\b/i,
  'make-app-filter must describe the fixed advanced-filter layout without project names',
);
assert.match(
  skill,
  /(高级筛选|advanced filter)[\s\S]*(头部|header)[\s\S]*(body|中间|条件区)[\s\S]*(底部|footer)[\s\S]*(必须|must|交付阻断|readiness blocker)/i,
  'make-app-filter must make the three-region advanced-filter panel layout mandatory',
);

assert.match(
  uiStyle,
  /(顶部固定|fixed header|header)[\s\S]*(左侧|left)[\s\S]*`?筛选`?[\s\S]*(右侧|right)[\s\S]*`?清空所有`?/i,
  'UI style must require a fixed header with 筛选 on the left and 清空所有 on the right',
);
assert.match(
  uiStyle,
  /(中间|body|condition)[\s\S]*(条件|condition)[\s\S]*(滚动|scroll|overflow)/i,
  'UI style must require the condition body to be the scrollable region',
);
assert.match(
  uiStyle,
  /(host|宿主)[\s\S]*(CSS|样式)[\s\S]*(advanced-filter__body)[\s\S]*(overflow-y|overflow)[\s\S]*(auto)/i,
  'UI style must make host CSS responsible for .advanced-filter__body overflow-y auto',
);
assert.match(
  uiStyle,
  /(底部固定|fixed footer|footer)[\s\S]*(左侧|left)[\s\S]*`?\+ 添加条件`?[\s\S]*`?\+ 添加条件组`?[\s\S]*(右侧|right)[\s\S]*`?确认`?/i,
  'UI style must require a fixed footer with add actions on the left and confirm on the right',
);
assert.match(
  uiStyle,
  /(单一滚动|全弹层滚动|full-panel scroll|controls scroll away|按钮.*滚走)[\s\S]*(交付阻断|readiness blocker|not ready|不得.*交付)/i,
  'UI style must reject single-scroll panels where controls scroll away',
);

assert.match(
  testing,
  /(header|头部)[\s\S]*(footer|底部)[\s\S]*(remain visible|始终可见|不随.*滚动)/i,
  'Testing checks must verify header and footer stay visible while conditions scroll',
);
assert.match(
  testing,
  /(缺少|missing|没有)[\s\S]*(顶部|header)[\s\S]*(底部|footer)[\s\S]*(阻断|blocker|回归|regression)/i,
  'Testing pitfalls must flag missing fixed header/footer as a blocker or regression',
);

assert.match(
  makeui,
  /(高级筛选|advanced filter)[\s\S]*(三段|固定|header|footer|body)[\s\S]*(make-app-filter)/i,
  'MakeUI must route advanced-filter fixed panel layout details to make-app-filter',
);

for (const [name, content] of [
  ['make-app-filter/SKILL.md', skill],
  ['testing-and-pitfalls.md', testing],
  ['package-integration.md', packageIntegration],
  ['README.md', readme],
]) {
  assert.match(
    content,
    /@qfei-design\/make-app-filter@\^1\.0\.0/,
    `${name} must require @qfei-design/make-app-filter@^1.0.0 as the supported baseline`,
  );
  assert.doesNotMatch(
    content,
    /@qfei-design\/make-filter|@qfei-design\/make-app-filter@\^0\./i,
    `${name} must not keep the retired package name or pre-1.0 baseline`,
  );
}

assert.match(
  skill,
  /package\.ai\.json\.readOrder[\s\S]*(source of truth|唯一|准则|为准)/i,
  'make-app-filter must use package.ai.json.readOrder as the package documentation source of truth',
);
assert.doesNotMatch(
  `${skill}\n${readme}`,
  /node_modules\/@qfei-design\/make-app-filter\/docs\/|`docs\/(?:agent-usage|api)\.md`/i,
  'make-app-filter docs must not hardcode unpublished package docs paths',
);
assert.match(
  packageIntegration,
  /(Lookup)[\s\S]*(complete runtime schema|完整.*schema)[\s\S]*(relation|target)/i,
  'package integration must assign Lookup relation and target-field resolution to the host runtime schema adapter',
);
assert.match(
  packageIntegration,
  /key:\s*sourceLookupField\.key[\s\S]*lookup:[\s\S]*relationKey[\s\S]*targetField:[\s\S]*satisfies AdvancedFilterField/,
  'package integration must show the normalized Lookup field shape with the source field key and resolved target metadata',
);
assert.match(
  testing,
  /(Lookup)[\s\S]*(source field|源字段)[\s\S]*(CEL|expression|表达式)/i,
  'testing guidance must verify Lookup expressions use the source field key',
);

assert.match(
  filterModel,
  /import type[\s\S]*AdvancedFilterGroup[\s\S]*from ["']@qfei-design\/make-app-filter["']/,
  'filter model must import Filter IR types from the package public entrypoint',
);
assert.doesNotMatch(
  filterModel,
  /type\s+AdvancedFilter(?:Operator|Value|Condition|Group)\s*=|type\s+DateRangeValue\s*=/,
  'filter model must not copy package-owned Filter IR type definitions',
);

const filterReferences = [
  filterModel,
  operatorMatrix,
  serviceTranslation,
  testing,
  headerTableLinkage,
].join('\n');

assert.doesNotMatch(
  filterReferences,
  /\b(?:is_any_of|is_none_of|not_contains_date)\b/,
  'filter references must not retain removed package operator names',
);
assert.doesNotMatch(
  operatorMatrix,
  /## Current package baseline|\| `Make\.Field\.[^`]+` \|/,
  'operator guidance must not copy a static package operator matrix',
);
assert.match(
  operatorMatrix,
  /getOperatorsForField[\s\S]*(source of truth|唯一|为准)/i,
  'operator guidance must make package APIs the source of truth for the effective operator set',
);
assert.doesNotMatch(
  filterReferences,
  /(cartesian product|笛卡尔积|host implementation)[\s\S]{0,240}(DNF|distribut)|Do not emit `?\(A \|\| B\) && C`?[\s\S]{0,240}distribut/i,
  'filter references must not require hosts to implement DNF distribution',
);
assert.match(
  serviceTranslation,
  /compileListFilter[\s\S]*(unchanged|原样|sole|唯一)[\s\S]*(Service|backend|后端)/i,
  'service guidance must submit compileListFilter output without host-side boolean rewrites',
);
assert.match(
  filterPreset,
  /(A\s*->\s*B\s*->\s*A|A\s*→\s*B\s*→\s*A)[\s\S]*(generation|代次|epoch)[\s\S]*(忽略|ignore|丢弃)/i,
  'filter preset guidance must reject ABA stale saves with a monotonic generation',
);
assert.match(
  skill,
  /make-app-permission/,
  'make-app-filter must hand list-access policy to make-app-permission',
);
assert.match(
  filterPreset,
  /(enabled|permission|权限)[\s\S]*(entityKey)[\s\S]*(generation|代次|epoch)/i,
  'filter preset context must include permission-enabled state, entityKey, and generation',
);
assert.match(
  filterPreset,
  /(permission|权限)[\s\S]*(disabled|关闭|撤销|denied)[\s\S]*(GET|PATCH|records|请求)[\s\S]*(block|阻止|不得|不能)/i,
  'permission loss must block new filter preset and records requests',
);
assert.match(
  packageIntegration,
  /key=\{resetKey\}[\s\S]*(useLayoutEffect|layout effect)[\s\S]*(requestId|request id|请求 ID)/i,
  'filter host example must reset by committed context and identify each local save request',
);
assert.doesNotMatch(
  packageIntegration,
  /if\s*\(\s*!Object\.is\(observedResetKeyRef\.current,\s*resetKey\)\s*\)/,
  'filter host example must not mutate request lifecycle refs during render',
);
assert.match(
  packageIntegration,
  /onPersistError[\s\S]*onApplyError[\s\S]*(separate|区分|only|仅)/i,
  'filter host example must keep persistence and applied-state callback errors separate',
);
const saveLifecycleEffect = packageIntegration.match(
  /useLayoutEffect\(\s*(?<callback>\(\) => \{(?<setup>[\s\S]*?)return \(\) => \{(?<cleanup>[\s\S]*?)\};\s*\})\s*,\s*\[\]\s*\);/,
);
assert.ok(saveLifecycleEffect, 'filter host example must define an effect setup and cleanup for save lifecycle');
assert.match(
  saveLifecycleEffect.groups.setup,
  /activeRef\.current\s*=\s*true\s*;/,
  'effect setup must re-arm the active flag after a StrictMode setup-cleanup-setup replay',
);
assert.match(saveLifecycleEffect.groups.cleanup, /activeRef\.current\s*=\s*false\s*;/);
assert.match(saveLifecycleEffect.groups.cleanup, /saveRequestRef\.current\s*=\s*null\s*;/);
const activeRef = { current: false };
const saveRequestRef = { current: null };
const setupSaveLifecycle = runInNewContext(
  `(${saveLifecycleEffect.groups.callback})`,
  { activeRef, saveRequestRef },
  { timeout: 1000 },
);
const firstCleanup = setupSaveLifecycle();
assert.equal(activeRef.current, true);
const obsoleteRequest = {};
saveRequestRef.current = obsoleteRequest;
firstCleanup();
assert.equal(activeRef.current, false);
assert.equal(saveRequestRef.current, null);
const secondCleanup = setupSaveLifecycle();
assert.equal(activeRef.current, true, 'StrictMode effect replay must leave the save lifecycle active');
assert.notEqual(saveRequestRef.current, obsoleteRequest, 'effect replay must invalidate an old save request');
secondCleanup();
assert.match(
  packageIntegration,
  /if\s*\(!activeRef\.current\s*\|\|\s*saveRequestRef\.current\s*!==\s*requestId\)\s*return\s*;/,
  'a stale or unmounted save must not apply a filter',
);
assert.match(testing, /validation failure[^\n]*(Popover|popover)[^\n]*(Sheet|sheet)[^\n]*open/i);
assert.match(testing, /every keystroke[^\n]*`确认`[^\n]*`完成`/i);
assert.match(testing, /unconfirmed draft changes[^\n]*(Popover|popover|Sheet|sheet)|(?:Popover|popover|Sheet|sheet)[^\n]*unconfirmed draft changes/i);
assert.match(
  filterPreset,
  /(filter|筛选)[\s\S]*(sort|排序)[\s\S]*(shared|共享|共同)[\s\S]*(request ID|请求 ID|pending-request|pending request)/i,
  'filter and sort must share request-identity-based preset pending state',
);
assert.match(
  filterPreset,
  /(unsupported|不支持|无法.*编辑)[\s\S]*(backend|后端)[\s\S]*(active|生效)[\s\S]*(warning|提示|可见)/i,
  'unsupported saved CEL must stay visibly active while backend filtering remains active',
);
assert.match(
  skill,
  /(手机|phone)[\s\S]{0,260}(顶部|toolbar)[^\n]*(筛选|filter)[\s\S]{0,260}(不需要|不得|without)[^\n]*(CanvasTable|表头|header linkage)/i,
  'phone filtering must not require a hidden CanvasTable header linkage',
);
assert.match(
  skill,
  /(desktop|桌面)[^\n]*(tablet|平板)[\s\S]{0,260}(CanvasTable)[^\n]*(表头|header)[^\n]*(联动|linkage)/i,
  'desktop and tablet filtering must retain CanvasTable header linkage',
);

console.log('make filter panel layout contract passed');
