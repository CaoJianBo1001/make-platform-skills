/** 传原始固定方案，不从当前组件 props／样式反推期望；完整交接可按结构类型直接传入。 */
export interface RecordDetailDesign {
  readonly choices?: { readonly detailOpening?: 'system' | 'page' | 'drawer' | 'wide-drawer' };
  readonly layout?: { readonly structure?: {
    readonly detailWidths?: { readonly drawer?: `${number}%`; readonly wideDrawer?: `${number}%` };
    readonly widths?: { readonly drawer?: number; readonly wideDrawer?: number };
  } };
}

interface VersionedRecordDetailPlan {
  readonly contract: 'makedesign-plan/v1';
  readonly layout: { readonly detail: {
    readonly mode: 'system' | 'page' | 'drawer' | 'wide-drawer';
    readonly widths: { readonly drawer: `${number}%`; readonly wideDrawer: `${number}%` };
  } };
}

/** 接受固定项目快照、已解析的方案数据或宿主基座使用的展示数据。 */
export type RecordDetailPlanInput = RecordDetailDesign | VersionedRecordDetailPlan | {
  readonly designPlan: VersionedRecordDetailPlan;
};

export interface RecordDetailPresentationEvidence {
  readonly kind: 'page' | 'drawer';
  readonly choice: 'page' | 'drawer' | 'wide-drawer';
  readonly viewportWidth: number;
  readonly expectedWidth: number | null;
  readonly actualWidth: number;
  /** 统一为包含内边距与边框的计算宽度，允许最多1px实际布局舍入。 */
  readonly computedWidth: number;
}

/** 测试从独立承载区读取的左右坐标，使用当前文档视口的 CSS 像素。 */
export interface RecordDetailBounds {
  readonly left: number;
  readonly right: number;
}

/** 读取所属文档排除占位滚动条后的布局视口。 */
export function getRecordViewportSize(document: Document): { readonly width: number; readonly height: number };

/** 从已挂载节点开始返回可观察的渲染祖先链。未分配插槽等可识别的非渲染分支返回 null。 */
export function getRecordRenderedAncestry(element: Element): readonly Element[] | null;

/** 检查已挂载目标及渲染祖先的基础隐藏样式。矩形、裁剪和遮挡由调用方验收。 */
export function isRecordElementVisible(element: Element): boolean;

/** 检查 HTML 字形是否可能由填充、描边、阴影或文字背景绘制。传入样式时应取该元素的实际计算值。 */
export function mayPaintRecordText(element: Element, style?: CSSStyleDeclaration): boolean;

/** 读取已挂载的身份 HTML 节点的原生渲染文字。拒绝可能混入身份结果的不可见文字盒。 */
export function readRecordIdentityText(element: HTMLElement): string;

/** 定位最近的模态边界或带模式标记的页面根，并区分可作为普通抽屉的 dialog。 */
export function findRecordSurfaceRoot(element: Element): {
  readonly element: Element;
  readonly dialog: Element | null;
  readonly ordinaryDialog: boolean;
  readonly modeClasses: readonly string[];
} | null;

/** 检查实际已打开的普通 PC／平板详情。surface 可为原生 dialog、显式 role="dialog" 容器或其内容节点；页面不能在二者内。
 * 实际承载容器必须有唯一的 makeui-record-mode-detail 类，由宿主根据真实渲染模式设置。传容器根节点，或由内容节点定位带标记的页面根或 dialog。
 * 显式 drawer／wide-drawer 按可用宽度的指定比例验证，承载区窄于 768px 时使用全宽。page 检查实际页面容器。
 * system／缺省、未知选择会拒绝，须按原默认合同单独验证；不能把本门禁套到手机、创建／编辑或审批。
 * 基础可见性只检查隐藏样式、opacity及确定为零的opacity滤镜，并要求正矩形与视口相交；不证明完整裁剪、遮挡或绘制可见。
 * 几何替身仅证明检查逻辑，必须另在生成 App 的真实浏览器运行；不等同于完整路由、焦点或业务验收。
 */
export function assertRecordDetailPresentation(input: {
  design: RecordDetailPlanInput;
  mode: 'detail';
  presentation: 'desktop' | 'tablet';
  surface: Element;
  /** 默认承载区是文档视口。嵌入工作台列时独立测量该列，用于抽屉的尺寸及右缘对齐。 */
  expectedBounds?: RecordDetailBounds;
}): RecordDetailPresentationEvidence;
