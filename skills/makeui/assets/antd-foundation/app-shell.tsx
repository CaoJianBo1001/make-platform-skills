import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { ConfigProvider, type ThemeConfig } from 'antd';
import { createMakeRegionRadiusTheme } from './theme-config';
import { createPortal } from 'react-dom';
import type { MakeAppShellProps, MakeDesignPresentation, MakeFrameworkRegion } from './types';
import { MakeDesignContext, useMakeDesign } from './design-context';
import { isDarkDesign, resolveAppPresentation, resolveMakeAppShellAppearance, toRegionSpacingVariables, withRegionDesign } from './theme.mjs';

/** Attach before portal children run layout effects; ref detachment also handles real unmounts. */
function useBrandPortalSlot(top: boolean) {
  const [target] = useState(() => {
    if (typeof document === 'undefined') return null;
    const element = document.createElement('div');
    element.className = 'makeui-antd-shell-brand-content';
    return element;
  });
  const sideElement = useRef<HTMLDivElement | null>(null);
  const topElement = useRef<HTMLDivElement | null>(null);
  const sideSlot = useCallback((slot: HTMLDivElement | null) => {
    const previous = sideElement.current;
    sideElement.current = slot;
    if (slot && !top && target) slot.appendChild(target);
    else if (!slot && previous && target?.parentNode === previous) target.remove();
  }, [top, target]);
  const topSlot = useCallback((slot: HTMLDivElement | null) => {
    const previous = topElement.current;
    topElement.current = slot;
    if (slot && top && target) slot.appendChild(target);
    else if (!slot && previous && target?.parentNode === previous) target.remove();
  }, [top, target]);
  return { target, sideSlot, topSlot };
}

/** Presentation only: stable content ancestry preserves host Controllers and forms on plan changes. */
export function MakeAppShell({ brand, title, headerEnd, navigation, primaryNavigation, children, className, design, illustrationSlot, bannerHeading, secondaryCardsSlot }: MakeAppShellProps) {
  const inherited = useMakeDesign();
  const activeDesign = design ?? inherited;
  const { presentation, variables } = resolveMakeAppShellAppearance(activeDesign);
  const { illustration } = presentation;
  const hasArt = illustrationSlot != null && typeof illustrationSlot !== 'boolean';
  const headerArt = hasArt && illustration?.placement === 'page-header';
  const mode = presentation.navigation.mode;
  const headerBrand = mode === 'top' || mode === 'header' || mode === 'bottom';
  const brandSlot = useBrandPortalSlot(headerBrand);
  const brandLabel = <span className="makeui-antd-shell-brand-label" title={typeof brand === 'string' ? brand : undefined}>{brand}</span>;
  return <div className={['makeui-antd-shell', className].filter(Boolean).join(' ')}
    data-navigation={mode} data-surface={presentation.surface} data-presentation={presentation.presentationId}
    data-makeui-navigation={mode} data-makeui-surface={presentation.surface} data-makeui-presentation={presentation.presentationId}
    data-makeui-illustration={hasArt ? 'provided' : 'not-provided'}
    data-makeui-secondary-cards={presentation.applicability.secondaryCards === 'disabled' ? 'disabled' : secondaryCardsSlot == null ? 'not-provided' : 'provided'}
    data-component-panels={presentation.componentSuite.rules.panels ?? 'bordered'}
    style={variables}>
    <div className="makeui-antd-shell-brand makeui-antd-shell-region" hidden={headerBrand} ref={brandSlot.sideSlot}>{!brandSlot.target && !headerBrand ? brandLabel : null}</div>
    <aside className="makeui-antd-shell-primary makeui-antd-shell-region" data-makeui-slot="primary-navigation" hidden={mode !== 'double'} aria-label="应用导航">{primaryNavigation}</aside>
    <nav className="makeui-antd-shell-navigation makeui-antd-shell-region" aria-label="业务导航">{navigation}</nav>
    <header className="makeui-antd-shell-header">
      <div className="makeui-antd-shell-top-brand makeui-antd-shell-region" hidden={!headerBrand} ref={brandSlot.topSlot}>{!brandSlot.target && headerBrand ? brandLabel : null}</div>
      {/* The fixed workspace identity uses recordTitle, independently of its h1 semantics. */}
      <h1 className="makeui-antd-shell-title">{title}</h1>
      <div className="makeui-antd-shell-header-end" data-makeui-slot="header-end">{headerEnd}</div>
    </header>
    <main className="makeui-antd-shell-main">
      {headerArt && <div className="makeui-antd-shell-banner" data-variant={illustration.variant} data-dark={isDarkDesign(activeDesign)}>
        {bannerHeading != null && <h2 className="makeui-antd-shell-banner-heading">{bannerHeading}</h2>}
        <div className="makeui-antd-shell-banner-art" aria-hidden="true">
          <div style={{ filter: illustration.filter }}>{illustrationSlot}</div>
        </div>
      </div>}
      <div className="makeui-antd-shell-content">{children}</div>
      {!headerArt && <div className="makeui-antd-shell-illustration makeui-antd-shell-region" hidden={!hasArt} style={{ filter: illustration?.filter }}>{illustrationSlot}</div>}
      <section className="makeui-antd-shell-secondary makeui-antd-shell-region" data-secondary-style={presentation.applicability.secondaryCards === 'disabled' ? 'disabled' : presentation.secondaryCards.resolvedStyle ?? 'system'} hidden={secondaryCardsSlot == null}>{secondaryCardsSlot}</section>
    </main>
    {brandSlot.target && createPortal(brandLabel, brandSlot.target)}
  </div>;
}

