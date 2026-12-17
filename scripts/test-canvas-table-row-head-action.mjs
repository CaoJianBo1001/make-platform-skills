import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skillRoot = new URL('../skills/canvas-table-integration/', import.meta.url);
const guide = readFileSync(new URL('references/row-head-action-patterns.md', skillRoot), 'utf8');
const skill = readFileSync(new URL('SKILL.md', skillRoot), 'utf8');

function moduleUrl(source) {
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

const svgAsset = new URL('assets/row-detail/expand.svg', skillRoot);
const expandIconUrl = '/assets/expand.svg';
const modules = new Map([
  ['react', moduleUrl(`
    let state;
    export const createElement = (type, props, ...children) => ({ type, props, children });
    export const useState = initial => [state ??= initial, next => { state = next; }];
  `)],
  ['@qfei-design/canvas-table', moduleUrl(`
    export class RectShape {
      children = [];
      handlers = new Map();
      constructor(options) { this.options = options; }
      addChild(shape) { this.children.push(shape); }
      on(event, handler) { this.handlers.set(event, handler); }
    }

    export class ImgShape {
      constructor(options) { this.options = options; }
    }

    export const globalEventBus = {
      handlers: new Map(),
      onWithNamespace(type, namespace, handler) {
        const key = namespace + ':' + type;
        this.handlers.set(key, handler);
        return () => this.handlers.delete(key);
      },
    };
  `)],
]);

async function loadExample() {
  const section = guide.split(/^## /m).find(part => part.startsWith('2. Basic open-detail icon\n'));
  const example = section?.match(/^```js\n([\s\S]+?)\n```$/m)?.[1];
  assert.ok(example, 'the guide must include an executable row-detail example');
  const source = example.replace(/from '([^']+)'/g, (_, specifier) => {
    const url = specifier === './icons/expand.svg?raw'
      ? moduleUrl(`export default ${JSON.stringify(readFileSync(svgAsset, 'utf8'))};`)
      : modules.get(specifier);
    assert.ok(url, `unexpected example import ${specifier}`);
    return `from ${JSON.stringify(url)}`;
  });
  return import(moduleUrl(source));
}

test('the default row-head action refers to the official Lucide Expand asset', () => {
  const quickStart = skill.match(/^7\. Enable table row defaults.*$/m)?.[0] ?? '';
  assert.match(quickStart, /\(references\/row-head-action-patterns\.md\)/);
  assert.match(guide, /\[Lucide Expand\]\(https:\/\/lucide\.dev\/icons\/expand\)/);
});

test('new Canvas installs and the themed handoffs use the verified 1.3.8 release', () => {
  const preflight = skill.split('## Pre-flight check\n')[1]?.split('\n## ')[0] ?? '';
  const release = '@qfei-design/canvas-table@1.3.8';
  for (const [install, exact] of [['corepack pnpm add', '--save-exact'], ['pnpm add', '--save-exact'], ['yarn add', '--exact'], ['npm install', '--save-exact']]) {
    assert.ok(preflight.includes(`\`${install} ${release} ${exact}\``), `expected the exact release in ${install}`);
  }
  assert.match(skill, /business-row-color contract[^\n]*Resolve `\^1\.3\.1`/);
  assert.ok(readFileSync(new URL('../../README.md', skillRoot), 'utf8').includes(release));

  for (const path of [
    '../makeui/references/public-component-theme.md',
    '../makeui/assets/public-theme/README.md',
    '../make-app-approval/SKILL.md',
    '../make-app-approval/references/package-and-list.md',
    '../make-app-approval/references/verification.md',
  ]) {
    const guidance = readFileSync(new URL(path, skillRoot), 'utf8');
    assert.match(guidance, /1\.3\.8/, `expected the current theme baseline in ${path}`);
  }
  const approval = readFileSync(new URL('../make-app-approval/references/package-and-list.md', skillRoot), 'utf8');
  assert.match(approval, /`\^1\.3\.2` peer/);
});

