// Compatibility for the deployed v1 browser handoff. v2 uses the frozen contract directly.
import { isDeepStrictEqual } from 'node:util';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { DESIGN_PLAN_CONTRACT, DESIGN_PLAN_CONTROL_VARIABLES, frameworkLayouts, semanticRegionItem } from './contract.mjs';

const compactStyles = {
  a: 'antd', c: 'cloudflare-kumo', g: 'github', i: 'intercom', l: 'linear-app', n: 'notion',
  p: 'posthog', s: 'slack', u: 'supabase', v: 'vercel', e: 'sentry', h: 'shadcn',
};
const compactTheme = { l: 'light', d: 'dark' };
const compactNavigation = { s: 'single', d: 'double' };
const compactDetail = { p: 'page', d: 'drawer', w: 'wide-drawer' };
const compactIllustration = { g: 'glass', c: 'campus', o: 'orbit', w: 'wave', p: 'prism', b: 'bloom', r: 'radial' };
const indexedChoices = (choices) => Object.fromEntries(
  choices.split(' ').map((choice, index) => [index.toString(36), choice]),
);
const compactPalette = indexedChoices(
  'forest enterprise collaboration amber teal rose classic emerald terracotta plum olive soft sage berry coffee lavender sand content minimal',
);
const compactRecipe = indexedChoices(
  'workplace compact sections resources operations cloud repository issues projects workspace document collection outline activity overview inbox queue data-grid schema query monitor triage channels focus analytics reports explore dashboard minimal',
);
const compactSize = { s: 'small', m: 'medium', l: 'large' };
// Only save options with corresponding visible values in the v1 handoff.
const visualOptions = {
  layout: ['l', { a: 'application', s: 'sidebar-detail', m: 'master-detail', t: 'top-navigation', d: 'dual-navigation', w: 'workbench', v: 'split-view' }],
  reference: ['b', { h: 'bpm-home', l: 'bpm-list', f: 'bpm-form', d: 'bpm-detail' }],
  icon: ['i', { t: 'thin' }],
  motion: ['m', { r: 'reduced' }],
  recipe: ['r', compactRecipe],
  presentation: ['v', { a: 'aurora', e: 'editorial', b: 'bold' }],
  components: ['u', { s: 'soft', l: 'line', b: 'solid' }],
  secondaryCards: ['sc'],
  cardStyle: ['cs', { s: 'soft', o: 'outline', a: 'accent' }],
  font: ['f', compactSize],
  spacing: ['sp', { c: 'compact', r: 'relaxed' }],
  controls: ['h', compactSize],
  radius: ['rd', compactSize],
};
// The published v1 writer omits these effective values from its copied links.
const visualDefaults = {
  layout: 'application', reference: 'energy', icon: 'default', motion: 'system',
  presentation: 'native', components: 'system', secondaryCards: '1', cardStyle: 'auto',
  font: 'default', spacing: 'default', controls: 'default', radius: 'default',
};
const defaultRecipes = {
  antd: 'workplace', 'cloudflare-kumo': 'resources', github: 'repository',
  'linear-app': 'issues', notion: 'document', posthog: 'analytics', slack: 'workspace',
  supabase: 'data-grid', vercel: 'projects', sentry: 'monitor', shadcn: 'dashboard', intercom: 'inbox',
};
const darkStyles = new Set(['linear-app', 'supabase', 'sentry']);
const defaultDocument = { title: '能源运营周报', alignment: 'left', showSubtitle: true };

const compactKeys = new Set(
  's l t k p g q i m b r v a u n d sc cs dt da dsb dv f sp h rd x cl e c j cq ok case fw fr fc sv'.split(' '),
);
const longKeys = new Set(
  ('mdv source art export ds layout theme step phase picked sample icon motion reference recipe presentation ' +
    'illustration components navigation detail secondaryCards cardStyle docTitle docAlign docSubtitle device ' +
    'font spacing controls radius fine palette explore compare inspect compareSample confirmed caseStudy ' +
    'framework frameSettings frameContent saved').split(' '),
);
const maxLegacyLength = 32768;
const legacyStructureRevision = 'page-structure-2026-10-20-v1';
const responsiveWidths = { drawer: '50%', wideDrawer: '88%' };

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function requireLegacy(condition, message) {
  if (!condition) throw new Error('MakeDesign 旧版交接：' + message);
}

