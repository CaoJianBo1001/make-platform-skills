const tolerance = 0.75;

function renderedBox(element, view, label) {
  if (!element?.isConnected || view.getComputedStyle(element).visibility !== 'visible') {
    throw new Error(`${label}必须是实际可见节点`);
  }
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
    const style = view.getComputedStyle(ancestor);
    if (style.display === 'none' || Number(style.opacity) === 0) {
      throw new Error(`${label}必须是实际可见节点`);
    }
  }
  const box = element.getBoundingClientRect();
  if (![box.left, box.right, box.top, box.bottom, box.width, box.height].every(Number.isFinite) ||
    box.width <= 0 || box.height <= 0) {
    throw new Error(`${label}缺少真实浏览器布局`);
  }
  return box;
}

function boxWithinTrigger(element, view, trigger, label) {
  const box = renderedBox(element, view, label);
  if (!containsBox(trigger, box)) {
    throw new Error(`${label}超出触发器边界`);
  }
  return box;
}

function containsBox(outer, inner) {
  return inner.left >= outer.left - tolerance && inner.right <= outer.right + tolerance &&
    inner.top >= outer.top - tolerance && inner.bottom <= outer.bottom + tolerance;
}

function affixElements(affix) {
  return affix && 'icon' in affix ? affix : { icon: affix, slot: affix };
}

function measure({ trigger, border = trigger, content, affixes }, label) {
  const view = trigger?.ownerDocument?.defaultView;
  if (!view || !content || content === trigger || !trigger.contains(content) ||
    !border || !trigger.contains(border) || !Array.isArray(affixes) || affixes.length === 0) {
    throw new Error(`${label}需要同一触发器内独立的内容区及当前可见图标`);
  }
  const parts = affixes.map(affixElements);
  if (new Set(parts.map(({ icon }) => icon)).size !== parts.length ||
    new Set(parts.map(({ slot }) => slot)).size !== parts.length ||
    parts.some(({ icon, slot }) => !icon || !slot || slot === trigger || !trigger.contains(slot) ||
      !slot.contains(icon) || content.contains(slot) || slot.contains(content))) {
    throw new Error(`${label}需要同一触发器内独立的内容区及当前可见图标`);
  }

  const style = view.getComputedStyle(trigger);
  const rtl = style.direction === 'rtl';
  const borderStyle = border === trigger ? style : view.getComputedStyle(border);
  const endBorderWidth = computedInset(borderStyle, rtl, 'border');
  if (style.writingMode !== 'horizontal-tb' || endBorderWidth <= 0) {
    throw new Error(`${label}需要横排且行末有可测量内边框的触发器`);
  }
  const toInline = box => rtl ? { start: -box.right, end: -box.left } : { start: box.left, end: box.right };
  const triggerBox = renderedBox(trigger, view, `${label}触发器`);
  const borderBox = border === trigger ? triggerBox : boxWithinTrigger(border, view, triggerBox, `${label}边框`);
  const contentBox = boxWithinTrigger(content, view, borderBox, `${label}内容区`);
  const value = toInline(contentBox);
  const triggerScale = layoutScale(trigger, triggerBox, 'width');
  const contentScale = layoutScale(content, contentBox, 'width');
  const contentStyle = view.getComputedStyle(content);
  const valueStart = value.start + (computedInset(contentStyle, !rtl, 'padding') + computedInset(contentStyle, !rtl, 'border')) * contentScale;
  const valueEnd = value.end - (computedInset(contentStyle, rtl, 'padding') + computedInset(contentStyle, rtl, 'border')) * contentScale;
  if (valueEnd <= valueStart) throw new Error(`${label}内容区没有可用的文字宽度`);
  const icons = parts
    .map(part => {
      const slotBox = boxWithinTrigger(part.slot, view, borderBox, `${label}图标`);
      if (part.icon !== part.slot) renderedBox(part.icon, view, `${label}图标`);
      return { ...part, slotBox, label, ...toInline(slotBox) };
    })
    .sort((first, second) => first.start - second.start);
  if (icons.some((icon, index) => index > 0 && icon.start < icons[index - 1].end)) {
    throw new Error(`${label}同时显示的尾部图标重叠`);
  }
  const innerEnd = toInline(borderBox).end - endBorderWidth * layoutScale(border, borderBox, 'width');
  return {
    icons,
    spacing: {
      endInset: (innerEnd - Math.max(...icons.map(icon => icon.end))) / triggerScale,
      contentGap: (icons[0].start - valueEnd) / triggerScale,
    },
  };
}

function computedInset(style, left, property) {
  const side = left ? 'left' : 'right';
  const name = property === 'border' ? `border-${side}-width` : `padding-${side}`;
  return parseFloat(style.getPropertyValue(name)) || 0;
}

function layoutScale(element, box, dimension) {
  const size = dimension === 'width' ? element.offsetWidth ?? element.clientWidth : element.offsetHeight ?? element.clientHeight;
  return size > 0 ? box[dimension] / size : 1;
}

