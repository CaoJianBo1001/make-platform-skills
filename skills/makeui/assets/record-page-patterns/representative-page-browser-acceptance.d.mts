export type LayoutEdge = 'left' | 'right' | 'top' | 'bottom';

export interface RepresentativePageLayout {
  /** 业务页面实际挂载的根，使用桌面或平板 View。 */
  readonly root: Element;
  /** 宿主明确声明的承载区祖先，适用于窄工作区或分栏。缺省时检查视口及实际裁剪祖先。 */
  readonly owner?: Element;
  /** 浏览器布局舍入容差，CSS px。由宿主测试声明。 */
  readonly tolerance: number;
  /** 按各组第一项的内容边比较，选定的边须在当前滚动位置实际可见。 */
  readonly alignments: readonly {
    readonly label: string;
    readonly edge: LayoutEdge;
    readonly elements: readonly [Element, Element, ...Element[]];
  }[];
  /** 从独立容器滚动视口的内侧边测量，两端选定的边须可见。期望来自方案基线，使用 CSS px。 */
  readonly insets: readonly {
    readonly label: string;
    readonly container: Element;
    readonly element: Element;
    readonly edges: Readonly<Partial<Record<LayoutEdge, number>>>;
  }[];
  /** 只检查已有居中约定的反馈。boundary 是独立的结果区承载祖先，container 是实际内容槽位。 */
  readonly centers?: readonly {
    readonly label: string;
    readonly container: Element;
    readonly boundary: Element;
    /** 使用设计明确的内容框或内边距框作为居中参照。 */
    readonly box: 'content' | 'padding';
    /** box 选择可见图形本身。text 从指定节点的可见文字行量测。 */
    readonly parts: readonly [{ readonly element: Element; readonly kind: 'box' | 'text' },
      ...{ readonly element: Element; readonly kind: 'box' | 'text' }[]];
  }[];
  /** 检查页面操作的归属及几何命中，真实结果由宿主测试断言。同源且无坐标变换的 iframe 逐层检查宿主页。 */
  readonly actions?: readonly {
    readonly label: string;
    readonly element: Element;
    /** 页面根外操作所在的同文档页面专用 Portal 容器，必须是该操作的渲染祖先。 */
    readonly portalRoot?: Element;
  }[];
  /** 仅当基线明确允许页面级横向滚动时启用，内部容器滚动不需要此例外。 */
  readonly allowHorizontalPageScroll?: boolean;
}

/** 等待页面真实状态稳定后调用。依赖相邻 record-surface-acceptance.mjs。 */
export function assertRepresentativePageLayout(layout: RepresentativePageLayout): void;

/** 读取唯一可见详情中完整显示的主编号。无可见详情或宿主尚未就绪时返回 null。 */
export function readRepresentativeRecordIdentity(input: {
  readonly details: Iterable<Element>;
  readonly identities: Iterable<HTMLElement>;
  /** 检查此详情的当前请求已完成且阻塞反馈已消失，读取同一时刻的宿主状态。 */
  readonly isDetailReady?: (detail: Element) => boolean;
}): string | null;
