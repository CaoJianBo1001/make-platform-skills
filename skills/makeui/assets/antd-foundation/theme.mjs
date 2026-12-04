export const MAKEUI_ANTD_FOUNDATION_CONTRACT = 'makeui-antd-foundation/v1';

const dimension = (value, fallback, allowZero = false) => {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+(?:\.\d+)?(?:px)?$/.test(value.trim())
      ? Number.parseFloat(value)
      : NaN;
  return Number.isFinite(parsed) && (allowZero ? parsed >= 0 : parsed > 0) ? parsed : fallback;
};

export const isDarkDesign = (design = {}) =>
  design.choices?.theme ? design.choices.theme === 'dark' : design.controls?.style?.['--mk-mode'] === 'dark';

const positiveRole = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Resolve semantic business sizes once; old display metrics never become record/phone titles. */
export function resolveTypography(design = {}) {
  const supplied = design.typography ?? {};
  const style = design.controls?.style ?? {};
  const metrics = design.metrics ?? {};
  const body = dimension(style['--mk-size'], dimension(metrics.bodySize, 14));
  const legacyBodySource = dimension(style['--mk-size'], NaN) > 0 ? 'legacy:controls.style.--mk-size' : positiveRole(metrics.bodySize) ? 'legacy:metrics.bodySize' : 'official-antd-v6:fontSize';
  const pageTitle = dimension(style['--mk-heading-size'], dimension(metrics.headingSize, 20));
  const legacyPageSource = dimension(style['--mk-heading-size'], NaN) > 0 ? 'legacy:controls.style.--mk-heading-size' : positiveRole(metrics.headingSize) ? 'legacy:metrics.headingSize' : 'official-antd-v6:fontSizeHeading4';
  const defaults = {
    pageTitle: [pageTitle, legacyPageSource], recordTitle: [16, 'official-antd-v6:fontSizeHeading5'],
    sectionTitle: [14, 'official-antd-v6:fontSize'], body: [body, legacyBodySource],
    fieldLabel: [14, 'official-antd-v6:Form.labelFontSize'], controlText: [14, 'official-antd-v6:Input.inputFontSize'],
    meta: [12, 'official-antd-v6:fontSizeSM'], phoneHeader: [16, 'make-mobile:page-header-default'],
    sheetTitle: [16, 'make-mobile:sheet-title-default'], sheetHeading: [16, 'make-mobile:sheet-heading-default'],
    sheetBody: [14, 'make-mobile:sheet-body-default'], sheetMeta: [13, 'make-mobile:sheet-meta-default'],
  };
  const roles = {}, sources = {}, fallbacks = [];
  for (const [role, [fallback, source]] of Object.entries(defaults)) {
    const given = supplied.roles?.[role];
    const valid = positiveRole(given);
    roles[role] = valid ? given : fallback;
    sources[role] = valid ? supplied.sources?.[role] ?? `handoff:typography.roles.${role}` : source;
    if (!valid) fallbacks.push(`${role}:${source}`);
  }
  const tracking = {};
  for (const role of ['body', 'heading']) {
    const given = supplied.tracking?.[role];
    const valid = typeof given === 'number' && Number.isFinite(given);
    const legacy = typeof metrics.tracking === 'number' && Number.isFinite(metrics.tracking);
    tracking[role] = valid ? given : legacy ? metrics.tracking : 0;
    sources[`tracking.${role}`] = valid ? `handoff:typography.tracking.${role}` : legacy ? 'legacy:metrics.tracking-unclassified' : 'official-normal:letter-spacing';
    if (!valid) fallbacks.push(`tracking.${role}:${sources[`tracking.${role}`]}`);
  }
  return { contract: supplied.contract ?? 'makeui-business-typography/v1', roles, tracking, sources, fallbacks };
}

export function resolveAntdRadii(design = {}) {
  const style = design.controls?.style ?? {};
  const borderRadius = dimension(style['--mk-radius'], dimension(design.metrics?.radius, 6, true), true);
  return { borderRadius, borderRadiusLG: dimension(style['--mk-popup-radius'], borderRadius, true) };
}

function resolveAntdTextSize(design, roles) {
  return { fontSize: roles.body, lineHeight: dimension(design.metrics?.lineHeight, 1.5) };
}

