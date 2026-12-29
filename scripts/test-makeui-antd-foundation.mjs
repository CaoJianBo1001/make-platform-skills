import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const themeUrl = new URL('../skills/makeui/assets/antd-foundation/theme.mjs', import.meta.url);
const theme = () => import(themeUrl.href);

test('the copied design contract and AntD foundation use the same framework navigation and region order', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'makeui framework contract '));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const assets = new URL('../skills/makeui/assets/', import.meta.url);
  for (const name of ['antd-foundation', 'design-plan']) {
    fs.cpSync(new URL(name + '/', assets), path.join(directory, name), { recursive: true });
  }

  // Change one declaration in this isolated copy and exercise both runtime consumers.
  const framework = { mode: 'header', regions: ['main', 'aside'] };
  fs.writeFileSync(path.join(directory, 'antd-foundation', 'framework-layouts.mjs'),
    'export const frameworkLayouts = ' + JSON.stringify({ canvas: framework }));
  const foundation = await import(pathToFileURL(path.join(directory, 'antd-foundation', 'theme.mjs')).href);
  const presentation = foundation.resolveAppPresentation({
    choices: { navigation: 'double' },
    layout: { framework: { id: 'canvas' } },
  });
  assert.equal(presentation.navigation.mode, framework.mode);
  assert.deepEqual(presentation.regions.map(({ id }) => id), framework.regions);

  const contract = await import(pathToFileURL(path.join(directory, 'design-plan', 'contract.mjs')).href);
  const plan = {
    contract: contract.DESIGN_PLAN_CONTRACT,
    provenance: { style: 'antd' },
    appearance: {
      theme: 'light', icon: 'default', motion: 'system',
      colors: { accent: '#1677ff', bg: '#fff', surface: '#fff', fg: '#111' },
      metrics: {}, controls: {}, typography: {},
    },
    layout: {
      navigation: { mode: framework.mode, widths: {} },
      detail: { mode: 'page', widths: { drawer: '50%', wideDrawer: '88%' } },
      presentation: 'native', surface: 'flat',
      framework: { id: 'canvas', contentSource: 'target-page', regions: [
        { id: 'main', items: [{ kind: 'view', role: 'summary' }, { kind: 'view', role: 'records' }] },
        { id: 'aside', items: [{ kind: 'view', role: 'detail' }] },
      ] },
    },
    requiredCapabilities: [],
  };
  assert.deepEqual(contract.validateDesignPlan(plan).layout.framework.regions, plan.layout.framework.regions);
  assert.throws(() => contract.validateDesignPlan({
    ...plan,
    layout: { ...plan.layout, framework: { ...plan.layout.framework, regions: plan.layout.framework.regions.toReversed() } },
  }), /工作台布局或业务区域/);
  const unknown = foundation.resolveAppPresentation({ choices: { navigation: 'double' }, layout: { framework: { id: 'toString' } } });
  assert.equal(unknown.navigation.mode, 'double');
  assert.equal(unknown.regions, undefined);
});

test('the published framework map cannot change the foundation through its exported entries', async () => {
  const { frameworkLayouts } = await import('../skills/makeui/assets/design-plan/contract.mjs');
  const { resolveAppPresentation } = await theme();
  const sidebar = { layout: { framework: { id: 'sidebar' } } };
  assert.throws(() => { frameworkLayouts.sidebar.mode = 'bottom'; }, TypeError);
  assert.throws(() => { frameworkLayouts.sidebar.regions.push('aside'); }, TypeError);
  const presentation = resolveAppPresentation(sidebar);
  assert.equal(presentation.navigation.mode, 'single');
  assert.deepEqual(presentation.regions.map(({ id }) => id), ['main']);
});

test('MakeDesign colors, control overrides and semantic colors become official Ant Design tokens without changing the plan', async () => {
  const { toAntdTokens, isDarkDesign } = await theme();
  const design = {
    choices: { theme: 'dark' },
    colors: { accent: '#f54e00', bg: '#141414', surface: '#1f1f1f', fg: '#efefef', muted: '#aaaaaa', border: '#444444', success: '#34b663', warn: '#ffc53d', danger: '#ff4d4f' },
    controls: { style: { '--mk-accent': '#ff5600', '--mk-ink': '#ffffff', '--mk-height': '42px', '--mk-radius': '7px', '--mk-font': 'Example Sans', '--mk-hover': '#3f302a' } },
    metrics: { bodySize: 15, headingSize: 26, lineHeight: 1.6, controlHeight: 36, radius: 4 },
  };
  const before = structuredClone(design);
  const tokens = toAntdTokens(design);
  assert.equal(isDarkDesign(design), true);
  assert.equal(tokens.colorPrimary, '#ff5600');
  assert.equal(tokens.colorText, '#ffffff');
  assert.equal(tokens.colorBgLayout, '#141414');
  assert.equal(tokens.colorBgContainer, '#1f1f1f');
  assert.equal(tokens.colorSuccess, '#34b663');
  assert.equal(tokens.colorWarning, '#ffc53d');
  assert.equal(tokens.colorError, '#ff4d4f');
  assert.equal(tokens.colorBorder, '#444444');
  assert.equal(tokens.controlHeight, 42);
  assert.equal(tokens.borderRadius, 7);
  assert.equal(tokens.fontFamily, 'Example Sans');
  assert.equal(tokens.fontSize, 15);
  assert.equal(tokens.lineHeight, 1.6);
  assert.equal(tokens.controlItemBgHover, '#3f302a');
  assert.equal(tokens.colorBgTextHover, '#3f302a');
  assert.deepEqual(design, before);
});

test('v1 metrics remain usable when a plan has no control override, and malformed dimensions cannot poison CSS', async () => {
  const { toAntdTokens, toMakeDesignVariables } = await theme();
  const design = { metrics: { bodySize: 16, headingSize: 28, padding: 24, controlHeight: 38, radius: 6 }, controls: { style: { '--mk-size': 'invalid', '--mk-height': 'NaNpx', '--mk-radius': '-4px' } } };
  assert.equal(toAntdTokens(design).controlHeight, 38);
  assert.equal(toAntdTokens(design).borderRadius, 6);
  assert.equal(toAntdTokens(design).fontSize, 16);
  const variables = toMakeDesignVariables(design);
  assert.equal(variables['--makeui-content-padding'], '24px');
  assert.equal(variables['--makeui-heading-size'], '28px');
  assert.equal(variables['--makeui-radius'], '6px');
});

