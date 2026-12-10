import {
  getRecordRenderedAncestry,
  getRecordViewportSize,
  isRecordElementVisible,
  mayPaintRecordText,
  readRecordIdentityText,
} from './record-surface-acceptance.mjs';

const edges = ['left', 'right', 'top', 'bottom'];
const clippingOverflow = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);
const positioningProperties = ['transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdropFilter'];
const paintClipLength = /^-?(?:\d+(?:\.\d+)?|\.\d+)px$/;
const paintInsetLength = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%)$/;

function ensure(condition, message) {
  if (!condition) throw new Error(`[representative-page] ${message}`);
}

function rectangle(element, document, label) {
  ensure(element?.ownerDocument === document && element?.isConnected && isRecordElementVisible(element),
    `${label}需要同一文档中已挂载、可见的实际节点`);
  const box = element.getBoundingClientRect();
  ensure(edges.every(edge => Number.isFinite(box[edge])) && box.width > 0 && box.height > 0,
    `${label}需要真实浏览器中的非零布局矩形`);
  return box;
}

function boxScale(element, rectangle) {
  return {
    scaleX: element.offsetWidth > 0 ? rectangle.width / element.offsetWidth : 1,
    scaleY: element.offsetHeight > 0 ? rectangle.height / element.offsetHeight : 1,
  };
}

function clientBox(element, rectangle, label, box = 'padding', requireArea = true) {
  ensure(!requireArea || (element.clientWidth > 0 && element.clientHeight > 0), `${label}需要有效的容器内侧空间`);
  const { scaleX, scaleY } = boxScale(element, rectangle);
  const left = rectangle.left + element.clientLeft * scaleX;
  const top = rectangle.top + element.clientTop * scaleY;
  const bounds = { left, top, right: left + element.clientWidth * scaleX, bottom: top + element.clientHeight * scaleY };
  if (box === 'padding') return bounds;
  const style = element.ownerDocument.defaultView.getComputedStyle(element);
  return {
    left: bounds.left + Number.parseFloat(style.paddingLeft) * scaleX,
    top: bounds.top + Number.parseFloat(style.paddingTop) * scaleY,
    right: bounds.right - Number.parseFloat(style.paddingRight) * scaleX,
    bottom: bounds.bottom - Number.parseFloat(style.paddingBottom) * scaleY,
  };
}

function assertCoordinate(actual, expected, tolerance, label) {
  ensure(Math.abs(actual - expected) <= tolerance,
    `${label}，期望 ${expected.toFixed(2)}px，实测 ${actual.toFixed(2)}px`);
}

function assertVisibleEdge(box, shown, edge, tolerance, label) {
  ensure(Math.abs(box[edge] - shown[edge]) <= tolerance, `${label} ${edge} 测量边被裁切`);
}

function contentGeometry({ container, element, label }, root, document) {
  const box = rectangle(element, document, label);
  const boundary = clientBox(container, rectangle(container, document, label), label);
  ensure(container !== element && getRecordRenderedAncestry(container)?.includes(root) &&
    getRecordRenderedAncestry(element)?.includes(container), `${label}需要代表页中实际承载该内容的独立容器`);
  return { box, boundary };
}

function establishesContainingBlock(style, position) {
  if (position === 'absolute' && style.position !== 'static') return true;
  return positioningProperties.some(property => style[property] && style[property] !== 'none') ||
    style.transformStyle === 'preserve-3d' || /\b(layout|paint|strict|content)\b/.test(style.contain) ||
    style.contentVisibility === 'auto' || style.willChange.split(',').some(value => [
      'transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdrop-filter',
      'transform-style', 'contain', 'content-visibility',
    ].includes(value.trim()));
}

function intersect(bounds, clip, clipX = true, clipY = true) {
  return {
    left: clipX ? Math.max(bounds.left, clip.left) : bounds.left,
    top: clipY ? Math.max(bounds.top, clip.top) : bounds.top,
    right: clipX ? Math.min(bounds.right, clip.right) : bounds.right,
    bottom: clipY ? Math.min(bounds.bottom, clip.bottom) : bounds.bottom,
  };
}