function makeAntdTokens(design, { roles }) {
  const dark = isDarkDesign(design);
  const colors = design.colors ?? {};
  const metrics = design.metrics ?? {};
  const style = design.controls?.style ?? {};
  const explicitShadow = design.choices?.tuning?.fine?.shadow;
  const shadowInk = style['--mk-ink'] ?? colors.fg ?? (dark ? '#f5f5f5' : '#1f2329');
  const selectedShadow = explicitShadow === 'none' ? 'none' : explicitShadow === 'raised' ? `0 8px 24px color-mix(in srgb, ${shadowInk} 14%, transparent)` : `0 1px 6px color-mix(in srgb, ${shadowInk} 8%, transparent)`;
  return {
    ...(explicitShadow ? { boxShadow: selectedShadow, boxShadowSecondary: selectedShadow } : {}),
    ...(design.choices?.motion === 'reduced' ? { motion: false, motionDurationFast: '0s', motionDurationMid: '0s', motionDurationSlow: '0s' } : {}),
    colorPrimary: style['--mk-accent'] ?? colors.accent ?? '#1677ff',
    ...(colors['accent-hover'] ? { colorPrimaryHover: colors['accent-hover'] } : {}),
    ...(colors['accent-active'] ? { colorPrimaryActive: colors['accent-active'] } : {}),
    ...(style['--mk-hover'] ? { controlItemBgHover: style['--mk-hover'], colorBgTextHover: style['--mk-hover'] } : {}),
    colorTextLightSolid: style['--mk-on-accent'] ?? colors['accent-on'] ?? '#ffffff',
    colorText: style['--mk-ink'] ?? colors.fg ?? (dark ? '#f5f5f5' : '#1f2329'),
    colorTextHeading: colors['fg-2'] ?? style['--mk-ink'] ?? colors.fg ?? (dark ? '#ffffff' : '#1f2329'),
    colorTextSecondary: colors.muted ?? (dark ? '#bfbfbf' : '#667085'),
    colorTextTertiary: colors.meta ?? colors.muted ?? (dark ? '#999999' : '#8c8c8c'),
    colorTextPlaceholder: colors.meta ?? (dark ? '#8c8c8c' : '#98a2b3'),
    colorBgBase: colors.bg ?? (dark ? '#141414' : '#ffffff'),
    colorBgLayout: colors.bg ?? (dark ? '#141414' : '#f7f8fa'),
    colorBgContainer: style['--mk-surface'] ?? colors.surface ?? (dark ? '#1f1f1f' : '#ffffff'),
    colorBgElevated: style['--mk-surface'] ?? colors.surface ?? (dark ? '#1f1f1f' : '#ffffff'),
    colorBorder: style['--mk-border'] ?? colors.border ?? (dark ? '#434343' : '#d9d9d9'),
    colorBorderSecondary: colors['border-soft'] ?? colors.border ?? (dark ? '#303030' : '#edf0f3'),
    colorSuccess: colors.success ?? '#52c41a',
    colorWarning: colors.warn ?? '#faad14',
    colorError: style['--mk-danger'] ?? colors.danger ?? '#ff4d4f',
    colorInfo: style['--mk-accent'] ?? colors.accent ?? '#1677ff',
    fontFamily: style['--mk-font'] ?? design.typography?.body ?? 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    ...resolveAntdTextSize(design, roles),
    controlHeight: dimension(style['--mk-height'], dimension(metrics.controlHeight, 36)),
    ...resolveAntdRadii(design),
  };
}

export function toAntdTokens(design = {}) {
  return makeAntdTokens(design, resolveTypography(design));
}

const fieldTextVariants = {
  Input: 'input',
  InputNumber: 'input',
  Select: 'option',
  DatePicker: 'input',
  TimePicker: 'input',
  Cascader: 'control',
  TreeSelect: 'control',
  AutoComplete: 'option',
};

export const ANTD_RADIUS_COMPONENTS = Object.freeze(['Button', ...Object.keys(fieldTextVariants)]);

function buttonRadius(design, fallback) {
  return dimension(design.controls?.style?.['--mk-action-radius'], dimension(design.layout?.componentSuite?.rules?.actionRadius, fallback, true), true);
}