test('detail density follows selected typography and row metrics while leaving multiline items free to grow', async () => {
  const { toMakeDesignVariables } = await theme();
  const compact = toMakeDesignVariables({ metrics: { bodySize: 14, lineHeight: 1.5, rowHeight: 40 } });
  assert.equal(compact['--makeui-font-size'], '14px');
  assert.equal(compact['--makeui-line-height'], '1.5');
  assert.equal(compact['--makeui-detail-row-height'], '40px');
  assert.equal(compact['--makeui-detail-row-padding'], '9px');
  const comfortable = toMakeDesignVariables({ metrics: { bodySize: 20, lineHeight: 1.6, rowHeight: 64 } });
  assert.equal(comfortable['--makeui-font-size'], '20px');
  assert.equal(comfortable['--makeui-detail-row-height'], '64px');
  assert.equal(comfortable['--makeui-detail-row-padding'], '15.5px');
  const largeText = toMakeDesignVariables({ metrics: { bodySize: 28, rowHeight: 40 } });
  assert.equal(largeText['--makeui-detail-row-padding'], '4px');
  const invalid = toMakeDesignVariables({ metrics: { rowHeight: -20 } });
  assert.equal(invalid['--makeui-detail-row-height'], '44px');
  const css = fs.readFileSync(new URL('../skills/makeui/assets/antd-foundation/styles.css', import.meta.url), 'utf8');
  for (const tag of ['dt', 'dd']) {
    const rule = css.match(new RegExp(`\\.makeui-antd-detail-item > ${tag}\\s*\\{([^}]+)\\}`))?.[1];
    assert.match(rule ?? '', new RegExp(`font-size:\\s*var\\(--makeui-role-${tag === 'dt' ? 'meta' : 'body'}-size`));
    assert.match(rule ?? '', /line-height:\s*var\(--makeui-line-height/);
  }
  const item = css.match(/\.makeui-antd-detail-item\s*\{([^}]+)\}/)?.[1];
  assert.match(item ?? '', /min-height:\s*var\(--makeui-detail-row-height/);
  assert.match(item ?? '', /padding:\s*var\(--makeui-detail-row-padding/);
  assert.doesNotMatch(item ?? '', /(?:^|;)\s*(?:height|max-height|overflow):/);
});

test('region detail density uses default typography when the design is omitted', async () => {
  const { toRegionSpacingVariables } = await theme();
  const compact = toRegionSpacingVariables(undefined, 'compact');
  const standard = toRegionSpacingVariables(undefined, 'standard');
  assert.deepEqual(compact, toRegionSpacingVariables({}, 'compact'));
  assert.deepEqual(standard, toRegionSpacingVariables({}, 'standard'));
  assert.equal(compact['--makeui-detail-row-padding'], '7px');
  assert.equal(standard['--makeui-detail-row-padding'], '13px');
  assert.equal(toRegionSpacingVariables(), undefined);
});

test('dark theme selection is explicit and can also be read from the v1 control style', async () => {
  const { isDarkDesign } = await theme();
  assert.equal(isDarkDesign({ choices: { theme: 'dark' } }), true);
  assert.equal(isDarkDesign({ controls: { style: { '--mk-mode': 'dark' } } }), true);
  assert.equal(isDarkDesign({ choices: { theme: 'light' }, controls: { style: { '--mk-mode': 'dark' } } }), false);
  assert.equal(isDarkDesign({}), false);
});

test('selected detail surfaces do not overwrite the platform create and edit defaults', async () => {
  const { resolveRecordSurface } = await theme();
  for (const mode of ['create', 'edit']) {
    for (const detailOpening of ['page', 'drawer', 'wide-drawer', 'system']) {
      assert.deepEqual(resolveRecordSurface({ choices: { detailOpening } }, mode), { kind: 'drawer', size: '60%' });
    }
  }
  assert.deepEqual(resolveRecordSurface({ choices: { detailOpening: 'page' } }, 'detail'), { kind: 'page' });
  assert.deepEqual(resolveRecordSurface({}, 'detail'), { kind: 'drawer', size: '60%' });
  assert.deepEqual(resolveRecordSurface({ choices: { detailOpening: 'system' } }, 'detail'), { kind: 'drawer', size: '60%' });
  for (const [detailOpening, key, fallback] of [['drawer', 'drawer', '50%'], ['wide-drawer', 'wideDrawer', '88%']]) {
    const plan = (width, detailWidth) => ({ choices: { detailOpening }, layout: { structure: {
      widths: { [key]: width }, detailWidths: { [key]: detailWidth },
    } } });
    assert.deepEqual(resolveRecordSurface(plan(640, '73.5%'), 'detail'), { kind: 'drawer', size: '73.5%' });
    for (const width of [undefined, 560, 960, 640]) {
      assert.deepEqual(resolveRecordSurface(plan(width), 'detail'), { kind: 'drawer', size: fallback });
    }
    for (const malformed of ['88px', '0%', '101%', '88%\n', 'calc(50% + 5px)', 88, null]) {
      assert.deepEqual(resolveRecordSurface(plan(undefined, malformed), 'detail'), { kind: 'drawer', size: fallback });
    }
  }
});

test('app presentation follows explicit navigation, resolved widths, recipe surfaces and applicable slots without mutating the handoff', async () => {
  const { resolveAppPresentation, toMakeDesignVariables } = await theme();
  const design = { choices: { navigation: 'double', icon: 'thin', motion: 'reduced', tuning: { fine: { shadow: 'raised' } } }, colors: { 'sidebar-bg': '#123456', 'sidebar-fg': '#abcdef', 'sidebar-active': '#234567' }, metrics: { padding: 36, tracking: -.04 }, controls: { style: { '--mk-mono-font': 'Example Mono' } }, layout: { recipe: { nav: 'top', surface: 'inset' }, presentation: { id: 'aurora' }, componentSuite: { id: 'line', rules: { action: 'outline', field: 'inset', panels: 'flat', tabs: 'underline', status: 'outline' } }, structure: { resolvedNavigation: { mode: 'top', singleSidebar: 216, primaryRail: 70, secondarySidebar: 196, rail: 72, workspaceSidebar: 256 } }, secondaryCards: { enabled: false, resolvedStyle: 'soft', applicability: 'Existing cards only' } }, illustration: { id: 'orbit', path: 'assets/orbit.png' } };
  const before = structuredClone(design);
  const result = resolveAppPresentation(design);
  assert.equal(result.navigation.mode, 'double');
  assert.equal(result.navigation.widths.primaryRail, 70);
  assert.equal(result.navigation.widths.secondarySidebar, 196);
  assert.equal(result.surface, 'inset');
  assert.equal(result.presentationId, 'aurora');
  assert.equal(result.componentSuite.rules.action, 'outline');
  assert.equal(result.applicability.secondaryCards, 'disabled');
  assert.equal(result.applicability.illustration, 'host-slot-only');
  const variables = toMakeDesignVariables(design);
  assert.equal(variables['--makeui-sidebar-bg'], '#123456');
  assert.equal(variables['--makeui-sidebar-active'], '#234567');
  assert.equal(variables['--makeui-tracking'], '-0.04em');
  assert.equal(variables['--makeui-mono-font'], 'Example Mono');
  assert.equal(variables['--makeui-gap'], '24px');
  assert.equal(variables['--makeui-icon-stroke'], '1.25');
  assert.equal(variables['--makeui-motion-duration'], '0ms');
  assert.match(variables['--makeui-shadow'], /24px/);
  assert.deepEqual(design, before);
  assert.equal(resolveAppPresentation({ layout: { recipe: { nav: 'rail' } } }).navigation.mode, 'rail');
  assert.equal(resolveAppPresentation({ layout: { recipe: { nav: 'workspace' } } }).navigation.widths.workspaceSidebar, 240);
  assert.ok(resolveAppPresentation({ layout: { recipe: { nav: 'workspace' } } }).fallbacks.includes('workspaceSidebar:contract-default:240'));
  assert.equal(resolveAppPresentation({ choices: { navigation: 'single' }, layout: { recipe: { nav: 'workspace' } } }).navigation.mode, 'single');
  assert.equal(resolveAppPresentation().navigation.mode, 'single');
});

test('app presentation exposes only configured overview layout for an existing host summary', async () => {
  const { resolveAppPresentation } = await theme();
  const resolveOverview = (recipe) => resolveAppPresentation({ layout: { recipe } }).overview;
  assert.equal(resolveOverview(undefined), undefined);
  assert.deepEqual(resolveOverview({ overview: 'feature' }), { composition: 'feature' });
  assert.deepEqual(resolveOverview({ cards: false }), { cardLayout: false });
  assert.deepEqual(resolveOverview({ overview: 'ledger', cards: true }), { composition: 'ledger', cardLayout: true });
  assert.equal(resolveOverview({ overview: 'invalid', cards: 'no' }), undefined);
});

test('business typography consumes independent owner roles once, records old-payload fallbacks and separates body tracking', async () => {
  const { resolveTypography, toMakeDesignVariables, toAntdTokens, toAntdComponentTokens, toMakeMobileTheme } = await theme();
  const roles = { pageTitle: 28, recordTitle: 19, sectionTitle: 16, body: 15, fieldLabel: 13, controlText: 14, meta: 11, phoneHeader: 17, sheetTitle: 18, sheetHeading: 16, sheetBody: 14, sheetMeta: 12 };
  const design = { metrics: { bodySize: 18, headingSize: 32, tracking: -.03 }, controls: { style: { '--mk-size': '18px', '--mk-heading-size': '32px' } }, typography: { contract: 'makeui-business-typography/v1', roles, tracking: { body: 0, heading: -.03 }, sources: Object.fromEntries(Object.keys(roles).map(key => [key, 'owner:' + key])) } };
  const before = structuredClone(design);
  const resolved = resolveTypography(design);
  assert.deepEqual(resolved.roles, roles);
  assert.equal(resolved.sources.recordTitle, 'owner:recordTitle');
  assert.equal(resolved.tracking.body, 0);
  assert.equal(resolved.tracking.heading, -.03);
  const variables = toMakeDesignVariables(design);
  assert.equal(variables['--makeui-font-size'], '15px');
  assert.equal(variables['--makeui-role-page-title-size'], '28px');
  assert.equal(variables['--makeui-role-record-title-size'], '19px');
  assert.equal(variables['--makeui-role-meta-size'], '11px');
  assert.equal(variables['--makeui-heading-size'], '32px', 'legacy display value remains available without becoming a business title');
  assert.equal(variables['--makeui-tracking'], '0em');
  assert.equal(variables['--makeui-heading-tracking'], '-0.03em');
  assert.equal(toAntdTokens(design).fontSize, 15);
  const components = toAntdComponentTokens(design);
  assert.equal(components.Form.labelFontSize, 13);
  for (const key of ['Input', 'InputNumber', 'Select', 'DatePicker', 'TimePicker', 'Cascader', 'TreeSelect', 'AutoComplete']) assert.equal(components[key].fontSize, 14, key + ' uses the control text role');
  assert.equal(components.Input.inputFontSize, 14);
  assert.equal(components.Select.optionFontSize, 14);
  assert.equal(components.Tag.fontSizeSM, 11);
  const mobile = toMakeMobileTheme(design);
  assert.deepEqual(Object.fromEntries(['contentSize','fieldLabelSize','controlTextSize','pageHeaderSize','sheetTitleSize','sheetHeadingSize','sheetBodySize','sheetMetaSize'].map(key=>[key,mobile[key]])), {contentSize:'15px',fieldLabelSize:'13px',controlTextSize:'14px',pageHeaderSize:'17px',sheetTitleSize:'18px',sheetHeadingSize:'16px',sheetBodySize:'14px',sheetMetaSize:'12px'});
  assert.equal(mobile.letterSpacing, '0em');
  const old = resolveTypography({ metrics: { bodySize: 18, headingSize: 32, tracking: .06 } });
  assert.equal(old.roles.body, 18);
  assert.equal(old.roles.pageTitle, 32);
  assert.match(old.sources.pageTitle, /legacy/);
  assert.equal(old.roles.recordTitle, 16);
  assert.equal(old.roles.phoneHeader, 16);
  assert.equal(old.roles.sheetMeta, 13);
  assert.equal(old.tracking.body, .06);
  assert.match(old.sources.body, /legacy/);
  assert.match(old.sources.recordTitle, /official/);
  assert.match(old.sources['tracking.body'], /legacy/);
  const invalid = resolveTypography({ typography: { roles: { body: 0, recordTitle: -1, controlText: NaN, meta: Infinity } } });
  assert.equal(invalid.roles.body, 14);assert.equal(invalid.roles.recordTitle, 16);assert.equal(invalid.roles.controlText, 14);assert.equal(invalid.roles.meta, 12);
  const fontOnly = { typography: { body: 'Owner Body', heading: 'Owner Heading', mono: 'Owner Mono' } };
  assert.equal(toAntdTokens(fontOnly).fontFamily, 'Owner Body');
  assert.equal(toMakeDesignVariables(fontOnly)['--makeui-heading-font'], 'Owner Heading');
  assert.equal(toMakeDesignVariables(fontOnly)['--makeui-mono-font'], 'Owner Mono');
  assert.deepEqual(design, before);
});

test('field spans follow field type rather than the label or candidate values', async () => {
  const { isWideField } = await theme();
  for (const fieldType of ['Make.Field.TextArea', 'Make.Field.URL', 'Make.Field.File', 'Make.Field.Lookup']) assert.equal(isWideField(fieldType), true);
  for (const fieldType of ['Make.Field.Text', 'Make.Field.SingleSelect', 'Make.Field.MultiSelect', 'Make.Field.Date', 'Make.Field.DateRange', 'constructor', '__proto__', undefined]) assert.equal(isWideField(fieldType), false);
});

test('the surface heading consumes the selected typography variable and preserves a shrinkable title slot', () => {
  const css = fs.readFileSync(new URL('../skills/makeui/assets/antd-foundation/styles.css', import.meta.url), 'utf8');
  const heading = css.match(/\.makeui-antd-surface-heading\s*\{([^}]+)\}/)?.[1];
  assert.ok(heading);
  assert.match(heading, /font-size:\s*var\(--makeui-role-record-title-size/);
  assert.match(heading, /min-width:\s*0/);
  assert.match(heading, /text-overflow:\s*ellipsis/);
});

test('owned title and brand rules use semantic sizes and keep narrow navigation text on one line', () => {
  const css = fs.readFileSync(new URL('../skills/makeui/assets/antd-foundation/styles.css', import.meta.url), 'utf8');
  const shellTitle = css.match(/\.makeui-antd-shell-title\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(shellTitle, /font-size:\s*var\(--makeui-role-record-title-size/);
  assert.match(shellTitle, /letter-spacing:\s*var\(--makeui-heading-tracking/);
  const label = css.match(/\.makeui-antd-shell-brand-label\s*\{([^}]+)\}/)?.[1] ?? '';
  for (const rule of [/min-width:\s*0/, /overflow:\s*hidden/, /white-space:\s*nowrap/, /text-overflow:\s*ellipsis/]) assert.match(label, rule);
  assert.match(css, /data-navigation='double'[^}]+makeui-antd-shell-brand[^}]+padding-inline:\s*min\(/);
  assert.match(css, /data-navigation='rail'[^}]+makeui-antd-shell-brand[^}]+padding-inline:\s*min\(/);
});

test('mobile themes preserve the current plan through public semantic tokens without changing Make phone geometry', async () => {
  const { toMakeMobileTheme } = await theme();
  const design = {
    choices: { theme: 'dark', icon: 'thin', motion: 'reduced', tuning: { fine: { shadow: 'raised' } } },
    colors: { accent: '#edb944', 'accent-on': '#271c04', surface: '#252116', bg: '#16130e', fg: '#f2e7cf', muted: '#b6a98a', meta: '#a59472', border: '#625435', 'border-soft': '#413822' },
    metrics: { bodySize: 18, headingSize: 30, lineHeight: 1.7, tracking: .06, radius: 14, controlHeight: 46 },
    controls: { style: { '--mk-font': 'Example Serif', '--mk-mono-font': 'Example Mono', '--mk-hover': '#3b321a', '--mk-action-radius': '18px' } },
    layout: { componentSuite: { rules: { action: 'outline', field: 'inset' } } },
  };
  const before = structuredClone(design);
  const mobile = toMakeMobileTheme(design);
  assert.equal(mobile.primary, '#edb944');
  assert.equal(mobile.onPrimary, '#271c04');
  assert.equal(mobile.actionBackground, 'transparent');
  assert.equal(mobile.actionText, '#edb944');
  assert.equal(mobile.actionBorder, '#edb944');
  assert.equal(mobile.primarySoft, '#3b321a');
  assert.equal(mobile.surface, '#252116');
  assert.equal(mobile.page, '#16130e');
  assert.equal(mobile.controlSurface, '#16130e');
  assert.equal(mobile.text, '#f2e7cf');
  assert.equal(mobile.line, '#413822');
  assert.equal(mobile.controlBorder, '#625435');
  assert.equal(mobile.fontFamily, 'Example Serif');
  assert.equal(mobile.monoFontFamily, 'Example Mono');
  assert.equal(mobile.contentSize, '18px');
  assert.equal(mobile.sheetBodySize, '14px');
  assert.equal(mobile.sheetTitleSize, '16px');
  assert.equal(mobile.lineHeight, '1.7');
  assert.equal(mobile.letterSpacing, '0.06em');
  assert.equal(mobile.controlRadius, '14px');
  assert.equal(mobile.actionRadius, '18px');
  assert.equal(mobile.iconStroke, '1.25');
  assert.equal(mobile.motionDuration, '0ms');
  assert.match(mobile.shadow, /24px/);
  assert.doesNotMatch(mobile.shadow, /var\(--makeui-/);
  for (const fixed of ['touchHeight', 'wheelHeight', 'sheetRadius', 'navigationMode']) assert.equal(fixed in mobile, false);
  const compact = toMakeMobileTheme({ metrics: { bodySize: 12, headingSize: 20, radius: 0 } });
  assert.equal(compact.contentSize, '12px');
  assert.equal(compact.controlRadius, '0px');
  assert.deepEqual(design, before);
});

const dependencyRoot = process.argv.find((arg) => arg.startsWith('--dependencies='))?.slice('--dependencies='.length);
const domDependencyRoot = process.argv.find((arg) => arg.startsWith('--dom-dependencies='))?.slice('--dom-dependencies='.length);

const domFixture = String.raw`
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const external = createRequire(path.join(process.argv[2], '__makeui_dom__.cjs'));
const {JSDOM} = external('jsdom');
const dom = new JSDOM('<!doctype html><html><body style="letter-spacing:normal"><button id="outside">外部按钮</button><div id="app"></div><div id="custom-popup-host"></div></body></html>', {pretendToBeVisual:true,url:'https://example.test/'});
for (const key of ['window','document','HTMLElement','HTMLBodyElement','HTMLHtmlElement','Element','Node','SVGElement','ShadowRoot','Document','MutationObserver']) globalThis[key] = key === 'window' ? dom.window : dom.window[key];
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = query => ({matches:false,media:query,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
globalThis.ResizeObserver = class {observe(){}unobserve(){}disconnect(){}};
const React = require('react');
const act = React.act ?? require('react-dom/test-utils').act;
const {createRoot} = require('react-dom/client');
const {Form,Input,Button,Select,DatePicker,TimePicker,Cascader,InputNumber,ConfigProvider,Drawer,Modal,Dropdown,theme:antdTheme} = require('antd');
const dayjs = require('dayjs');
const {MakeDesignProvider,MakeDetailGrid,MakeFormLayout,MakeFormItem,MakeAppShell,MakeFrameworkRegions,MakeRecordSurface,MakeTabs,useMakeDesign} = require('./foundation.cjs');
const filledPlan={colors:{accent:'#c43816','accent-on':'#ffffff'},layout:{componentSuite:{rules:{tabs:'filled'}}}};
const underlinePlan={...filledPlan,layout:{componentSuite:{rules:{tabs:'underline'}}}};
function tabItems(){return [{key:'first',label:'First',children:React.createElement(TabDraft)},{key:'second',label:'Second',children:'Second content'},{key:'disabled',label:'Disabled',disabled:true,children:'Disabled content'}];}
function TabDraft(){const [count,setCount]=React.useState(0);return React.createElement('button',{id:'tab-draft',onClick:()=>setCount(value=>value+1)},'Draft '+count);}
function TabsHarness({design=filledPlan,...props}){return React.createElement(MakeDesignProvider,{design},React.createElement(MakeTabs,{items:tabItems(),...props}));}
async function nestedDetailBodyRegression(root) {
 const element = React.createElement;
 const widths = { drawer: '60%', wideDrawer: '88%' };
 const design = { contract: 'makedesign-plan/v1', layout: { detail: { mode: 'drawer', widths } } };
 await act(async () => root.render(element(MakeRecordSurface, {
  mode: 'detail', open: true, title: '详情', onClose() {},
  design: { choices: { detailOpening: 'drawer', motion: 'reduced' }, layout: { structure: { detailWidths: widths } } },
 }, element('div', null,
  element('div', { id: 'visible-detail-body' }, '详情正文'),
  element('div', { id: 'nested-create-host' }),
  element(ConfigProvider, {
   getPopupContainer: () => document.querySelector('#nested-create-host'),
   drawer: { styles: { root: { position: 'absolute' } } },
  }, element(MakeRecordSurface, { mode: 'create', open: true, title: '新建', onClose() {} },
   element('div', { id: 'nested-create-body' }, '新建正文')))))));
 const content = document.querySelector('#visible-detail-body');
 const surface = content.closest('[role="dialog"]');
 const nested = document.querySelector('#nested-create-body');
 assert.ok(surface.contains(nested), 'the locally mounted portal must really be a descendant of the detail drawer');
 assert.ok(nested.closest('[role="dialog"]').classList.contains('makeui-record-mode-create'));
 const width = window.innerWidth * 0.6;
 surface.style.width = width + 'px';
 surface.style.boxSizing = 'border-box';
 surface.getBoundingClientRect = () => ({ left: window.innerWidth - width, right: window.innerWidth, top: 0, bottom: 480, width, height: 480 });
 for (const body of [content, nested]) {
  body.getBoundingClientRect = () => ({ left: window.innerWidth - 220, right: window.innerWidth - 20, top: 50, bottom: 75, width: 200, height: 25 });
 }
 const { assertOpenedRecordDetail } = await import('./record-detail-browser-acceptance.mjs');
 assert.equal((await assertOpenedRecordDetail({ design, presentation: 'desktop', surface, content })).actualWidth, width);
 content.hidden = true;
 await assert.rejects(assertOpenedRecordDetail({ design, presentation: 'desktop', surface, content: nested }), /正文.*同一.*容器/);
 await act(async () => root.render(null));
 console.log('official nested drawer cannot supply the outer detail body: PASS');
}
async function documentedDetailBodyRegression(root) {
 const example = fs.readFileSync(path.join(__dirname, 'documented-detail-example.js'), 'utf8');
 const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
 const runExample = new AsyncFunction('page', 'expect', 'query', 'originalDesign', example);
 const {pathToFileURL} = require('node:url');
 const element = React.createElement;
 const query = '合同 A';
 const rectangle = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });

 function isVisible(node) {
  if (!node?.isConnected || getComputedStyle(node).visibility === 'hidden') return false;
  for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
   if (ancestor.hidden || getComputedStyle(ancestor).display === 'none') return false;
  }
  return true;
 }
 // JSDOM has no innerText. Model the visible inline text used by these fixtures.
 function renderedText(node) {
  return [...node.childNodes].map(child => child.nodeType === 3
   ? (isVisible(node) ? child.textContent : '') : renderedText(child)).join('');
 }
 async function activate(node) {
  assert.ok(isVisible(node), 'the documented button must be visible');
  await act(async () => node.click());
 }
 function browserArgs(args) {
  assert.equal(new URL(args.moduleURL).pathname, '/test-utils/record-detail-browser-acceptance.mjs');
  const values = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, value?.node ?? value]));
  return { ...values, moduleURL:pathToFileURL(path.join(__dirname, 'record-detail-browser-acceptance.mjs')).href };
 }
 const roleSelector = { heading:'h1,h2,h3,h4,h5,h6', button:'button', dialog:'dialog,[role="dialog"]' };
 function locator(all) {
  function find() {
   const matches = all();
   assert.ok(matches.length <= 1, 'strict locator matched ' + matches.length + ' elements');
   return matches[0];
  }
  function descendants(selector, matches = () => true) {
   return locator(() => all().flatMap(scope => [...scope.querySelectorAll(selector)]).filter(matches));
  }
  return {
   all,
   find,
   locator(selector) {
    const visible = selector.endsWith(':visible');
    return descendants(visible ? selector.slice(0, -':visible'.length) : selector, visible ? isVisible : undefined);
   },
   getByTestId(id) {
    return descendants('[data-testid="' + id + '"]');
   },
   getByRole(role, { name } = {}) {
    return descendants(roleSelector[role], node => isVisible(node)
     && (name === undefined || (node.getAttribute('aria-label') ?? renderedText(node)).replace(/\s+/g, ' ').trim() === name));
   },
   async elementHandle() {
    const node = find();
    return node && { node, click:() => activate(node) };
   },
   async evaluateAll(callback, args) { return callback(all(), browserArgs(args)); },
   async click() { await activate(find()); },
  };
 }
 const page = {
  ...locator(() => [document]),
  url: () => window.location.href,
  evaluate(callback, args) { return callback(browserArgs(args)); },
 };
 const expect = target => ({
  async toBeVisible() {
   assert.ok(isVisible(target.find()), 'the documented locator must match a visible node');
  },
  async toBeHidden() {
   await waitFor(() => !isVisible(target.find()));
  },
  async toHaveCount(count) {
   assert.equal(target.all().length, count, 'the documented locator must have the expected number of matches');
  },
  async toHaveText(text, { useInnerText = false } = {}) {
   const node = target.find();
   const actual = useInnerText ? node?.innerText : node?.textContent;
   assert.equal(actual?.replace(/\s+/g, ' ').trim(), text, 'the actual contract number must be mounted with the expected value');
  },
 });

 const widths = { drawer:'50%', wideDrawer:'88%' };
 const surfaceDesign = mode => ({ choices:{ detailOpening:mode, motion:'reduced' }, layout:{ structure:{ detailWidths:widths } } });
 // JSDOM does not resolve the inherited AntD color variable for computed text fill.
 const fixtureTextStyle = { color:'#1f2329' };
 function body(id, number, extra) {
  return element('div', { id, 'data-testid':'record-detail-body' },
   number && element('span', { 'data-testid':'record-detail-number', style:fixtureTextStyle }, number), extra);
 }
 function recordText(value, hiddenSuffix, backup, visibleOverride) {
  if (visibleOverride) return element('span', { style:{ visibility:'hidden' } }, '备用文字',
   element('span', { style:{ visibility:'visible' } }, value));
  if (hiddenSuffix === undefined && !backup) return value;
  const suffixStyle = hiddenSuffix === 'opacity' ? { opacity:0 }
   : hiddenSuffix === 'filter' ? { filter:'opacity(0)' } : undefined;
  return element(React.Fragment, null,
   hiddenSuffix === undefined ? value : value.slice(0, -1),
   hiddenSuffix !== undefined && element('span', { 'data-record-suffix':'', hidden:hiddenSuffix === true, style:suffixStyle }, value.slice(-1)),
   backup && element('span', { hidden:true, 'aria-hidden':true }, backup));
 }
 async function run({
  mode, ratio, fieldTop = 100, hasField = true, title = query, backgroundTitle = false,
  unrelatedClose = false, cache = false, nestedTitle, nestedCloseName, hideOwnClose = false, replaceOwnClose = false,
  recordUpdate, updateFrame = 1, hiddenBackup = false, publicClose = false, outsideBackup = false, visibleOverride = false,
  transparentEvidence,
 }) {
  const originalDesign = { designPlan:{ contract:'makedesign-plan/v1', layout:{ detail:{ mode, widths } } } };
  let closes = 0;
  let unrelatedCloses = 0;
  let otherActions = 0;
  const closeName = mode === 'page' ? '返回' : '关闭';
  function Fixture({ open, cachedOpen, record = {} }) {
   const shownTitle = recordText(record.title ?? title,
    recordUpdate?.hideTitleSuffix ? record.hideTitleSuffix ?? false : undefined, hiddenBackup && '备用标题', visibleOverride);
   const shownNumber = recordText(record.number ?? 'HT-001',
    recordUpdate?.hideNumberSuffix ? record.hideNumberSuffix ?? false : undefined, hiddenBackup && '备用编号', visibleOverride);
   const shownBody = body('active-record-detail-body', hasField && shownNumber,
    element(React.Fragment, null,
     outsideBackup && element('span', { style:{ opacity:0 } }, '其他透明文字'),
     (nestedTitle || nestedCloseName) && element('dialog', { open:true },
      nestedTitle && element('h3', null, nestedTitle),
      nestedCloseName && element('button', { 'aria-label':nestedCloseName, hidden:replaceOwnClose, onClick:() => unrelatedCloses++ }))));
   const onClose = () => { closes++; render(false, false); };
   const shownDetail = publicClose ? element(Drawer, {
    open, closable:false, classNames:{ section:'makeui-record-mode-detail' }, title:element('h2', { style:fixtureTextStyle }, shownTitle),
    extra:element(Button, { 'aria-label':record.closeAction ?? closeName, onClick:record.closeAction
     ? () => { otherActions++; render(false, false); }
     : onClose }, record.closeAction ?? closeName),
   }, shownBody) : element(MakeRecordSurface, {
    mode:'detail', open, title:shownTitle, design:surfaceDesign(mode), onClose,
   }, shownBody);
   return element(ConfigProvider, { theme:{ token:{ motion:false } } },
    backgroundTitle && element('h3', null, query),
    unrelatedClose && element('section', { role:mode === 'page' ? undefined : 'dialog' },
     element('button', { 'aria-label':closeName, onClick:() => unrelatedCloses++ })),
    cache && element(MakeRecordSurface, { mode:'detail', open:cachedOpen, title:'合同 C', design:surfaceDesign('drawer'), onClose() {} },
     body('cached-record-detail-body', 'HT-003')),
    shownDetail);
  }
  const render = (open, cachedOpen, record) => root.render(element(Fixture, { open, cachedOpen, record }));
  const requestFrame = window.requestAnimationFrame;
  const rangePrototype = window.Range.prototype;
  const nativeRangeRects = Object.getOwnPropertyDescriptor(rangePrototype, 'getClientRects');
  Object.defineProperty(rangePrototype, 'getClientRects', {
   configurable:true,
   // JSDOM has no text layout. CSS opacity and filters retain the inline text box.
   value() { return isVisible(this.startContainer.parentElement) ? [rectangle(0, 0, 20, 16)] : []; },
  });
  const beforeFrame = (frame, update) => {
   let count = 0;
   window.requestAnimationFrame = callback => requestFrame.call(window, timestamp => {
    if (++count === frame) {
     window.requestAnimationFrame = requestFrame;
     update();
    }
    callback(timestamp);
   });
  };
  try {
   if (cache) {
    await act(async () => render(false, true));
    assert.ok(isVisible(document.querySelector('#cached-record-detail-body')));
   }
   await act(async () => render(true, false));
   if (cache) {
    const previousBody = document.querySelector('#cached-record-detail-body');
    assert.ok(previousBody?.isConnected, 'the real AntD drawer keeps its closed body mounted');
    await waitFor(() => !isVisible(previousBody));
    assert.equal(page.getByTestId('record-detail-body').all().length, 2);
   }
   const activeBody = document.querySelector('#active-record-detail-body');
   const field = activeBody.querySelector('[data-testid="record-detail-number"]');
   const surface = activeBody.closest('.makeui-record-mode-detail');
   const heading = surface.querySelector('h2');
   assert.ok(heading && !activeBody.contains(heading), 'the official header is separate from the host body');
   // JSDOM leaves the heading's color variable unresolved when it computes the default text fill.
   const themeRoot = heading.closest('.makeui-antd-surface, .makeui-antd-page');
   const ink = themeRoot?.style.getPropertyValue('--makeui-ink');
   if (ink && getComputedStyle(heading).color === 'var(--makeui-ink)') heading.style.color = ink;
   for (const node of [heading, field].filter(Boolean)) {
    Object.defineProperty(node, 'innerText', { get:() => renderedText(node) });
   }
   // Keep the old test-id route as a decoy for a regression to header-only evidence.
   surface.dataset.testid = 'record-detail';
   const width = window.innerWidth * ratio;
   const left = window.innerWidth - width;
   surface.style.width = width + 'px';
   surface.style.boxSizing = 'border-box';
   surface.getBoundingClientRect = () => rectangle(left, 0, width, 600);
   heading.getBoundingClientRect = () => rectangle(left + 10, 10, 120, 30);
   if (field) field.getBoundingClientRect = () => rectangle(left + 10, fieldTop, 120, 30);
   if (hideOwnClose) surface.querySelector('button[aria-label="' + closeName + '"]').hidden = true;
   if (transparentEvidence) {
    const target = transparentEvidence === 'heading' ? heading : surface.querySelector('button[aria-label="' + closeName + '"]');
    beforeFrame(1, () => { target.style.opacity = '0'; });
   }
   if (replaceOwnClose) {
    const ownClose = surface.querySelector('button[aria-label="' + closeName + '"]');
    const nestedClose = activeBody.querySelector('dialog button');
    beforeFrame(1, () => {
     ownClose.remove();
     nestedClose.hidden = false;
    });
   }
   if (recordUpdate) {
    const button = publicClose ? surface.querySelector('button[aria-label="' + closeName + '"]') : undefined;
    beforeFrame(updateFrame, () => {
     assert.equal(heading.textContent, query);
     assert.equal(field.textContent, 'HT-001');
     act(() => require('react-dom').flushSync(() => render(true, false, recordUpdate)));
     assert.equal(surface.querySelector('h2'), heading, 'a record update keeps the same title element');
     assert.equal(activeBody.querySelector('[data-testid="record-detail-number"]'), field, 'a record update keeps the same field element');
     assert.equal(heading.textContent, recordUpdate.title ?? query);
     assert.equal(field.textContent, recordUpdate.number ?? 'HT-001');
     if (recordUpdate.hideTitleSuffix === true) assert.equal(heading.innerText.trim(), '合同');
     if (recordUpdate.hideNumberSuffix === true) assert.equal(field.innerText, 'HT-00');
     if (recordUpdate.hideTitleSuffix === 'opacity') {
      assert.equal(getComputedStyle(heading.querySelector('[data-record-suffix]')).opacity, '0');
      assert.equal(heading.innerText, query, 'innerText still includes a fully transparent suffix');
     }
     if (recordUpdate.hideNumberSuffix === 'filter') {
      assert.equal(getComputedStyle(field.querySelector('[data-record-suffix]')).filter, 'opacity(0)');
      assert.equal(field.innerText, 'HT-001', 'innerText still includes a filter-transparent suffix');
     }
     if (recordUpdate.closeAction) {
      assert.equal(surface.querySelector('button[aria-label="' + recordUpdate.closeAction + '"]'), button,
       'the public action button changes its accessible name on the same element');
     }
    });
   }
   await runExample(page, expect, query, originalDesign);
   assert.equal(closes, 1, 'only the active detail should close');
   assert.ok(!isVisible(activeBody), 'the closed detail body may stay mounted but must be hidden');
  } catch (error) {
   assert.equal(closes, 0, 'a failing acceptance check must leave the active detail open');
   throw error;
  } finally {
   window.requestAnimationFrame = requestFrame;
   if (nativeRangeRects) Object.defineProperty(rangePrototype, 'getClientRects', nativeRangeRects);
   else delete rangePrototype.getClientRects;
   await act(async () => root.render(null));
   assert.equal(unrelatedCloses, 0, 'an action owned by another container must stay untouched');
   assert.equal(otherActions, 0, 'a reused button with a different action must stay untouched');
  }
 }
 await assert.rejects(run({ mode:'drawer', ratio:0.5, title:'合同 B', nestedTitle:query }),
  /标题、正文和关闭动作必须仍属于当前活动详情容器/, 'a matching heading in a child dialog must not disguise the wrong outer title');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, nestedCloseName:'关闭', hideOwnClose:true }),
  /标题、正文和关闭动作必须仍属于当前活动详情容器/, 'an active child dialog must not supply the outer detail close action');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, nestedCloseName:'关闭', replaceOwnClose:true }),
  /布局稳定后必须有唯一匹配的关闭动作/, 'a child dialog must not capture the close click after the validated button is removed');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, transparentEvidence:'close' }),
  /布局稳定后关闭动作必须仍可见/, 'a transparent close button must not be clicked even if its exact role and name still match');
 await assert.rejects(run({ mode:'page', ratio:1, transparentEvidence:'heading' }),
  /需定位可见的记录身份 HTML 节点/, 'the identity reader must reject a transparent heading root');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, recordUpdate:{ title:'合同 B' } }),
  /关闭前的标题和编号必须仍匹配目标记录/, 'the visible title must still identify the selected record after entry settles');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, recordUpdate:{ number:'HT-999' } }),
  /关闭前的标题和编号必须仍匹配目标记录/, 'the visible number must still identify the selected record after entry settles');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, recordUpdate:{ title:'合同 B', number:'HT-999' }, updateFrame:4 }),
  /关闭前的标题和编号必须仍匹配目标记录/, 'the final browser check must reject a record change on the last stable frame');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, recordUpdate:{ hideTitleSuffix:true } }),
  /关闭前的标题和编号必须仍匹配目标记录/, 'a hidden title suffix cannot serve as current record evidence');
 await assert.rejects(run({ mode:'wide-drawer', ratio:0.88, recordUpdate:{ hideNumberSuffix:true } }),
  /关闭前的标题和编号必须仍匹配目标记录/, 'a hidden number suffix cannot serve as current record evidence');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, recordUpdate:{ hideTitleSuffix:'opacity' } }),
  /记录身份文字存在不可见内容/, 'an opacity-zero title suffix cannot serve as current record evidence');
 await assert.rejects(run({ mode:'wide-drawer', ratio:0.88, recordUpdate:{ hideNumberSuffix:'filter' } }),
  /记录身份文字存在不可见内容/, 'a filter-opacity-zero number suffix cannot serve as current record evidence');
 await assert.rejects(run({ mode:'drawer', ratio:0.5, publicClose:true, recordUpdate:{ closeAction:'取消申请' } }),
  /布局稳定后必须有唯一匹配的关闭动作/, 'a reused public button must still have the accessible name of the close action');
 await run({ mode:'page', ratio:1, hiddenBackup:true });
 await run({ mode:'drawer', ratio:0.5, outsideBackup:true });
 await run({ mode:'wide-drawer', ratio:0.88, visibleOverride:true });
 await run({ mode:'page', ratio:1, title:' 合同\n A ' });
 await run({ mode:'drawer', ratio:0.5, publicClose:true });
 await run({ mode:'drawer', ratio:0.5, nestedTitle:'说明', nestedCloseName:'取消' });
 for (const [mode, ratio] of [['page', 1], ['drawer', 0.5], ['wide-drawer', 0.88]]) {
  await assert.rejects(run({ mode, ratio, title:'合同 B', backgroundTitle:true }), /the documented locator must match a visible node/,
   mode + ': a matching heading outside the active detail must not disguise its wrong title');
  await run({ mode, ratio, backgroundTitle:true, unrelatedClose:true });
  await assert.rejects(run({ mode, ratio, fieldTop:window.innerHeight + 10 }), /详情首屏业务内容必须在初始视口内可见/,
   mode + ': a visible AntD title must not let the documented recipe accept an offscreen field');
  await assert.rejects(run({ mode, ratio, hasField:false }), /actual contract number must be mounted/,
   mode + ': the documented recipe must wait for actual body data');
 }
 await run({ mode:'drawer', ratio:0.5, cache:true, unrelatedClose:true });
 await run({ mode:'wide-drawer', ratio:0.88, cache:true, unrelatedClose:true });
 console.log('documented detail checks use actual AntD business fields: PASS');
}
async function formLabelRegression(root){
 const cases=[
  {key:'false',label:false},
  {key:'empty',label:''},
  {key:'null',label:null},
  {key:'undefined',label:undefined},
  {key:'zero',label:0,visible:true},
  {key:'true',label:true,visible:true},
  {key:'string',label:'设备名称',visible:true},
  {key:'node',label:React.createElement('span',null,'设备名称'),visible:true},
 ];
 const initialValues=Object.fromEntries(cases.map(({key})=>[key,'saved '+key]));
 const submissions={native:[],foundation:[]};
 const forms={};
 function LabelForms(){
  [forms.native]=Form.useForm();[forms.foundation]=Form.useForm();
  const fields=Item=>cases.map(({key,label})=>React.createElement(Item,{key,name:key,label,...(Item===MakeFormItem?{fieldType:'Make.Field.Text'}:{}),className:'label-case-'+key,rules:[{required:true,message:'Required '+key}]},React.createElement(Input)));
  return React.createElement(MakeDesignProvider,null,
   React.createElement(Form,{name:'native-labels',form:forms.native,layout:'vertical',colon:false,className:'label-native',initialValues,onFinish:values=>submissions.native.push(values)},fields(Form.Item)),
   React.createElement(MakeFormLayout,{name:'foundation-labels',form:forms.foundation,className:'label-foundation',initialValues,onFinish:values=>submissions.foundation.push(values)},fields(MakeFormItem)));
 }
 await act(async()=>root.render(React.createElement(LabelForms)));
 const item=(kind,key)=>document.querySelector('.label-'+kind+' .label-case-'+key);
 for(const {key,visible} of cases){
  const native=item('native',key),wrapped=item('foundation',key);
  const nativeLabels=native.querySelectorAll('label');
  assert.equal(nativeLabels.length,visible?1:0,'the official Form.Item establishes the '+key+' label contract');
  assert.equal(wrapped.querySelectorAll('label').length,nativeLabels.length,'MakeFormItem must preserve the official '+key+' label visibility');
  assert.equal(wrapped.querySelectorAll('.makeui-antd-field-label').length,visible?1:0,'only a visible '+key+' label gets one foundation wrapper');
  assert.equal(wrapped.querySelectorAll('label svg').length,visible?1:0,'only a visible '+key+' label gets one field icon');
  for(const kind of ['native','foundation'])assert.equal(item(kind,key).querySelector('input').value,initialValues[key],kind+' retains the initial '+key+' field binding');
  if(visible){
   assert.equal(wrapped.querySelector('label').textContent,nativeLabels[0].textContent,'a '+key+' label keeps one copy of its original content');
   assert.equal(wrapped.querySelector('label').htmlFor,wrapped.querySelector('input').id,'the visible '+key+' label remains associated with its official input');
  }
 }
 const updated=Object.fromEntries(cases.map(({key})=>[key,'updated '+key]));
 await act(async()=>{forms.native.setFieldsValue(updated);forms.foundation.setFieldsValue(updated);});
 for(const {key} of cases)for(const kind of ['native','foundation'])assert.equal(item(kind,key).querySelector('input').value,updated[key],kind+' retains controlled '+key+' updates');
 await act(async()=>{forms.native.submit();forms.foundation.submit();});
 await waitFor(()=>submissions.native.length===1&&submissions.foundation.length===1);
 assert.deepEqual(submissions.native,[updated]);assert.deepEqual(submissions.foundation,submissions.native,'label adaptation cannot change submitted field values');
 const emptyValues=Object.fromEntries(cases.map(({key})=>[key,'']));
 await act(async()=>{
  forms.native.setFieldsValue(emptyValues);forms.foundation.setFieldsValue(emptyValues);
  await Promise.allSettled([forms.native.validateFields(),forms.foundation.validateFields()]);
 });
 await waitFor(()=>document.querySelectorAll('.label-foundation .ant-form-item-explain-error').length===cases.length);
 for(const {key} of cases){
  assert.deepEqual(forms.native.getFieldError(key),['Required '+key]);
  assert.deepEqual(forms.foundation.getFieldError(key),forms.native.getFieldError(key),'the '+key+' label retains the official validation result');
  for(const kind of ['native','foundation'])assert.equal(item(kind,key).querySelectorAll('.ant-form-item-explain-error').length,1,kind+' owns one '+key+' error slot');
 }
 await act(async()=>{forms.native.submit();forms.foundation.submit();});
 assert.equal(submissions.native.length,1);assert.equal(submissions.foundation.length,1,'invalid fields cannot submit after label adaptation');
 console.log('official Form.Item label visibility, single icons and field contracts: PASS');
}
function tabNode(scope,key){return scope.querySelector('[data-node-key="'+key+'"] > [role="tab"]');}
// jsdom cannot resolve custom-property colors through :has; exercise the real CSSOM
// against the actual selected DOM nodes, while browser verification owns final color/cascade.
function foundationStyles(node){const result={};for(const rule of style.sheet.cssRules){if(!rule.selectorText)continue;if(node.matches(rule.selectorText)){for(const name of ['background','background-color','color']){const value=rule.style.getPropertyValue(name);if(value)result[name]=value;}}}return result;}
function assertFilled(scope,key,selected){const tab=tabNode(scope,key);const item=tab.parentElement;assert.equal(tab.getAttribute('aria-selected'),String(selected));assert.equal(item.style.background,'','filled backgrounds must not paint the shared item slot');assert.ok(item.classList.contains('makeui-antd-tabs-filled-item'),'the public semantic item slot marks only this Tabs instance');const itemCss=foundationStyles(item);const tabCss=foundationStyles(tab);if(selected){assert.equal(itemCss.background??itemCss['background-color'],'var(--makeui-primary)','only the selected tab gets the accent background');assert.equal(tabCss.color,'var(--makeui-on-accent)','selected text overrides official primary text on the primary background');}else{assert.equal(itemCss.background??itemCss['background-color'],undefined,'inactive and disabled tabs keep the official background');assert.equal(tabCss.color,undefined,'inactive and disabled tabs keep the official text color');}}
async function tabsRegression(root){
 const host=document.querySelector('#app');let changes=[];
 await act(async()=>{root.render(React.createElement(TabsHarness,{onChange:key=>changes.push(key)}));});
 assertFilled(host,'first',true);assertFilled(host,'second',false);assertFilled(host,'disabled',false);
 await act(async()=>{tabNode(host,'first').focus();});assert.equal(document.activeElement,tabNode(host,'first'));assertFilled(host,'first',true);
 await act(async()=>{tabNode(host,'second').dispatchEvent(new window.MouseEvent('click',{bubbles:true}));});
 assertFilled(host,'first',false);assertFilled(host,'second',true);assert.deepEqual(changes,['second']);
 await act(async()=>{tabNode(host,'disabled').dispatchEvent(new window.MouseEvent('click',{bubbles:true}));});
 assertFilled(host,'second',true);assertFilled(host,'disabled',false);assert.deepEqual(changes,['second']);
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'default-second',defaultActiveKey:'second'}));});
 assertFilled(host,'second',true);assertFilled(host,'first',false);
 changes=[];
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'controlled',activeKey:'first',onChange:key=>changes.push(key)}));});
 await act(async()=>{tabNode(host,'second').dispatchEvent(new window.MouseEvent('click',{bubbles:true}));});
 assertFilled(host,'first',true);assertFilled(host,'second',false);assert.deepEqual(changes,['second'],'controlled state changes only when the host updates activeKey');
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'controlled',activeKey:'second',onChange:key=>changes.push(key)}));});
 assertFilled(host,'second',true);
 for(const classNames of [{root:'host-tabs-root',item:'host-tabs-item'},({props})=>({root:'host-tabs-root',item:props.prefixCls==='custom-tabs'?'host-tabs-item':'wrong-prefix'})]){
  await act(async()=>{root.render(React.createElement(TabsHarness,{key:'custom-prefix',prefixCls:'custom-tabs',className:'host-class',classNames}));});
  assert.ok(host.querySelector('.custom-tabs.host-tabs-root.host-class'));assert.ok(tabNode(host,'first').parentElement.classList.contains('host-tabs-item'));assertFilled(host,'first',true);assertFilled(host,'second',false);
 }
 for(const type of ['line','editable-card']){
  await act(async()=>{root.render(React.createElement(TabsHarness,{key:type,type}));});
  assert.equal(Boolean(host.querySelector('.ant-tabs-card')),type==='editable-card','an explicit official type wins over the default filled card type');assertFilled(host,'first',true);
 }
 for(const styles of [{item:{background:'rgb(1, 2, 3)',color:'rgb(4, 5, 6)'}},({props})=>({item:{background:props.type==='card'?'rgb(1, 2, 3)':'rgb(9, 9, 9)',color:'rgb(4, 5, 6)'}})]){
  await act(async()=>{root.render(React.createElement(TabsHarness,{key:'custom-styles',styles,classNames:{item:'caller-item'}}));});
  for(const key of ['first','second']){const item=tabNode(host,key).parentElement;assert.equal(item.style.background,'rgb(1, 2, 3)');assert.equal(item.style.color,'rgb(4, 5, 6)');assert.ok(item.classList.contains('caller-item'));assert.equal(item.classList.contains('makeui-antd-tabs-filled-item'),false,'explicit styles replace the default filled skin');}
 }
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'scheme-switch'}));});
 const draft=document.querySelector('#tab-draft');await act(async()=>{draft.click();});assert.equal(draft.textContent,'Draft 1');
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'scheme-switch',design:underlinePlan}));});
 assert.equal(document.querySelector('#tab-draft'),draft);assert.equal(draft.textContent,'Draft 1');assert.equal(host.querySelectorAll('.makeui-antd-tabs-filled-item').length,0);assert.equal(host.querySelector('.ant-tabs-card'),null);
 const nested=React.createElement(MakeDesignProvider,{design:underlinePlan},React.createElement(MakeTabs,{className:'nested-underline',items:[{key:'nested-a',label:'Nested A',children:'Nested A content'},{key:'nested-b',label:'Nested B',children:'Nested B content'}]}));
 await act(async()=>{root.render(React.createElement(TabsHarness,{key:'nested',items:[{key:'outer',label:'Outer',children:nested}]}));});
 assertFilled(host,'outer',true);const nestedRoot=host.querySelector('.nested-underline');for(const key of ['nested-a','nested-b']){const tab=tabNode(nestedRoot,key);assert.equal(tab.parentElement.classList.contains('makeui-antd-tabs-filled-item'),false);assert.equal(foundationStyles(tab).color,undefined);assert.equal(foundationStyles(tab.parentElement).background,undefined);}
 console.log('official MakeTabs selection, host overrides and isolated skin: PASS');
}
async function shellSlotRegression(root){
 const slots=['brand','navigation','primaryNavigation','title','headerEnd','children'];
 const modes=['single','double','top','rail','workspace','single','top','single'];
 const mounts={};const unmounts={};const pulses={};const actions=[];
 const reset=()=>{for(const slot of slots){mounts[slot]=0;unmounts[slot]=0;pulses[slot]=0;}};
 reset();
 function HostSlot({slot,label,onAction}){
  const [count,setCount]=React.useState(0);
  const element=React.useRef(null);
  React.useLayoutEffect(()=>{assert.ok(element.current?.isConnected,'the '+slot+' slot must be connected before its layout effects run');},[slot]);
  React.useEffect(()=>{
   mounts[slot]++;
   const pulse=()=>{pulses[slot]++;};
   window.addEventListener('makeui-shell-slot-pulse',pulse);
   return()=>{unmounts[slot]++;window.removeEventListener('makeui-shell-slot-pulse',pulse);};
  },[slot]);
  return React.createElement(Button,{ref:element,autoFocus:slot==='brand','data-shell-slot':slot,onClick:()=>{setCount(value=>value+1);onAction?.();}},slot+' '+label+' '+count);
 }
 function Harness({mode,label='Initial',onBrandAction}){
  const widget=slot=>React.createElement(HostSlot,{slot,label,onAction:slot==='brand'?onBrandAction:undefined});
  return React.createElement(MakeDesignProvider,{design:{choices:{navigation:mode,motion:'reduced'}}},
   React.createElement(MakeAppShell,{brand:widget('brand'),title:widget('title'),navigation:widget('navigation'),primaryNavigation:widget('primaryNavigation'),headerEnd:widget('headerEnd')},widget('children')));
 }
 const node=slot=>document.querySelector('[data-shell-slot="'+slot+'"]');
 const assertSubscriptions=()=>{
  const before={...pulses};window.dispatchEvent(new window.Event('makeui-shell-slot-pulse'));
  for(const slot of slots)assert.equal(pulses[slot]-before[slot],1,'one live '+slot+' instance owns one subscription');
 };
 const assertClean=async()=>{
  const owned=slots.map(node);await act(async()=>root.render(null));
  for(const slot of slots)assert.equal(unmounts[slot],mounts[slot],'unmount disposes every '+slot+' effect');
  assert.ok(owned.every(item=>!item.isConnected),'unmount detaches the sole host slot nodes');
  assert.equal(document.querySelectorAll('[data-shell-slot], .makeui-antd-shell').length,0);
  const before={...pulses};window.dispatchEvent(new window.Event('makeui-shell-slot-pulse'));
  assert.deepEqual(pulses,before,'unmount removes every host slot subscription');
 };
 await act(async()=>root.render(React.createElement(Harness,{mode:'single',onBrandAction:()=>actions.push('initial')})));
 const original={};
 for(const slot of slots){
  assert.equal(mounts[slot],1,'a shell must mount the '+slot+' business slot once');
  assert.equal(unmounts[slot],0);
  assert.equal(document.querySelectorAll('[data-shell-slot="'+slot+'"]').length,1,'inactive navigation layouts cannot own a second '+slot+' business instance');
  original[slot]=node(slot);await act(async()=>original[slot].click());
 }
 assertSubscriptions();
 assert.equal(document.activeElement,original.brand,'the initial brand preserves the official control autoFocus behavior');
 for(const mode of modes){
  await act(async()=>root.render(React.createElement(Harness,{mode,onBrandAction:()=>actions.push('initial')})));
  assert.equal(document.querySelector('.makeui-antd-shell').dataset.navigation,mode);
  for(const slot of slots){
   assert.equal(node(slot),original[slot],mode+' keeps the actual '+slot+' DOM node');
   assert.equal(node(slot).textContent,slot+' Initial 1',mode+' keeps the '+slot+' interaction state');
   assert.equal(document.querySelectorAll('[data-shell-slot="'+slot+'"]').length,1);
   assert.equal(mounts[slot],1,mode+' cannot recreate the '+slot+' business slot');assert.equal(unmounts[slot],0);
  }
  assertSubscriptions();
 }
 await act(async()=>root.render(React.createElement(Harness,{mode:'top',label:'Updated',onBrandAction:()=>actions.push('updated')})));
 for(const slot of slots){assert.equal(node(slot),original[slot]);assert.equal(node(slot).textContent,slot+' Updated 1');}
 await act(async()=>original.brand.click());assert.equal(original.brand.textContent,'brand Updated 2');
 assert.deepEqual(actions,['initial','updated'],'the existing brand receives the current host callback');
 await assertClean();
 reset();
 const strictRender=(mode,label='Strict')=>root.render(React.createElement(React.StrictMode,null,React.createElement(Harness,{mode,label})));
 await act(async()=>strictRender('single'));
 const strictNodes={};const strictEffects={};
 for(const slot of slots){
  assert.equal(mounts[slot]-unmounts[slot],1,'StrictMode leaves one live '+slot+' instance after initial effect replay');
  assert.equal(document.querySelectorAll('[data-shell-slot="'+slot+'"]').length,1);
  strictNodes[slot]=node(slot);strictEffects[slot]={mounts:mounts[slot],unmounts:unmounts[slot]};
  await act(async()=>strictNodes[slot].click());
 }
 assertSubscriptions();
 for(const mode of modes){
  await act(async()=>strictRender(mode));
  for(const slot of slots){
   assert.equal(node(slot),strictNodes[slot]);assert.equal(node(slot).textContent,slot+' Strict 1');
   assert.equal(mounts[slot],strictEffects[slot].mounts,mode+' cannot replay '+slot+' effects after StrictMode initialization');
   assert.equal(unmounts[slot],strictEffects[slot].unmounts);
   assert.equal(document.querySelectorAll('[data-shell-slot="'+slot+'"]').length,1);
  }
  assertSubscriptions();
 }
 await act(async()=>strictRender('top','Strict updated'));
 for(const slot of slots){assert.equal(node(slot),strictNodes[slot]);assert.equal(node(slot).textContent,slot+' Strict updated 1');}
 await assertClean();
 console.log('official app shell preserves one stateful brand and host slots across all navigation modes: PASS');
}
async function frameworkRegionMoves(root) {
  let mounts = 0;
  let unmounts = 0;
  function Draft() {
    const [changes, setChanges] = React.useState(0);
    const radius = useMakeDesign().controls?.style?.['--mk-radius'];
    const { token } = antdTheme.useToken();
    React.useEffect(() => {
      mounts++;
      return () => { unmounts++; };
    }, []);
    return React.createElement('div', {
      'data-draft-radius': radius,
      'data-antd-radius': token.borderRadius,
      'data-antd-primary': token.colorPrimary,
      'data-antd-popup-base': token.zIndexPopupBase,
    },
      React.createElement('label', { htmlFor: 'region-draft' }, '记录草稿'),
      React.createElement('input', { id: 'region-draft', defaultValue: '已保存的名称' }),
      React.createElement('button', { id: 'draft-activity', onClick: () => setChanges(changes + 1) }, '修改次数 ' + changes));
  }
  function Harness({ id, region }) {
    const design = {
      colors: { accent: '#c43816' },
      controls: { style: { '--mk-radius': '7px' } },
      ...(id && { layout: { framework: {
        id,
        settings: {
          placements: { records: 'main', summary: 'main', detail: region },
          regions: {
            main: { radius: 'flat', components: ['Input'] },
            aside: { radius: 'round', components: ['Input'] },
          },
        },
      } } }),
    };
    return React.createElement(ConfigProvider, { theme: { token: { zIndexPopupBase: 1350 } } },
      React.createElement(MakeDesignProvider, { design },
        React.createElement(MakeFrameworkRegions, {
          unframedViews: ['detail'],
          renderItem: key => {
            if (key === 'detail') return React.createElement(Draft);
            if (key === 'Input') return React.createElement('input', { 'aria-label': '区域筛选' });
            return null;
          },
        })));
  }
  const render = (id, region) => act(async () => root.render(
    React.createElement(React.StrictMode, null, React.createElement(Harness, { id, region })),
  ));
  await render();
  const field = document.querySelector('#region-draft');
  assert.ok(field, 'the unframed page renders the opted-in active business view');
  assert.equal(field.closest('.makeui-framework-regions'), null, 'the unframed page does not adopt the framework grid');
  const initialMounts = mounts;
  const initialUnmounts = unmounts;
  assert.equal(initialMounts - initialUnmounts, 1, 'StrictMode leaves one active draft');
  await act(async () => document.querySelector('#draft-activity').click());
  field.focus();
  field.value = '尚未保存的记录名称';
  field.setSelectionRange(2, 4);
  for (const [id, region, radius] of [
    ['main-aside', 'aside', 12],
    ['canvas', 'rail', 7],
    ['main-aside', 'main', 0],
    [undefined, 'main', 7],
    ['main-aside', 'aside', 12],
  ]) {
    await render(id, region);
    assert.ok(document.querySelector('#region-draft') === field, region + ' must preserve the input instance');
    assert.equal(document.querySelectorAll('#region-draft').length, 1);
    assert.equal(document.querySelectorAll('[aria-label="区域筛选"]').length, id ? 2 : 0, 'repeated library items are independent');
    assert.equal(field.closest('[data-makeui-region]').dataset.makeuiRegion, region);
    assert.equal(Boolean(field.closest('.makeui-framework-regions')), Boolean(id));
    const currentTheme = field.closest('[data-draft-radius]').dataset;
    assert.equal(currentTheme.draftRadius, radius + 'px');
    assert.equal(Number(currentTheme.antdRadius), radius, 'AntD resolves the destination radius');
    assert.equal(currentTheme.antdPrimary, '#c43816', 'the destination retains the design brand color');
    assert.equal(Number(currentTheme.antdPopupBase), 1350, 'the destination inherits host AntD configuration');
    assert.equal(field.labels[0].textContent, '记录草稿');
    assert.equal(field.value, '尚未保存的记录名称');
    assert.ok(document.activeElement === field, 'moving the view must retain input focus');
    assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 4]);
    assert.equal(document.querySelector('#draft-activity').textContent, '修改次数 1');
    assert.equal(mounts, initialMounts, 'layout changes do not restart subscriptions');
    assert.equal(unmounts, initialUnmounts);
  }
  await act(async () => root.render(null));
  assert.equal(field.isConnected, false);
  assert.equal(unmounts, mounts, 'removing the host still cleans up the preserved view');
  console.log('official framework regions preserve one draft, focus and the destination theme: PASS');
}

async function frameworkRegionRadiusPreservesHostTheme(root) {
  let mounts = 0;
  let cleanups = 0;
  const scopedDesigns = new Map();
  const hostLink = '#b43393';
  const hostTheme = {
    algorithm: (seed, token) => ({ ...antdTheme.defaultAlgorithm(seed, token), colorLink: hostLink }),
    token: { motion: false, fontSize: 22, controlHeight: 51, borderRadiusSM: 19, borderRadiusXS: 17, borderRadiusOuter: 21 },
    components: {
      Input: { borderRadius: 9, borderRadiusLG: 27, borderRadiusSM: 23, borderRadiusXS: 29, borderRadiusOuter: 31, controlHeight: 45, inputFontSize: 23 },
      Button: { borderRadius: 11, borderRadiusLG: 28, borderRadiusSM: 25, borderRadiusXS: 30, borderRadiusOuter: 32, controlHeight: 47 },
    },
  };
  const radiusSizes = ({ borderRadius, borderRadiusLG, borderRadiusSM, borderRadiusXS, borderRadiusOuter }) =>
    [borderRadius, borderRadiusLG, borderRadiusSM, borderRadiusXS, borderRadiusOuter];
  function Draft() {
    const [value, setValue] = React.useState('已保存值');
    const { token } = antdTheme.useToken();
    const { Input: input, Button: button } = React.useContext(ConfigProvider.ConfigContext).theme.components;
    React.useEffect(() => {
      mounts++;
      return () => { cleanups++; };
    }, []);
    return React.createElement('div', { id: 'host-radius-theme', 'data-theme': JSON.stringify({
      radii: radiusSizes(token),
      motion: token.motion, fontSize: token.fontSize, controlHeight: token.controlHeight, colorLink: token.colorLink,
      inputRadii: radiusSizes(input), inputHeight: input.controlHeight, inputFontSize: input.inputFontSize,
      buttonRadii: radiusSizes(button), buttonHeight: button.controlHeight,
    }) },
      React.createElement('input', { id: 'host-radius-draft', value, onChange: event => setValue(event.target.value) }),
      React.createElement('button', { id: 'host-radius-edit', onClick: () => setValue('尚未提交的记录') }, '编辑'),
      React.createElement(Input, { id: 'host-radius-small-input', size: 'small', value: '原有字段', readOnly: true }),
      React.createElement(Button, { id: 'host-radius-small-button', size: 'small' }, '流程操作'));
  }
  function CaptureDesign({ entry, children }) {
    scopedDesigns.set(entry, useMakeDesign());
    return children ?? null;
  }
  function Harness({ radius }) {
    const design = React.useMemo(() => ({
      choices: { motion: 'system' },
      layout: { framework: {
        id: 'main-aside',
        settings: {
          placements: { records: 'main', summary: 'aside', detail: 'aside' },
          regions: { aside: { radius, components: ['Input'] } },
        },
      } },
    }), [radius]);
    return React.createElement(MakeDesignProvider, { design },
      React.createElement(ConfigProvider, { theme: hostTheme },
        React.createElement(MakeFrameworkRegions, {
          renderItem: key => key === 'records' ? null : React.createElement(CaptureDesign, { entry: key },
            key === 'detail' ? React.createElement(Draft) : null),
        })));
  }
  const render = radius => act(async () => root.render(React.createElement(Harness, { radius })));
  const readTheme = () => JSON.parse(document.querySelector('#host-radius-theme').dataset.theme);
  function readSmallRadii() {
    return ['input', 'button'].map(control => {
      const style = getComputedStyle(document.querySelector('#host-radius-small-' + control));
      assert.equal(style.borderRadius, 'var(--ant-border-radius-sm)', 'the official small control uses its small radius token');
      return style.getPropertyValue('--ant-border-radius-sm').trim();
    });
  }
  await render();
  const originalTheme = readTheme();
  assert.equal(originalTheme.motion, false);
  assert.equal(originalTheme.colorLink, hostLink);
  assert.deepEqual(readSmallRadii(), ['23px', '25px']);
  const original = document.querySelector('#host-radius-draft');
  await act(async () => document.querySelector('#host-radius-edit').click());
  original.focus();
  original.setSelectionRange(1, 3);
  assert.equal(original.value, '尚未提交的记录');
  for (const [radius, expected] of [['flat', [0, 0, 0, 0, 0]], ['round', [12, 12, 6, 2, 6]], [undefined, undefined]]) {
    await render(radius);
    const regionalDesign = scopedDesigns.get('detail');
    assert.ok(regionalDesign && ['Input', 'summary'].every(key => scopedDesigns.get(key) === regionalDesign),
      'the section and its business portals share one resolved regional design');
    await render(radius);
    assert.ok(scopedDesigns.get('detail') === regionalDesign, 'an unchanged plan reuses the resolved regional design');
    assert.ok(document.querySelector('#host-radius-draft') === original, 'changing only the region radius must not remount the draft');
    assert.equal(original.value, '尚未提交的记录');
    assert.ok(document.activeElement === original, 'changing only the region radius must retain focus');
    assert.deepEqual([original.selectionStart, original.selectionEnd], [1, 3]);
    assert.equal(mounts, 1);
    assert.equal(cleanups, 0);
    const smallRadius = expected?.[2];
    assert.deepEqual(readSmallRadii(), smallRadius === undefined ? ['23px', '25px'] : [smallRadius + 'px', smallRadius + 'px'],
      'the region applies to the emitted radius of both small controls');
    assert.deepEqual(readTheme(), expected === undefined ? originalTheme : {
      ...originalTheme, radii: expected, inputRadii: expected, buttonRadii: expected,
    }, 'only the effective border radii change, and removing the setting restores the host radii');
  }
  await act(async () => root.render(null));
  assert.equal(cleanups, mounts);
  console.log('official regional radius preserves inherited host theme and draft: PASS');
}

async function frameworkRegionDetailSurface(root) {
  const rowHeight = '--makeui-detail-row-height';
  const rowPadding = '--makeui-detail-row-padding';
  const items = [{ key: 'record', label: '名称', value: '记录 A' }];
  function Harness({ region, opening, local, mode = 'detail' }) {
    const design = {
      metrics: { rowHeight: 54, lineHeight: 1.5 },
      typography: { roles: { body: 16 } },
      choices: { detailOpening: opening, motion: 'reduced' },
      layout: {
        structure: { detailWidths: { drawer: '55%', wideDrawer: '90%' } },
        framework: {
          id: 'canvas',
          settings: {
            placements: { summary: 'main', detail: region },
            regions: { main: { spacing: 'compact' }, aside: { spacing: 'standard' } },
          },
        },
      },
    };
    const content = React.createElement(MakeDesignProvider, { design },
      React.createElement(MakeFrameworkRegions, {
        renderItem: key => {
          if (key === 'summary') return React.createElement('div', { id: 'standalone-detail' }, React.createElement(MakeDetailGrid, { items }));
          if (key === 'detail') return React.createElement(MakeRecordSurface, {
            mode, open: true, title: '真实详情', onClose() {},
          }, React.createElement('div', { id: 'framework-detail' }, React.createElement(MakeDetailGrid, { items })));
          return null;
        },
      }));
    return local ? React.createElement('div', {
      id: 'local-detail-drawer-host', style: { position: 'relative', width: '600px' },
    }, React.createElement(ConfigProvider, {
      getPopupContainer: () => document.querySelector('#local-detail-drawer-host'),
      drawer: { styles: { root: { position: 'absolute' } } },
    }, content)) : content;
  }
  const render = props => act(async () => root.render(React.createElement(Harness, props)));
  const detail = () => document.querySelector('#framework-detail');
  const assertScoped = (element, height, padding) => {
    assert.equal(getComputedStyle(element).getPropertyValue(rowHeight), height);
    assert.equal(getComputedStyle(element).getPropertyValue(rowPadding), padding);
  };
  await render({ region: 'main', opening: 'page' });
  const originalDetail = detail();
  assertScoped(originalDetail.closest('.makeui-antd-surface-body'), '36px', '5.5px');
  assertScoped(document.querySelector('#standalone-detail').closest('[data-makeui-region]'), '36px', '5.5px');
  await render({ region: 'aside', opening: 'page' });
  assert.equal(detail(), originalDetail);
  assertScoped(detail().closest('.makeui-antd-surface-body'), '48px', '11.5px');
  assertScoped(detail().closest('.makeui-antd-page'), '48px', '11.5px');
  await render({ region: 'rail', opening: 'page' });
  assert.equal(detail(), originalDetail);
  assertScoped(detail().closest('.makeui-antd-surface-body'), '54px', '14.5px');
  await render({ region: 'main', opening: 'drawer' });
  await waitFor(() => detail()?.closest('[role="dialog"]'));
  assert.equal(detail(), originalDetail);
  const drawerRoot = detail().closest('.makeui-antd-detail-viewport');
  assert.ok(document.body.contains(drawerRoot) && !document.querySelector('#app').contains(drawerRoot));
  assert.equal(getComputedStyle(drawerRoot).position, 'fixed');
  assert.equal(detail().closest('.makeui-antd-detail-panel').style.width, '55%');
  assertScoped(drawerRoot, '36px', '5.5px');
  assertScoped(detail().closest('.makeui-antd-surface-body'), '36px', '5.5px');
  await render({ region: 'aside', opening: 'wide-drawer' });
  assert.equal(detail(), originalDetail);
  assert.equal(detail().closest('.makeui-antd-detail-panel').style.width, '90%');
  assertScoped(drawerRoot, '48px', '11.5px');
  assertScoped(detail().closest('.makeui-antd-surface-body'), '48px', '11.5px');
  await act(async () => root.render(null));
  await render({ region: 'aside', opening: 'drawer', local: true });
  await waitFor(() => detail()?.closest('[role="dialog"]'));
  const localRoot = detail().closest('.makeui-antd-detail-viewport');
  assert.ok(document.querySelector('#local-detail-drawer-host').contains(localRoot));
  assert.equal(getComputedStyle(localRoot).position, 'absolute');
  assert.equal(detail().closest('.makeui-antd-detail-panel').style.width, '55%');
  assertScoped(localRoot, '48px', '11.5px');
  assertScoped(detail().closest('.makeui-antd-surface-body'), '48px', '11.5px');
  for (const mode of ['create', 'edit']) {
    await render({ region: 'aside', opening: 'drawer', local: true, mode });
    assert.equal(detail().closest('.ant-drawer-content-wrapper').style.width, '60%');
    assert.equal(detail().closest('.makeui-antd-detail-viewport'), null);
  }
  await act(async () => root.render(null));
  console.log('official framework details carry density through pages and both Drawer containers: PASS');
}

async function legacyFrameworkFallback(root) {
  await act(async () => root.render(React.createElement(MakeFrameworkRegions, {
    renderItem() { assert.fail('legacy fallback renders only its supplied children'); },
  }, React.createElement('p', { id: 'legacy-content' }, '既有页面'))));
  assert.equal(document.querySelector('#legacy-content').textContent, '既有页面');
  assert.equal(document.querySelector('.makeui-framework-regions'), null);
  await act(async () => root.render(null));
}

async function surfaceRegression(root){
 let mounts=0;let unmounts=0;let detailForm;
 function ExistingDetail(){[detailForm]=Form.useForm();React.useEffect(()=>{mounts++;return()=>{unmounts++;};},[]);return React.createElement(React.Fragment,null,React.createElement(MakeFormLayout,{form:detailForm,initialValues:{draft:'saved value'}},React.createElement(MakeFormItem,{name:'draft',label:'Current value'},React.createElement(Input,{className:'surface-input'}))),React.createElement(MakeTabs,{className:'surface-tabs',defaultActiveKey:'first',items:tabItems()}));}
 async function renderSurface(kind, bodySize) {
  let reads = 0;
  const plan = {...filledPlan, choices:{detailOpening:kind,motion:'reduced'}};
  const design = {...plan, typography:{roles:{get body() { reads++; return bodySize; }}}};
  await act(async () => root.render(React.createElement(MakeDesignProvider, {design:plan},
   React.createElement(MakeRecordSurface, {design, mode:'detail', open:true, title:'Existing detail', onClose(){}},
    React.createElement(ExistingDetail)))));
  await waitFor(() => document.querySelector('.surface-tabs'));
  const body = document.querySelector('.surface-tabs').closest('.makeui-antd-surface-body');
  const frame = body.closest(kind === 'page' ? '.makeui-antd-page' : '.makeui-antd-surface');
  assert.equal(body.style.getPropertyValue('--makeui-font-size'), bodySize+'px');
  assert.equal(frame.style.getPropertyValue('--makeui-font-size'), bodySize+'px');
  return reads;
 }
 assert.equal(await renderSurface('drawer', 16), 1, 'the initial Drawer projects the design only once');
 const tabs=document.querySelector('.surface-tabs');
 const input=document.querySelector('.surface-input');
 await act(async()=>{detailForm.setFieldsValue({draft:'user draft'});});
 assertFilled(tabs,'first',true);assertFilled(tabs,'second',false);
 await act(async()=>{tabNode(tabs,'second').click();});
 assertFilled(tabs,'second',true);
 await renderSurface('page', 18);
 assert.ok(document.querySelector('.makeui-antd-page .surface-tabs')===tabs,'changing the surface must preserve the actual Tabs DOM');
 assertFilled(tabs,'second',true);assert.equal(mounts,1);assert.equal(unmounts,0);
 assert.ok(document.querySelector('.surface-input')===input);assert.equal(input.value,'user draft');
 assert.equal(tabs.closest('[aria-modal="true"]'),null,'the page must not remain in a modal dialog');
 await renderSurface('wide-drawer', 14);
 assert.ok(document.querySelector('.makeui-antd-surface .surface-tabs')===tabs,'returning to a Drawer must keep the same Tabs DOM');
 assertFilled(tabs,'second',true);assert.equal(mounts,1);assert.equal(unmounts,0);
 assert.ok(document.querySelector('.surface-input')===input);assert.equal(detailForm.getFieldValue('draft'),'user draft');
 assert.ok(tabs.closest('[role="dialog"][aria-modal="true"]'),'the drawer keeps its official modal semantics');
 assert.equal(document.querySelectorAll('.surface-tabs').length,1,'one surface owns one business view');
 console.log('official record surface keeps Tabs state and portal skin across page/drawer switches: PASS');
}

async function surfaceActionPresenceRegression(root){
 const action=React.createElement(Button,{'data-presence-action':true},'Existing action');
 const cases=[
  {name:'undefined',value:undefined,present:false},
  {name:'null',value:null,present:false},
  {name:'false',value:false,present:false},
  {name:'empty',value:'',present:false},
  {name:'zero',value:0,present:true},
  {name:'true',value:true,present:true},
  {name:'button',value:action,present:true},
 ];
 for(const {name,value,present} of cases){
  await act(async()=>root.render(React.createElement(Drawer,{open:true,title:'Native actions',extra:value,classNames:{extra:'native-action-presence-extra'}},'Native content')));
  await waitFor(()=>document.querySelector('.ant-drawer-body'));
  assert.equal(document.querySelectorAll('.native-action-presence-extra').length,present?1:0,'the official Drawer establishes the '+name+' extra presence contract');
 }
 await act(async()=>root.render(null));
 let mounts=0;let unmounts=0;
 function Controller(){const [count,setCount]=React.useState(0);React.useEffect(()=>{mounts++;return()=>{unmounts++;};},[]);return React.createElement('button',{'data-action-presence-controller':true,onClick:()=>setCount(value=>value+1)},'Controller '+count);}
 function Harness({kind,actions}){return React.createElement(MakeDesignProvider,{design:{choices:{detailOpening:kind,motion:'reduced'}}},React.createElement(ConfigProvider,{drawer:{classNames:{extra:'foundation-action-presence-extra'}}},React.createElement(MakeRecordSurface,{mode:'detail',open:true,title:'Optional actions',actions,onClose(){}},React.createElement(Controller))));}
 let controller;
 for(const kind of ['page','drawer','wide-drawer','page']){
  for(const {name,value,present} of [cases.at(-1),...cases,cases.at(-1)]){
   await act(async()=>root.render(React.createElement(Harness,{kind,actions:value})));
   await waitFor(()=>document.querySelector('[data-action-presence-controller]'));
   const current=document.querySelector('[data-action-presence-controller]');
   if(!controller){controller=current;await act(async()=>controller.click());}
   assert.equal(current,controller,kind+' '+name+' preserves the same business DOM');
   assert.equal(controller.textContent,'Controller 1');assert.equal(mounts,1);assert.equal(unmounts,0);
   assert.equal(document.querySelectorAll('.foundation-action-presence-extra').length,present?1:0,kind+' '+name+' preserves the official extra presence');
   assert.equal(document.querySelectorAll('.makeui-antd-surface-actions').length,present?1:0,kind+' '+name+' has exactly the expected action group');
   assert.equal(document.querySelectorAll('[data-presence-action]').length,name==='button'?1:0,'dynamic changes cannot duplicate actions');
   if(name==='zero')assert.equal(document.querySelector('.makeui-antd-surface-actions').textContent,'0');
  }
 }
 await act(async()=>root.render(null));
 assert.equal(unmounts,1);assert.equal(document.querySelectorAll('.makeui-antd-surface-actions').length,0);
 console.log('official Drawer action presence and dynamic page/drawer action groups: PASS');
}
async function surfaceHeaderRegression(root){
 const slots=['title','status','actions'];
 const mounts={title:0,status:0,actions:0};
 const unmounts={title:0,status:0,actions:0};
 function ExistingHeaderSlot({slot}){
  const [count,setCount]=React.useState(0);
  React.useEffect(()=>{mounts[slot]++;return()=>{unmounts[slot]++;};},[slot]);
  return React.createElement(React.Fragment,null,
   React.createElement(Button,{'data-header-slot':slot,onClick:()=>setCount(value=>value+1)},slot+' '+count),
   slot==='actions'&&React.createElement(Select,{open:true,defaultValue:'saved',options:[{value:'saved',label:'Saved action'}],classNames:{popup:{root:'surface-header-popup'}}}));
 }
 function Harness({kind}){
  return React.createElement(MakeDesignProvider,{design:{choices:{detailOpening:kind,motion:'reduced'}}},
   React.createElement(ConfigProvider,{drawer:{classNames:{title:'surface-header-public-title'}}},
    React.createElement(Drawer,{open:true,zIndex:1400,title:'Owning surface',rootClassName:'surface-header-owner',onClose(){}},
     React.createElement(MakeRecordSurface,{mode:'detail',open:true,
      title:React.createElement(ExistingHeaderSlot,{slot:'title'}),
      status:React.createElement(ExistingHeaderSlot,{slot:'status'}),
      actions:React.createElement(ExistingHeaderSlot,{slot:'actions'}),onClose(){}},'Existing record content'))));
 }
 const render=kind=>root.render(React.createElement(Harness,{kind}));
 const slotNode=slot=>document.querySelector('[data-header-slot="'+slot+'"]');
 await act(async()=>{render('page');});
 await waitFor(()=>slots.every(slot=>slotNode(slot)));
 const original={};
 for(const slot of slots){
  assert.equal(mounts[slot],1,'page initialization must mount the '+slot+' business slot once');
  assert.equal(unmounts[slot],0);
  assert.equal(document.querySelectorAll('[data-header-slot="'+slot+'"]').length,1,'the inactive Drawer must not render a second '+slot+' business slot');
  original[slot]=slotNode(slot);
  assert.ok(original[slot].closest('.makeui-antd-page'),'the '+slot+' slot belongs to the active page header');
  await act(async()=>{original[slot].click();});
  assert.equal(original[slot].textContent,slot+' 1');
 }
 assert.equal(document.querySelectorAll('.surface-header-popup').length,1,'one actions slot owns one public Select popup');
 for(const kind of ['drawer','wide-drawer','page']){
  await act(async()=>{render(kind);});
  for(const slot of slots){
   assert.equal(slotNode(slot),original[slot],kind+' must retain the actual '+slot+' slot DOM');
   assert.equal(slotNode(slot).textContent,slot+' 1',kind+' must retain the '+slot+' slot interaction state');
   assert.equal(mounts[slot],1,kind+' cannot restart the '+slot+' slot effects');
   assert.equal(unmounts[slot],0,kind+' cannot dispose the '+slot+' slot effects');
   assert.equal(document.querySelectorAll('[data-header-slot="'+slot+'"]').length,1);
   assert.ok(slotNode(slot).closest(kind==='page'?'.makeui-antd-page':'.makeui-antd-surface'));
  }
  assert.equal(document.querySelectorAll('.surface-header-popup').length,1);
  const boundary=original.title.closest(kind==='page'?'.makeui-antd-page-header':'.surface-header-public-title');
  assert.ok(boundary,'the active header exposes its owned page root or public Drawer title slot');
  let titleNode=original.title.closest('h2');
  while(titleNode&&titleNode!==boundary){
   assert.equal(Number.parseFloat(getComputedStyle(titleNode).minWidth),0,'each owned title wrapper must shrink instead of forcing a long heading outside the header');
   titleNode=titleNode.parentElement;
  }
  assert.equal(titleNode,boundary);
  if(kind!=='page'){
   const surface=original.actions.closest('.makeui-antd-surface');
   const popup=document.querySelector('.surface-header-popup');
   const surfaceZ=Number(surface.style.zIndex);
   const popupZ=Number(popup.style.zIndex||getComputedStyle(popup).zIndex);
   assert.ok(surfaceZ>1400,'the nested record Drawer inherits the owning surface context');
   assert.ok(Number.isFinite(popupZ)&&popupZ>surfaceZ,'the header Select inherits the active record Drawer context, not only its DOM location');
   assert.ok(!surface.contains(popup),'the public Select popup stays outside the owning Drawer clipping region');
  }
 }
 await act(async()=>{root.render(null);});
 for(const slot of slots)assert.equal(unmounts[slot],1,'unmount disposes the sole '+slot+' business slot once');
 assert.equal(document.querySelectorAll('[data-header-slot]').length,0);
 assert.equal(document.querySelectorAll('.surface-header-popup').length,0);
 function OptionalActionsHarness({kind,enabled=false}){
  return React.createElement(MakeDesignProvider,{design:{choices:{detailOpening:kind,motion:'reduced'}}},
   React.createElement(ConfigProvider,{drawer:{classNames:{extra:'surface-without-actions-extra'}}},
    React.createElement(MakeRecordSurface,{mode:'detail',open:true,title:'Optional actions',actions:enabled?React.createElement(Button,{'data-optional-header-action':true},'Optional action'):undefined,onClose(){}},
     React.createElement('span',{id:'surface-without-actions-content'},'Existing content'))));
 }
 for(const kind of ['drawer','page']){
  for(const enabled of [false,true,false,true]){
   await act(async()=>{root.render(React.createElement(OptionalActionsHarness,{kind,enabled}));});
   await waitFor(()=>document.querySelector('#surface-without-actions-content'));
   assert.equal(document.querySelectorAll('.surface-without-actions-extra').length,enabled?1:0,'the public Drawer extra slot follows the current action presence');
   assert.equal(document.querySelectorAll('[data-optional-header-action]').length,enabled?1:0,'adding or removing actions never creates a hidden second business control');
   assert.equal(document.querySelectorAll('.makeui-antd-page .makeui-antd-surface-actions').length,kind==='page'&&enabled?1:0,'a page without actions must not retain an empty action group');
  }
 }
 await act(async()=>{root.render(null);});
 for(const slot of slots){mounts[slot]=0;unmounts[slot]=0;}
 const strictRender=kind=>root.render(React.createElement(React.StrictMode,null,React.createElement(Harness,{kind})));
 await act(async()=>{strictRender('page');});
 await waitFor(()=>slots.every(slot=>slotNode(slot)));
 const strictNodes={};
 const strictEffects={};
 for(const slot of slots){
  assert.equal(mounts[slot]-unmounts[slot],1,'StrictMode leaves exactly one live '+slot+' business slot after its initial replay');
  assert.equal(document.querySelectorAll('[data-header-slot="'+slot+'"]').length,1);
  strictEffects[slot]={mounts:mounts[slot],unmounts:unmounts[slot]};
  strictNodes[slot]=slotNode(slot);
  await act(async()=>{strictNodes[slot].click();});
 }
 const ownedHosts=[...document.querySelectorAll('.makeui-antd-surface-content, .makeui-antd-surface-title-content, .makeui-antd-surface-actions-content')];
 assert.equal(ownedHosts.length,3,'the one surface owns one body, title and actions portal host');
 for(const kind of ['drawer','wide-drawer','page']){
  await act(async()=>{strictRender(kind);});
  for(const slot of slots){
   assert.equal(slotNode(slot),strictNodes[slot]);
   assert.equal(slotNode(slot).textContent,slot+' 1');
   assert.equal(mounts[slot],strictEffects[slot].mounts,'switching '+kind+' must not replay '+slot+' effects after StrictMode initialization');
   assert.equal(unmounts[slot],strictEffects[slot].unmounts);
   assert.equal(document.querySelectorAll('[data-header-slot="'+slot+'"]').length,1);
  }
  assert.equal(document.querySelectorAll('.surface-header-popup').length,1);
 }
 await act(async()=>{root.render(null);});
 for(const slot of slots)assert.equal(unmounts[slot],mounts[slot],'StrictMode unmount disposes every '+slot+' effect instance');
 assert.ok(ownedHosts.every(host=>!host.isConnected),'unmount detaches every owned header/body portal host');
 assert.equal(document.querySelectorAll('.makeui-antd-surface-content, .makeui-antd-surface-title-content, .makeui-antd-surface-actions-content').length,0);
 assert.equal(document.querySelectorAll('[data-header-slot], .surface-header-popup').length,0);
 console.log('official record header keeps one stateful title/status/actions tree and Drawer popup context: PASS');
}
async function responsiveDetailDrawerRegression(root){
 const cases=[
  ['detail','drawer','50%',true],['detail','wide-drawer','88%',true],
  ['detail','system','60%',false],['detail',undefined,'60%',false],
  ['create','wide-drawer','60%',false],['edit','drawer','60%',false],
 ];
 const drawerConfig={classNames:{root:'host-drawer-root',wrapper:'host-drawer-wrapper',section:'host-drawer-section'}};
 for(const [mode,choice,width,responsive] of cases){
  const design={choices:{detailOpening:choice,motion:'reduced'}};
  await act(async()=>root.render(React.createElement(ConfigProvider,{drawer:drawerConfig},
   React.createElement(MakeRecordSurface,{mode,design,open:true,title:'Record',onClose(){}},'Existing record'))));
  await waitFor(()=>document.querySelector('.makeui-antd-surface .ant-drawer-content-wrapper'));
  const panel=document.querySelector('.makeui-antd-surface .ant-drawer-content-wrapper');
  const drawer=document.querySelector('.makeui-antd-surface');
  assert.equal(panel.style.width,width,mode+' '+choice);
  assert.equal(panel.classList.contains('makeui-antd-detail-panel'),responsive,mode+' '+choice);
  assert.equal(drawer.classList.contains('makeui-antd-detail-viewport'),responsive,mode+' '+choice);
  assert.ok(panel.classList.contains('host-drawer-wrapper'));
  assert.ok(drawer.classList.contains('host-drawer-root'));
  const dialog=panel.querySelector('[role="dialog"]');
  assert.ok(dialog.classList.contains('host-drawer-section'));
  assert.deepEqual([...dialog.classList].filter(name=>name.startsWith('makeui-record-mode-')),['makeui-record-mode-'+mode]);
 }
 await act(async()=>root.render(null));
}
async function localDetailDrawerRegression(root){
 const column=document.createElement('section');
 const scrollLayer=document.createElement('div');
 const popupHost=document.createElement('div');
 column.style.position='relative';
 scrollLayer.style.overflow='auto';
 column.append(scrollLayer);
 document.body.append(column,popupHost);
 try{
  await act(async()=>root.render(React.createElement(
   ConfigProvider,{getPopupContainer:()=>popupHost},
   React.createElement(MakeRecordSurface,{
    mode:'detail',design:{choices:{detailOpening:'drawer',motion:'reduced'}},
    open:true,title:'Local record',onClose(){},drawerContainer:column,
   },React.createElement(Select,{
    open:true,options:[{value:'A',label:'Option A'}],
    classNames:{popup:{root:'local-detail-select-popup'}},
   })),
  )));
  await waitFor(()=>document.querySelector('.makeui-antd-surface .ant-drawer-content-wrapper'));
  const drawer=document.querySelector('.makeui-antd-surface');
  assert.equal(drawer.parentElement,column,'the Drawer must mount beside the list scroll layer');
  assert.ok(!scrollLayer.contains(drawer),'the Drawer must stay outside the list scroll layer');
  assert.equal(drawer.style.position,'absolute');
  assert.equal(drawer.querySelector('.ant-drawer-content-wrapper').style.width,'50%');
  await waitFor(()=>popupHost.querySelector('.local-detail-select-popup'));
  assert.ok(!column.querySelector('.local-detail-select-popup'),'Select must keep the host popup policy');
 }finally{
  await act(async()=>root.render(null));
  column.remove();
  popupHost.remove();
 }
 console.log('official local Drawer leaves nested Select on the host popup policy: PASS');
}
async function surfaceLifecycleRegression(root){
 let setOpen;let closes=0;let mounts=0;
 function Content(){React.useEffect(()=>{mounts++;},[]);return React.createElement('button',{id:'surface-content-button'},'Existing action');}
 function Harness({kind='drawer'}){const [open,set]=React.useState(false);setOpen=set;return React.createElement(MakeDesignProvider,{design:{choices:{detailOpening:kind,motion:'reduced'}}},React.createElement('button',{id:'surface-opener',onClick:()=>set(true)},'Open'),React.createElement(MakeRecordSurface,{mode:'detail',open,title:'Current record',onClose(){closes++;set(false);}},React.createElement(Content)));}
 await act(async()=>{root.render(React.createElement(Harness));});
 assert.equal(mounts,0,'an unopened surface must not start the business controller');
 const opener=document.querySelector('#surface-opener');opener.focus();
 await act(async()=>{opener.click();});
 await waitFor(()=>document.querySelector('#surface-content-button'));
 await act(async()=>{document.querySelector('.makeui-antd-surface [aria-label="关闭"]').click();});
 await waitFor(()=>document.activeElement===opener);
 assert.equal(closes,1,'the official close control calls the existing close path once');
 await act(async()=>{setOpen(true);});
 const escape=new window.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true});
 await act(async()=>{document.querySelector('#surface-content-button').dispatchEvent(escape);});
 await waitFor(()=>closes===2);
 await act(async()=>{root.render(React.createElement(Harness,{kind:'page'}));setOpen(true);});
 const pageEscape=new window.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true});
 await act(async()=>{document.querySelector('#surface-content-button').dispatchEvent(pageEscape);});
 assert.equal(closes,2,'the inactive Drawer cannot close an ordinary page on Escape');
 assert.equal(pageEscape.defaultPrevented,false,'the inactive Drawer cannot swallow page keyboard events');
 assert.equal(mounts,1,'opening, closing and changing the view keep the same controller');
 await act(async()=>{root.render(React.createElement(Harness,{key:'page-first',kind:'page'}));});
 const pageOpener=document.querySelector('#surface-opener');pageOpener.focus();
 const overflowBefore=getComputedStyle(document.body).overflow;
 await act(async()=>{setOpen(true);});
 assert.ok(document.activeElement===pageOpener,'initializing a page must not move focus into its inactive Drawer');
 assert.equal(getComputedStyle(document.body).overflow,overflowBefore,'an ordinary page must not lock body scrolling');
 assert.equal(getComputedStyle(document.querySelector('.makeui-antd-surface')).display,'none','the inactive Drawer must remain visually absent');
 const firstPageEscape=new window.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true});
 await act(async()=>{document.querySelector('#surface-content-button').dispatchEvent(firstPageEscape);});
 assert.equal(closes,2);assert.equal(firstPageEscape.defaultPrevented,false);
 await act(async()=>{root.render(React.createElement(React.StrictMode,null,React.createElement(Harness,{kind:'page'})));});
 await act(async()=>{setOpen(true);});
 assert.ok(document.querySelector('.makeui-antd-page #surface-content-button')?.isConnected,'StrictMode effect replay must reconnect the stable content host');
 assert.equal(document.querySelectorAll('.makeui-antd-surface-content').length,1);
 await act(async()=>root.render(null));
 assert.equal(document.querySelectorAll('.makeui-antd-surface-content').length,0,'unmount removes the owned portal host');
 console.log('official record surface preserves close focus, page keyboard behavior and portal cleanup: PASS');
}
async function multipleSurfaceRegression(root){
 let openA;let openB;let closedA=0;let closedB=0;
 function Harness(){const [a,setA]=React.useState(true);const [b,setB]=React.useState(false);openA=setA;openB=setB;return React.createElement(MakeDesignProvider,{design:{choices:{motion:'reduced'}}},
 React.createElement(MakeRecordSurface,{mode:'detail',open:a,title:'A',onClose(){closedA++;setA(false);}},'A content'),
 React.createElement(MakeRecordSurface,{mode:'detail',open:b,title:'B',onClose(){closedB++;setB(false);}},'B content'),
 React.createElement(MakeRecordSurface,{design:{choices:{detailOpening:'page',motion:'reduced'}},mode:'detail',open:true,title:'Existing page',onClose(){}},'Existing page content'));}
 const escape=()=>window.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true}));
 await act(async()=>root.render(React.createElement(Harness)));
 await act(async()=>{escape();});
 assert.equal(closedA,1,'a later page-only surface cannot own the active Drawer Escape stack');
 await act(async()=>{openB(true);});
 await act(async()=>{escape();});
 assert.equal(closedB,1);
 await act(async()=>{openA(true);});
 await act(async()=>{escape();});
 assert.equal(closedA,2,'a previously closed Drawer must regain Escape ownership when reopened');
 console.log('official record surfaces preserve the active Escape owner across pages and repeated Drawer openings: PASS');
}
async function surfacePopupLayerRegression(root){
 const slots=['title','status','actions','body'];
 const PopupContext=React.createContext('initial');
 const rows=[];const failures=[];
 const click=async selector=>{
  const node=document.querySelector(selector);assert.ok(node,'missing interactive node '+selector);
  await act(async()=>{node.click();});
 };
 const dispatch=async(selector,type)=>{
  const node=document.querySelector(selector);assert.ok(node,'missing interactive node '+selector);
  await act(async()=>{node.dispatchEvent(new window.MouseEvent(type,{bubbles:true,cancelable:true}));});
 };
 const layer=element=>{
  let value=getComputedStyle(element).zIndex;
  const variable=value.match(/^var\((--[a-z0-9-]+)\)$/i)?.[1];
  if(variable)for(let node=element;node;node=node.parentElement){
   const resolved=getComputedStyle(node).getPropertyValue(variable).trim();
   if(resolved){value=resolved;break;}
  }
  return Number(value);
 };
 function PopupLabel(){
  const context=React.useContext(PopupContext);const design=useMakeDesign();const {token}=antdTheme.useToken();
  return React.createElement('span',{'data-layer-context':context,'data-layer-theme':design.choices.theme,'data-layer-primary':token.colorPrimary,'data-layer-base':token.zIndexPopupBase},context);
 }
 for(const [host,hostZIndex,zIndexPopupBase] of [
  ['none',0],['modal',1300],['drawer',1300],['modal',1900],['none',0,2200],
 ]){
  let current;let setOpen;
  const metrics=Object.fromEntries(slots.map(slot=>[slot,{mounts:0,cleanups:0}]));
  function StatefulSlot({slot,children}){
   const [count,setCount]=React.useState(0);
   React.useEffect(()=>{metrics[slot].mounts++;return()=>{metrics[slot].cleanups++;};},[slot]);
   return React.createElement(slot==='body'?'section':'span',{'data-layer-slot':slot},
    React.createElement('button',{'data-layer-count':slot,onClick:()=>setCount(value=>value+1)},slot+' '+count),children);
  }
  function Host({children}){
   const props={open:true,zIndex:hostZIndex,title:'Host',closable:false,keyboard:false,mask:{closable:false}};
   return host==='modal'?React.createElement(Modal,{...props,rootClassName:'popup-layer-host-modal',footer:null},children)
    :host==='drawer'?React.createElement(Drawer,{...props,rootClassName:'popup-layer-host-drawer'},children):children;
  }
  function Harness({kind,dark}){
   const [open,set]=React.useState(true);setOpen=set;
   const [dropdownClicks,setDropdownClicks]=React.useState(0);
   const [selectedOption,setSelectedOption]=React.useState();
   const [selectedDate,setSelectedDate]=React.useState(null);
   current={open,dropdownClicks,selectedOption,selectedDate:selectedDate?.format('YYYY-MM-DD')};
   const widget=(slot,children)=>React.createElement(StatefulSlot,{slot},children);
   const controls=React.createElement(React.Fragment,null,
    React.createElement(Dropdown,{trigger:['click'],classNames:{root:'surface-layer-dropdown'},menu:{items:[{key:'context',label:React.createElement(PopupLabel)}],onClick:()=>setDropdownClicks(value=>value+1)}},
     React.createElement(Button,{'data-layer-dropdown-trigger':true},'Open menu')),
    React.createElement(Select,{'aria-label':'Layer selection',value:selectedOption,onChange:setSelectedOption,
     options:[{value:'first',label:'First business option'},{value:'second',label:'Second business option'}],
     classNames:{popup:{root:'surface-layer-select'}},popupRender:menu=>React.createElement(React.Fragment,null,React.createElement(PopupLabel),menu)}),
    React.createElement(DatePicker,{'aria-label':'Layer date',value:selectedDate,onChange:setSelectedDate,defaultPickerValue:dayjs('2026-11-01'),
     classNames:{popup:{root:'surface-layer-date'}},panelRender:panel=>React.createElement(React.Fragment,null,React.createElement(PopupLabel),panel)}));
   return React.createElement(React.StrictMode,null,
    React.createElement(PopupContext.Provider,{value:dark?'updated':'initial'},
     React.createElement(ConfigProvider,{theme:{token:{motion:false,...(zIndexPopupBase===undefined?{}:{zIndexPopupBase})}}},
      React.createElement(MakeDesignProvider,{design:{choices:{detailOpening:kind,theme:dark?'dark':'light',motion:'reduced'},colors:{accent:dark?'#8de6bf':'#c2410c'}}},
       React.createElement(Host,null,
        React.createElement(MakeRecordSurface,{mode:'detail',open,title:widget('title'),status:widget('status'),actions:widget('actions'),onClose:()=>set(false)},widget('body',controls)))))));
  }
  const render=(kind,dark)=>root.render(React.createElement(Harness,{kind,dark}));
  await act(async()=>{render('page',false);});
  await waitFor(()=>slots.every(slot=>document.querySelector('[data-layer-slot="'+slot+'"]')));
  const nodes=Object.fromEntries(slots.map(slot=>[slot,document.querySelector('[data-layer-slot="'+slot+'"]')]));
  for(const slot of slots)await click('[data-layer-count="'+slot+'"]');
  const initialMetrics=structuredClone(metrics);
  const assertSlots=()=>{
   for(const slot of slots){
    assert.equal(document.querySelectorAll('[data-layer-slot="'+slot+'"]').length,1,slot+' has one live DOM instance');
    assert.equal(document.querySelector('[data-layer-slot="'+slot+'"]'),nodes[slot],slot+' keeps its DOM identity');
    assert.equal(nodes[slot].querySelector('[data-layer-count]').textContent,slot+' 1',slot+' keeps its interaction state');
    assert.equal(metrics[slot].mounts-metrics[slot].cleanups,1,slot+' has one live effect instance');
   }
   assert.deepEqual(metrics,initialMetrics,'changing the host presentation cannot replay slot effects');
  };
  for(const [index,kind] of ['page','drawer','wide-drawer','page'].entries()){
   const dark=index%2===1;
   await act(async()=>{render(kind,dark);});
   assertSlots();
   const assertPopup=selector=>{
    const popup=document.querySelector(selector);assert.ok(popup,'missing actual popup '+selector);
    const owner=kind!=='page'?document.querySelector('.makeui-antd-surface.ant-drawer-open')
     :host==='modal'?document.querySelector('.popup-layer-host-modal .ant-modal-wrap')
      :host==='drawer'?document.querySelector('.popup-layer-host-drawer'):null;
    assert.ok(owner||(kind==='page'&&host==='none'),'the selected presentation has its actual layer owner');
    const label=popup.querySelector('[data-layer-context]');assert.ok(label);
    assert.equal(label.dataset.layerContext,dark?'updated':'initial');
    assert.equal(label.dataset.layerTheme,dark?'dark':'light');
    assert.equal(label.dataset.layerPrimary,dark?'#8de6bf':'#c2410c');
    assert.equal(popup.closest('.makeui-antd-surface,.popup-layer-host-modal,.popup-layer-host-drawer'),null,'the popup is outside its clipping host');
    assert.equal(popup.parentElement?.parentElement,document.body,'the default popup container remains a body portal');
    const row={host,hostZIndex,zIndexPopupBase,kind,popup:selector,ownerLayer:owner?layer(owner):0,popupLayer:layer(popup),publicBase:Number(label.dataset.layerBase)};
    assert.ok(Number.isFinite(row.ownerLayer)&&Number.isFinite(row.publicBase),'layer checks require resolved public computed values');
    if(zIndexPopupBase!==undefined)assert.equal(row.publicBase,zIndexPopupBase,'the inherited public popup token is unchanged');
    rows.push(row);
    if(!Number.isFinite(row.popupLayer)||row.popupLayer<=row.ownerLayer||row.popupLayer<=row.publicBase)failures.push(row);
    return popup;
   };
   await click('[data-layer-dropdown-trigger]');
   await waitFor(()=>document.querySelector('.surface-layer-dropdown'));
   assertPopup('.surface-layer-dropdown');
   await click('.surface-layer-dropdown .ant-dropdown-menu-item');
   assert.equal(current.dropdownClicks,index+1,'the actual menu click updates its existing controller');
   await dispatch('[aria-label="Layer selection"]','mousedown');
   await waitFor(()=>document.querySelector('.surface-layer-select'));
   assertPopup('.surface-layer-select');
   const selectedOption=index%2===0?'first':'second';
   await click('.surface-layer-select .ant-select-item-option[title="'+(selectedOption==='first'?'First business option':'Second business option')+'"]');
   assert.equal(current.selectedOption,selectedOption,'the actual option click updates the controlled value');
   await dispatch('[aria-label="Layer date"]','click');
   await waitFor(()=>document.querySelector('.surface-layer-date'));
   assertPopup('.surface-layer-date');
   const selectedDate=index%2===0?'2026-11-18':'2026-11-19';
   await click('.surface-layer-date [title="'+selectedDate+'"] .ant-picker-cell-inner');
   assert.equal(current.selectedDate,selectedDate,'the actual date cell click updates the controlled value');
   assertSlots();
  }
  const beforeClose={...current};
  await click('.makeui-antd-page button[aria-label="返回"]');
  assert.equal(current.open,false);assert.deepEqual(metrics,initialMetrics,'closing preserves the single cached business tree');
  await act(async()=>{setOpen(true);});
  assertSlots();assert.deepEqual(current,beforeClose,'reopening preserves every committed popup value');
  await act(async()=>{root.render(null);});
  for(const slot of slots)assert.equal(metrics[slot].mounts,metrics[slot].cleanups,'unmount cleans every '+slot+' effect');
 }
 assert.equal(rows.length,60,'all five host configurations exercise three popups across four presentations');
 assert.deepEqual(failures,[],'each body popup must inherit the actual public base and stay above its host: '+JSON.stringify(rows));
 console.log('official record surface popup layers, clicks and values across page, Modal, Drawer and public popup base: PASS');
}
async function waitFor(check){const deadline=Date.now()+2000;while(!check()){if(Date.now()>deadline)throw new Error('Expected DOM state was not rendered: '+document.body.innerHTML);await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});}}
const outside = document.querySelector('#outside');
const before = getComputedStyle(outside);
const baseline = [before.backgroundColor,before.fontSize,before.padding,before.boxSizing];
const style = document.createElement('style');style.textContent = fs.readFileSync(process.argv[3], 'utf8');document.head.append(style);
const after = getComputedStyle(outside);
assert.deepEqual([after.backgroundColor,after.fontSize,after.padding,after.boxSizing],baseline,'foundation CSS cannot restyle an unrelated button');
let form;let submitted=[];let controllerMounts=0;
const firstPlan={choices:{navigation:'single',icon:'default',motion:'system',tuning:{fine:{shadow:'none'}}},colors:{accent:'#ff5600','sidebar-bg':'#fffaf5'},metrics:{bodySize:14,padding:24},layout:{recipe:{nav:'side',surface:'flat'}}};
const secondPlan={choices:{navigation:'double',icon:'thin',motion:'reduced',tuning:{fine:{shadow:'raised'}}},colors:{accent:'#4493f8','sidebar-bg':'#161b22','sidebar-active':'#30363d'},metrics:{bodySize:18,padding:36,tracking:.06},typography:{roles:{body:18,pageTitle:21,recordTitle:17,fieldLabel:13,controlText:15,meta:12},tracking:{body:.06,heading:.1}},layout:{recipe:{nav:'top',surface:'inset'},structure:{resolvedNavigation:{mode:'double',primaryRail:70,secondarySidebar:196}}}};
function TrackingControls(){return React.createElement(React.Fragment,null,
React.createElement(Select,{open:true,showSearch:true,options:[{value:'A',label:'Option A'}],classNames:{root:'tracking-select-root',input:'tracking-select-input',popup:{root:'tracking-select-popup'}}}),
React.createElement(DatePicker,{open:true,classNames:{root:'tracking-date-root',input:'tracking-date-input',popup:{root:'tracking-date-popup'}}}),
React.createElement(TimePicker,{open:true,classNames:{root:'tracking-time-root',input:'tracking-time-input',popup:{root:'tracking-time-popup'}}}),
React.createElement(DatePicker.RangePicker,{open:true,classNames:{root:'tracking-range-root',input:'tracking-range-input',popup:{root:'tracking-range-popup'}}}),
React.createElement(Cascader,{open:true,options:[{value:'P',label:'Parent',children:[{value:'C',label:'Child'}]}],classNames:{root:'tracking-cascader-root',input:'tracking-cascader-input',popup:{root:'tracking-cascader-popup'}}}),
React.createElement(InputNumber,{classNames:{root:'tracking-number-root',input:'tracking-number-input'}}),
React.createElement(Select,{open:true,options:[{value:'B',label:'Option B'}],getPopupContainer:()=>document.querySelector('#custom-popup-host'),classNames:{popup:{root:'tracking-custom-popup'}}}));}
function Controller(){[form]=Form.useForm();React.useEffect(()=>{controllerMounts++;},[]);const current=useMakeDesign();return React.createElement(React.Fragment,null,React.createElement('span',{id:'current-motion'},current.choices.motion),React.createElement(MakeFormLayout,{form,initialValues:{device:'',purpose:'既有用途'},onFinish:values=>submitted.push(values)},React.createElement(MakeFormItem,{name:'device',label:'设备名称',fieldType:'Make.Field.Text',rules:[{required:true,message:'请输入设备名称'}]},React.createElement(Input)),React.createElement(MakeFormItem,{name:'purpose',label:'用途',fieldType:'Make.Field.TextArea'},React.createElement(Input.TextArea,{autoSize:{minRows:3,maxRows:8}})),React.createElement(Button,{htmlType:'submit',type:'primary'},'保存')));}
function Harness({design}){return React.createElement(ConfigProvider,{input:{styles:()=>({input:{fontStyle:'italic'}})},select:{styles:()=>({popup:{root:{borderTopWidth:7}}})}},React.createElement(MakeDesignProvider,{design},React.createElement(MakeAppShell,{brand:'设备借用',title:'借用申请',navigation:React.createElement('button',null,'借用'),primaryNavigation:React.createElement('button',null,'应用')},React.createElement(React.Fragment,null,React.createElement(Controller),React.createElement(TrackingControls)))));}
(async()=>{
const root=createRoot(document.querySelector('#app'));
try{
 await frameworkRegionMoves(root);
 await frameworkRegionRadiusPreservesHostTheme(root);
 await frameworkRegionDetailSurface(root);
 await localDetailDrawerRegression(root);
 await nestedDetailBodyRegression(root);
 await documentedDetailBodyRegression(root);
 await legacyFrameworkFallback(root);
 await surfacePopupLayerRegression(root);
 await formLabelRegression(root);
 await shellSlotRegression(root);
 await tabsRegression(root);
 await surfaceRegression(root);
 await surfaceActionPresenceRegression(root);
 await surfaceHeaderRegression(root);
 await responsiveDetailDrawerRegression(root);
 await surfaceLifecycleRegression(root);
 await multipleSurfaceRegression(root);
 await act(async()=>{root.render(React.createElement(Harness,{design:firstPlan}));});
 await act(async()=>{try{await form.validateFields();}catch{}});
 assert.deepEqual(form.getFieldError('device'),['请输入设备名称']);
 await waitFor(()=>document.body.textContent.includes('请输入设备名称'));
 assert.equal((document.body.textContent.match(/请输入设备名称/g)||[]).length,1,'one official error slot');
 assert.equal([...document.querySelectorAll('label')].filter(label=>label.textContent==='设备名称').length,1,'one label');
 assert.equal(document.querySelector('input').getAttribute('aria-invalid'),'true');
 assert.equal(document.querySelector('input').style.width,'100%');
 assert.equal(document.querySelector('textarea').style.minHeight,'96px','the actual textarea preserves the public minimum');
 assert.equal(submitted.length,0);
 await act(async()=>{form.setFieldsValue({device:'Camera A'});});
 assert.equal(document.querySelector('input').value,'Camera A');
 const originalInput=document.querySelector('input');
 await act(async()=>{root.render(React.createElement(Harness,{design:secondPlan}));});
 assert.equal(controllerMounts,1,'a plan switch must not remount the business controller');
 assert.equal(document.querySelector('input'),originalInput);
 assert.equal(form.getFieldValue('device'),'Camera A');
 assert.equal(document.querySelector('#current-motion').textContent,'reduced');
 const shell=document.querySelector('.makeui-antd-shell');
 assert.equal(shell.dataset.navigation,'double');
 assert.equal(shell.dataset.surface,'inset');
 assert.equal(shell.style.getPropertyValue('--makeui-primary-rail'),'70px');
 assert.equal(shell.style.getPropertyValue('--makeui-secondary-sidebar'),'196px');
 assert.equal(shell.style.getPropertyValue('--makeui-font-size'),'18px');
 assert.equal(shell.style.getPropertyValue('--makeui-role-page-title-size'),'21px');
 assert.equal(shell.style.getPropertyValue('--makeui-role-field-label-size'),'13px');
 assert.equal(document.querySelector('.makeui-antd-shell-brand-label').textContent,'设备借用');
 assert.equal(shell.style.getPropertyValue('--makeui-sidebar-bg'),'#161b22');
 assert.equal(shell.style.getPropertyValue('--makeui-icon-stroke'),'1.25');
 assert.equal(shell.style.getPropertyValue('--makeui-motion-duration'),'0ms');
 assert.match(shell.style.getPropertyValue('--makeui-shadow'),/24px/);
 assert.equal(getComputedStyle(document.body).letterSpacing,'normal');
 assert.equal(document.querySelector('textarea#purpose').style.letterSpacing,'0.06em','official TextArea must own the selected tracking instead of inheriting the body reset');
 assert.equal(originalInput.style.fontStyle,'italic','an inherited official style callback is preserved');
 assert.equal(originalInput.style.letterSpacing,'0.06em');
 for(const name of ['select','date','time','range','cascader','number']){
  const rootControl=document.querySelector('.tracking-'+name+'-root');
  const inputs=[...document.querySelectorAll('.tracking-'+name+'-input')];
  assert.equal(inputs.length,name==='range'?2:1,name+' native input count');
  assert.equal(rootControl.style.letterSpacing,'0.06em',name+' root typography');
  assert.equal(rootControl.style.fontSize,'15px',name+' control text role');
  for(const input of inputs){assert.equal(input.tagName,'INPUT',name+' slot is the actual native input');
   assert.equal(input.style.letterSpacing,'0.06em',name+' native input typography');
   assert.equal(input.style.fontSize,'15px',name+' native control text role');}
 }
 for(const name of ['select','date','time','range','cascader']){
  const popup=document.querySelector('.tracking-'+name+'-popup');
  assert.ok(popup && !shell.contains(popup),name+' popup remains a portal');
  assert.equal(popup.style.letterSpacing,'0.06em',name+' portal typography');
  assert.equal(popup.style.fontSize,'15px',name+' portal control text role');
 }
 assert.equal(document.querySelector('.tracking-select-popup').style.borderTopWidth,'7px','inherited popup styles are preserved');
 assert.ok(document.querySelector('#custom-popup-host .tracking-custom-popup'),'the instance popup container must stay unchanged');
 for(const nav of ['top','rail','workspace']){
  const next={...secondPlan,choices:{...secondPlan.choices,navigation:'system'},layout:{...secondPlan.layout,recipe:{nav,surface:'boxed'},structure:{resolvedNavigation:{mode:nav,rail:72,workspaceSidebar:256}}}};
  await act(async()=>{root.render(React.createElement(Harness,{design:next}));});
  assert.equal(document.querySelector('.makeui-antd-shell').dataset.makeuiNavigation,nav);
  assert.equal(document.querySelector('input'),originalInput);
  assert.equal(controllerMounts,1);
 }
 await act(async()=>{root.render(React.createElement(Harness,{design:firstPlan}));});
 assert.equal(controllerMounts,1,'restoring system motion must preserve the same controller too');
 assert.equal(form.getFieldValue('device'),'Camera A');
 assert.equal(document.querySelector('textarea#purpose').style.letterSpacing,'0em');
 assert.equal(document.querySelector('.tracking-select-popup').style.letterSpacing,'0em');
 assert.equal(document.querySelector('.tracking-range-popup').style.letterSpacing,'0em');
 assert.equal(originalInput.style.fontStyle,'italic');
 await act(async()=>{form.submit();});
 assert.deepEqual(submitted,[{device:'Camera A',purpose:'既有用途'}]);
 assert.equal(form.getFieldError('device').length,0);
 console.log('official Form.Item DOM and isolated CSS: PASS');
}finally{await act(async()=>root.unmount());dom.window.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
`;

test('a copied foundation compiles against official Ant Design and keeps Form.Item contracts and Tabs selection', { skip: !dependencyRoot && 'pass --dependencies=/absolute/path/node_modules for the official package check' }, async (context) => {
  const dependencies = path.resolve(dependencyRoot);
  const require = createRequire(path.join(dependencies, '__makeui_foundation_test__.cjs'));
  const { buildSync } = require('esbuild');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { Form, Input, DatePicker, Select, InputNumber, theme: officialTheme } = require('antd');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'makeui antd foundation '));
  try {
    const copied = path.join(temporary, 'foundation');
    fs.cpSync(fileURLToPath(new URL('../skills/makeui/assets/antd-foundation/', import.meta.url)), copied, { recursive: true });
    fs.symlinkSync(dependencies, path.join(temporary, 'node_modules'), 'dir');
    const typescriptPackage = require.resolve('typescript/package.json');
    const tsc = path.resolve(path.dirname(typescriptPackage), require(typescriptPackage).bin.tsc);
    const configuration = path.join(temporary, 'tsconfig.json');
    fs.writeFileSync(configuration, JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true, skipLibCheck: true, esModuleInterop: true, noEmit: true }, files: [path.join(copied, 'index.tsx')] }));
    const compiled = spawnSync(process.execPath, [tsc, '--project', configuration], { encoding: 'utf8' });
    assert.equal(compiled.status, 0, `the copied asset must typecheck against official dependencies:\n${compiled.stdout}\n${compiled.stderr}`);
    const browserBuild = buildSync({ entryPoints: [path.join(copied, 'index.tsx')], outfile: path.join(temporary, 'browser.js'), bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', packages: 'external', write: false });
    const stylesheet = browserBuild.outputFiles.find(file => file.path.endsWith('.css'));
    assert.ok(stylesheet, 'importing the public entry must deliver the form and detail layout CSS');
    assert.match(stylesheet.text, /\.makeui-antd-form-grid/);
    assert.match(stylesheet.text, /@container makeui-record/);
    const output = path.join(temporary, 'foundation.cjs');
    buildSync({ entryPoints: [path.join(copied, 'index.tsx')], outfile: output, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', packages: 'external', loader: { '.css': 'empty' } });
    const foundation = require(output);
    assert.equal(foundation.MAKEUI_ANTD_FOUNDATION_CONTRACT, 'makeui-antd-foundation/v1');
    const darkPlan = {
      choices: { theme: 'dark' },
      colors: { accent: '#4493f8', 'accent-hover': '#70b0ff', 'accent-active': '#2178d6', success: '#3fb950', warn: '#d29922', danger: '#f85149', muted: '#8b949e', fg: '#f0f6fc', bg: '#0d1117', surface: '#161b22', border: '#30363d' },
    };
    const baselineConfiguration = { algorithm: officialTheme.darkAlgorithm, token: foundation.toAntdTokens(darkPlan), components: foundation.toAntdComponentTokens(darkPlan) };
    const baselineTokens = officialTheme.getDesignToken(baselineConfiguration);
    const configurationFromPlan = foundation.createMakeDesignTheme?.(darkPlan) ?? baselineConfiguration;
    const resolved = officialTheme.getDesignToken(configurationFromPlan);
    assert.equal(resolved.colorPrimary, '#4493f8', 'the public dark algorithm must not recolor the selected accent');
    assert.equal(resolved.colorPrimaryHover, '#70b0ff');
    assert.equal(resolved.colorPrimaryActive, '#2178d6');
    assert.equal(resolved.colorInfo, '#4493f8');
    assert.equal(resolved.colorSuccess, '#3fb950');
    assert.equal(resolved.colorWarning, '#d29922');
    assert.equal(resolved.colorError, '#f85149');
    assert.equal(resolved.colorTextSecondary, '#8b949e');
    assert.equal(resolved.colorText, '#f0f6fc');
    assert.equal(resolved.colorBgLayout, '#0d1117');
    assert.equal(resolved.colorBgContainer, '#161b22');
    assert.equal(resolved.colorBorder, '#30363d');
    for (const token of ['colorPrimaryBg', 'colorPrimaryBorder', 'colorErrorBg', 'colorSuccessBg', 'colorWarningBg', 'colorBgMask', 'fontSize', 'controlHeight']) {
      assert.equal(resolved[token], baselineTokens[token], `keep the official dark derivative for ${token}`);
    }
    assert.equal(typeof foundation.createMakeDesignTheme, 'function');
    function ProviderTokenProbe() { return React.createElement('span', { 'data-primary': officialTheme.useToken().token.colorPrimary }); }
    const providerHtml = renderToStaticMarkup(React.createElement(foundation.MakeDesignProvider, { design: darkPlan }, React.createElement(ProviderTokenProbe)));
    assert.match(providerHtml, /data-primary="#4493f8"/, 'the real provider uses the same public theme configuration');
    const overridePlan = { ...darkPlan, controls: { style: { '--mk-accent': '#ff5600', '--mk-danger': '#e54545' } } };
    const overrideTokens = officialTheme.getDesignToken(foundation.createMakeDesignTheme(overridePlan));
    assert.equal(overrideTokens.colorPrimary, '#ff5600');
    assert.equal(overrideTokens.colorError, '#e54545');
    for (const mode of ['light', 'dark']) {
      const defaultConfiguration = foundation.createMakeDesignTheme({ choices: { theme: mode } });
      const defaultResolved = officialTheme.getDesignToken(defaultConfiguration);
      const officialDefaults = officialTheme.getDesignToken({ algorithm: mode === 'dark' ? officialTheme.darkAlgorithm : officialTheme.defaultAlgorithm });
      for (const token of ['colorPrimary', 'colorSuccess', 'colorWarning', 'colorError', 'colorText', 'colorBgContainer', 'colorBgMask']) {
        assert.equal(defaultResolved[token], officialDefaults[token], `an unspecified ${mode} ${token} keeps the official fallback`);
      }
    }
    const onFinish = () => {};
    const formElement = React.createElement(foundation.MakeFormLayout, { initialValues: { device: 'Saved camera' }, onFinish, children: React.createElement(foundation.MakeFormItem, { name: 'device', label: '设备名称', fieldType: 'Make.Field.Text', rules: [{ required: true }] }, React.createElement(Input)) });
    const html = renderToStaticMarkup(React.createElement(foundation.MakeDesignProvider, { design: { colors: { accent: '#ff5600' } } }, formElement));
    assert.match(html, /value="Saved camera"/);
    assert.equal((html.match(/设备名称/g) ?? []).length, 1, 'the field owns one official label');
    assert.match(html, /aria-required="true"/);
    assert.match(html, /makeui-antd-field-label/);
    const originalChange = () => {};
    const control = React.createElement(Input, { onChange: originalChange });
    const item = foundation.MakeFormItem({ name: 'active', label: '启用', valuePropName: 'checked', children: control });
    assert.equal(item.type, Form.Item);
    assert.equal(item.props.valuePropName, 'checked');
    assert.equal(item.props.children.type, Input, 'the official Form.Item still controls the official child');
    assert.equal(item.props.children.props.onChange, originalChange);
    for (const OfficialControl of [Input, DatePicker, DatePicker.RangePicker, Select, InputNumber]) {
      const child = React.createElement(OfficialControl, { style: { color: 'red' } });
      const field = foundation.MakeFormItem({ name: 'field', label: '字段', children: child });
      assert.equal(field.props.children.type, OfficialControl);
      assert.deepEqual(field.props.children.props.style, { width: '100%', color: 'red' });
    }
    const explicitWidth = foundation.MakeFormItem({ name: 'amount', label: '金额', children: React.createElement(InputNumber, { style: { width: 220 } }) });
    assert.equal(explicitWidth.props.children.props.style.width, 220);
    const textarea = foundation.MakeFormItem({ name: 'purpose', label: '用途', fieldType: 'Make.Field.TextArea', children: React.createElement(Input.TextArea, { autoSize: { minRows: 3, maxRows: 8 }, style: { color: 'blue' } }) });
    assert.deepEqual(textarea.props.children.props.style, { width: '100%', minHeight: 96, color: 'blue' });
    assert.deepEqual(textarea.props.children.props.autoSize, { minRows: 3, maxRows: 8 });
    const overriddenTextarea = foundation.MakeFormItem({ name: 'purpose', label: '用途', children: React.createElement(Input.TextArea, { style: { minHeight: 132 } }) });
    assert.equal(overriddenTextarea.props.children.props.style.minHeight, 132);
    const lucide = require('lucide-react');
    const iconReference = fs.readFileSync(new URL('../skills/makeui/references/field-type-icons.md', import.meta.url), 'utf8');
    const mappings = [...iconReference.matchAll(/^\| `([^`]+)` \| `[^`]+` \| `([^`]+)` \|$/gm)];
    assert.equal(mappings.length, 18);
    for (const [, fieldType, iconName] of mappings) {
      const label = foundation.MakeFieldLabel({ fieldType, children: '字段' });
      assert.equal(label.props.children[0].type, lucide[iconName], `${fieldType} must use the existing shared icon mapping`);
    }
    const detail = renderToStaticMarkup(React.createElement(foundation.MakeDetailGrid, { items: [{ key: 'owner', label: '负责人', fieldType: 'Make.Field.SingleUser', value: '张三' }, { key: 'description', label: '用途', fieldType: 'Make.Field.TextArea', value: '' }] }));
    assert.match(detail, /<dt/);
    assert.match(detail, /<dd[^>]*>张三<\/dd>/);
    assert.match(detail, /makeui-antd-detail-item-wide/);
    assert.doesNotMatch(detail, /<input/);
    const page = renderToStaticMarkup(React.createElement(foundation.MakeRecordSurface, { design: { choices: { detailOpening: 'page' } }, mode: 'detail', open: true, title: '借用单', status: '未提交', actions: React.createElement('button', { type: 'button' }, '宿主动作'), onClose() {}, children: '记录内容' }));
    assert.match(page, /借用单/);
    assert.match(page, /未提交/);
    assert.match(page, /宿主动作/);
    assert.match(page, /记录内容/);
    assert.match(page, /aria-label="返回"/);
    assert.match(page, /<section[^>]*class="makeui-antd-page makeui-record-mode-detail"/);
    const suitePlan = { layout: { componentSuite: { rules: { action: 'outline', status: 'outline', tabs: 'segmented', field: 'inset', fieldHeight: 44, fieldRadius: 10 } } }, colors: { 'surface-warm': '#eeeeee' } };
    const suiteHtml = renderToStaticMarkup(React.createElement(foundation.MakeDesignProvider, { design: suitePlan }, React.createElement(React.Fragment, null,
      React.createElement(foundation.MakeActionButton, { intent: 'primary' }, '提交'),
      React.createElement(foundation.MakeStatusTag, { color: 'processing' }, '进行中'),
      React.createElement(foundation.MakeTabs, { items: [{ key: 'main', label: '详情', children: '字段' }] }))));
    assert.match(suiteHtml, /ant-btn-variant-outlined/);
    assert.match(suiteHtml, /ant-tag-outlined/);
    assert.match(suiteHtml, /ant-tabs-card/);
    const fieldTokens = foundation.toAntdComponentTokens(suitePlan);
    assert.equal(fieldTokens.Input.colorBgContainer, '#eeeeee');
    assert.equal(fieldTokens.Input.controlHeight, 44);
    assert.equal(fieldTokens.Input.borderRadius, 10);
    const fineTokens = foundation.toAntdComponentTokens({ ...suitePlan, controls: { style: { '--mk-height': '48px', '--mk-radius': '3px' } } });
    assert.equal(fineTokens.Input.controlHeight, 48);
    assert.equal(fineTokens.Input.borderRadius, 3);
    function ExistingSummary() {
      const { overview } = foundation.resolveAppPresentation(foundation.useMakeDesign());
      return React.createElement('section', {
        'data-composition': overview?.composition ?? 'host-default',
        'data-card-layout': String(overview?.cardLayout ?? true),
      }, '已有业务摘要');
    }
    for (const { recipe, composition, cardLayout } of [
      { recipe: { overview: 'strip', cards: false }, composition: 'strip', cardLayout: false },
      { recipe: { overview: 'cards', cards: true }, composition: 'cards', cardLayout: true },
      { recipe: undefined, composition: 'host-default', cardLayout: true },
    ]) {
      const summary = renderToStaticMarkup(React.createElement(foundation.MakeDesignProvider, {
        design: { layout: { recipe } },
      }, React.createElement(foundation.MakeAppShell, {
        brand: '应用', title: '业务', navigation: '导航',
      }, React.createElement(ExistingSummary))));
      assert.match(summary, new RegExp(`data-composition="${composition}" data-card-layout="${cardLayout}">已有业务摘要</section>`));
      assert.equal((summary.match(/已有业务摘要/g) ?? []).length, 1);
    }
    const disabledCards = renderToStaticMarkup(React.createElement(foundation.MakeDesignProvider, { design: { layout: { secondaryCards: { enabled: false } } } }, React.createElement(foundation.MakeAppShell, { brand: '应用', title: '业务', navigation: '导航', secondaryCardsSlot: '已确认业务统计' }, '主内容')));
    assert.match(disabledCards, /已确认业务统计/);
    const secondaryRegion = disabledCards.match(/<section class="makeui-antd-shell-secondary[^>]+>/)?.[0] ?? '';
    assert.doesNotMatch(secondaryRegion, /hidden=/, 'disabling decoration must not hide an existing business region');
    if (domDependencyRoot) await context.test('StrictMode verifies live foundation DOM contracts', () => {
      for (const asset of ['scripts/record-surface-acceptance.mjs', 'assets/record-page-patterns/record-detail-browser-acceptance.mjs']) {
        fs.copyFileSync(new URL('../skills/makeui/' + asset, import.meta.url), path.join(temporary, path.basename(asset)));
      }
      const reference = fs.readFileSync(new URL('../skills/makeui/references/record-detail-acceptance.md', import.meta.url), 'utf8');
      const example = reference.match(/^\x60\x60\x60js\n([\s\S]+?)^\x60\x60\x60$/m)?.[1];
      const start = example?.search(/^\/\/ record-detail\b/m);
      const end = example?.indexOf('// 宿主异步恢复列表');
      assert.ok(start >= 0 && end > start, 'locate the documented detail opening, evidence and closing example');
      fs.writeFileSync(path.join(temporary, 'documented-detail-example.js'), example.slice(start, end));
      const fixture = path.join(temporary, 'dom.cjs');
      fs.writeFileSync(fixture, domFixture);
      const dom = spawnSync(process.execPath, [fixture, path.resolve(domDependencyRoot), path.join(copied, 'styles.css')], { encoding: 'utf8', timeout: 30000 });
      assert.equal(dom.status, 0, `official foundation DOM check:\n${dom.stdout}\n${dom.stderr}`);
      assert.match(dom.stdout, /official local Drawer leaves nested Select on the host popup policy: PASS/);
      assert.match(dom.stdout, /official Form.Item DOM and isolated CSS: PASS/);
      assert.match(dom.stdout, /official nested drawer cannot supply the outer detail body: PASS/);
      assert.match(dom.stdout, /documented detail checks use actual AntD business fields: PASS/);
      assert.match(dom.stdout, /official Form.Item label visibility, single icons and field contracts: PASS/);
      assert.match(dom.stdout, /official app shell preserves one stateful brand and host slots across all navigation modes: PASS/);
      assert.match(dom.stdout, /official framework regions preserve one draft, focus and the destination theme: PASS/);
      assert.match(dom.stdout, /official regional radius preserves inherited host theme and draft: PASS/);
      assert.match(dom.stdout, /official framework details carry density through pages and both Drawer containers: PASS/);
      assert.match(dom.stdout, /official MakeTabs selection, host overrides and isolated skin: PASS/);
      assert.match(dom.stdout, /official record surface keeps Tabs state and portal skin across page\/drawer switches: PASS/);
      assert.match(dom.stdout, /official Drawer action presence and dynamic page\/drawer action groups: PASS/);
      assert.match(dom.stdout, /official record header keeps one stateful title\/status\/actions tree and Drawer popup context: PASS/);
      assert.match(dom.stdout, /official record surface preserves close focus, page keyboard behavior and portal cleanup: PASS/);
      assert.match(dom.stdout, /official record surfaces preserve the active Escape owner across pages and repeated Drawer openings: PASS/);
      assert.match(dom.stdout, /official record surface popup layers, clicks and values across page, Modal, Drawer and public popup base: PASS/);
    });
    for (const [name, actions, present] of [
      ['undefined', undefined, false], ['null', null, false], ['false', false, false], ['empty', '', false],
      ['zero', 0, true], ['true', true, true], ['button', React.createElement('button', null, 'Existing action'), true],
    ]) {
      const staticPage = renderToStaticMarkup(React.createElement(foundation.MakeRecordSurface, { design: { choices: { detailOpening: 'page' } }, mode: 'detail', open: true, title: 'Record', actions, onClose() {}, children: 'Existing content' }));
      assert.equal((staticPage.match(/class="makeui-antd-surface-actions"/g) ?? []).length, present ? 1 : 0, `static page preserves the ${name} action presence`);
    }
    for (const navigation of ['single', 'double', 'top', 'rail', 'workspace']) {
      const shell = renderToStaticMarkup(React.createElement(foundation.MakeAppShell, { design: { choices: { navigation } }, brand: 'SSR static brand', title: 'SSR static title', navigation: 'SSR static navigation', headerEnd: 'SSR static headerEnd' }, 'SSR static children'));
      for (const slot of ['brand', 'title', 'navigation', 'headerEnd', 'children']) assert.equal((shell.match(new RegExp(`>SSR static ${slot}<`, 'g')) ?? []).length, 1, `the ${navigation} static export contains one ${slot} slot`);
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