function contains(area, box, tolerance) {
  return box.left >= area.left - tolerance && box.right <= area.right + tolerance &&
    box.top >= area.top - tolerance && box.bottom <= area.bottom + tolerance;
}

function hasArea(box) {
  return box.right > box.left && box.bottom > box.top;
}

function overflowClipBox(element, box, paddingBox, style, label) {
  const values = (style.overflowClipMargin || '').split(/\s+/);
  let origin = paddingBox;
  if (values.includes('border-box')) origin = box;
  if (values.includes('content-box')) origin = clientBox(element, box, label, 'content', false);
  const length = values.find(value => /^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(value));
  const margin = length ? Number.parseFloat(length) : 0;
  const { scaleX, scaleY } = boxScale(element, box);
  return {
    left: origin.left - margin * scaleX,
    top: origin.top - margin * scaleY,
    right: origin.right + margin * scaleX,
    bottom: origin.bottom + margin * scaleY,
  };
}

function parsePaintClip(style) {
  // Legacy clip only applies to absolutely positioned boxes, including fixed.
  const rect = /^(?:absolute|fixed)$/.test(style.position)
    && /^rect\(([^()]+)\)$/.exec(style.clip)?.[1].split(/\s*,\s*/);
  const legacy = rect?.length === 4 && rect.every(value => value === 'auto' || paintClipLength.test(value))
    ? rect : null;
  const insetMatch = /^(border-box\s+)?inset\(([^()]+)\)(\s+border-box)?$/.exec(style.clipPath?.trim());
  const insetValues = insetMatch && !(insetMatch[1] && insetMatch[3]) ? insetMatch[2].trim().split(/\s+/) : null;
  const inset = insetValues?.length <= 4 && insetValues.every(value => paintInsetLength.test(value))
    ? insetValues : null;
  return { legacy, inset };
}

function hasPaintClipScale(element, label) {
  const view = element.ownerDocument.defaultView;
  const unsupported = label + '使用了无法按矩形量测的裁剪变换，请从真实界面复核';
  let scaled = false;
  for (const ancestor of getRecordRenderedAncestry(element)) {
    const style = view.getComputedStyle(ancestor);
    if (style.zoom && !['normal', '1', '100%'].includes(style.zoom)) scaled = true;
    if (style.display === 'contents') continue;
    ensure([style.rotate, style.perspective, style.offsetPath].every(value => !value || value === 'none'), unsupported);
    if (style.scale && style.scale !== 'none') {
      const scale = style.scale.split(/\s+/).map(value =>
        Number.parseFloat(value) / (value.endsWith('%') ? 100 : 1));
      ensure(scale.every(value => value > 0), unsupported);
      if (scale.slice(0, 2).some(value => value !== 1)) scaled = true;
    }
    if (!style.transform || style.transform === 'none') continue;
    const { is2D, a, b, c, d } = new view.DOMMatrixReadOnly(style.transform);
    ensure(is2D && a > 0 && d > 0 && b === 0 && c === 0, unsupported);
    if (a !== 1 || d !== 1) scaled = true;
  }
  return scaled;
}

function getPaintClipScale(element, box, style, label) {
  const { HTMLElement, SVGSVGElement } = element.ownerDocument.defaultView;
  // Descendant SVG elements may use a different reference box in SVG coordinates.
  const cssBox = label + '的裁剪缺少可换算的 CSS 边框框，请从真实界面复核';
  const html = element instanceof HTMLElement;
  ensure(html || (element instanceof SVGSVGElement && !element.ownerSVGElement), cssBox);
  if (!hasPaintClipScale(element, label)) return { scaleX: 1, scaleY: 1 };
  // The layout border box retains fractional sizes, unlike integer offset dimensions.
  ensure((!html || style.display !== 'inline') &&
    paintClipLength.test(style.width) && paintClipLength.test(style.height), cssBox);
  const extra = (...values) => style.boxSizing === 'border-box' ? 0
    : values.reduce((sum, value) => sum + Number.parseFloat(value), 0);
  const width = Number.parseFloat(style.width) + extra(style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth);
  const height = Number.parseFloat(style.height) + extra(style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth);
  ensure(width > 0 && height > 0, cssBox);
  return { scaleX: box.width / width, scaleY: box.height / height };
}