function validateQuery(query, known) {
  for (const key of query.keys()) {
    requireLegacy(query.getAll(key).length === 1, '方案链接含有重复配置项');
    requireLegacy(known.has(key) || key.startsWith('utm_'), '方案链接包含不支持的配置项');
  }
}

function decodeOptions(encoded, inflate, limit) {
  if (encoded.length >= limit || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('无效压缩配置');
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.toString('base64url') !== encoded) throw new Error('无效压缩编码');
  const { buffer, engine } = inflate(bytes, { info: true, maxOutputLength: limit - 1 });
  if (!buffer.length || engine.bytesWritten !== bytes.length) throw new Error('无效压缩数据');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
}

function unpackOptions(query) {
  if (!query.has('z')) return query;
  validateQuery(query, new Set(['s', 'z']));
  try {
    const options = new URLSearchParams(decodeOptions(query.get('z'), inflateSync, maxLegacyLength));
    if (!options.size || options.has('s') || options.has('z')) throw new Error('无效配置项');
    options.set('s', query.get('s'));
    return options;
  } catch {
    throw new Error('MakeDesign 旧版方案链接的压缩配置损坏，请重新复制');
  }
}

function jsonOption(value, fine = false) {
  if (value === null) return undefined;
  try {
    const json = fine && value.startsWith('~') ? decodeOptions(value.slice(1), inflateRawSync, 12000) : value;
    const result = JSON.parse(json);
    if (!isRecord(result)) throw new Error('预期为对象');
    return result;
  } catch {
    throw new Error('MakeDesign 旧版方案链接包含损坏的微调或框架配置，请重新复制');
  }
}

function compactValue(query, key, values) {
  const value = query.get(key);
  if (value === null) return undefined;
  if (value.startsWith('_')) return value.slice(1);
  requireLegacy(Object.hasOwn(values, value), '方案链接包含无法识别的选项');
  return values[value];
}

function readVisualSelections(query, compact) {
  return Object.fromEntries(Object.entries(visualOptions).map(([name, [key, codes]]) => [
    name, compact ? (codes ? compactValue(query, key, codes) : query.get(key)) : query.get(name),
  ]));
}

function restoreV1Defaults(selection) {
  const { style, framework } = selection;
  requireLegacy(Object.hasOwn(defaultRecipes, style), '当前设计库中没有此方案使用的设计系统');
  const visual = Object.fromEntries(Object.entries(selection.visual).map(([key, value]) => [
    key, value ?? (key === 'recipe' ? defaultRecipes[style] : visualDefaults[key]),
  ]));
  const documentContext = visual.layout === 'workbench' && visual.reference === 'energy';
  const hasDocumentOverrides = [selection.title, selection.alignment, selection.subtitle].some(value => value != null);
  requireLegacy(documentContext || !hasDocumentOverrides, '文档配置不属于所选工作台');
  requireLegacy(selection.subtitle == null || ['0', '1'].includes(selection.subtitle), '方案链接包含无法识别的文档选项');
  const document = documentContext ? {
    title: selection.title ?? defaultDocument.title,
    alignment: selection.alignment ?? defaultDocument.alignment,
    showSubtitle: selection.subtitle !== '0',
  } : undefined;
  let frameSettings = selection.frameSettings;
  if (framework != null) {
    requireLegacy(Object.hasOwn(frameworkLayouts, framework), '工作台框架不受支持');
    const { regions } = frameworkLayouts[framework];
    frameSettings ??= {
      placements: {
        summary: regions.includes('rail') ? 'rail' : 'main',
        records: 'main',
        detail: regions.includes('aside') ? 'aside' : 'main',
      },
      regions: {},
    };
  }
  return {
    ...selection,
    theme: selection.theme ?? (darkStyles.has(style) ? 'dark' : 'light'),
    navigation: selection.navigation ?? 'system',
    detail: selection.detail ?? 'system',
    illustration: selection.illustration ?? 'default',
    frameContent: selection.frameContent ?? 'target-page',
    frameSettings,
    document: isDeepStrictEqual(document, defaultDocument) ? undefined : document,
    visual,
  };
}