function makeAntdComponentTokens(design, tokens, { roles }) {
  const style = design.controls?.style ?? {};
  const rules = design.layout?.componentSuite?.rules ?? {};
  const text = { fontSize: roles.controlText, fontSizeSM: roles.controlText, fontSizeLG: roles.controlText };
  const variants = {
    input: { ...text, inputFontSize: roles.controlText, inputFontSizeSM: roles.controlText, inputFontSizeLG: roles.controlText },
    option: { ...text, optionFontSize: roles.controlText },
    control: text,
  };
  const fieldBackground = rules.field === 'inset' ? design.colors?.['surface-warm'] ?? design.colors?.bg : style['--mk-surface'] ?? design.colors?.surface;
  const field = { controlHeight: dimension(style['--mk-height'], dimension(design.metrics?.controlHeight, dimension(rules.fieldHeight, tokens.controlHeight))), borderRadius: dimension(style['--mk-radius'], dimension(design.metrics?.radius, dimension(rules.fieldRadius, tokens.borderRadius, true), true), true), ...(fieldBackground ? { colorBgContainer: fieldBackground } : {}) };
  return {
    Form: { labelFontSize: roles.fieldLabel },
    Tag: { fontSize: roles.meta, fontSizeSM: roles.meta },
    Button: {
      ...text,
      controlHeight: dimension(style['--mk-action-height'], dimension(rules.actionHeight, tokens.controlHeight)),
      borderRadius: buttonRadius(design, tokens.borderRadius),
    },
    ...Object.fromEntries(Object.entries(fieldTextVariants).map(([name, variant]) => [name, { ...field, ...variants[variant] }])),
    Tabs: { ...(design.colors?.['surface-warm'] ? { cardBg: design.colors['surface-warm'] } : {}) },
  };
}

export function resolveAntdThemeTokens(design = {}) {
  const typography = resolveTypography(design);
  const tokens = makeAntdTokens(design, typography);
  return { tokens, typography, components: makeAntdComponentTokens(design, tokens, typography) };
}

export function toAntdComponentTokens(design = {}) {
  return resolveAntdThemeTokens(design).components;
}

const workbenches = new Map([
  ['sidebar', { mode: 'single', regions: ['main'] }],
  ['double-sidebar', { mode: 'double', regions: ['main'] }],
  ['top', { mode: 'top', regions: ['main'] }],
  ['main-aside', { mode: 'header', regions: ['main', 'aside'] }],
  ['canvas', { mode: 'bottom', regions: ['rail', 'main', 'aside'] }],
]);

const regionSpacings = new Map([
  ['compact', { gap: 6, gutter: 10, rowHeight: 36 }],
  ['standard', { gap: 16, gutter: 18, rowHeight: 48 }],
]);

/** Keep the selected region appearance available to views that open into a portal. */
export function withRegionDesign(design, radius, spacing) {
  const density = regionSpacings.get(spacing);
  const scoped = density ? { ...design, metrics: { ...design.metrics, rowHeight: density.rowHeight } } : design;
  if (!radius) return scoped;
  const value = radius === 'flat' ? '0px' : '12px';
  return {
    ...scoped,
    controls: {
      ...scoped.controls,
      style: { ...scoped.controls?.style, '--mk-radius': value, '--mk-action-radius': value, '--mk-popup-radius': value },
    },
  };
}

function detailRowVariables(rowHeight, { fontSize, lineHeight }) {
  // Include one bottom border and keep a small gutter when large text outgrows a compact row.
  const rowPadding = Math.max(4, (rowHeight - fontSize * lineHeight - 1) / 2);
  return {
    '--makeui-detail-row-height': `${rowHeight}px`,
    '--makeui-detail-row-padding': `${rowPadding}px`,
  };
}

export function toRegionSpacingVariables(design = {}, spacing) {
  const density = regionSpacings.get(spacing);
  if (!density) return undefined;
  return {
    '--makeui-region-gap': `${density.gap}px`,
    '--makeui-region-gutter': `${density.gutter}px`,
    ...detailRowVariables(density.rowHeight, resolveAntdTextSize(design, resolveTypography(design).roles)),
  };
}