test('row-color troubleshooting uses the verified upgrade instructions', () => {
  const pitfalls = readFileSync(new URL('references/common-pitfalls.md', skillRoot), 'utf8');
  const upgrade = pitfalls.split('\n').find(line => line.includes('older than CanvasTable 1.3.1')) ?? '';
  assert.match(upgrade, /\]\(\.\.\/SKILL\.md#pre-flight-check\)/);
  assert.doesNotMatch(upgrade, /@qfei-design\/canvas-table@\^1\.3\.1/);
});

test('desktop actions route Canvas installs to the main preflight and keep the compatibility floor', () => {
  const actionsEntry = readFileSync(new URL('../make-app-actions/SKILL.md', skillRoot), 'utf8');
  const actionsGuide = readFileSync(new URL('../make-app-actions/references/package-integration.md', skillRoot), 'utf8');
  assert.match(actionsEntry, /\]\(\.\.\/canvas-table-integration\/SKILL\.md#pre-flight-check\)/);
  assert.match(actionsGuide, /\]\(\.\.\/\.\.\/canvas-table-integration\/SKILL\.md#pre-flight-check\)/);
  assert.doesNotMatch(actionsGuide, /^@qfei-design\/canvas-table@\^1\.3\.1\s*$/m);
  assert.match(actionsGuide, /Verify `@qfei-design\/canvas-table` satisfies `\^1\.3\.1`/);
});

test('makeui routes the row-head detail action to the CanvasTable contract', () => {
  const listGuide = readFileSync(new URL('../makeui/references/list-page-layout.md', skillRoot), 'utf8');
  assert.match(listGuide, /\]\(\.\.\/\.\.\/canvas-table-integration\/references\/row-head-action-patterns\.md\)/);
  assert.doesNotMatch(listGuide, /keyboard focus reveals the detail icon/);
  const makeui = readFileSync(new URL('../makeui/SKILL.md', skillRoot), 'utf8');
  const track = readFileSync(new URL('references/track-workflows.md', skillRoot), 'utf8');
  const fieldGuide = readFileSync(new URL('references/make-field-display-patterns.md', skillRoot), 'utf8');
  assert.match(makeui, /\]\(\.\.\/canvas-table-integration\/references\/row-head-action-patterns\.md\)/);
  assert.match(track, /\]\(row-head-action-patterns\.md\)/);
  assert.match(fieldGuide, /\]\(row-head-action-patterns\.md\)/);
  assert.match(skill, /field-value tooltip is enabled by default only/);
});

test('the Canvas hit area uses a single host tooltip and opens just the clicked record', async () => {
  const { createOpenDetailRowHeadSuffix, createHostRowDetailTooltip } = await loadExample();
  const row = { id: 'record-1' };
  const openedRows = [];
  const shapes = [];
  const hints = [];
  const suffix = createOpenDetailRowHeadSuffix({
    openDetail: record => openedRows.push(record),
    iconSrc: expandIconUrl,
    tooltip: createHostRowDetailTooltip(hint => hints.push(hint)),
  });
  const group = { addChild: shape => shapes.push(shape) };
  suffix.render({ group, x: 12, height: 18, rowData: row });

  assert.equal(suffix.enabled, true);
  assert.equal(suffix.width, 18);
  assert.equal(shapes.length, 1);
  const [hitArea] = shapes;
  assert.equal(hitArea.options.tooltip, undefined);
  assert.equal(hitArea.children.length, 1);
  const [icon] = hitArea.children;
  assert.equal(icon.options.attrs.img, expandIconUrl);
  assert.equal(icon.options.pointerEventsNone, true);
  assert.equal(icon.options.tooltip, undefined);

  hitArea.handlers.get('mouseenter')({ event: { clientX: 21, clientY: 34 } });
  assert.deepEqual(hints, [{ label: '查看详情', x: 21, y: 34 }]);
  let stoppedEvents = 0;
  const event = { stopPropagation: () => { stoppedEvents += 1; } };
  hitArea.handlers.get('mousedown')(event);
  assert.equal(stoppedEvents, 1);
  assert.deepEqual(openedRows, []);
  hitArea.handlers.get('click')(event);
  assert.equal(stoppedEvents, 2);
  assert.deepEqual(hints, [{ label: '查看详情', x: 21, y: 34 }, null]);
  assert.deepEqual(openedRows, [row]);
});

