// 普通 PC／平板详情的方案一致性验收；同步维护相邻 .d.mts。
// 只读取实际 DOM、计算样式及矩形，无运行时依赖，不控制布局或业务状态。
function ensure(condition, message) {
  if (!condition) throw new Error(`[record-surface] ${message}`);
}

function computed(element) {
  const view = element?.ownerDocument?.defaultView;
  ensure(element?.isConnected && view && typeof view.Element === 'function' && element instanceof view.Element,
    '需要已挂载、所属文档有效的真实 DOM 元素');
  return view.getComputedStyle(element);
}

// 只识别已计算 filter 列表中确定为零的独立 opacity()；不求值表达式或宣称完整绘制可见。
function zeroOpacityFilter(value = '') {
  let start = 0, argumentStart = 0, depth = 0, quote = '', name = '';
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (character === '\\') { index++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '(') {
      if (depth === 0) { name = value.slice(start, index).trim().toLowerCase(); argumentStart = index + 1; }
      depth++;
    } else if (character === ')') {
      depth--;
      if (depth === 0) {
        const argument = value.slice(argumentStart, index).trim();
        if (name === 'opacity' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(argument)
          && Number(argument.replace(/%$/, '')) === 0) return true;
        start = index + 1;
      }
    }
  }
  return false;
}

/** 从已挂载节点沿可见于 DOM API 的插槽和 ShadowRoot 宿主追踪渲染祖先。 */
export function getRecordRenderedAncestry(element) {
  const ancestry = [];
  for (let current = element; current;) {
    ancestry.push(current);
    const slot = current.assignedSlot;
    if (slot) {
      current = slot;
      continue;
    }
    const parent = current.parentElement;
    // 无槽位的光 DOM 子树和已被替换的插槽备用内容不参与渲染。
    if (parent?.shadowRoot || (parent?.localName === 'slot' && parent.assignedNodes?.().length)) return null;
    const parentNode = current.parentNode;
    current = parent ?? (parentNode?.nodeType === 11 ? parentNode.host : null);
  }
  return ancestry;
}

/** 读取自身和渲染祖先的基本隐藏样式。矩形、裁剪和遮挡由调用方验收。 */
export function isRecordElementVisible(element) {
  const ownStyle = computed(element);
  const ancestry = getRecordRenderedAncestry(element);
  // 后代可以覆盖 visibility；目标计算值已包含继承。
  if (!ancestry || ['hidden', 'collapse'].includes(ownStyle.visibility)) return false;
  for (const current of ancestry) {
    const style = current === element ? ownStyle : computed(current);
    if (style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden'
      || zeroOpacityFilter(style.filter)) return false;
  }
  return true;
}

function hasZeroColorAlpha(value) {
  const color = value?.trim().toLowerCase() ?? '';
  if (color === 'transparent') return true;
  const alpha = /^rgba?\([^,()]+,[^,()]+,[^,()]+,([^,()]+)\)$/.exec(color)?.[1]
    ?? /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()/]+\/([^()/]+)\)$/.exec(color)?.[1];
  if (alpha === undefined) return false;
  const channel = alpha.trim();
  return channel === 'none' || /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?%?$/.test(channel);
}

function mayPaintTextShadow(value) {
  if (!value || value === 'none') return false;
  // Computed shadow colors can contain commas. Unknown color formats may still paint.
  return value.split(/,(?![^()]*\))/).some(layer => {
    const color = /(?:^|\s)(transparent|[a-z]+\([^()]*\))(?=\s|$)/i.exec(layer)?.[1];
    return !hasZeroColorAlpha(color);
  });
}

function usesTextBackground(style) {
  return [style.backgroundClip, style.getPropertyValue('-webkit-background-clip')]
    .some(value => value?.split(',').some(clip => clip.trim() === 'text'))
    && (Boolean(style.backgroundImage && style.backgroundImage !== 'none')
      || Boolean(style.backgroundColor && !hasZeroColorAlpha(style.backgroundColor)));
}

/** 检查 HTML 字形是否可能由填充、描边、阴影或文字背景绘制。几何和裁剪由调用方验收。 */
export function mayPaintRecordText(element, style = computed(element)) {
  const view = element.ownerDocument.defaultView;
  if (!(element instanceof view.HTMLElement)) return true;
  const fill = style.getPropertyValue('-webkit-text-fill-color');
  if (!hasZeroColorAlpha(!fill || fill.toLowerCase() === 'currentcolor' ? style.color : fill)) return true;
  if (mayPaintTextShadow(style.textShadow)) return true;
  const stroke = style.getPropertyValue('-webkit-text-stroke-color');
  const strokeWidth = parseFloat(style.getPropertyValue('-webkit-text-stroke-width'));
  if (strokeWidth > 0 && !hasZeroColorAlpha(stroke.toLowerCase() === 'currentcolor' ? style.color : stroke)) return true;
  return getRecordRenderedAncestry(element)?.some(ancestor =>
    usesTextBackground(ancestor === element ? style : view.getComputedStyle(ancestor)),
  ) ?? false;
}

