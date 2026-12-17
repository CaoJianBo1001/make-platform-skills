import { DESIGN_PLAN_CONTROL_VARIABLES, legacyComponentId, validateDesignPlan } from './contract.mjs';
const regionOptions = ({ combination, spacing, radius }) => ({ combination, spacing, radius });

function foundationIllustration(plan, snapshot, localUrl) {
  const illustration = plan.illustration;
  if (!illustration) return null;
  if (snapshot) {
    const pinned = snapshot.localAssets?.illustration;
    if (!pinned || typeof pinned.path !== 'string' || !/^[a-f0-9]{64}$/.test(pinned.sha256) ||
      !/^design-assets\/[a-f0-9]{64}\.(?:png|webp|jpe?g|gif|avif)$/.test(pinned.path) ||
      !pinned.path.startsWith('design-assets/' + pinned.sha256 + '.') ||
      illustration.sha256 !== undefined && illustration.sha256.toLowerCase() !== pinned.sha256) {
      throw new Error('MakeDesign 插图尚未固定到项目，请完成方案导入');
    }
    if (localUrl !== undefined && (typeof localUrl !== 'string' || !localUrl ||
      /^(?:[a-z][\w+.-]*:|\/\/)|[\\\s]/i.test(localUrl))) {
      throw new Error('MakeDesign 插图必须使用项目本地静态资源地址');
    }
    return { ...illustration, asset: localUrl ?? pinned.path };
  }
  return localUrl ? { ...illustration, asset: localUrl } : illustration;
}

export function toFoundationDesign(input, illustrationUrl) {
  const snapshot = input && typeof input === 'object' && Object.hasOwn(input, 'designPlan') ? input : undefined;
  const plan = validateDesignPlan(snapshot ? snapshot.designPlan : input);
  const { appearance, layout } = plan;
  const { colors, typography, metrics } = appearance;
  const { framework } = layout;
  const placements = {};
  const regions = {};
  for (const region of framework?.regions ?? []) {
    const components = [];
    const order = region.items.map(({ kind, role }) => {
      if (kind === 'view') {
        placements[role] = region.id;
        return role;
      }
      const id = legacyComponentId(role);
      components.push(id);
      return id;
    });
    regions[region.id] = { ...regionOptions(region), components, order };
  }
  const style = Object.fromEntries(Object.entries(appearance.controls).map(([key, value]) =>
    [DESIGN_PLAN_CONTROL_VARIABLES[key], `${value}px`]));
  for (const [value, key] of [[colors['accent-soft'], '--mk-hover'], [typography.body, '--mk-font'],
    [typography.heading, '--mk-heading-font'], [typography.mono, '--mk-mono-font']]) {
    if (value) style[key] = value;
  }
  return {
    choices: {
      ds: plan.provenance.style, theme: appearance.theme, icon: appearance.icon,
      motion: appearance.motion, detailOpening: layout.detail.mode,
      ...(layout.document ? { documentData: layout.document } : {}),
      ...(appearance.shadow ? { tuning: { fine: { shadow: appearance.shadow } } } : {}),
    },
    colors, metrics, typography, controls: { style },
    layout: {
      structure: { resolvedNavigation: { mode: layout.navigation.mode, ...layout.navigation.widths }, detailWidths: layout.detail.widths },
      recipe: {
        surface: layout.surface,
        ...(layout.overview && { overview: layout.overview.composition, cards: layout.overview.cardLayout }),
      },
      presentation: { id: layout.presentation },
      ...(layout.secondaryCards ? { secondaryCards: layout.secondaryCards } : {}),
      ...(layout.componentSuite ? { componentSuite: layout.componentSuite } : {}),
      ...(framework ? { framework: { id: framework.id, contentSource: framework.contentSource, settings: { placements, regions } } } : {}),
    },
    illustration: foundationIllustration(plan, snapshot, illustrationUrl),
  };
}