function applyPaintClip(element, style, area, label) {
  const { legacy, inset } = parsePaintClip(style);
  if (!legacy && !inset) return area;
  const box = element.getBoundingClientRect();
  const { scaleX, scaleY } = getPaintClipScale(element, box, style, label);
  let shown = area;
  if (legacy) {
    const [top, right, bottom, left] = legacy;
    shown = intersect(shown, {
      top: top === 'auto' ? box.top : box.top + Number.parseFloat(top) * scaleY,
      right: right === 'auto' ? box.right : box.left + Number.parseFloat(right) * scaleX,
      bottom: bottom === 'auto' ? box.bottom : box.top + Number.parseFloat(bottom) * scaleY,
      left: left === 'auto' ? box.left : box.left + Number.parseFloat(left) * scaleX,
    });
  }
  if (inset) {
    const [top, right = top, bottom = top, left = right] = inset;
    const distance = (value, span, scale) => Number.parseFloat(value) * (value.endsWith('%') ? span / 100 : scale);
    shown = intersect(shown, {
      top: box.top + distance(top, box.height, scaleY),
      right: box.right - distance(right, box.width, scaleX),
      bottom: box.bottom - distance(bottom, box.height, scaleY),
      left: box.left + distance(left, box.width, scaleX),
    });
  }
  return shown;
}

function visibleArea(element, bounds, view, label, { clipSelf = false, clipViewportX = true, requireArea = true } = {}) {
  const { document, viewport, hostClip } = view;
  let result = intersect(bounds, viewport, clipViewportX);
  if (hostClip) result = intersect(result, hostClip);
  let position;
  let offsetParent;
  for (const ancestor of getRecordRenderedAncestry(element)) {
    const style = document.defaultView.getComputedStyle(ancestor);
    if (style.display === 'contents') continue;
    // Paint clipping applies even where a positioned child escapes overflow clipping.
    result = applyPaintClip(ancestor, style, result, label);
    if (ancestor === document.documentElement || ancestor === document.scrollingElement) continue;
    // A positioned box can escape an overflow ancestor before its containing block.
    if (position && ancestor !== offsetParent && !establishesContainingBlock(style, position)) continue;
    position = ['absolute', 'fixed'].includes(style.position) ? style.position : undefined;
    offsetParent = position ? ancestor.offsetParent : undefined;
    if (!clipSelf && ancestor === element) continue;
    const paintClip = /\b(paint|strict|content)\b/.test(style.contain) || style.contentVisibility === 'auto';
    const clipsX = paintClip || clippingOverflow.has(style.overflowX);
    const clipsY = paintClip || clippingOverflow.has(style.overflowY);
    if (!clipsX && !clipsY) continue;
    // Ordinary HTML inline boxes have no client area or overflow clip.
    if (style.display === 'inline' && ancestor instanceof document.defaultView.HTMLElement &&
      ancestor.clientWidth === 0 && ancestor.clientHeight === 0) continue;
    const box = ancestor.getBoundingClientRect();
    const paddingBox = clientBox(ancestor, box, label, 'padding', false);
    // Paint containment changes visible overflow to clip at used-value time.
    const overflowClipX = style.overflowX === 'clip' || (paintClip && style.overflowX === 'visible');
    const overflowClipY = style.overflowY === 'clip' || (paintClip && style.overflowY === 'visible');
    result = intersect(result, paddingBox, clipsX && !overflowClipX, clipsY && !overflowClipY);
    if (overflowClipX || overflowClipY) {
      result = intersect(result, overflowClipBox(ancestor, box, paddingBox, style, label), overflowClipX, overflowClipY);
    }
  }
  ensure(!requireArea || hasArea(result), `${label}没有可见的布局区域`);
  return result;
}