/** 读取身份节点的原生渲染文字。要求参与身份校验的非空文字盒通过基本可见性检查。 */
export function readRecordIdentityText(element) {
  const view = element?.ownerDocument?.defaultView;
  ensure(view && element instanceof view.Element && element.isConnected, '需使用已挂载的真实浏览器节点');
  ensure(element instanceof view.HTMLElement && isRecordElementVisible(element), '需定位可见的记录身份 HTML 节点');
  const { ownerDocument } = element;
  const fragments = ownerDocument.createNodeIterator(element, view.NodeFilter.SHOW_TEXT);
  const range = ownerDocument.createRange();
  for (let fragment = fragments.nextNode(); fragment; fragment = fragments.nextNode()) {
    const parent = fragment.assignedSlot ?? fragment.parentElement;
    if (!parent || !fragment.data.trim()) continue;
    const style = view.getComputedStyle(parent);
    if (style.visibility !== 'visible') continue;
    if (mayPaintRecordText(parent, style) && isRecordElementVisible(parent)) continue;
    range.selectNodeContents(fragment);
    ensure(range.getClientRects().length === 0, '记录身份文字存在不可见内容，请独立定位实际可见的身份文字');
  }
  return element.innerText.replace(/\s+/g, ' ').trim();
}

function visible(element) {
  ensure(isRecordElementVisible(element), '普通详情及其祖先必须可见，不能使用隐藏缓存节点作为验收证据');
}

function geometry(element) {
  const box = element.getBoundingClientRect();
  ensure(['left', 'right', 'top', 'bottom', 'width', 'height'].every(key => Number.isFinite(box[key]))
    && box.width > 0 && box.height > 0, '普通详情需要有效、非零的实际矩形；请在真实浏览器检查');
  return box;
}

function pixels(value, name, optional = false) {
  if (optional && (value == null || value === '')) return 0;
  ensure(typeof value === 'string' && /^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(value.trim()),
    `${name} 必须为已解析的 px 计算值，不能用 auto、var() 或未计算表达式代替浏览器结果`);
  return parseFloat(value);
}

// 按 WAI-ARIA 1.2 的非抽象角色解析显式 role：https://www.w3.org/TR/wai-aria-1.2/#role_definitions
const concreteAriaRoles = new Set(`alert alertdialog application article banner blockquote button caption cell checkbox
  code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form
  generic grid gridcell group heading img insertion link list listbox listitem log main marquee math meter menu menubar menuitem
  menuitemcheckbox menuitemradio navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup
  rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist
  tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem`.split(/\s+/));

/** 沿渲染祖先定位最近的模态边界或带记录模式标记的页面根。 */
export function findRecordSurfaceRoot(element) {
  const ancestry = getRecordRenderedAncestry(element);
  if (!ancestry) return null;
  let root;
  for (const current of ancestry) {
    const role = current.getAttribute('role')?.split(/[\t\n\f\r ]+/).find(token => concreteAriaRoles.has(token));
    const nativeDialog = current.localName === 'dialog' && current.namespaceURI === 'http://www.w3.org/1999/xhtml';
    const alertDialog = role === 'alertdialog';
    const dialogBoundary = nativeDialog || alertDialog || role === 'dialog';
    if (!root) {
      const modeClasses = [...current.classList].filter(name => name.startsWith('makeui-record-mode-'));
      if (dialogBoundary || modeClasses.length > 0) root = { element: current, modeClasses };
    }
    if (dialogBoundary) {
      return { ...root, dialog: current, ordinaryDialog: !alertDialog };
    }
  }
  return root ? { ...root, dialog: null, ordinaryDialog: false } : null;
}

/** 按 CSSOM View 读取所属文档可用布局视口，排除占据空间的滚动条。 */
export function getRecordViewportSize(document) {
  const root = document.compatMode === 'BackCompat' ? document.body : document.documentElement;
  const width = root?.clientWidth || document.defaultView?.innerWidth;
  const height = root?.clientHeight || document.defaultView?.innerHeight;
  ensure(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0,
    '需要所属文档的有效实际视口');
  return { width, height };
}