function frameworkRegions(framework, spec) {
  const settings = framework.settings ?? {};
  const placements = settings.placements ?? {
    summary: spec.regions.includes('rail') ? 'rail' : 'main',
    records: 'main',
    detail: spec.regions.includes('aside') ? 'aside' : 'main',
  };
  return spec.regions.map((id) => {
    const options = settings.regions?.[id] ?? {};
    // Older handoffs omit order when the components precede the built-in content.
    const remaining = new Set([...(options.components ?? []), ...['summary', 'records', 'detail'].filter((key) => placements[key] === id)]);
    const items = (options.order ?? []).filter((key) => remaining.delete(key));
    items.splice(items.at(-1) === 'Pagination' ? items.length - 1 : items.length, 0, ...remaining);
    return { id, items, combination: options.combination, spacing: options.spacing, radius: options.radius };
  });
}

export function resolveAppPresentation(design = {}) {
  const structure = design.layout?.structure ?? {};
  const resolved = structure.resolvedNavigation ?? {};
  const explicit = design.choices?.navigation ?? structure.navigation?.id;
  const recipe = design.layout?.recipe;
  const recipeMode = recipe?.nav;
  const framework = design.layout?.framework;
  const workbench = workbenches.get(framework?.id);
  const rawMode = explicit && explicit !== 'system' ? explicit : resolved.mode ?? recipeMode ?? 'single';
  const mode = workbench?.mode ?? (['single', 'double', 'top', 'rail', 'workspace'].includes(rawMode) ? rawMode : 'single');
  const defaults = { singleSidebar: 208, primaryRail: 64, secondarySidebar: 184, rail: 68, workspaceSidebar: 240 };
  const fallbacks = [];
  const widths = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => {
    const given = resolved[key] ?? structure.widths?.[key];
    if (!(typeof given === 'number' && Number.isFinite(given) && given > 0)) fallbacks.push(`${key}:contract-default:${fallback}`);
    return [key, dimension(given, fallback)];
  }));
  if (!workbench && !recipeMode && !resolved.mode && (!explicit || explicit === 'system')) fallbacks.push('navigation:contract-default:single');
  const surface = ['flat', 'boxed', 'inset'].includes(recipe?.surface) ? recipe.surface : 'flat';
  const overview = {
    ...(['cards', 'strip', 'ledger', 'feature'].includes(recipe?.overview) && { composition: recipe.overview }),
    ...(typeof recipe?.cards === 'boolean' && { cardLayout: recipe.cards }),
  };
  const secondaryCards = design.layout?.secondaryCards ?? { enabled: design.choices?.secondaryCardsEnabled ?? false, style: design.choices?.secondaryCardStyle ?? 'system' };
  const secondaryStyle = secondaryCards.resolvedStyle ?? secondaryCards.style ?? 'system';
  const knownSecondaryStyle = ['soft', 'outline', 'accent', 'system'].includes(secondaryStyle);
  if (!knownSecondaryStyle && secondaryCards.enabled !== false) fallbacks.push(`secondaryCards.style:contract-default:system:${secondaryStyle}`);
  return {
    navigation: { mode, widths }, surface,
    ...(workbench && { regions: frameworkRegions(framework, workbench) }),
    ...(Object.keys(overview).length > 0 && { overview }),
    presentationId: design.layout?.presentation?.id ?? design.choices?.presentation ?? 'native',
    componentSuite: { ...design.layout?.componentSuite, rules: { ...design.layout?.componentSuite?.rules } },
    secondaryCards: { ...secondaryCards, resolvedStyle: knownSecondaryStyle ? secondaryStyle : 'system' },
    illustration: design.illustration ? { ...design.illustration } : null,
    applicability: { secondaryCards: secondaryCards.enabled === false ? 'disabled' : 'existing-host-slot-only', illustration: design.illustration ? 'host-slot-only' : 'none' },
    fallbacks,
  };
}

