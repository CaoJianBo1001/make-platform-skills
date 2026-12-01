/** 传原始固定方案，不从当前组件 props／样式反推期望；完整交接可按结构类型直接传入。 */
export interface RecordDetailDesign {
  readonly choices?: { readonly detailOpening?: 'system' | 'page' | 'drawer' | 'wide-drawer' };
  readonly layout?: { readonly structure?: { readonly widths?: { readonly drawer?: number; readonly wideDrawer?: number } } };
}

export interface RecordDetailPresentationEvidence {
  readonly kind: 'page' | 'drawer';
  readonly choice: 'page' | 'drawer' | 'wide-drawer';
  readonly viewportWidth: number;
  readonly expectedWidth: number | null;
  readonly actualWidth: number;
  /** 统一为包含内边距与边框的计算宽度，允许最多1px实际布局舍入。 */
  readonly computedWidth: number;
}

/** 检查已挂载目标及 DOM 祖先的基础隐藏样式。矩形、裁剪和遮挡由调用方验收。 */
export function isRecordElementVisible(element: Element): boolean;

/** 检查实际已打开的普通 PC／平板详情。surface 可为原生 dialog、显式 role="dialog" 容器或其内容节点；页面不能在二者内。
 * 显式 drawer／wide-drawer 按方案宽度及88vw验证；page 只验证真实页面而不强加新页面宽度。
 * system／缺省、未知选择会拒绝，须按原默认合同单独验证；不能把本门禁套到手机、创建／编辑或审批。
 * 基础可见性只检查隐藏样式、opacity及确定为零的opacity滤镜，并要求正矩形与视口相交；不证明完整裁剪、遮挡或绘制可见。
 * 几何替身仅证明检查逻辑，必须另在生成 App 的真实浏览器运行；不等同于完整路由、焦点或业务验收。
 */
export function assertRecordDetailPresentation(input: {
  design: RecordDetailDesign;
  mode: 'detail';
  presentation: 'desktop' | 'tablet';
  surface: Element;
}): RecordDetailPresentationEvidence;
