// 供宿主浏览器测试使用。采样真实手机页面及已经打开的候选弹层。
import { isRecordElementVisible } from './record-surface-acceptance.mjs';

const targetNames = ['host', 'action', 'link', 'field', 'portal', 'portalAction'];
const brandActions = ['action', 'portalAction'];
const fixedStyles = [
  'display', 'position', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  'boxShadow', 'backgroundImage',
];
const coordinates = ['x', 'y', 'width', 'height'];
const sessionProperties = ['recordId', 'draft', 'selection', 'requests'];

function verify(condition, message) {
  if (!condition) throw new Error(`[mobile-brand-switch] ${message}`);
}

function insetEdgeColor(boxShadow) {
  const inset = /(^|\s)inset(?=\s|$)/i;
  const geometry = /(^|\s)0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+1px(?=\s|$)/i;
  if (!inset.test(boxShadow) || !geometry.test(boxShadow)) return;
  return boxShadow.replace(inset, ' ').replace(geometry, ' ').trim();
}

function sameActionShadow(document, original, current, primary) {
  // Treat only the package's single, zero-blur 1px inset shadow as an edge.
  // Parsing the remainder as a CSS color rejects extra layers and decorations.
  const originalColor = insetEdgeColor(original);
  const currentColor = insetEdgeColor(current);
  if (!originalColor || !currentColor) return original === current;
  const [before, after, transparent] = readColors(document, [originalColor, currentColor, 'transparent']);
  if (!before || !after) return original === current;
  // Custom neutral edges may stay fixed. A transparent default edge or an
  // edge that changes color must resolve to the active plan's primary.
  return after === primary || (before !== transparent && before === after);
}

function snapshot(targets) {
  const document = targets.host?.ownerDocument;
  const window = document?.defaultView;
  verify(window, '宿主需要真实文档');
  for (const key of targetNames) {
    const element = targets[key];
    verify(element instanceof window.Element && element.ownerDocument === document && element.isConnected,
      `${key} 必须是同一文档中已挂载的元素`);
  }
  const { host, action, link, field, portal, portalAction } = targets;
  verify([action, link, field].every(element => element !== host && host.contains(element)),
    '主按钮、链接与字段必须来自当前手机宿主');
  verify(!host.contains(portal) && !portal.contains(host)
    && portalAction !== portal && portal.contains(portalAction),
    'portal 必须在宿主子树之外，portalAction 必须位于实际打开的候选弹层内');

  return Object.fromEntries(targetNames.map(key => {
    const element = targets[key];
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    verify(isRecordElementVisible(element)
      && coordinates.every(name => Number.isFinite(rect[name]))
      && rect.width > 0 && rect.height > 0, `${key} 需要可见元素和真实布局`);
    const properties = ['host', 'field', 'portal'].includes(key)
      ? [...fixedStyles, 'backgroundColor', 'color'] : fixedStyles;
    const fixed = Object.fromEntries(properties.map(name => [name, style[name]]));
    const geometry = Object.fromEntries(coordinates.map(name => [name, rect[name]]));
    return [key, { element, fixed, geometry, color: style.color, backgroundColor: style.backgroundColor }];
  }));
}

function readColors(document, values) {
  const probe = document.createElement('span');
  probe.style.setProperty('display', 'none', 'important');
  document.body.append(probe);
  try {
    return values.map(value => {
      if (typeof value !== 'string' || !value.trim()
        || /^(?:currentcolor|inherit|initial|unset|revert(?:-layer)?)$|\b(?:var|env|attr)\(/i.test(value.trim())) return;
      probe.style.removeProperty('color');
      probe.style.setProperty('color', value, 'important');
      if (probe.style.color) return document.defaultView.getComputedStyle(probe).color;
    });
  } finally {
    probe.remove();
  }
}

function expectedColors(plans, document) {
  // 仅统一 CSSOM 表达。期望来自测试固定方案，独立于宿主投影、变量及实际按钮。
  const keys = ['primary', 'onPrimary', 'link'];
  return plans.map(plan => {
    const values = readColors(document, keys.map(key => plan[key]));
    return Object.fromEntries(keys.map((key, index) => {
      verify(values[index], `测试方案的 ${key} 需要独立的已解析 CSS 颜色`);
      return [key, values[index]];
    }));
  });
}

function verifyPreservation(originalNodes, session, currentNodes, currentSession, phase) {
  for (const key of sessionProperties) {
    verify(currentSession[key] === session[key], `${phase} ${key} 改变`);
  }
  for (const key of targetNames) {
    verify(currentNodes[key].element === originalNodes[key], `${phase} ${key} 被重新挂载`);
  }
}

/** 比较默认手机基线与同一次挂载的方案 A → B → A。 */
export async function assertMobileBrandSwitch({ plans, applyDesign, readTargets, readSession, settle }) {
  verify(Array.isArray(plans) && plans.length === 2 && plans.every(plan => plan?.design != null)
    && plans[0].design !== plans[1].design, '需要两份不同的固定设计方案');
  const originalNodes = { ...readTargets() };
  const session = { ...readSession() };
  verify(['recordId', 'draft', 'selection'].every(key => typeof session[key] === 'string' && session[key].length > 0)
    && Number.isSafeInteger(session.requests) && session.requests >= 0,
    '基线需要当前记录、未保存输入、弹层草稿及业务请求计数');

  await applyDesign(null);
  await settle();
  const baseline = snapshot(readTargets());
  verifyPreservation(originalNodes, session, baseline, readSession(), '默认基线');

  const document = baseline.host.element.ownerDocument;
  const colors = expectedColors(plans, document);
  verify(colors[0].primary !== colors[1].primary && colors[0].link !== colors[1].link,
    '两份测试方案应选不同主色和链接色');

  for (const [index, phase] of [[0, 'A'], [1, 'B'], [0, '返回 A']]) {
    await applyDesign(plans[index].design);
    await settle();
    const current = snapshot(readTargets());
    verifyPreservation(originalNodes, session, current, readSession(), phase);
    const expected = colors[index];
    for (const key of targetNames) {
      const original = baseline[key];
      const actual = current[key];
      for (const [property, value] of Object.entries(original.fixed)) {
        const actualValue = actual.fixed[property];
        const matches = property === 'boxShadow' && brandActions.includes(key)
          ? sameActionShadow(document, value, actualValue, expected.primary)
          : actualValue === value;
        verify(matches, `${phase} ${key} ${property} 偏离手机基线或方案品牌色`);
      }
      for (const property of coordinates) {
        verify(Math.abs(actual.geometry[property] - original.geometry[property]) <= 0.5,
          `${phase} ${key} ${property} 偏离手机基线`);
      }
    }
    for (const key of brandActions) {
      verify(current[key].backgroundColor === expected.primary, `${phase} ${key} backgroundColor 与方案主色不符`);
      verify(current[key].color === expected.onPrimary, `${phase} ${key} color 与方案主按钮文字色不符`);
    }
    verify(current.link.color === expected.link, `${phase} link color 与方案链接色不符`);
  }
}
