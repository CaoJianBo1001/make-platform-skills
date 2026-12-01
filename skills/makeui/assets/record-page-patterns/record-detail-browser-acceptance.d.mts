import type { RecordDetailDesign, RecordDetailPresentationEvidence } from './record-surface-acceptance.mjs';

/** 在实际点击打开后，检查普通 PC／平板详情的初始正文与稳定尺寸。 */
export function assertOpenedRecordDetail(input: {
  design: RecordDetailDesign;
  presentation: 'desktop' | 'tablet';
  surface: Element;
  content: Element;
  timeoutMs?: number;
}): Promise<RecordDetailPresentationEvidence>;

/** 检查已打开的普通新建／编辑 Drawer。传承载区相对当前文档视口的独立左右坐标（CSS px）。 */
export function assertRecordFormSize(input: {
  surface: Element;
  expectedWidth: number;
  expectedBounds: { readonly left: number; readonly right: number };
  timeoutMs?: number;
}): Promise<{ actualWidth: number; expectedWidth: number }>;