function preservesPlanarScale(element, slot, view) {
  if (typeof view.DOMMatrixReadOnly !== 'function') return false;
  const epsilon = 1e-4;
  for (let ancestor = element; ancestor && ancestor !== slot; ancestor = ancestor.parentElement) {
    const { transform, scale, rotate, zoom, perspective } = view.getComputedStyle(ancestor);
    if ((scale && scale !== 'none' && scale.split(/\s+/).some(component => Number(component) !== 1)) ||
      (zoom && zoom !== 'normal' && Number(zoom) !== 1) ||
      (perspective && perspective !== 'none') ||
      (rotate && rotate !== 'none' && !/^(?:z\s+)?-?[\d.]+(?:deg|rad|grad|turn)$/.test(rotate))) return false;
    if (!transform || transform === 'none') continue;
    const matrix = new view.DOMMatrixReadOnly(transform);
    const { a, b, c, d } = matrix;
    if ([matrix.m13, matrix.m14, matrix.m23, matrix.m24, matrix.m31, matrix.m32, matrix.m34, matrix.m44 - 1]
      .some(component => Math.abs(component) > epsilon) ||
      Math.abs(Math.hypot(a, b) - 1) > epsilon || Math.abs(Math.hypot(c, d) - 1) > epsilon ||
      Math.abs(a * c + b * d) > epsilon) return false;
  }
  return true;
}

function iconFootprint({ icon, slot, slotBox }, bounds, view) {
  if (icon === slot || !preservesPlanarScale(icon, slot, view)) return bounds;
  // A rotating spinner can have extra empty corners in its exterior rectangle.
  // When the transform scales or skews the icon, keep the browser's actual bounds for clipping.
  const width = icon.clientWidth * layoutScale(slot, slotBox, 'width');
  const height = icon.clientHeight * layoutScale(slot, slotBox, 'height');
  const insetX = Math.max(0, bounds.width - (width || bounds.width)) / 2;
  const insetY = Math.max(0, bounds.height - (height || bounds.height)) / 2;
  return {
    left: bounds.left + insetX, right: bounds.right - insetX,
    top: bounds.top + insetY, bottom: bounds.bottom - insetY,
  };
}

function assertUnclippedIcons(view, icons) {
  if (typeof view.IntersectionObserver !== 'function') {
    throw new Error('检查尾部图标裁剪需要真实浏览器的 IntersectionObserver');
  }
  const pending = new Map(icons.map(icon => [icon.icon, icon]));
  return new Promise((resolve, reject) => {
    const observer = new view.IntersectionObserver(entries => {
      for (const { target, boundingClientRect, intersectionRect } of entries) {
        const part = pending.get(target);
        if (!part) continue;
        const footprint = iconFootprint(part, boundingClientRect, view);
        if (intersectionRect.width <= 0 || intersectionRect.height <= 0 ||
          !containsBox(part.slotBox, footprint) || !containsBox(intersectionRect, footprint)) {
          finish(new Error(`${part.label}图标被裁剪或超出布局槽`));
          return;
        }
        pending.delete(target);
      }
      if (pending.size === 0) finish();
    });
    const timer = view.setTimeout(() => finish(new Error('浏览器未返回图标裁剪测量，请核对页面可见性')), 2000);
    function finish(error) {
      observer.disconnect();
      view.clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    }
    for (const icon of pending.keys()) observer.observe(icon);
  });
}

function requireSpacing(measured, minimum, label) {
  for (const [key, description] of [
    ['endInset', '图标到控件内边框的内边距'],
    ['contentGap', '内容区与尾部图标的间距'],
  ]) {
    const distance = measured[key];
    if (distance <= 0 || distance < minimum[key] - tolerance) {
      throw new Error(`${label}${description}不足（实测 ${distance.toFixed(2)}px，基准 ${minimum[key].toFixed(2)}px）`);
    }
  }
}

/** Measure spacing and browser clipping in the current rendered state of a bordered Select trigger. */
export async function assertSelectTriggerSpacing({ actual, reference, minimum }) {
  if (Boolean(reference) === Boolean(minimum)) {
    throw new Error('需要一个独立同状态参照或已确认的间距基准');
  }
  let baseline = minimum;
  let referenceIcons = [];
  if (reference) {
    if (reference.trigger === actual.trigger || reference.trigger?.ownerDocument !== actual.trigger?.ownerDocument) {
      throw new Error('参照需为同一页面的独立选择器');
    }
    const measuredReference = measure(reference, '参照');
    baseline = measuredReference.spacing;
    referenceIcons = measuredReference.icons;
  }
  if (![baseline.endInset, baseline.contentGap].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('参照或项目基准的图标内边距和内容间距均须为正数');
  }
  const measured = measure(actual, '实际');
  requireSpacing(measured.spacing, baseline, '实际');
  await assertUnclippedIcons(actual.trigger.ownerDocument.defaultView, [...referenceIcons, ...measured.icons]);
  return measured.spacing;
}