/** 原始固定方案是期望值；surface 来自宿主实际打开的普通详情，不从当前组件 props 反推方案。 */
export function assertRecordDetailPresentation({ design, mode, presentation, surface, expectedBounds }) {
  ensure(mode === 'detail', '此门禁仅用于普通详情 mode="detail"，不适用于 create／edit 或审批任务');
  ensure(presentation === 'desktop' || presentation === 'tablet',
    '此门禁仅用于 desktop／tablet；手机继续使用原独立展示合同');
  const wrapped = design != null && Object.hasOwn(design, 'designPlan');
  const plan = wrapped ? design.designPlan : design;
  const versioned = wrapped || plan != null && Object.hasOwn(plan, 'contract');
  if (versioned) ensure(plan?.contract === 'makedesign-plan/v1', '原始方案合同必须为 makedesign-plan/v1');
  const choice = versioned ? plan.layout?.detail?.mode : plan?.choices?.detailOpening;
  ensure(['page', 'drawer', 'wide-drawer'].includes(choice),
    '原始方案必须有显式普通详情选择；system／缺省按原默认合同另验，未知选择不能冒充通过');
  visible(surface);
  const doc = surface.ownerDocument;
  const { width: viewportWidth, height: viewportHeight } = getRecordViewportSize(doc);
  const root = findRecordSurfaceRoot(surface);
  const actual = root?.element ?? surface;
  const dialog = root?.dialog;
  ensure(choice === 'page' ? !dialog : dialog === actual && root.ordinaryDialog,
    choice === 'page' ? '方案要求页面详情，实际内容仍在 dialog 内' : '方案要求抽屉详情，实际详情容器必须为公开 dialog');
  ensure(actual !== doc.body && actual !== doc.documentElement, '需要实际详情 DOM，不能使用整个文档代替');
  visible(actual);
  ensure(root?.modeClasses.length === 1 && root.modeClasses[0] === 'makeui-record-mode-detail',
    '实际详情容器需要唯一的模式标记 makeui-record-mode-detail');
  const box = geometry(actual), style = computed(actual);
  ensure(box.bottom > 0 && box.top < viewportHeight && box.right > 0 && box.left < viewportWidth,
    '实际详情矩形必须与所属视口相交，不能验收屏外缓存节点');
  const computedWidth = pixels(style.width, '详情宽度') + (style.boxSizing === 'content-box'
    ? pixels(style.paddingLeft, '左内边距', true) + pixels(style.paddingRight, '右内边距', true)
      + pixels(style.borderLeftWidth, '左边框', true) + pixels(style.borderRightWidth, '右边框', true)
    : 0);
  ensure(Math.abs(computedWidth - box.width) <= 1,
    `详情计算宽度 ${computedWidth}px 与实际矩形 ${box.width}px 不一致，不能用变换或错误节点证明布局`);
  let expectedWidth = null;
  if (choice !== 'page') {
    const { left, right } = expectedBounds ?? { left: 0, right: viewportWidth };
    ensure(Number.isFinite(left) && Number.isFinite(right) && left >= 0 && left < right && right <= viewportWidth,
      '普通抽屉需要位于所属视口内的独立承载区左右边界');
    const availableWidth = right - left;
    const key = choice === 'drawer' ? 'drawer' : 'wideDrawer';
    const structure = plan.layout?.structure;
    const saved = versioned ? plan.layout.detail.widths?.[key] : structure?.detailWidths?.[key];
    let percentage = choice === 'drawer' ? 50 : 88;
    if (!versioned && saved === undefined) {
      const legacyWidth = structure?.widths?.[key];
      ensure(legacyWidth === undefined || Number.isFinite(legacyWidth) && legacyWidth > 0,
        '旧方案详情宽度必须为正数。已有有效像素字段仅保留打开方式');
    } else {
      percentage = typeof saved === 'string' && /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(saved)
        ? Number(saved.slice(0, -1)) : NaN;
      ensure(percentage > 0 && percentage <= 100, '方案详情宽度必须是大于 0% 且不超过 100% 的百分比');
    }
    expectedWidth = availableWidth < 768 ? availableWidth : availableWidth * percentage / 100;
    ensure(Math.abs(box.width - expectedWidth) <= 1,
      `所选 ${choice} 详情宽度应为 ${expectedWidth}px，实际为 ${box.width}px`);
    ensure(box.left >= left - 1 && Math.abs(box.right - right) <= 1,
      '普通抽屉应对齐承载区右侧且水平不越界');
  }
  return { kind: choice === 'page' ? 'page' : 'drawer', choice, viewportWidth, expectedWidth,
    actualWidth: box.width, computedWidth };
}
