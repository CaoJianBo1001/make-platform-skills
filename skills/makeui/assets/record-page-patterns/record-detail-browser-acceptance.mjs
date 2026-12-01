import { assertRecordDetailPresentation, isRecordElementVisible } from './record-surface-acceptance.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(`[record-detail-browser] ${message}`);
}

function ownerView(element) {
  const view = element?.ownerDocument?.defaultView;
  assert(view && element instanceof view.Element && element.isConnected, '需使用已挂载的真实浏览器节点');
  return view;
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
  const motionTargets = new Set();
  for (const element of elements) {
    for (let node = element; node; node = node.parentElement) motionTargets.add(node);
  }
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
        const activeMotion = [...motionTargets].some(hasFiniteMotion);
        const unchanged = previous &&
          position.every((value, index) => Math.abs(value - previous[index]) < 0.1);
        stableFrames = activeMotion ? 0 : unchanged ? stableFrames + 1 : 1;
        // Some Drawers schedule their enter classes after the initial mount frames.
        if (stableFrames >= 4) {
          view.clearTimeout(deadline);
          resolve();
          return;
        }
        previous = activeMotion ? undefined : position;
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
  const view = ownerView(element);
  const box = element.getBoundingClientRect();
  assert(isRecordElementVisible(element) &&
    element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
    ['left', 'right', 'top', 'bottom', 'width', 'height'].every(key => Number.isFinite(box[key])) &&
    box.width > 0 && box.height > 0 &&
    Math.min(box.right, view.innerWidth) > Math.max(box.left, 0) &&
    Math.min(box.bottom, view.innerHeight) > Math.max(box.top, 0),
    `${description}必须在初始视口内可见`);
  return box;
}

/** 由宿主真实点击后调用。只读取 DOM，不滚动详情收集证据。 */
export async function assertOpenedRecordDetail({ design, presentation, surface, content, timeoutMs = 3000 }) {
  ownerView(surface);
  assert(content && content !== surface && surface.contains(content), '需定位当前详情中的真实业务正文');
  const panel = surface.closest(dialogSelector) ?? surface;
  await waitForStableLayout([panel, content], timeoutMs);
  assert(surface.contains(content), '等待期间业务正文已离开当前详情');
  firstViewportBox(content, '详情首屏业务内容');
  return assertRecordDetailPresentation({ design, presentation, surface, mode: 'detail' });
}

/** 新建／编辑沿宿主合同，由测试独立测量承载区边界并计算期望宽度。 */
export async function assertRecordFormSize({ surface, expectedWidth, expectedBounds, timeoutMs = 3000 }) {
  const view = ownerView(surface);
  const panel = surface.closest(dialogSelector);
  assert(panel, '需要已打开的新建或编辑 Drawer');
  assert(Number.isFinite(expectedWidth) && expectedWidth > 0, '需要来自表单合同的有效期望宽度');
  const { left, right } = expectedBounds ?? {};
  assert(Number.isFinite(left) && Number.isFinite(right) && left < right && expectedWidth <= right - left + 1,
    '需要与表单期望宽度相容的独立承载区左右边界');
  await waitForStableLayout([panel], timeoutMs);
  const box = firstViewportBox(panel, '新建／编辑面板');
  assert(Math.abs(box.width - expectedWidth) <= 1,
    `表单宽度应为 ${expectedWidth}px，实际为 ${box.width}px`);
  assert(Math.abs(box.right - right) <= 1 && box.left >= left - 1 &&
    box.left >= -1 && box.right <= view.innerWidth + 1,
    `表单应对齐承载区右侧且水平不越界，期望边界 [${left}, ${right}]，实际 [${box.left}, ${box.right}]`);
  return { actualWidth: box.width, expectedWidth };
}