test('the host tooltip clears stale hover, scroll, click and disposal', async () => {
  const { attachHostRowDetailTooltip, createOpenDetailRowHeadSuffix, createHostRowDetailTooltip } = await loadExample();
  const { globalEventBus } = await import(modules.get('@qfei-design/canvas-table'));
  const hints = [];
  const tooltip = createHostRowDetailTooltip(hint => hints.push(hint));
  const table = {
    canvas: Object.assign(new EventTarget(), { ownerDocument: { defaultView: null } }),
    tableId: 'legacy-table',
  };
  const detach = attachHostRowDetailTooltip(table, tooltip);
  const openedRows = [];
  const records = [{ id: 'first' }, { id: 'second' }];
  const suffix = createOpenDetailRowHeadSuffix({
    openDetail: record => openedRows.push(record),
    iconSrc: expandIconUrl,
    tooltip,
  });
  const shapes = [];
  const group = { addChild: shape => shapes.push(shape) };
  for (const rowData of records) suffix.render({ group, x: 12, height: 18, rowData });
  const [first, second] = shapes;

  assert.ok(shapes.every(shape => shape.options.tooltip === undefined));
  first.handlers.get('mouseenter')({ event: { clientX: 23, clientY: 42 } });
  assert.deepEqual(hints.at(-1), { label: '查看详情', x: 23, y: 42 });
  second.handlers.get('mouseenter')({ event: { clientX: 24, clientY: 43 } });
  first.handlers.get('mouseleave')();
  assert.deepEqual(hints.at(-1), { label: '查看详情', x: 24, y: 43 });
  globalEventBus.handlers.get('legacy-table:scroll:change')();
  assert.equal(hints.at(-1), null);
  second.handlers.get('mouseenter')({});
  assert.equal(hints.at(-1), null);
  second.handlers.get('mouseenter')({ event: { clientX: 24, clientY: 43 } });
  globalEventBus.handlers.get('legacy-table:canvas:resize')();
  assert.equal(hints.at(-1), null);
  second.handlers.get('mouseenter')({ event: { clientX: 24, clientY: 43 } });
  table.canvas.dispatchEvent(new Event('mouseleave'));
  assert.equal(hints.at(-1), null);
  second.handlers.get('mouseenter')({ event: { clientX: 24, clientY: 43 } });
  second.handlers.get('click')({});
  assert.equal(hints.at(-1), null);
  assert.deepEqual(openedRows, [records[1]]);
  first.handlers.get('mouseenter')({ event: { clientX: 23, clientY: 42 } });
  detach();
  assert.equal(globalEventBus.handlers.size, 0);
  assert.equal(hints.at(-1), null);
  first.handlers.get('mouseenter')({ event: { clientX: 23, clientY: 42 } });
  assert.equal(hints.at(-1), null);
});

test('fold and actual canvas size changes clear only the owning grouped hint', async () => {
  const { attachHostRowDetailTooltip, createHostRowDetailTooltip } = await loadExample();
  const { globalEventBus } = await import(modules.get('@qfei-design/canvas-table'));
  const observers = [];
  class MutationObserver {
    constructor(notify) {
      this.notify = notify;
      observers.push(this);
    }
    observe(canvas, options) { this.observation = { canvas, options }; }
    disconnect() { this.disconnected = true; }
  }

  function mount(tableId) {
    const canvas = Object.assign(new EventTarget(), {
      ownerDocument: { defaultView: { MutationObserver } },
    });
    const hints = [];
    const tooltip = createHostRowDetailTooltip(hint => hints.push(hint));
    const detach = attachHostRowDetailTooltip({ canvas, tableId }, tooltip);
    return { canvas, hints, tooltip, detach };
  }

  const grouped = mount('grouped-table');
  const other = mount('other-table');
  try {
    const shape = {};
    const pointer = { clientX: 61, clientY: 92 };
    grouped.tooltip.show(shape, pointer);
    other.tooltip.show({}, pointer);
    const fold = globalEventBus.handlers.get('grouped-table:group:expand');
    assert.ok(fold, 'subscribe to the grouped root expansion event');
    fold(['team A'], false);
    assert.equal(grouped.hints.at(-1), null);
    assert.equal(other.hints.at(-1).label, '查看详情');

    grouped.tooltip.show(shape, pointer);
    const observer = observers.find(item => item.observation?.canvas === grouped.canvas);
    assert.ok(observer, 'watch the actual canvas without relying on a package resize event');
    assert.deepEqual(observer.observation.options, { attributes: true, attributeFilter: ['width', 'height'] });
    observer.notify([{ type: 'attributes', target: grouped.canvas, attributeName: 'height' }]);
    assert.equal(grouped.hints.at(-1), null);
    assert.equal(other.hints.at(-1).label, '查看详情');
  } finally {
    grouped.detach();
    other.detach();
  }
  assert.equal(observers.length, 2);
  assert.ok(observers.every(observer => observer.disconnected));
  assert.equal(globalEventBus.handlers.size, 0);
});

