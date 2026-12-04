import type { RecordDetailBounds, RecordDetailPlanInput, RecordDetailPresentationEvidence } from './record-surface-acceptance.mjs';

/** 读取已挂载的可见身份 HTML 节点的原生渲染文字。拒绝可能混入身份结果的不可见文字盒。 */
export function readRecordIdentityText(element: HTMLElement): string;

/** 在实际点击打开后，验证正文与待验详情由同一个渲染容器承载。
 * 等待容器、正文及可选局部验收节点的几何和渲染祖先稳定，再验标记、可见性与尺寸。
 */
export function assertOpenedRecordDetail(input: {
  design: RecordDetailPlanInput;
  presentation: 'desktop' | 'tablet';
  surface: Element;
  content: Element;
  expectedBounds?: RecordDetailBounds;
  /** 局部普通详情抽屉的独立定位层和实际关闭按钮。真实点击和弹层另由宿主执行。 */
  localViewport?: { readonly container: HTMLElement; readonly closeButton: HTMLElement };
  timeoutMs?: number;
}): Promise<RecordDetailPresentationEvidence>;

/** 检查已打开的普通新建／编辑 Drawer。传承载区相对当前文档视口的独立左右坐标（CSS px）。 */
export function assertRecordFormSize(input: {
  surface: Element;
  expectedWidth: number;
  expectedBounds: { readonly left: number; readonly right: number };
  timeoutMs?: number;
}): Promise<{ actualWidth: number; expectedWidth: number }>;
