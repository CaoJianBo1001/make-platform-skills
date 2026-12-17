export const DESIGN_PLAN_CONTRACT: 'makedesign-plan/v1';
export const DESIGN_PLAN_CAPABILITIES: readonly string[];
export const DESIGN_LINK_MAX_ENCODED_LENGTH: number;
export const DESIGN_LINK_MAX_DECODED_LENGTH: number;
export const DESIGN_PLAN_CONTROL_VARIABLES: Readonly<Record<keyof DesignPlan['appearance']['controls'], string>>;
export function parseDesignLink(url: URL): { encoded: string };
export function validateDesignLinkPayload(packet: unknown): DesignPlan;
export type NavigationMode = 'single' | 'double' | 'top' | 'rail' | 'workspace' | 'header' | 'bottom';
export type RegionId = 'main' | 'aside' | 'rail';
export type FrameworkId = 'sidebar' | 'double-sidebar' | 'top' | 'main-aside' | 'canvas';
export type DetailMode = 'system' | 'page' | 'drawer' | 'wide-drawer';
export type DesignRegionItem =
  | { kind: 'view'; role: 'summary' | 'records' | 'detail' }
  | { kind: 'control'; role: string };
export interface DesignPlan {
  contract: typeof DESIGN_PLAN_CONTRACT;
  provenance: { style: string; source?: string };
  appearance: {
    theme: 'light' | 'dark';
    colors: Record<string, string>;
    metrics: Record<string, number>;
    typography: {
      body?: string; heading?: string; mono?: string; contract?: string;
      roles?: Record<string, number>; tracking?: { body?: number; heading?: number };
      sources?: Record<string, string>;
    };
    controls: Partial<Record<'fieldHeight' | 'fieldRadius' | 'actionHeight' | 'actionRadius' | 'popupRadius', number>>;
    icon: 'default' | 'thin';
    motion: 'system' | 'reduced';
    shadow?: 'none' | 'soft' | 'raised';
    palette?: string;
  };
  layout: {
    navigation: { mode: NavigationMode; widths: Record<string, number> };
    detail: { mode: DetailMode; widths: { drawer: `${number}%`; wideDrawer: `${number}%` } };
    presentation: string;
    surface: 'flat' | 'boxed' | 'inset';
    document?: { title: string; alignment: 'left' | 'center'; showSubtitle: boolean };
    overview?: { composition: 'cards' | 'strip' | 'ledger' | 'feature'; cardLayout: boolean };
    framework?: {
      id: FrameworkId;
      contentSource: 'existing' | 'target-page';
      regions: {
        id: RegionId; items: DesignRegionItem[]; combination?: 'split';
        spacing?: 'standard' | 'compact'; radius?: 'flat' | 'round';
      }[];
    };
    componentSuite?: { id: string; rules: Record<string, number | string> };
    secondaryCards?: { enabled: boolean; resolvedStyle: 'soft' | 'outline' | 'accent' | 'system' };
  };
  illustration?: { variant?: 'banner' | 'illustration'; placement?: 'page-header'; id?: string; name?: string; asset: string; sha256?: string; filter?: string; width?: number; height?: number };
  requiredCapabilities: string[];
}
export interface DesignSnapshot {
  revision: `sha256:${string}`;
  designPlan: DesignPlan;
  localAssets?: { illustration: { sha256: string; path: string } };
}
export const frameworkLayouts: Readonly<Record<FrameworkId, { readonly mode: NavigationMode; readonly regions: readonly RegionId[] }>>;
export function validateDesignPlan(value: unknown): DesignPlan;
export function semanticRegionItem(key: string): DesignRegionItem;
export function legacyComponentId(role: string): string | undefined;