function getDocumentView(document) {
  const { width, height } = getRecordViewportSize(document);
  const viewport = { left: 0, top: 0, right: width, bottom: height };
  const window = document.defaultView;
  if (window === window.parent) return { document, viewport };

  const label = '代表页嵌入容器';
  const frame = window.frameElement;
  ensure(frame?.localName === 'iframe', `${label}跨源或不是 iframe，请从宿主浏览器验收布局和操作`);
  const { x, y } = frameContentOrigin(frame, label);
  const frameContent = { left: x, top: y, right: x + width, bottom: y + height };
  const host = getDocumentView(frame.ownerDocument);
  const shown = visibleArea(frame, frameContent, host, label);
  // Only retain the cuts imposed by the host. The child viewport is applied independently.
  const hostClip = {
    left: shown.left > frameContent.left ? shown.left - x : -Infinity,
    top: shown.top > frameContent.top ? shown.top - y : -Infinity,
    right: shown.right < frameContent.right ? shown.right - x : Infinity,
    bottom: shown.bottom < frameContent.bottom ? shown.bottom - y : Infinity,
  };
  return { document, viewport, hostClip };
}

function assertPageBoundary(root, owner, rootBox, view, tolerance, allowHorizontalPageScroll) {
  const { document, viewport } = view;
  const scrollRoot = document.scrollingElement ?? document.documentElement;
  if (!allowHorizontalPageScroll) {
    ensure(scrollRoot.scrollWidth <= viewport.right + tolerance,
      `页面横向溢出，视口 ${viewport.right}px，文档滚动宽度 ${scrollRoot.scrollWidth}px`);
  }
  let area = visibleArea(root, rootBox, view, '代表页', { clipViewportX: !allowHorizontalPageScroll });
  if (owner !== undefined) {
    ensure(owner !== root && getRecordRenderedAncestry(root)?.includes(owner), '代表页需要独立的承载区祖先');
    const boundary = clientBox(owner, rectangle(owner, document, '代表页承载区'), '代表页承载区');
    area = intersect(area, boundary);
  }
  // The page can be taller than the viewport. Horizontal clipping by an owning panel is independent of document overflow.
  ensure(hasArea(intersect(area, viewport)), '代表页没有位于承载区视口内的可见布局');
  ensure(Math.abs(rootBox.left - area.left) <= tolerance && Math.abs(rootBox.right - area.right) <= tolerance,
    `代表页超出可见承载区或发生横向溢出，页面左右缘 ${rootBox.left}px / ${rootBox.right}px，承载区 ${area.left}px / ${area.right}px`);
}

function textRectangles(element, document, label, { requireVisibleFragments = false } = {}) {
  const nodes = document.createTreeWalker(element, document.defaultView.NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const rectangles = [];
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const owner = node.assignedSlot ?? node.parentElement;
    if (!node.textContent.trim() || !owner || !isRecordElementVisible(owner) || !mayPaintRecordText(owner)) continue;
    range.selectNodeContents(node);
    const boxes = Array.from(range.getClientRects()).filter(hasArea);
    ensure(!requireVisibleFragments || boxes.length > 0, `${label}存在没有可见矩形的文字片段`);
    rectangles.push(...boxes.map(box => ({ box, owner, clipSelf: true })));
  }
  ensure(rectangles.length > 0, `${label}需要实际可见的非空文字`);
  return rectangles;
}

function assertCenteredFeedback(center, root, view, tolerance) {
  const { label, container, boundary, box, parts } = center;
  const { document } = view;
  ensure((box === 'content' || box === 'padding') && Array.isArray(parts) && parts.length > 0,
    `${label}需指定内容框或内边距框及实际图形／文字节点`);
  const containerBox = rectangle(container, document, label);
  const boundaryBox = clientBox(boundary, rectangle(boundary, document, label), label);
  ensure(boundary !== container && getRecordRenderedAncestry(boundary)?.includes(root) &&
    getRecordRenderedAncestry(container)?.includes(boundary), `${label}需要独立的结果区承载边界`);
  const visibleBoundary = visibleArea(boundary, boundaryBox, view, label);
  ensure(contains(visibleBoundary, visibleArea(container, containerBox, view, label), tolerance),
    `${label}结果区超出承载边界`);
  const region = visibleArea(container, clientBox(container, containerBox, label, box), view, label);

  const rendered = parts.flatMap(({ element, kind }) => {
    ensure((kind === 'text' || kind === 'box') && element?.ownerDocument === document &&
      isRecordElementVisible(element) && getRecordRenderedAncestry(element)?.includes(container) &&
      (kind !== 'box' || element !== container), `${label}反馈需来自结果区内的可见图形／文字节点`);
    return kind === 'text' ? textRectangles(element, document, label)
      : [{ box: rectangle(element, document, label), owner: element, clipSelf: false }];
  });
  for (const part of rendered) {
    const shown = visibleArea(part.owner, part.box, view, label, { clipSelf: part.clipSelf });
    ensure(contains(region, part.box, tolerance) && contains(shown, part.box, tolerance),
      `${label}图形或文字被结果内容区域、视口或裁剪容器截断`);
  }
  const renderedBoxes = rendered.map(part => part.box);
  const centerX = (Math.min(...renderedBoxes.map(box => box.left)) + Math.max(...renderedBoxes.map(box => box.right))) / 2;
  const centerY = (Math.min(...renderedBoxes.map(box => box.top)) + Math.max(...renderedBoxes.map(box => box.bottom))) / 2;
  assertCoordinate(centerX, (region.left + region.right) / 2, tolerance, `${label}水平居中`);
  assertCoordinate(centerY, (region.top + region.bottom) / 2, tolerance, `${label}垂直居中`);
}

