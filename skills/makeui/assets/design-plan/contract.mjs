import { frameworkLayouts } from '../antd-foundation/framework-layouts.mjs';

export { frameworkLayouts };

// The website pins the design contract used for its offline build.
export const DESIGN_PLAN_CONTRACT = 'makedesign-plan/v1';
export const DESIGN_PLAN_CAPABILITIES = ['responsive-record-detail', 'framework-regions'];
export const DESIGN_LINK_MAX_ENCODED_LENGTH = 100000;
export const DESIGN_LINK_MAX_DECODED_LENGTH = 256 * 1024;

export function parseDesignLink(url) {
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const encoded = fragment.get('plan');
  if (query.get('mdv') !== '2' || query.getAll('mdv').length !== 1 ||
    [...query.keys()].some((name) => name !== 'mdv' && !name.startsWith('utm_')) ||
    fragment.size !== 1 || !encoded || encoded.length > DESIGN_LINK_MAX_ENCODED_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw new Error('方案链接无效。请在 MakeDesign 保存后重新复制方案链接。');
  }
  return { encoded };
}

export function validateDesignLinkPayload(packet) {
  if (!record(packet) || !own(packet, 'designPlan') || Object.keys(packet).length !== 1)
    throw new Error('方案链接载荷无效。请在 MakeDesign 保存后重新复制方案链接。');
  return validateDesignPlan(packet.designPlan);
}

const views = ['summary', 'records', 'detail'];
const navigationModes = ['single', 'double', 'top', 'rail', 'workspace', 'header', 'bottom'];
const detailModes = ['system', 'page', 'drawer', 'wide-drawer'];
const controlNames = 'Button FloatButton Typography Input Select DatePicker Form AutoComplete Cascader Checkbox ColorPicker InputNumber Mentions Radio Rate Slider Switch TimePicker Transfer TreeSelect Upload Table Card Tag Statistic Descriptions Avatar Badge Calendar Carousel Collapse Empty Image Listy Popover QRCode Segmented Timeline Tooltip Tour Tree Tabs Steps Dropdown Breadcrumb Menu Pagination Anchor Modal Drawer Alert Message Notification Popconfirm Progress Result Skeleton Spin Watermark Divider Flex Grid Layout Masonry Space Splitter Affix BorderBeam'.split(' ');
const semanticNames = { Input: 'text-input', InputNumber: 'number-input', Listy: 'virtual-list', QRCode: 'qr-code', Modal: 'dialog' };
const componentRoles = new Map(controlNames.map((name) => [
  name, semanticNames[name] ?? name.replace(/[A-Z]/g, (letter, index) => (index ? '-' : '') + letter.toLowerCase()),
]));
const componentIds = new Map([...componentRoles].map(([id, role]) => [role, id]));
export const DESIGN_PLAN_CONTROL_VARIABLES = Object.freeze({
  fieldHeight: '--mk-height', fieldRadius: '--mk-radius', actionHeight: '--mk-action-height',
  actionRadius: '--mk-action-radius', popupRadius: '--mk-popup-radius',
});
const navWidths = { singleSidebar: 208, primaryRail: 64, secondarySidebar: 184, rail: 68, workspaceSidebar: 240 };
const typographyRoles = ['pageTitle', 'recordTitle', 'sectionTitle', 'body', 'fieldLabel', 'controlText', 'meta'];

function requirePlan(value, message) {
  if (!value) throw new Error('MakeDesign 方案：' + message);
}
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (object, key) => Object.hasOwn(object, key);
const listValue = (value, allowed) => typeof value === 'string' && allowed.includes(value);
const widthRatio = (value) => typeof value === 'string' && /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(value) &&
  parseFloat(value) > 0 && parseFloat(value) <= 100;