export function readLegacySelection(url) {
  requireLegacy(url.search.length < maxLegacyLength && (!url.hash || url.hash === '#makeui'),
    '请使用官网当前已保存的方案链接');
  const search = url.searchParams;
  if (search.has('s')) {
    const options = unpackOptions(search);
    validateQuery(options, compactKeys);
    requireLegacy(!options.has('p') || options.get('p') === 't', '这是风格库或无效方案链接');
    requireLegacy(!options.has('k') || options.get('k') === '2', '这是风格库或无效方案链接');
    return restoreV1Defaults({
      style: compactValue(options, 's', compactStyles),
      theme: compactValue(options, 't', compactTheme),
      navigation: compactValue(options, 'n', compactNavigation),
      detail: compactValue(options, 'd', compactDetail),
      framework: options.get('fw'),
      frameSettings: jsonOption(options.get('fr')),
      frameContent: compactValue(options, 'fc', { e: 'existing' }),
      fine: jsonOption(options.get('x'), true),
      palette: compactValue(options, 'cl', compactPalette),
      illustration: compactValue(options, 'a', compactIllustration),
      title: options.get('dt'),
      alignment: compactValue(options, 'da', { c: 'center' }),
      subtitle: options.get('dsb'),
      visual: readVisualSelections(options, true),
    });
  }
  validateQuery(search, longKeys);
  requireLegacy(search.get('mdv') === '1' && search.get('ds') &&
    (!search.has('phase') || search.get('phase') === 'tuning') &&
    (!search.has('step') || search.get('step') === '2'), '请使用官网当前已保存的方案链接');
  return restoreV1Defaults({
    style: search.get('ds'), theme: search.get('theme'), navigation: search.get('navigation'),
    detail: search.get('detail'), framework: search.get('framework'),
    frameSettings: jsonOption(search.get('frameSettings')),
    frameContent: search.get('frameContent'),
    fine: jsonOption(search.get('fine'), true),
    palette: search.get('palette'), illustration: search.get('illustration'),
    title: search.get('docTitle'), alignment: search.get('docAlign'), subtitle: search.get('docSubtitle'),
    visual: readVisualSelections(search, false),
  });
}

function requireOwnerAsset(asset, contract, file, base) {
  requireLegacy(asset?.contract === contract && asset.asset === new URL('makeui/' + file, base).href,
    '交接的资源和方案链接必须来自同一 MakeDesign 部署');
}

function regionItems(settings, region) {
  const options = settings.regions[region] ?? {};
  const builtIn = ['summary', 'records', 'detail'].filter((role) => settings.placements[role] === region);
  const components = options.components ?? [];
  const order = options.order ?? [];
  requireLegacy(Array.isArray(components) && Array.isArray(order), '工作台区域顺序无效');
  const available = [...components, ...builtIn];
  const remaining = new Set(available);
  requireLegacy(remaining.size === available.length, '工作台区域项目重复');
  const selected = order.filter((item) => remaining.delete(item));
  requireLegacy(selected.length === order.length, '工作台区域顺序含未选择的项目');
  // Same placement rule as the v1 designer, including appending before a footer.
  selected.splice(selected.at(-1) === 'Pagination' ? selected.length - 1 : selected.length, 0, ...remaining);
  const { combination, spacing, radius } = options;
  return { id: region, items: selected.map(semanticRegionItem), combination, spacing, radius };
}

function projectFramework(framework) {
  requireLegacy(Object.hasOwn(frameworkLayouts, framework?.id), '工作台框架不受支持');
  const spec = frameworkLayouts[framework.id];
  requireLegacy(isRecord(framework.settings?.placements) && isRecord(framework.settings?.regions),
    '工作台区域配置不完整');
  return {
    id: framework.id, contentSource: framework.contentSource,
    regions: spec.regions.map((region) => regionItems(framework.settings, region)),
  };
}