type RegionRenderer = (key: string, region: MakeFrameworkRegion) => ReactNode;
const businessViews = ['summary', 'records', 'detail'] as const;
type BusinessView = typeof businessViews[number];

function isBusinessView(key: string): key is BusinessView {
  return businessViews.some(view => view === key);
}

function FrameworkRegionTheme({ design, theme, children }: {
  design: MakeDesignPresentation; theme: ThemeConfig; children: ReactNode;
}) {
  // Keep the provider mounted so the region can inherit the nearest host theme.
  return <MakeDesignContext.Provider value={design}><ConfigProvider theme={theme}>
    {children}
  </ConfigProvider></MakeDesignContext.Provider>;
}

/** The same portal target follows each business view without re-parenting React's tree. */
function createFrameworkSlot() {
  const target = document.createElement('div');
  target.style.display = 'contents';
  let focusToRestore: HTMLElement | null = null;
  return {
    target,
    attach(slot: HTMLDivElement | null) {
      if (!slot) {
        const focused = target.ownerDocument.activeElement;
        focusToRestore = focused instanceof HTMLElement && target.contains(focused) ? focused : null;
        return;
      }
      if (target.parentNode !== slot) slot.appendChild(target);
      if (focusToRestore && target.contains(focusToRestore) && target.ownerDocument.activeElement !== focusToRestore) {
        focusToRestore.focus({ preventScroll: true });
      }
      focusToRestore = null;
    },
  };
}

type FrameworkRegionsLayoutProps = {
  regions: readonly MakeFrameworkRegion[];
  framed: boolean;
  design: MakeDesignPresentation;
  renderItem: RegionRenderer;
};

function FrameworkRegionsLayout({ regions, framed, design, renderItem, slots }: FrameworkRegionsLayoutProps & {
  slots?: Record<BusinessView, ReturnType<typeof createFrameworkSlot>>;
}) {
  // A section and its business portals each need a provider but use the same regional theme.
  const regionThemes = useMemo(() => regions.map(region => {
    const scoped = withRegionDesign(design, region.radius, region.spacing);
    return {
      region,
      scoped,
      theme: region.radius ? createMakeRegionRadiusTheme(scoped) : {},
      style: toRegionSpacingVariables(design, region.spacing),
    };
  }), [design, regions]);
  const contents = regionThemes.map(appearance => ({
    ...appearance,
    items: appearance.region.items.flatMap(key => {
      const content = renderItem(key, appearance.region);
      return content == null || typeof content === 'boolean' ? [] : [{ key, content }];
    }),
  }));
  return <div className={framed ? 'makeui-framework-regions' : undefined}
    data-columns={framed ? regions.length : undefined}
    data-existing={framed && design.layout?.framework?.contentSource === 'existing' || undefined}>
    {contents.map(({ region, items, scoped, theme, style }) => <FrameworkRegionTheme key={region.id} design={scoped} theme={theme}>
      <section className={framed ? 'makeui-framework-region' : undefined} data-makeui-region={region.id}
        data-combination={region.combination} data-spacing={region.spacing} data-radius={region.radius}
        style={style}>
        {items.map(({ key, content }) => {
          const business = isBusinessView(key);
          const slot = business ? slots?.[key] : undefined;
          return <div key={key} data-makeui-item={key} data-item-kind={business ? 'business' : 'component'}
            ref={slot?.attach}>{slot ? undefined : content}</div>;
        })}
      </section>
    </FrameworkRegionTheme>)}
    {slots && contents.flatMap(({ items, scoped, theme }) => items.flatMap(({ key, content }) =>
      isBusinessView(key) ? [createPortal(
        <FrameworkRegionTheme design={scoped} theme={theme}>{content}</FrameworkRegionTheme>,
        slots[key].target,
        key,
      )] : [],
    ))}
  </div>;
}

function ClientFrameworkRegions(props: FrameworkRegionsLayoutProps) {
  const [slots] = useState(() => ({
    summary: createFrameworkSlot(),
    records: createFrameworkSlot(),
    detail: createFrameworkSlot(),
  }));
  return <FrameworkRegionsLayout {...props} slots={slots} />;
}

/** Place host-owned views and real selected controls in a desktop/tablet page. */
export function MakeFrameworkRegions({ design, renderItem, children, unframedViews }: {
  design?: MakeDesignPresentation;
  renderItem: RegionRenderer;
  children?: ReactNode;
  /** Use the same business renderers in an unframed page so their state survives enabling a framework. */
  unframedViews?: readonly BusinessView[];
}) {
  const inherited = useMakeDesign();
  const active = design ?? inherited;
  const { regions } = useMemo(() => resolveAppPresentation(active), [active]);
  if (!regions && !unframedViews) return <>{children}</>;
  const props: FrameworkRegionsLayoutProps = {
    regions: regions ?? [{ id: 'main', items: [...new Set(unframedViews)] }],
    framed: Boolean(regions),
    design: active,
    renderItem,
  };
  // Match the foundation's Vite client runtime and separate static rendering path.
  return typeof document === 'undefined'
    ? <FrameworkRegionsLayout {...props} />
    : <ClientFrameworkRegions {...props} />;
}
