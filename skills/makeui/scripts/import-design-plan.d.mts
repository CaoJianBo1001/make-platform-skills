import type { DesignSnapshot, NavigationMode } from '../assets/design-plan/contract.mjs';
export function importDesignPlan(input: unknown, options?: {
  /** 已复制的新版链接，只在导入时用于校验方案来源及素材部署边界。 */
  sourceUrl?: string;
  capabilities?: readonly string[];
  controlRoles?: readonly string[];
  navigationModes?: readonly NavigationMode[];
}): DesignSnapshot;
export function pinDesignAssets(snapshot: DesignSnapshot, snapshotPath: string, options?: { fetchImpl?: typeof fetch }): Promise<DesignSnapshot>;
