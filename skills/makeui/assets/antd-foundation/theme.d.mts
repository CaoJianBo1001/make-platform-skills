import type { CSSProperties } from 'react';
import type { ThemeConfig } from 'antd';
import type { MakeDesignPresentation, MakeFrameworkRegion, MakeRecordMode, ResolvedAppPresentation, ResolvedTypography } from './types';

type AntdTokens = NonNullable<ThemeConfig['token']>;
type AntdComponentTokens = NonNullable<ThemeConfig['components']>;
type MakeDesignVariables = CSSProperties & Record<`--makeui-${string}`, string>;

export const MAKEUI_ANTD_FOUNDATION_CONTRACT: 'makeui-antd-foundation/v1';
export const ANTD_RADIUS_COMPONENTS: readonly string[];
export function resolveTypography(design?: MakeDesignPresentation): ResolvedTypography;
export function isDarkDesign(design?: MakeDesignPresentation): boolean;
export function resolveAntdRadii(design?: MakeDesignPresentation): { borderRadius: number; borderRadiusLG: number };
export function resolveAntdThemeTokens(design?: MakeDesignPresentation): {
  tokens: AntdTokens;
  components: AntdComponentTokens;
  typography: ResolvedTypography;
};
export function toAntdTokens(design?: MakeDesignPresentation): AntdTokens;
export function toAntdComponentTokens(design?: MakeDesignPresentation): AntdComponentTokens;
export function toMakeDesignVariables(design?: MakeDesignPresentation): MakeDesignVariables;
export function resolveMakeAppShellAppearance(design?: MakeDesignPresentation): { presentation: ResolvedAppPresentation; variables: MakeDesignVariables };
export function resolveAntdProviderAppearance(design?: MakeDesignPresentation): {
  tokens: AntdTokens;
  components: AntdComponentTokens;
  variables: MakeDesignVariables;
};
/** Assignable to the public mobile ThemeProvider; requires a verified supporting package. */
export function toMakeMobileTheme(design?: MakeDesignPresentation): Record<'primary' | 'onPrimary' | 'primarySoft' | 'actionBackground' | 'actionText' | 'actionBorder' | 'actionRadius' | 'danger' | 'success' | 'warning' | 'surface' | 'controlSurface' | 'page' | 'text' | 'muted' | 'placeholder' | 'line' | 'controlBorder' | 'link' | 'focusRing' | 'mask' | 'fontFamily' | 'headingFontFamily' | 'monoFontFamily' | 'contentSize' | 'pageHeaderSize' | 'fieldLabelSize' | 'controlTextSize' | 'sheetTitleSize' | 'sheetBodySize' | 'sheetMetaSize' | 'sheetHeadingSize' | 'lineHeight' | 'letterSpacing' | 'controlRadius' | 'shadow' | 'iconStroke' | 'motionDuration', string>;
export function resolveMakeDesignTheme(design?: MakeDesignPresentation): {
  typography: ResolvedTypography;
  tokens: AntdTokens;
  variables: MakeDesignVariables;
  interactionColors: Record<'primarySoft' | 'link' | 'focusRing' | 'mask', string>;
  shadow: string;
};
export function resolveRecordSurface(design: MakeDesignPresentation | undefined, mode: MakeRecordMode): { kind: 'page' } | { kind: 'drawer'; size: string };
export function isWideField(fieldType?: string): boolean;
export function resolveAppPresentation(design?: MakeDesignPresentation): ResolvedAppPresentation;
export function withRegionDesign(design: MakeDesignPresentation, radius?: MakeFrameworkRegion['radius'], spacing?: MakeFrameworkRegion['spacing']): MakeDesignPresentation;
export function toRegionSpacingVariables(design?: MakeDesignPresentation, spacing?: MakeFrameworkRegion['spacing']): MakeDesignVariables | undefined;
