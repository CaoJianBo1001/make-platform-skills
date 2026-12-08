import {
  assertRecordDetailPresentation, findRecordSurfaceRoot, getRecordRenderedAncestry, getRecordViewportSize, isRecordElementVisible,
} from './record-surface-acceptance.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(`[record-detail-browser] ${message}`);
}

function ownerView(element) {
  const view = element?.ownerDocument?.defaultView;
  assert(view && element instanceof view.Element && element.isConnected, '需使用已挂载的真实浏览器节点');
  return view;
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

function hasInvisibleGlyphFill(element, style, view) {
  const fill = style.getPropertyValue('-webkit-text-fill-color');
  if (!hasZeroColorAlpha(!fill || fill.toLowerCase() === 'currentcolor' ? style.color : fill)) return false;

  // A shadow, stroke or text-clipped background can still paint transparent glyphs.
  if (mayPaintTextShadow(style.textShadow)) return false;
  const stroke = style.getPropertyValue('-webkit-text-stroke-color');
  const strokeWidth = parseFloat(style.getPropertyValue('-webkit-text-stroke-width'));
  if (strokeWidth > 0 && !hasZeroColorAlpha(stroke.toLowerCase() === 'currentcolor' ? style.color : stroke)) return false;
  return !getRecordRenderedAncestry(element)?.some(ancestor =>
    usesTextBackground(ancestor === element ? style : view.getComputedStyle(ancestor)),
  );
}

/** 读取身份节点的原生渲染文字。要求参与身份校验的非空文字盒通过基本可见性检查。 */
export function readRecordIdentityText(element) {
  const view = ownerView(element);
  assert(element instanceof view.HTMLElement && isRecordElementVisible(element), '需定位可见的记录身份 HTML 节点');
  const { ownerDocument } = element;
  const fragments = ownerDocument.createNodeIterator(element, view.NodeFilter.SHOW_TEXT);
  const range = ownerDocument.createRange();
  for (let fragment = fragments.nextNode(); fragment; fragment = fragments.nextNode()) {
    const parent = fragment.assignedSlot ?? fragment.parentElement;
    if (!parent || !fragment.data.trim()) continue;
    const style = view.getComputedStyle(parent);
    if (style.visibility !== 'visible') continue;
    const invisibleGlyph = parent instanceof view.HTMLElement && hasInvisibleGlyphFill(parent, style, view);
    if (!invisibleGlyph && isRecordElementVisible(parent)) continue;
    range.selectNodeContents(fragment);
    assert(range.getClientRects().length === 0, '记录身份文字存在不可见内容，请独立定位实际可见的身份文字');
  }
  return element.innerText.replace(/\s+/g, ' ').trim();
}

const dialogSelector = 'dialog, [role="dialog"]';

function hasFiniteMotion(element) {
  return (element.getAnimations?.() ?? []).some(animation =>
    (animation.pending || animation.playState === 'running') &&
    Number.isFinite(animation.effect?.getComputedTiming().endTime),
  );
}

function waitForStableLayout(elements, timeoutMs) {
  const view = ownerView(elements[0]);
  assert(Number.isFinite(timeoutMs) && timeoutMs > 0, '需要有限的等待上限');

  return new Promise((resolve, reject) => {
    let previous;
    let stableFrames = 0;
    let frame;
    const deadline = view.setTimeout(() => {
      view.cancelAnimationFrame(frame);
      reject(new Error('[record-detail-browser] 等待入场动效或稳定布局超时'));
    }, timeoutMs);

    function sample() {
      try {
        const position = elements.flatMap(element => {
          ownerView(element);
          const { top, right, bottom, left } = element.getBoundingClientRect();
          return [top, right, bottom, left];
        });
        const ancestry = elements.map(getRecordRenderedAncestry);
        assert(ancestry.every(Boolean), '等待布局稳定时需要已渲染的容器和内容');
        const activeMotion = [...new Set(ancestry.flat())].some(hasFiniteMotion);
        const unchanged = previous && ancestry.every((chain, index) => {
          const prior = previous.ancestry[index];
          return chain.length === prior.length && chain.every((node, depth) => node === prior[depth]);
        }) && position.every((value, index) => Math.abs(value - previous.position[index]) < 0.1);
        stableFrames = activeMotion ? 0 : unchanged ? stableFrames + 1 : 1;
        // Some Drawers schedule their enter classes after the initial mount frames.
        if (stableFrames >= 4) {
          view.clearTimeout(deadline);
          resolve();
          return;
        }
        previous = activeMotion ? undefined : { position, ancestry };
        frame = view.requestAnimationFrame(sample);
      } catch (error) {
        view.clearTimeout(deadline);
        reject(error);
      }
    }

    frame = view.requestAnimationFrame(sample);
  });
}

function firstViewportBox(element, description) {
  ownerView(element);
  const viewport = getRecordViewportSize(element.ownerDocument);
  const box = element.getBoundingClientRect();
  assert(isRecordElementVisible(element) &&
    element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
    ['left', 'right', 'top', 'bottom', 'width', 'height'].every(key => Number.isFinite(box[key])) &&
    box.width > 0 && box.height > 0 &&
    Math.min(box.right, viewport.width) > Math.max(box.left, 0) &&
    Math.min(box.bottom, viewport.height) > Math.max(box.top, 0),
    `${description}必须在初始视口内可见`);
  return { box, viewport };
}

function assertLocalDrawerViewport(panel, { container, closeButton }) {
  assert(container !== panel && getRecordRenderedAncestry(panel)?.includes(container),
    '局部抽屉必须由独立的定位层承载');
  assert(findRecordSurfaceRoot(closeButton)?.element === panel, '局部抽屉关闭按钮必须与待验详情属于同一实际容器');
  const { box: containerBox, viewport } = firstViewportBox(container, '局部抽屉定位层');
  const top = containerBox.top + container.clientTop;
  const bottom = top + container.clientHeight;
  const panelBox = panel.getBoundingClientRect();
  assert(container.clientHeight > 0 && Math.abs(panelBox.top - top) <= 1 && Math.abs(panelBox.bottom - bottom) <= 1,
    '局部抽屉必须对齐独立定位层的上下边界');
  const { box: closeBox } = firstViewportBox(closeButton, '局部抽屉关闭按钮');
  assert(closeBox.top >= Math.max(top, 0) - 1 && closeBox.bottom <= Math.min(bottom, viewport.height) + 1 &&
    closeBox.left >= Math.max(panelBox.left, 0) - 1 && closeBox.right <= Math.min(panelBox.right, viewport.width) + 1,
    '局部抽屉关闭按钮必须完整位于面板的可见范围内');
}

/** 由宿主真实点击后调用。只读取 DOM，不滚动详情收集证据。 */
export async function assertOpenedRecordDetail({ design, presentation, surface, content, expectedBounds, localViewport, timeoutMs = 3000 }) {
  ownerView(surface);
  assert(content && content !== surface, '需定位当前详情中的真实业务正文');
  ownerView(content);
  const root = findRecordSurfaceRoot(surface);
  const panel = root?.element;
  assert(panel, '需定位实际详情容器及其模式标记');
  assert(content !== panel && findRecordSurfaceRoot(content)?.element === panel, '正文与待验详情必须属于同一实际容器');
  if (localViewport) assert(root.dialog === panel && root.ordinaryDialog, '局部承载区验收仅用于普通详情抽屉');
  const localElements = localViewport ? [localViewport.container, localViewport.closeButton] : [];
  await waitForStableLayout([panel, content, ...localElements], timeoutMs);
  assert(findRecordSurfaceRoot(surface)?.element === panel && findRecordSurfaceRoot(content)?.element === panel,
    '等待期间正文与待验详情必须保持在同一实际容器');
  if (localViewport) assertLocalDrawerViewport(panel, localViewport);
  firstViewportBox(content, '详情首屏业务内容');
  return assertRecordDetailPresentation({ design, presentation, surface, expectedBounds, mode: 'detail' });
}

/** 新建／编辑沿宿主合同，由测试独立测量承载区边界并计算期望宽度。 */
export async function assertRecordFormSize({ surface, expectedWidth, expectedBounds, timeoutMs = 3000 }) {
  ownerView(surface);
  const panel = surface.closest(dialogSelector);
  assert(panel, '需要已打开的新建或编辑 Drawer');
  assert(Number.isFinite(expectedWidth) && expectedWidth > 0, '需要来自表单合同的有效期望宽度');
  const { left, right } = expectedBounds ?? {};
  assert(Number.isFinite(left) && Number.isFinite(right) && left < right && expectedWidth <= right - left + 1,
    '需要与表单期望宽度相容的独立承载区左右边界');
  await waitForStableLayout([panel], timeoutMs);
  const { box, viewport } = firstViewportBox(panel, '新建／编辑面板');
  assert(Math.abs(box.width - expectedWidth) <= 1,
    `表单宽度应为 ${expectedWidth}px，实际为 ${box.width}px`);
  assert(Math.abs(box.right - right) <= 1 && box.left >= left - 1 &&
    box.left >= -1 && box.right <= viewport.width + 1,
    `表单应对齐承载区右侧且水平不越界，期望边界 [${left}, ${right}]，实际 [${box.left}, ${box.right}]`);
  return { actualWidth: box.width, expectedWidth };
}