const strictText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !/[;{}<>\x00-\x1f]|\b(?:url|expression)\s*\(/i.test(value);
const isIdentifier = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(value);
const from = (object, keys) => Object.fromEntries(keys.filter((key) => own(object ?? {}, key)).map((key) => [key, object[key]]));

function validateScalarMap(value, valid, label) {
  requirePlan(record(value) && Object.entries(value).every(([key, item]) =>
    /^[a-z][a-z\d-]*$/i.test(key) && valid(item)), label);
}

function validateFramework(framework, mode) {
  const spec = frameworkLayouts[framework?.id];
  requirePlan(own(frameworkLayouts, framework?.id) && spec.mode === mode &&
    Array.isArray(framework.regions) &&
    JSON.stringify(framework.regions.map((region) => region?.id)) === JSON.stringify(spec.regions), '工作台布局或业务区域不受支持');
  requirePlan(listValue(framework.contentSource, ['existing', 'target-page']), '工作台内容来源无效');
  const placed = new Set();
  for (const region of framework.regions) {
    requirePlan(Array.isArray(region.items), '区域项须按最终顺序给出');
    requirePlan(region.combination === undefined || region.combination === 'split', '不支持此区域组合');
    requirePlan(region.spacing === undefined || listValue(region.spacing, ['standard', 'compact']), '不支持此区域间距');
    requirePlan(region.radius === undefined || listValue(region.radius, ['flat', 'round']), '不支持此区域圆角');
    const controls = new Set();
    for (const item of region.items) {
      if (item?.kind === 'view') {
        requirePlan(views.includes(item.role) && !placed.has(item.role) &&
          (item.role !== 'records' || region.id === 'main'), '业务视图重复、未知或记录列表不在主区');
        placed.add(item.role);
      } else {
        requirePlan(item?.kind === 'control' && componentIds.has(item.role) && !controls.has(item.role),
          '区域控件重复或不支持：' + item?.role);
        controls.add(item.role);
      }
    }
  }
  requirePlan(placed.size === views.length, '工作台业务区域缺少摘要、列表或详情');
}

export function validateDesignPlan(plan) {
  requirePlan(record(plan) && plan.contract === DESIGN_PLAN_CONTRACT, '未知或无效的设计方案合同');
  const { provenance, appearance, layout } = plan;
  requirePlan(isIdentifier(provenance?.style), '缺少设计规范标识');
  requirePlan(provenance.source === undefined || strictText(provenance.source), '设计来源无效');
  requirePlan(listValue(appearance?.theme, ['light', 'dark']), '明暗主题无效');
  validateScalarMap(appearance.colors, strictText, '颜色数据无效');
  requirePlan(['accent', 'bg', 'surface', 'fg'].every((key) => own(appearance.colors, key)), '缺少关键颜色');
  validateScalarMap(appearance.metrics, Number.isFinite, '尺寸数据无效');
  requirePlan(appearance.palette === undefined || isIdentifier(appearance.palette), '色板标识无效');
  validateScalarMap(appearance.controls, (item) => Number.isFinite(item) && item >= 0, '控件尺寸无效');
  requirePlan(Object.keys(appearance.controls).every((key) => own(DESIGN_PLAN_CONTROL_VARIABLES, key)), '未知控件尺寸');
  requirePlan(record(appearance.typography), '字体数据无效');
  const type = appearance.typography;
  requirePlan(['body', 'heading', 'mono'].every((key) => type[key] === undefined || strictText(type[key])), '字体数据无效');
  if (type.roles !== undefined) validateScalarMap(type.roles, (value) => Number.isFinite(value) && value > 0, '字号角色无效');
  requirePlan(type.contract === undefined || typeof type.contract === 'string' && isIdentifier(type.contract.replaceAll('/', '-')), '字号合同无效');
  if (type.sources !== undefined) requirePlan(record(type.sources) && Object.values(type.sources).every((source) => typeof source === 'string' && source.length <= 512 && !/[\x00-\x1f]/.test(source)), '字号来源无效');
  if (type.tracking !== undefined) validateScalarMap(type.tracking, Number.isFinite, '字距无效');
  requirePlan(listValue(appearance.icon, ['default', 'thin']) && listValue(appearance.motion, ['system', 'reduced']), '图标或动效选项无效');
  requirePlan(appearance.shadow === undefined || listValue(appearance.shadow, ['none', 'soft', 'raised']), '阴影选项无效');
  requirePlan(listValue(layout?.navigation?.mode, navigationModes), '导航方式不受支持');
  validateScalarMap(layout.navigation.widths, (item) => Number.isFinite(item) && item > 0, '导航尺寸无效');
  requirePlan(listValue(layout.detail?.mode, detailModes) && ['drawer', 'wideDrawer'].every((key) => widthRatio(layout.detail.widths?.[key])), '详情模式或抽屉比例无效');
  requirePlan(listValue(layout.presentation, ['native', 'aurora', 'editorial', 'bold']) && listValue(layout.surface, ['flat', 'boxed', 'inset']), '页面表面或视觉模式无效');
  if (layout.document !== undefined) {
    const document = layout.document;
    requirePlan(record(document) && typeof document.title === 'string' && document.title.length <= 160 &&
      !/[\x00-\x1f]/.test(document.title) && listValue(document.alignment, ['left', 'center']) &&
      typeof document.showSubtitle === 'boolean', '文档排版设置无效');
  }
  if (layout.overview !== undefined) {
    requirePlan(listValue(layout.overview?.composition, ['cards', 'strip', 'ledger', 'feature']) &&
      typeof layout.overview.cardLayout === 'boolean', '概览排版设置无效');
  }
  if (layout.componentSuite !== undefined) {
    requirePlan(isIdentifier(layout.componentSuite.id), '组件外观无效');
    validateScalarMap(layout.componentSuite.rules, (value) => Number.isFinite(value) || strictText(value), '组件外观规则无效');
  }
  if (layout.secondaryCards !== undefined) {
    requirePlan(typeof layout.secondaryCards?.enabled === 'boolean' &&
      listValue(layout.secondaryCards.resolvedStyle, ['soft', 'outline', 'accent', 'system']), '次级卡片外观无效');
  }
  if (layout.framework !== undefined) validateFramework(layout.framework, layout.navigation.mode);
  else requirePlan(!['header', 'bottom'].includes(layout.navigation.mode), '选择的导航方式缺少对应工作台布局');
  requirePlan(Array.isArray(plan.requiredCapabilities) &&
    new Set(plan.requiredCapabilities).size === plan.requiredCapabilities.length &&
    plan.requiredCapabilities.every(isIdentifier), '能力声明无效');
  const framework = layout.framework;
  const illustration = plan.illustration;
  requirePlan(illustration === undefined || record(illustration) && typeof illustration.asset === 'string' &&
    ((illustration.variant === undefined && illustration.placement === undefined) ||
      (illustration.placement === 'page-header' &&
        (illustration.variant === 'banner' || illustration.variant === 'illustration'))) &&
    ['id', 'name', 'sha256'].every((key) => illustration[key] === undefined ||
      typeof illustration[key] === 'string' && illustration[key].length <= 512) &&
    (illustration.filter === undefined || illustration.filter === '' ||
      strictText(illustration.filter) && illustration.filter.length <= 512) &&
    ['width', 'height'].every((key) => illustration[key] === undefined ||
      Number.isFinite(illustration[key]) && illustration[key] > 0), '插图资源配置无效');
  const required = new Set(plan.requiredCapabilities);
  if (layout.detail.mode === 'drawer' || layout.detail.mode === 'wide-drawer') required.add('responsive-record-detail');
  if (framework) required.add('framework-regions');
  return {
    contract: DESIGN_PLAN_CONTRACT,
    provenance: from(provenance, ['style', 'source']),
    appearance: {
      ...from(appearance, ['theme', 'icon', 'motion', 'shadow', 'palette']),
      colors: { ...appearance.colors },
      metrics: { ...appearance.metrics },
      controls: { ...appearance.controls },
      typography: {
        ...from(type, ['contract', 'body', 'heading', 'mono']),
        ...(type.roles ? { roles: from(type.roles, typographyRoles) } : {}),
        ...(type.tracking ? { tracking: from(type.tracking, ['body', 'heading']) } : {}),
        ...(record(type.sources) ? { sources: from(type.sources, [...typographyRoles, 'tracking.body', 'tracking.heading']) } : {}),
      },
    },
    layout: {
      ...from(layout, ['presentation', 'surface']),
      navigation: { mode: layout.navigation.mode, widths: from(layout.navigation.widths, Object.keys(navWidths)) },
      detail: { mode: layout.detail.mode, widths: from(layout.detail.widths, ['drawer', 'wideDrawer']) },
      ...(layout.document ? { document: from(layout.document, ['title', 'alignment', 'showSubtitle']) } : {}),
      ...(layout.overview ? { overview: from(layout.overview, ['composition', 'cardLayout']) } : {}),
      ...(layout.componentSuite ? { componentSuite: { id: layout.componentSuite.id, rules: { ...layout.componentSuite.rules } } } : {}),
      ...(layout.secondaryCards ? { secondaryCards: from(layout.secondaryCards, ['enabled', 'resolvedStyle']) } : {}),
      ...(framework ? { framework: {
        ...from(framework, ['id', 'contentSource']),
        regions: framework.regions.map((region) => ({
          ...from(region, ['id', 'combination', 'spacing', 'radius']),
          items: region.items.map((item) => from(item, ['kind', 'role'])),
        })),
      } } : {}),
    },
    ...(illustration ? { illustration: from(illustration, ['id', 'name', 'variant', 'placement', 'asset', 'sha256', 'filter', 'width', 'height']) } : {}),
    requiredCapabilities: [...required],
  };
}

export function legacyComponentId(role) {
  return componentIds.get(role);
}

export function semanticRegionItem(key) {
  if (views.includes(key)) return { kind: 'view', role: key };
  const role = componentRoles.get(key);
  requirePlan(role, '未知旧版组件：' + key);
  return { kind: 'control', role };
}