function hitAt(document, x, y) {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const innerHit = hit.shadowRoot.elementFromPoint?.(x, y);
    if (!innerHit || innerHit === hit || !getRecordRenderedAncestry(innerHit)?.includes(hit)) break;
    hit = innerHit;
  }
  return hit;
}

function frameContentOrigin(frame, label) {
  const document = frame.ownerDocument;
  const { defaultView } = document;
  const box = rectangle(frame, document, label);
  const ancestry = getRecordRenderedAncestry(frame);
  ensure(ancestry.every(element => {
    const style = defaultView.getComputedStyle(element);
    return ['transform', 'translate', 'rotate', 'scale', 'perspective', 'zoom'].every(property =>
      ['', 'none', '1', 'normal', undefined].includes(style[property]));
  }), `${label}所在的 iframe 存在坐标变换，请从宿主浏览器验收布局和操作`);
  const style = defaultView.getComputedStyle(frame);
  return {
    x: box.left + frame.clientLeft + Number.parseFloat(style.paddingLeft),
    y: box.top + frame.clientTop + Number.parseFloat(style.paddingTop),
  };
}

function assertActionHit({ element, label, portalRoot }, root, document) {
  const ancestry = getRecordRenderedAncestry(element);
  if (portalRoot === undefined) {
    ensure(ancestry?.includes(root), label + '必须属于代表页，外置操作需声明页面专用 Portal 容器');
  } else {
    ensure(portalRoot instanceof document.defaultView.Element && portalRoot.isConnected &&
      portalRoot.ownerDocument === document && portalRoot !== element &&
      ancestry?.includes(portalRoot) && !ancestry.includes(root) && !getRecordRenderedAncestry(root).includes(portalRoot),
    label + '需要同一文档中实际承载此操作的页面专用 Portal 容器');
  }
  const box = rectangle(element, document, label);
  const unavailable = element.matches(':disabled') ||
    ancestry.some(node => node.hasAttribute('inert') || node.getAttribute('aria-disabled') === 'true');
  let point = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const hit = hitAt(document, point.x, point.y);
  ensure(!unavailable && hit && getRecordRenderedAncestry(hit)?.includes(element), `${label}的中心无法点击或已被遮挡`);

  // A child document's elementFromPoint cannot see overlays in its host.
  let window = document.defaultView;
  while (window !== window.parent) {
    const frame = window.frameElement;
    ensure(frame?.localName === 'iframe', `${label}所在的跨源或非 iframe 容器需由宿主浏览器点击验收`);
    const origin = frameContentOrigin(frame, label);
    point = { x: point.x + origin.x, y: point.y + origin.y };
    const hitInParent = hitAt(frame.ownerDocument, point.x, point.y);
    ensure(hitInParent === frame, `${label}所在的 iframe 在宿主页中被遮挡或超出视口，无法点击`);
    window = frame.ownerDocument.defaultView;
  }
}

