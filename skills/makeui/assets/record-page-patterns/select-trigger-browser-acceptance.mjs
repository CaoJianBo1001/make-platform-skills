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
  if (box.left < trigger.left - tolerance || box.right > trigger.right + tolerance ||
    box.top < trigger.top - tolerance || box.bottom > trigger.bottom + tolerance) {
    throw new Error(`${label}超出触发器边界`);
  }
  return box;
}

function measure({ trigger, content, affixes }, label) {
  const view = trigger?.ownerDocument.defaultView;
  if (!view || !content || content === trigger || !trigger.contains(content) ||
    !Array.isArray(affixes) || affixes.length === 0 || new Set(affixes).size !== affixes.length ||
    affixes.some(icon => !icon || icon === trigger || !trigger.contains(icon) || content.contains(icon) || icon.contains(content))) {
    throw new Error(`${label}需要同一触发器内独立的内容区及当前可见图标`);
  }
  const style = view.getComputedStyle(trigger);
  const rtl = style.direction === 'rtl';
  const border = parseFloat(rtl ? style.borderLeftWidth : style.borderRightWidth);
  if (style.writingMode !== 'horizontal-tb' || !Number.isFinite(border) || border <= 0) {
    throw new Error(`${label}需要横排且行末有可测量内边框的触发器`);
  }
  const toInline = box => rtl ? { start: -box.right, end: -box.left } : { start: box.left, end: box.right };
  const triggerBox = renderedBox(trigger, view, `${label}触发器`);
  const value = toInline(boxWithinTrigger(content, view, triggerBox, `${label}内容区`));
  const icons = affixes
    .map(icon => toInline(boxWithinTrigger(icon, view, triggerBox, `${label}图标`)))
    .sort((first, second) => first.start - second.start);
  if (icons.some((icon, index) => index > 0 && icon.start < icons[index - 1].end)) {
    throw new Error(`${label}同时显示的尾部图标重叠`);
  }
  return {
    endInset: toInline(triggerBox).end - border - Math.max(...icons.map(icon => icon.end)),
    contentGap: icons[0].start - value.end,
  };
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

/** Measure the current rendered state of a bordered Select trigger. */
export function assertSelectTriggerSpacing({ actual, reference, minimum }) {
  if (Boolean(reference) === Boolean(minimum)) {
    throw new Error('需要一个独立同状态参照或已确认的间距基准');
  }
  let baseline = minimum;
  if (reference) {
    if (reference.trigger === actual.trigger || reference.trigger?.ownerDocument !== actual.trigger?.ownerDocument) {
      throw new Error('参照需为同一页面的独立选择器');
    }
    baseline = measure(reference, '参照');
  }
  if (![baseline.endInset, baseline.contentGap].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('参照或项目基准的图标内边距和内容间距均须为正数');
  }
  const measured = measure(actual, '实际');
  requireSpacing(measured, baseline, '实际');
  return measured;
}