function projectControlSizes(style) {
  requireLegacy(isRecord(style), '控件尺寸缺失');
  const sizes = {};
  for (const [key, variable] of Object.entries(DESIGN_PLAN_CONTROL_VARIABLES)) {
    const value = style[variable];
    if (value === undefined) continue;
    requireLegacy(typeof value === 'string' && /^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(value),
      '控件尺寸不是有效的 px 值：' + key);
    sizes[key] = Number(value.slice(0, -2));
  }
  return sizes;
}

function projectDetailWidths(structure) {
  if (structure.detailWidths !== undefined) return structure.detailWidths;
  const { widths } = structure;
  requireLegacy(structure.revision === legacyStructureRevision &&
    widths?.drawer === 560 && widths?.wideDrawer === 960, '旧方案缺少可识别的详情尺寸合同');
  return responsiveWidths;
}

function projectNavigation(structure, choices, recipeNavigation) {
  if (structure.resolvedNavigation !== undefined) {
    requireLegacy(isRecord(structure.resolvedNavigation), '已解析的导航配置无效');
    return structure.resolvedNavigation;
  }
  const widths = structure.widths;
  requireLegacy(structure.revision === legacyStructureRevision &&
    structure.navigation?.id === choices.navigation && structure.detail?.id === choices.detailOpening &&
    isRecord(widths), '旧方案缺少可识别的导航合同');
  const { primaryRail, secondarySidebar, singleSidebar } = widths;
  requireLegacy([primaryRail, secondarySidebar, singleSidebar].every(value => Number.isFinite(value) && value > 0),
    '旧方案缺少有效的导航尺寸');
  // The pre-foundation preview used the explicit structure, then the design recipe.
  return {
    mode: choices.navigation === 'system' ? recipeNavigation : choices.navigation,
    primaryRail, secondarySidebar, singleSidebar,
  };
}

function projectIllustration(illustration, base, historicalStructure) {
  if (illustration == null) return undefined;
  requireLegacy(isRecord(illustration), '插图配置无效');
  if (illustration.asset !== undefined) return illustration;
  requireLegacy(historicalStructure && typeof illustration.path === 'string' &&
    /^assets\/[a-z0-9][a-z0-9._-]*$/i.test(illustration.path) &&
    typeof illustration.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(illustration.sha256),
    '旧插图缺少可核验的本部署资源路径或摘要');
  return { ...illustration, asset: new URL(illustration.path, base).href };
}