function makeDesignVariables(design, tokens, typography, presentation = resolveAppPresentation(design)) {
  const style = design.controls?.style ?? {};
  const padding = dimension(design.metrics?.padding, dimension(design.layout?.recipe?.padding, 24));
  const shadow = design.choices?.tuning?.fine?.shadow ?? (presentation.componentSuite.rules.panels === 'elevated' ? 'soft' : 'none');
  const shadowValue = shadow === 'none' ? 'none' : shadow === 'raised' ? '0 8px 24px color-mix(in srgb, var(--makeui-ink) 14%, transparent)' : '0 1px 6px color-mix(in srgb, var(--makeui-ink) 8%, transparent)';
  const tracking = typography.tracking.body;
  return {
    '--makeui-bg': tokens.colorBgLayout,
    '--makeui-surface': tokens.colorBgContainer,
    '--makeui-ink': tokens.colorText,
    '--makeui-muted': tokens.colorTextSecondary,
    '--makeui-border': tokens.colorBorderSecondary,
    '--makeui-primary': tokens.colorPrimary,
    '--makeui-accent': tokens.colorPrimary,
    '--makeui-on-accent': tokens.colorTextLightSolid,
    '--makeui-accent-hover': tokens.colorPrimaryHover ?? `color-mix(in srgb, ${tokens.colorPrimary} 88%, ${tokens.colorText})`,
    '--makeui-accent-active': tokens.colorPrimaryActive ?? `color-mix(in srgb, ${tokens.colorPrimary} 80%, ${tokens.colorText})`,
    '--makeui-danger': tokens.colorError,
    '--makeui-success': tokens.colorSuccess,
    '--makeui-warning': tokens.colorWarning,
    '--makeui-hover': style['--mk-hover'] ?? `color-mix(in srgb, ${tokens.colorPrimary} 12%, ${tokens.colorBgContainer})`,
    '--makeui-control-height': `${tokens.controlHeight}px`,
    '--makeui-mode': isDarkDesign(design) ? 'dark' : 'light',
    '--makeui-meta': tokens.colorTextTertiary,
    '--makeui-border-strong': tokens.colorBorder,
    '--makeui-sidebar-bg': design.colors?.['sidebar-bg'] ?? tokens.colorBgContainer,
    '--makeui-sidebar-fg': design.colors?.['sidebar-fg'] ?? tokens.colorText,
    '--makeui-sidebar-active': design.colors?.['sidebar-active'] ?? design.colors?.['surface-warm'] ?? tokens.colorBgLayout,
    '--makeui-surface-warm': design.colors?.['surface-warm'] ?? tokens.colorBgLayout,
    '--makeui-font': tokens.fontFamily,
    '--makeui-font-size': `${tokens.fontSize}px`,
    '--makeui-line-height': String(tokens.lineHeight),
    '--makeui-tracking': `${tracking}em`,
    '--makeui-heading-tracking': `${typography.tracking.heading}em`,
    ...Object.fromEntries(Object.entries(typography.roles).map(([role, value]) => [`--makeui-role-${role.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}-size`, `${value}px`])),
    '--makeui-mono-font': style['--mk-mono-font'] ?? design.typography?.mono ?? 'ui-monospace, SFMono-Regular, Menlo, monospace',
    '--makeui-shadow': shadowValue,
    '--makeui-gap': `${Math.round(padding * 2 / 3)}px`,
    '--makeui-column-gap': `${Math.round(padding * 5 / 6)}px`,
    '--makeui-detail-column-gap': `${Math.round(padding * 7 / 6)}px`,
    '--makeui-header-padding-block': `${Math.round(padding * 7 / 12)}px`,
    '--makeui-header-padding-inline': `${Math.round(padding * 5 / 6)}px`,
    '--makeui-icon-stroke': design.choices?.icon === 'thin' ? '1.25' : '1.75',
    '--makeui-motion-duration': design.choices?.motion === 'reduced' ? '0ms' : '160ms',
    ...Object.fromEntries(Object.entries(presentation.navigation.widths).map(([key, value]) => [`--makeui-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`, `${value}px`])),
    ...detailRowVariables(dimension(design.metrics?.rowHeight, 44), tokens),
    '--makeui-heading-font': style['--mk-heading-font'] ?? design.typography?.heading ?? tokens.fontFamily,
    '--makeui-heading-size': `${dimension(style['--mk-heading-size'], dimension(design.metrics?.headingSize, 20))}px`,
    '--makeui-radius': `${tokens.borderRadius}px`,
    '--makeui-content-padding': `${padding}px`,
  };
}

export function toMakeDesignVariables(design = {}) {
  const typography = resolveTypography(design);
  return makeDesignVariables(design, makeAntdTokens(design, typography), typography);
}

export function resolveMakeAppShellAppearance(design = {}) {
  const typography = resolveTypography(design);
  const presentation = resolveAppPresentation(design);
  const variables = makeDesignVariables(design, makeAntdTokens(design, typography), typography, presentation);
  return { presentation, variables };
}

export function resolveAntdProviderAppearance(design = {}) {
  const { tokens, typography, components } = resolveAntdThemeTokens(design);
  return { tokens, components, variables: makeDesignVariables(design, tokens, typography) };
}

