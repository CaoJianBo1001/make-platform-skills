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

/** 读取自身和 DOM 祖先的基本隐藏样式。矩形、裁剪和遮挡由调用方验收。 */
export function isRecordElementVisible(element) {
  const ownStyle = computed(element);
  // 后代可以覆盖 visibility；目标计算值已包含继承。
  if (['hidden', 'collapse'].includes(ownStyle.visibility)) return false;
  for (let current = element; current; current = current.parentElement) {
    const style = current === element ? ownStyle : computed(current);
    if (style.display === 'none' || style.opacity === '0' || style.contentVisibility === 'hidden'
      || zeroOpacityFilter(style.filter)) return false;
  }
  return true;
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

/** 原始固定方案是期望值；surface 来自宿主实际打开的普通详情，不从当前组件 props 反推方案。 */
export function assertRecordDetailPresentation({ design, mode, presentation, surface }) {
  ensure(mode === 'detail', '此门禁仅用于普通详情 mode="detail"，不适用于 create／edit 或审批任务');
  ensure(presentation === 'desktop' || presentation === 'tablet',
    '此门禁仅用于 desktop／tablet；手机继续使用原独立展示合同');
  const choice = design?.choices?.detailOpening;
  ensure(['page', 'drawer', 'wide-drawer'].includes(choice),
    '原始方案必须有显式普通详情选择；system／缺省按原默认合同另验，未知选择不能冒充通过');
  visible(surface);
  const doc = surface.ownerDocument, viewportWidth = doc.defaultView.innerWidth;
  const viewportHeight = doc.defaultView.innerHeight;
  ensure(Number.isFinite(viewportWidth) && viewportWidth > 0
    && Number.isFinite(viewportHeight) && viewportHeight > 0, '需要所属文档的有效实际视口');
  const dialog = surface.closest('dialog, [role="dialog"]');
  ensure(choice === 'page' ? !dialog : !!dialog,
    choice === 'page' ? '方案要求页面详情，实际内容仍在 dialog 内' : '方案要求抽屉详情，实际内容没有公开 dialog 容器');
  const actual = dialog ?? surface;
  ensure(actual !== doc.body && actual !== doc.documentElement, '需要实际详情 DOM，不能使用整个文档代替');
  visible(actual);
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
    const key = choice === 'drawer' ? 'drawer' : 'wideDrawer';
    const savedWidth = design.layout?.structure?.widths?.[key];
    const planWidth = savedWidth === undefined ? (choice === 'drawer' ? 560 : 960) : savedWidth;
    ensure(typeof planWidth === 'number' && Number.isFinite(planWidth) && planWidth > 0,
      '方案详情宽度必须为有限正数，不能把非法宽度当作官方回退');
    expectedWidth = Math.min(planWidth, viewportWidth * 0.88);
    ensure(Math.abs(box.width - expectedWidth) <= 1,
      `所选 ${choice} 详情宽度应为 ${expectedWidth}px，实际为 ${box.width}px`);
    ensure(box.left >= -1 && box.right <= viewportWidth + 1 && Math.abs(box.right - viewportWidth) <= 1,
      '普通抽屉应位于所属视口右侧且不越界');
  }
  return { kind: choice === 'page' ? 'page' : 'drawer', choice, viewportWidth, expectedWidth,
    actualWidth: box.width, computedWidth };
}