export function projectLegacyHandoff(handoff, url, selection) {
  requireLegacy(isRecord(handoff) && handoff.mdv === 1 && !Object.hasOwn(handoff, 'designPlan'),
    '需要从同一方案链接读取 #makeui-handoff 的 JSON');
  const { source, choices, colors, controls, metrics, typography, layout, foundation } = handoff;
  requireLegacy(isRecord(choices) && isRecord(layout?.structure) && isRecord(layout.recipe),
    '交接缺少已解析的方案数据');
  const base = new URL(/^\/design(?:\/|$)/.test(url.pathname) ? '/design/' : '/', url);
  requireOwnerAsset(controls, 'makeui-controls/v1', 'controls-v1.json', base);
  if (foundation !== undefined) {
    requireOwnerAsset(foundation, 'makeui-antd-foundation/v1', 'antd-foundation-v1.json', base);
    requireLegacy(foundation.library === 'antd', '交接的 AntD 基座标识无效');
  }
  const framework = layout.framework === undefined ? undefined : projectFramework(layout.framework);
  const document = choices.documentData;
  const { recipe, structure } = layout;
  const { visual } = selection;
  const recipeNavigation = recipe.nav === 'side' ? 'single' : recipe.nav;
  const { mode, ...widths } = projectNavigation(structure, choices, recipeNavigation);
  const navigation = framework ? frameworkLayouts[framework.id].mode : mode;
  const expectedNavigation = selection.navigation === 'system' ? recipeNavigation : selection.navigation;
  const booleanOption = (enabled) => typeof enabled === 'boolean' ? String(Number(enabled)) : undefined;
  const expectedChoices = [
    [selection.style, choices.ds],
    [selection.theme, choices.theme],
    [selection.navigation, choices.navigation],
    [expectedNavigation, mode],
    [selection.detail, choices.detailOpening],
    [selection.palette ?? undefined, choices.tuning?.palette],
    [selection.illustration, choices.illustration],
    [visual.layout, choices.layout],
    [visual.reference, choices.reference],
    [visual.icon, choices.icon],
    [visual.motion, choices.motion],
    [visual.recipe, choices.recipe],
    [visual.recipe, recipe.id],
    [visual.presentation, choices.presentation],
    [visual.presentation, layout.presentation?.id],
    [visual.components, choices.componentLanguage],
    [visual.components, layout.componentSuite?.id],
    [visual.secondaryCards, booleanOption(choices.secondaryCardsEnabled)],
    [visual.secondaryCards, booleanOption(layout.secondaryCards?.enabled)],
    [visual.cardStyle, choices.secondaryCardStyle],
    [visual.cardStyle, layout.secondaryCards?.style],
    ...['font', 'spacing', 'controls', 'radius'].map((field) => [visual[field], choices.tuning?.[field]]),
  ];
  const matchingFrame = (selection.framework ?? undefined) === framework?.id &&
    (!framework || selection.frameContent === framework.contentSource) &&
    isDeepStrictEqual(selection.frameSettings, layout.framework?.settings);
  requireLegacy(matchingFrame &&
    isDeepStrictEqual(selection.fine, choices.tuning?.fine) &&
    isDeepStrictEqual(selection.document, document) &&
    expectedChoices.every(([linked, resolved]) => linked === resolved),
    '交接与方案链接选择不一致');
  const historicalStructure = structure.resolvedNavigation === undefined;
  const { style } = controls;
  const controlSizes = projectControlSizes(style);
  const historicalTypography = historicalStructure && typography === undefined &&
    [style['--mk-font'], style['--mk-heading-font']].every(value => typeof value === 'string' && value.trim()) &&
    [metrics?.bodySize, metrics?.headingSize].every(value => Number.isFinite(value) && value > 0) &&
    style['--mk-size'] === `${metrics.bodySize}px` && style['--mk-heading-size'] === `${metrics.headingSize}px`;
  requireLegacy(isRecord(colors) && (isRecord(typography) || historicalTypography), '交接缺少已解析的颜色或字号');
  const illustration = projectIllustration(handoff.illustration, base, historicalStructure);
  // Preserve the raw title comparison above. Only normalize the browser's line whitespace on conversion.
  const normalizedDocument = typeof document?.title === 'string'
    ? { ...document, title: document.title.replace(/\r\n|[\t\n\r]/g, ' ') }
    : document;
  return {
    contract: DESIGN_PLAN_CONTRACT,
    provenance: { style: choices.ds, ...(source && { source }) },
    appearance: {
      theme: choices.theme, icon: choices.icon, motion: choices.motion,
      ...(choices.tuning?.fine?.shadow && { shadow: choices.tuning.fine.shadow }),
      ...(choices.tuning?.palette && { palette: choices.tuning.palette }),
      colors: { ...colors, ...(style['--mk-hover'] && { 'accent-soft': style['--mk-hover'] }) },
      metrics,
      typography: {
        ...typography,
        body: style['--mk-font'] ?? typography?.body,
        heading: style['--mk-heading-font'] ?? typography?.heading,
        mono: style['--mk-mono-font'] ?? typography?.mono,
      },
      controls: controlSizes,
    },
    layout: {
      navigation: { mode: navigation, widths },
      detail: { mode: choices.detailOpening, widths: projectDetailWidths(structure) },
      presentation: layout.presentation?.id,
      surface: recipe.surface,
      ...(normalizedDocument !== undefined && { document: normalizedDocument }),
      ...(recipe.overview !== undefined && { overview: { composition: recipe.overview, cardLayout: recipe.cards === true } }),
      ...(layout.componentSuite !== undefined && { componentSuite: layout.componentSuite }),
      ...(layout.secondaryCards !== undefined && { secondaryCards: layout.secondaryCards }),
      ...(framework && { framework }),
    },
    ...(illustration && { illustration }),
    requiredCapabilities: [],
  };
}