/** Share MakeDesign projections for callers that consume several of them together. */
export function resolveMakeDesignTheme(design = {}) {
  const typography = resolveTypography(design);
  const tokens = makeAntdTokens(design, typography);
  const variables = makeDesignVariables(design, tokens, typography);
  const primary = tokens.colorPrimary;
  const interactionColors = {
    primarySoft: variables['--makeui-hover'],
    link: primary,
    focusRing: `color-mix(in srgb, ${primary} 24%, transparent)`,
    mask: `color-mix(in srgb, ${tokens.colorText} 40%, transparent)`,
  };
  const shadow = variables['--makeui-shadow'].replaceAll('var(--makeui-ink)', tokens.colorText);
  return { typography, tokens, variables, interactionColors, shadow };
}

/** Structural match for the public mobile theme API; no mobile runtime dependency. */
export function toMakeMobileTheme(design = {}) {
  const { tokens, variables, interactionColors, shadow } = resolveMakeDesignTheme(design);
  const rules = design.layout?.componentSuite?.rules ?? {};
  const primary = tokens.colorPrimary;
  const { primarySoft, link, focusRing, mask } = interactionColors;
  const outlined = rules.action === 'outline';
  const soft = rules.action === 'soft';
  return {
    primary,
    onPrimary: tokens.colorTextLightSolid,
    primarySoft,
    actionBackground: outlined ? 'transparent' : soft ? primarySoft : primary,
    actionText: outlined || soft ? primary : tokens.colorTextLightSolid,
    actionBorder: soft ? 'transparent' : primary,
    actionRadius: `${buttonRadius(design, tokens.borderRadius)}px`,
    danger: tokens.colorError,
    success: tokens.colorSuccess,
    warning: tokens.colorWarning,
    surface: tokens.colorBgContainer,
    controlSurface: rules.field === 'inset' ? design.colors?.['surface-warm'] ?? tokens.colorBgLayout : tokens.colorBgContainer,
    page: tokens.colorBgLayout,
    text: tokens.colorText,
    muted: tokens.colorTextSecondary,
    placeholder: tokens.colorTextPlaceholder,
    line: tokens.colorBorderSecondary,
    controlBorder: tokens.colorBorder,
    link,
    focusRing,
    mask,
    fontFamily: tokens.fontFamily,
    headingFontFamily: variables['--makeui-heading-font'],
    monoFontFamily: variables['--makeui-mono-font'],
    contentSize: variables['--makeui-font-size'],
    pageHeaderSize: variables['--makeui-role-phone-header-size'],
    fieldLabelSize: variables['--makeui-role-field-label-size'],
    controlTextSize: variables['--makeui-role-control-text-size'],
    sheetTitleSize: variables['--makeui-role-sheet-title-size'],
    sheetBodySize: variables['--makeui-role-sheet-body-size'],
    sheetMetaSize: variables['--makeui-role-sheet-meta-size'],
    sheetHeadingSize: variables['--makeui-role-sheet-heading-size'],
    lineHeight: variables['--makeui-line-height'],
    letterSpacing: variables['--makeui-tracking'],
    controlRadius: variables['--makeui-radius'],
    shadow,
    iconStroke: variables['--makeui-icon-stroke'],
    motionDuration: variables['--makeui-motion-duration'],
  };
}

export function resolveRecordSurface(design = {}, mode) {
  if (mode === 'detail') {
    const choice = design.choices?.detailOpening;
    if (choice === 'page') return { kind: 'page' };
    if (choice === 'drawer' || choice === 'wide-drawer') {
      const widths = design.layout?.structure?.detailWidths;
      const saved = choice === 'drawer' ? widths?.drawer : widths?.wideDrawer;
      const ratio = typeof saved === 'string' && /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(saved) ? parseFloat(saved) : NaN;
      if (ratio > 0 && ratio <= 100) return { kind: 'drawer', size: saved };
      // Older snapshots still select the same opening mode. Their pixel values are no longer applied.
      return { kind: 'drawer', size: choice === 'drawer' ? '50%' : '88%' };
    }
  }
  return { kind: 'drawer', size: '60%' };
}

export const isWideField = (fieldType) =>
  ['Make.Field.TextArea', 'Make.Field.URL', 'Make.Field.File', 'Make.Field.Lookup'].includes(fieldType);
