import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guide = readFileSync(new URL(
  '../skills/canvas-table-integration/references/make-field-display-patterns.md',
  import.meta.url,
), 'utf8');
const tagSection = guide.split(/^#{1,3} /m).find(section => section.startsWith('Compact Tag Width\n'));
const example = tagSection?.match(/^```js\n([\s\S]+?)\n```$/m)?.[1];
assert.ok(example, 'the Canvas field display guide must include an executable compact Tag width example');
const { renderLabelTag } = await import(`data:text/javascript,${encodeURIComponent(example)}`);

class ShapeProbe {
  children = [];

  constructor(options) {
    this.options = options;
  }

  addChild(shape) {
    this.children.push(shape);
  }
}

const expectedFont = '400 12px sans-serif';

function drawTag({ label, textWidth, availableWidth, shorten }) {
  const group = new ShapeProbe();
  const width = renderLabelTag(group, label, {
    availableWidth,
    x: 8,
    cellHeight: 40,
    background: '#eef4ff',
    color: '#1677ff',
  }, {
    RectShape: ShapeProbe,
    TextShape: ShapeProbe,
    getTextWidth(text, font) {
      assert.equal(text, label);
      assert.equal(font, expectedFont);
      return textWidth;
    },
    textEllipsis(text, maxWidth, font) {
      assert.equal(text, label);
      assert.equal(font, expectedFont);
      assert.ok(shorten, 'text that fits must be drawn without truncation');
      return shorten(maxWidth);
    },
  });
  return { width, shapes: group.children };
}

test('the Skill entry preserves the general overflow tooltip rule alongside Tag sizing', () => {
  const skill = readFileSync(new URL('../skills/canvas-table-integration/SKILL.md', import.meta.url), 'utf8');
  const quickStart = skill.match(/^10\. For Make schema tables.*$/m)?.[0] ?? '';
  assert.match(quickStart, /#compact-tag-width\)/);
  assert.match(quickStart, /tooltip is enabled by default only for ellipsized overflow or hidden `\+N` content/);
});

test('a short Tag keeps its background width when the column grows', () => {
  const horizontalCellInsets = 16;
  for (const columnWidth of [120, 240]) {
    const { width, shapes } = drawTag({
      label: '差旅',
      textWidth: 24,
      availableWidth: columnWidth - horizontalCellInsets,
    });
    assert.equal(width, 40);
    assert.equal(shapes.length, 1);
    assert.equal(shapes[0].options.attrs.width, 40);
    const label = shapes[0].children[0].options;
    assert.equal(label.attrs.text, '差旅');
    assert.equal(label.attrs.maxWidth, 24);
    assert.equal(label.tooltip, undefined);
  }
});

test('a Tag with fractional text width stays visible at its exact fit and in wider cells', () => {
  for (const availableWidth of [22.2, 104, 224]) {
    const { width, shapes } = drawTag({ label: 'A', textWidth: 6.2, availableWidth });
    assert.equal(width, 22.2);
    assert.equal(shapes.length, 1);
    assert.equal(shapes[0].options.attrs.width, 22.2);
    const label = shapes[0].children[0].options;
    assert.equal(label.attrs.text, 'A');
    assert.equal(label.attrs.maxWidth, 6.2);
    assert.equal(label.tooltip, undefined);
  }
});

test('a long Tag draws the returned ellipsis text and retains the original label in its tooltip', () => {
  const label = '财务管理与共享服务中心';
  const { width, shapes } = drawTag({
    label,
    textWidth: 132,
    availableWidth: 44,
    shorten(maxWidth) {
      assert.equal(maxWidth, 28);
      return { isOverflow: true, text: '财...' };
    },
  });
  assert.equal(width, 44);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].options.attrs.width, 44);
  const labelOptions = shapes[0].children[0].options;
  assert.equal(labelOptions.attrs.text, '财...');
  assert.equal(labelOptions.attrs.maxWidth, 28);
  assert.equal(labelOptions.attrs.fontSize, 12);
  assert.equal(labelOptions.attrs.fontWeight, 400);
  assert.equal(labelOptions.attrs.fontFamily, 'sans-serif');
  assert.equal(labelOptions.tooltip, label);
});

test('an empty ellipsis result skips the entire Tag even with positive background space', () => {
  const rendered = drawTag({
    label: '差旅',
    textWidth: 24,
    availableWidth: 20,
    shorten(maxWidth) {
      assert.equal(maxWidth, 4);
      return { isOverflow: true, text: '' };
    },
  });
  assert.deepEqual(rendered, { width: 0, shapes: [] });
});

test('no remaining text space skips the Tag before calling the ellipsis helper', () => {
  for (const availableWidth of [-4, 0, 16]) {
    assert.deepEqual(drawTag({ label: '差旅', textWidth: 24, availableWidth }), { width: 0, shapes: [] });
  }
});