test('the shipped Expand resolves a real stroke without repainting the hit area on hover', async () => {
  const { createExpandIconSrc, createOpenDetailRowHeadSuffix, createHostRowDetailTooltip } = await loadExample();
  const svg = src => decodeURIComponent(src.split(',')[1]);
  const foreground = svg(createExpandIconSrc()).match(/stroke="#([\da-f]{6})"/i)?.[1];
  assert.ok(foreground, 'the unthemed icon must use a concrete foreground');
  const luminance = hex => [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
    const channel = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16) / 255;
    return total + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  for (const background of ['ffffff', 'f2f3f5', 'e8f3ff', '262626']) {
    const values = [luminance(foreground), luminance(background)];
    const ratio = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
    assert.ok(ratio >= 3, `Expand contrast on #${background} is ${ratio.toFixed(3)}:1`);
  }
  const iconSrc = createExpandIconSrc('#f5f5f5');
  assert.match(svg(iconSrc), /stroke="#f5f5f5"/);
  assert.doesNotMatch(svg(iconSrc), /currentColor/);
  assert.match(readFileSync(new URL('assets/row-detail/LICENSE', skillRoot), 'utf8'), /Lucide/);

  const suffix = createOpenDetailRowHeadSuffix({
    openDetail() {}, iconSrc, tooltip: createHostRowDetailTooltip(() => {}),
  });
  const group = { addChild: shape => {
    assert.equal(shape.options.attrs.fill, 'transparent');
    assert.equal(shape.children[0].options.attrs.img, iconSrc);
    shape.handlers.get('mouseenter')({ event: { clientX: 12, clientY: 34 } });
    shape.handlers.get('mouseleave')();
    assert.equal(shape.options.attrs.fill, 'transparent');
  } };
  suffix.render({ group, x: 12, height: 18, rowData: {} });
});

test('the keyboard chooser selects a real record and disables removed and empty targets', async () => {
  const { ScopedRecordDetailAccess } = await loadExample();
  const records = [
    { id: 'first', label: '第一条' },
    { id: 'second', label: '第二条（只读）' },
  ];
  const openedRows = [];
  const openDetail = record => openedRows.push(record);
  const render = rows => ScopedRecordDetailAccess({
    records: rows, recordScopeKey: 'query', iconSrc: expandIconUrl, openDetail,
  });
  const [label, buttonBefore] = render(records).children;
  const select = label.children.find(child => child.type === 'select');
  assert.ok(select);
  assert.ok(select.children.flat().some(option => option.props.value === 'second'));
  assert.equal(buttonBefore.props['aria-disabled'], true);
  assert.equal(buttonBefore.props.tabIndex, -1);
  assert.equal(buttonBefore.props.style.opacity, 0.55);
  buttonBefore.props.onClick();
  select.props.onChange({ currentTarget: { value: 'second' } });

  const [, button] = render(records).children;
  assert.equal(button.type, 'button');
  assert.equal(button.props.type, 'button');
  assert.equal(button.props['aria-disabled'], false);
  assert.equal(button.props.tabIndex, undefined);
  assert.equal(button.props['aria-label'], '查看详情');
  assert.equal(button.props.title, '查看详情');
  assert.equal(button.props.style.backgroundColor, 'transparent');
  assert.equal(button.children[0].props.src, expandIconUrl);
  assert.equal(button.children[0].props.alt, '');
  button.props.onClick();
  assert.deepEqual(openedRows, [records[1]]);

  for (const nextRows of [[records[0]], []]) {
    const [nextLabel, nextButton] = render(nextRows).children;
    assert.equal(nextLabel.children.find(child => child.type === 'select').props.value, '');
    assert.equal(nextButton.props['aria-disabled'], true);
    assert.equal(nextButton.props.tabIndex, -1);
    nextButton.props.onClick();
  }
  assert.deepEqual(openedRows, [records[1]]);
});

test('the same chooser clears selection on query changes without a keyed remount or stale revival', async () => {
  const { ScopedRecordDetailAccess } = await loadExample();
  const records = [{ id: 'shared-id', label: '可见记录' }];
  const props = { records, iconSrc: expandIconUrl, openDetail() {} };
  const scope = recordScopeKey => ScopedRecordDetailAccess({ ...props, recordScopeKey });
  const select = tree => tree.children[0].children.find(child => child.type === 'select');
  const first = scope('A');
  select(first).props.onChange({ currentTarget: { value: 'shared-id' } });
  assert.equal(select(scope('A')).props.value, 'shared-id');
  const second = scope('B');
  assert.equal(select(second).type, select(first).type);
  assert.equal(select(second).props.value, '');
  assert.equal(select(scope('A')).props.value, '');

  const hostExample = guide.match(/```tsx\n([\s\S]*?)\n```/)?.[1] ?? '';
  assert.match(hostExample, /<ScopedRecordDetailAccess\s+recordScopeKey=\{recordScopeKey\}/);
  assert.match(hostExample, /<ScopedRecordDetailAccess[\s\S]*<CanvasTable/);
});

test('a linked summary keeps ordinary cell activation separate from detail and batch actions', () => {
  assert.match(guide, /linked summary.*read-only cell.*record ID.*without opening/i);
  assert.match(guide, /record-detail-acceptance\.md#列表与联动摘要/);
});