/** 检查实际代表页。期望来自宿主事先确定的设计基线，检查过程只读。 */
export function assertRepresentativePageLayout({
  root, owner, tolerance, alignments, insets, centers = [], actions = [], allowHorizontalPageScroll = false,
}) {
  const document = root?.ownerDocument;
  ensure(document?.defaultView?.Element && root instanceof document.defaultView.Element, '需要实际的代表页根节点');
  ensure(Number.isFinite(tolerance) && tolerance >= 0, '请提供有限、非负的 CSS 像素舍入容差');
  ensure(typeof allowHorizontalPageScroll === 'boolean', '页面横向滚动例外必须为布尔值');
  ensure(alignments?.length > 0 && insets?.length > 0, '代表页需声明内容对齐线及至少一组内边距');
  const view = getDocumentView(document);
  assertPageBoundary(root, owner, rectangle(root, document, '代表页'), view, tolerance, allowHorizontalPageScroll);

  for (const { label, edge, elements } of alignments) {
    ensure(edges.includes(edge) && elements?.length >= 2 && new Set(elements).size === elements.length,
      `${label}要选择一条实际对齐边和至少两个不同节点`);
    const coordinates = elements.map(element => {
      const box = rectangle(element, document, label);
      ensure(getRecordRenderedAncestry(element)?.includes(root), `${label}对齐节点必须属于代表页`);
      const shown = visibleArea(element, box, view, label);
      assertVisibleEdge(box, shown, edge, tolerance, label);
      return box[edge];
    });
    for (const actual of coordinates.slice(1)) assertCoordinate(actual, coordinates[0], tolerance, `${label} ${edge} 对齐偏移`);
  }

  for (const inset of insets) {
    const { label, element, container } = inset;
    const { box, boundary } = contentGeometry(inset, root, document);
    const shown = visibleArea(element, box, view, label);
    const shownBoundary = visibleArea(container, boundary, view, label);
    const values = Object.entries(inset.edges ?? {});
    ensure(values.length > 0, `${label}需给出至少一条来自设计基线的内边距`);
    for (const [edge, distance] of values) {
      ensure(edges.includes(edge) && Number.isFinite(distance), `${label} ${edge} 需要有限的期望内边距`);
      assertVisibleEdge(box, shown, edge, tolerance, label);
      assertVisibleEdge(boundary, shownBoundary, edge, tolerance, `${label}容器`);
      const actual = edge === 'left' || edge === 'top' ? box[edge] - boundary[edge] : boundary[edge] - box[edge];
      assertCoordinate(actual, distance, tolerance, `${label} ${edge} 内边距`);
    }
  }

  for (const center of centers) assertCenteredFeedback(center, root, view, tolerance);
  for (const action of actions) assertActionHit(action, root, document);
}

function isVisibleRecordIdentityElement(element) {
  if (!element?.isConnected || !isRecordElementVisible(element)) return false;
  const box = element.getBoundingClientRect();
  return hasArea(box) && hasArea(visibleArea(element, box, getDocumentView(element.ownerDocument), '记录身份', {
    requireArea: false,
  }));
}

/** 读取唯一活动详情中的主身份，不从详情的其他文字推断记录。 */
export function readRepresentativeRecordIdentity({ details, identities, isDetailReady }) {
  const candidates = new Set(details);
  const active = [...candidates].filter(isVisibleRecordIdentityElement);
  if (active.length === 0) return null;
  ensure(active.length === 1, '需要唯一可见的活动记录详情');

  const [detail] = active;
  if (isDetailReady !== undefined && isDetailReady(detail) !== true) return null;
  const primary = [...new Set(identities)].filter(identity => identity !== detail &&
    getRecordRenderedAncestry(identity)?.find(ancestor => candidates.has(ancestor)) === detail &&
    isVisibleRecordIdentityElement(identity));
  ensure(primary.length === 1, '活动详情需要唯一可见的主记录身份节点');
  const [element] = primary;
  const identity = readRecordIdentityText(element);
  ensure(identity, '主记录身份不能为空');
  const view = getDocumentView(element.ownerDocument);
  const label = '主记录身份文字';
  for (const part of textRectangles(element, view.document, label, { requireVisibleFragments: true })) {
    const shown = visibleArea(part.owner, part.box, view, label, { clipSelf: part.clipSelf });
    // Client bounds are integer CSS pixels; the text range can be fractional.
    ensure(contains(shown, part.box, 1), `${label}被裁切，无法核对完整编号`);
  }
  return identity;
}
