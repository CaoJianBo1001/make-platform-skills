import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const flags = new Map();
for (const argument of process.argv.slice(2)) {
  const match = /^--(skill|dependencies)=(.+)$/.exec(argument);
  if (!match || flags.has(match[1])) throw new Error(`Invalid explicit option: ${argument}`);
  const directory = resolve(match[2]);
  if (!existsSync(directory)) throw new Error(`Missing ${match[1]} directory: ${directory}`);
  flags.set(match[1], directory);
}
const skill = flags.get('skill') ?? resolve(import.meta.dirname, '../skills/makeui');
const directory = join(skill, 'scripts');
const filename = join(directory, 'record-surface-acceptance.mjs');
const declaration = join(directory, 'record-surface-acceptance.d.mts');
const browserAssets = join(skill, 'assets', 'record-page-patterns');
const browserFilename = 'record-detail-browser-acceptance.mjs';
const browserDeclaration = 'record-detail-browser-acceptance.d.mts';
const { assertRecordDetailPresentation } = await import(pathToFileURL(filename));

const design = (detailOpening = 'wide-drawer', widths) => ({
  choices: { detailOpening },
  ...(widths ? { layout: { structure: { widths } } } : {}),
});
const rectangle = (left, width, height = 800) => ({ left, right: left + width, top: 0, bottom: height, width, height });

// Deterministic DOM/style/rectangle substitutes test the guard logic, not browser layout.
function fixture({ choice = 'wide-drawer', viewport = 1256, width = 960, dialog = true, widths } = {}) {
  class Element {
    constructor(parent = null) {
      this.parentElement = parent;
      this.ownerDocument = document;
      this.isConnected = true;
      this.style = { display: 'block', visibility: 'visible', opacity: '1', contentVisibility: 'visible',
        width: `${width}px`, boxSizing: 'border-box', paddingLeft: '0px', paddingRight: '0px',
        borderLeftWidth: '0px', borderRightWidth: '0px' };
      this.box = rectangle(viewport - width, width);
      this.role = null;
    }
    getBoundingClientRect() { return this.box; }
    getAttribute(name) { return name === 'role' ? this.role : null; }
    closest(selector) {
      // This substitute only models explicit-role containers; native selectors use real DOM below.
      const selectors = selector.split(',').map(value => value.trim());
      for (let current = this; current; current = current.parentElement) {
        if (selectors.includes('[role="dialog"]') && current.role === 'dialog') return current;
      }
      return null;
    }
  }
  const document = { defaultView: { innerWidth: viewport, innerHeight: 900, Element, getComputedStyle: (element) => element.style } };
  const parent = new Element();
  const surface = new Element(parent);
  if (dialog) surface.role = 'dialog';
  return { input: { design: design(choice, widths), mode: 'detail', presentation: 'desktop', surface }, surface, parent, document, Element };
}

// JSDOM supplies real Element/HTMLDialogElement, closest and computed styles, but no layout engine.
// Rectangle substitutes isolate container classification; these checks do not prove browser geometry.
function realDomFixture({ choice = 'wide-drawer', viewport = 1256, width = 960, container = 'native' } = {}) {
  const require = createRequire(join(flags.get('dependencies'), '__record_surface_native_dom__.cjs'));
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<main></main>');
  const document = dom.window.document;
  Object.defineProperty(dom.window, 'innerWidth', { value: viewport });
  Object.defineProperty(dom.window, 'innerHeight', { value: 900 });
  const outer = document.createElement(container === 'native' ? 'dialog' : 'section');
  if (container === 'native') outer.open = true;
  if (container === 'role') outer.setAttribute('role', 'dialog');
  outer.style.cssText = `position:fixed;right:0;top:0;width:${width}px;height:800px;padding:0;border:0;box-sizing:border-box;margin:0`;
  const content = document.createElement('section');
  content.textContent = '实际记录详情';
  content.style.cssText = `width:${width - 32}px;height:700px;box-sizing:border-box`;
  outer.append(content);
  document.querySelector('main').append(outer);
  for (const node of [outer, content]) {
    node.getBoundingClientRect = () => {
      const measuredWidth = parseFloat(node.style.width);
      return rectangle(viewport - measuredWidth, measuredWidth);
    };
  }
  return { dom, outer, content, input: { design: design(choice), mode: 'detail', presentation: 'desktop', surface: outer } };
}

const realDomOptions = {
  skip: flags.has('dependencies') ? false : 'explicit --dependencies not provided; real DOM checks skipped, no browser claim',
};

test('page rejects an open native dialog and its content without requiring an explicit role', realDomOptions, () => {
  const current = realDomFixture({ choice: 'page' });
  try {
    assert.ok(current.outer instanceof current.dom.window.HTMLDialogElement);
    assert.equal(current.outer.open, true);
    assert.equal(current.outer.hasAttribute('role'), false);
    for (const surface of [current.outer, current.content]) {
      assert.throws(() => assertRecordDetailPresentation({ ...current.input, surface }), /页面.*dialog/);
    }
  } finally { current.dom.window.close(); }
});

test('standard and wide drawers accept an open native dialog or its content at the saved viewport width', realDomOptions, () => {
  for (const [choice, viewport, width] of [
    ['drawer', 1256, 560], ['wide-drawer', 1256, 960],
    ['drawer', 768, 560], ['wide-drawer', 768, 675.84],
  ]) {
    const current = realDomFixture({ choice, viewport, width });
    try {
      for (const presentation of ['desktop', 'tablet']) {
        for (const surface of [current.outer, current.content]) {
          const evidence = assertRecordDetailPresentation({ ...current.input, presentation, surface });
          assert.equal(evidence.kind, 'drawer');
          assert.equal(evidence.expectedWidth, width);
          assert.equal(evidence.actualWidth, width);
        }
      }
    } finally { current.dom.window.close(); }
  }
});

test('real ordinary pages and explicit-role containers retain their original classification', realDomOptions, () => {
  for (const container of ['page', 'role']) {
    const current = realDomFixture({ choice: container === 'page' ? 'page' : 'wide-drawer', container });
    try {
      for (const surface of [current.outer, current.content]) {
        assert.equal(assertRecordDetailPresentation({ ...current.input, surface }).kind, container === 'page' ? 'page' : 'drawer');
        const otherDesign = design(container === 'page' ? 'wide-drawer' : 'page');
        assert.throws(() => assertRecordDetailPresentation({ ...current.input, design: otherDesign, surface }), /页面|抽屉/);
      }
    } finally { current.dom.window.close(); }
  }
});

test('native dialog recognition preserves wrong-width and hidden-container failures', realDomOptions, () => {
  const current = realDomFixture();
  try {
    for (const surface of [current.outer, current.content]) {
      current.outer.style.width = '560px';
      assert.throws(() => assertRecordDetailPresentation({ ...current.input, surface }), /960|宽度/);
      current.outer.style.width = '960px';
      current.outer.style.display = 'none';
      assert.throws(() => assertRecordDetailPresentation({ ...current.input, surface }), /可见/);
      current.outer.style.display = '';
    }
  } finally { current.dom.window.close(); }
});

test('ordinary desktop/tablet detail compares the original choice against measured drawer widths', () => {
  for (const [choice, viewport, width] of [
    ['wide-drawer', 1256, 960], ['drawer', 1256, 560],
    ['wide-drawer', 1000, 880], ['drawer', 1000, 560],
    ['wide-drawer', 768, 675.84], ['drawer', 768, 560],
  ]) {
    const { input } = fixture({ choice, viewport, width });
    for (const presentation of ['desktop', 'tablet']) {
      const result = assertRecordDetailPresentation({ ...input, presentation });
      assert.equal(result.kind, 'drawer');
      assert.equal(result.expectedWidth, width);
      assert.equal(result.actualWidth, width);
      assert.equal(result.viewportWidth, viewport);
    }
  }
});

test('a selected wide drawer rendered as 560px or a default 60% drawer cannot pass', () => {
  for (const width of [560, 1256 * 0.6]) {
    assert.throws(() => assertRecordDetailPresentation(fixture({ width }).input), /960|宽度/);
  }
});

test('custom plan dimensions are respected without mutating the saved plan', () => {
  const { input } = fixture({ width: 720, widths: { drawer: 420, wideDrawer: 720 } });
  const original = structuredClone(input.design);
  assert.equal(assertRecordDetailPresentation(input).expectedWidth, 720);
  assert.deepEqual(input.design, original);
  for (const width of [0, -1, NaN, Infinity, '960']) {
    const bad = fixture({ widths: { wideDrawer: width } });
    assert.throws(() => assertRecordDetailPresentation(bad.input), /方案.*宽度|正数/);
  }
});

test('missing/system/unknown choices cannot masquerade as an explicit selection passing', () => {
  const { input } = fixture();
  for (const plan of [undefined, null, {}, { choices: {} }, design('system'), design('modal')]) {
    assert.throws(() => assertRecordDetailPresentation({ ...input, design: plan }), /方案|显式|选择/);
  }
});

test('create/edit, approval and phone workflows cannot be validated as ordinary PC detail', () => {
  const { input } = fixture();
  for (const mode of [undefined, 'create', 'edit', 'task']) {
    assert.throws(() => assertRecordDetailPresentation({ ...input, mode }), /detail|普通详情/);
  }
  for (const presentation of [undefined, 'phone', 'mobile']) {
    assert.throws(() => assertRecordDetailPresentation({ ...input, presentation }), /desktop|tablet|手机/);
  }
});

test('page choice needs a visible page instead of a dialog or hidden cached page', () => {
  const { input, surface } = fixture({ choice: 'page', dialog: false, width: 1000 });
  const result = assertRecordDetailPresentation(input);
  assert.equal(result.kind, 'page');
  assert.equal(result.expectedWidth, null);
  assert.throws(() => assertRecordDetailPresentation(fixture({ choice: 'page' }).input), /页面|dialog/);
  surface.style.display = 'none';
  assert.throws(() => assertRecordDetailPresentation(input), /可见/);
  assert.throws(() => assertRecordDetailPresentation(fixture({ dialog: false }).input), /抽屉|dialog/);
});

test('a supplied body inside a dialog measures the public dialog surface', () => {
  const { input, surface, Element } = fixture();
  const child = new Element(surface);
  child.box = rectangle(320, 880);
  assert.equal(assertRecordDetailPresentation({ ...input, surface: child }).actualWidth, 960);
});

test('CSS width and painted rectangle must agree, with content-box border compensation only', () => {
  const { input, surface } = fixture();
  surface.style.width = '958px'; surface.style.boxSizing = 'content-box';
  surface.style.borderLeftWidth = '1px'; surface.style.borderRightWidth = '1px';
  assert.equal(assertRecordDetailPresentation(input).computedWidth, 960);
  surface.style.width = '560px';
  assert.throws(() => assertRecordDetailPresentation(input), /计算|宽度/);
  surface.style.width = 'min(960px, 88vw)';
  assert.throws(() => assertRecordDetailPresentation(input), /解析|px/);
});

test('disconnected, hidden, transparent or zero/invalid rectangles fail instead of proving layout', () => {
  for (const alter of [
    f => { f.surface.isConnected = false; },
    f => { f.surface.style.visibility = 'hidden'; },
    f => { f.parent.style.display = 'none'; },
    f => { f.parent.style.opacity = '0'; },
    f => { f.parent.style.contentVisibility = 'hidden'; },
    f => { f.surface.box.width = 0; },
    f => { f.surface.box.height = 0; },
    f => { f.surface.box.right = Infinity; },
    f => { f.document.defaultView.innerWidth = NaN; },
    f => { f.surface.box.top = 1200; f.surface.box.bottom = 2000; },
    f => { f.surface.box.top = -1000; f.surface.box.bottom = -200; },
  ]) {
    const current = fixture(); alter(current);
    assert.throws(() => assertRecordDetailPresentation(current.input), /DOM|可见|矩形|视口/);
  }
  assert.throws(() => assertRecordDetailPresentation({ ...fixture().input, surface: null }), /DOM/);
});

test('definitely zero opacity filters on the surface or ancestors fail, without rejecting nonzero filters', () => {
  for (const filter of ['opacity(0)', 'opacity(0%)', 'blur(1px) opacity(0)',
    'opacity(+0.0000)', 'contrast(1) opacity(-0.0%) brightness(1)']) {
    for (const part of ['surface', 'parent']) {
      const current = fixture(); current[part].style.filter = filter;
      assert.throws(() => assertRecordDetailPresentation(current.input), /可见|透明/,
        `${part} with ${filter} cannot prove visible detail`);
    }
  }
  for (const filter of ['none', 'opacity(1)', 'opacity(0.01)', 'opacity(1%)',
    'blur(1px) opacity(.25) brightness(1)',
    'url("https://example.invalid/opacity(0).svg")',
    'url("https://example.invalid/a opacity(0) image.svg")',
    'drop-shadow(0 0 1px rgba(0, 0, 0, 0))']) {
    const current = fixture(); current.surface.style.filter = filter; current.parent.style.filter = filter;
    assert.equal(assertRecordDetailPresentation(current.input).actualWidth, 960, filter);
  }
});

test('the right drawer must remain within and aligned to its actual document viewport', () => {
  const { input, surface } = fixture();
  surface.box = rectangle(100, 960);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|视口/);
  surface.box = rectangle(-50, 960);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|视口/);
});

test('a fully copied script/declaration is portable and has no React, DOM global or sibling runtime import', async () => {
  const copy = await mkdtemp(join(tmpdir(), 'makeui detail gate 中文 '));
  try {
    await cp(filename, join(copy, 'record-surface-acceptance.mjs'));
    await cp(declaration, join(copy, 'record-surface-acceptance.d.mts'));
    const independent = await import(pathToFileURL(join(copy, 'record-surface-acceptance.mjs')));
    assert.equal(independent.assertRecordDetailPresentation(fixture().input).actualWidth, 960);
    assert.doesNotMatch(await readFile(filename, 'utf8'), /^import\s/m);
  } finally { await rm(copy, { recursive: true, force: true }); }
});

test('the copied browser checks reject offscreen content and wait for the actual panel to settle', async (t) => {
  const copy = await mkdtemp(join(tmpdir(), 'makeui detail browser '));
  t.after(() => rm(copy, { recursive: true, force: true }));
  await cp(filename, join(copy, 'record-surface-acceptance.mjs'));
  await cp(join(browserAssets, browserFilename), join(copy, browserFilename));
  const { assertOpenedRecordDetail, assertRecordFormSize } = await import(pathToFileURL(join(copy, browserFilename)));

  // Simulated frames and rectangles exercise the adapter, not browser layout.
  function mounted(fixtureOptions, onFrame = () => {}) {
    const current = fixture(fixtureOptions);
    const { Element, surface, document } = current;
    const content = new Element(surface);
    content.box = { left: surface.box.left + 20, right: surface.box.left + 220,
      top: 150, bottom: 182, width: 200, height: 32 };
    surface.contains = (element) => {
      for (let current = element; current; current = current.parentElement) {
        if (current === surface) return true;
      }
      return false;
    };
    let frameCount = 0;
    Object.assign(document.defaultView, {
      requestAnimationFrame: (callback) => setTimeout(() => {
        onFrame(++frameCount, current);
        callback();
      }, 0),
      cancelAnimationFrame: clearTimeout,
      setTimeout,
      clearTimeout,
    });
    return { ...current, content, input: { ...current.input, content } };
  }

  await t.test('a page with a visible wrapper but first business content below the initial viewport fails', async () => {
    const current = mounted({ choice: 'page', dialog: false, width: 1000 });
    assert.equal((await assertOpenedRecordDetail(current.input)).kind, 'page');
    current.content.box = { ...current.content.box, top: 950, bottom: 982 };
    assert.equal(assertRecordDetailPresentation(current.input).kind, 'page',
      'container-only width checks cannot detect this failure');
    await assert.rejects(assertOpenedRecordDetail(current.input), /首屏|视口/);
  });

  await t.test('the content belongs to the opened record and cannot be an unrelated visible element', async () => {
    const current = mounted();
    const unrelated = new current.Element(current.parent);
    unrelated.box = current.content.box;
    await assert.rejects(assertOpenedRecordDetail({ ...current.input, content: unrelated }), /正文|内容/);
  });

  await t.test('first business content must stay visible through its inner ancestors', async () => {
    const current = mounted({ choice: 'page', dialog: false, width: 1000 });
    const wrapper = new current.Element(current.surface);
    current.content.parentElement = wrapper;
    current.content.style.filter = 'opacity(0%)';
    await assert.rejects(assertOpenedRecordDetail(current.input), /首屏.*可见/);
    current.content.style.filter = '';
    wrapper.style.filter = 'blur(1px) opacity(0)';
    assert.equal(assertRecordDetailPresentation(current.input).kind, 'page');
    await assert.rejects(assertOpenedRecordDetail(current.input), /首屏.*可见/);
    wrapper.style.filter = 'opacity(.35)';
    wrapper.style.opacity = '0';
    await assert.rejects(assertOpenedRecordDetail(current.input), /首屏.*可见/);
    wrapper.style.opacity = '1';
    assert.equal((await assertOpenedRecordDetail(current.input)).kind, 'page');
  });

  await t.test('an ancestor entering animation with initially stable geometry must finish', async () => {
    const current = mounted({}, (frame, { parent, surface }) => {
      if (frame === 4) {
        parent.getAnimations = () => [];
        surface.box = rectangle(1256 - 960, 960);
      }
    });
    current.surface.box = rectangle(1256, 960);
    current.parent.getAnimations = () => [{
      playState: 'running', effect: { getComputedTiming: () => ({ endTime: 400 }) },
    }];
    assert.equal((await assertOpenedRecordDetail(current.input)).actualWidth, 960);
  });

  await t.test('infinite decorative animation does not block reduced-motion geometry checks', async () => {
    const current = mounted();
    current.content.getAnimations = () => [{
      playState: 'running', effect: { getComputedTiming: () => ({ endTime: Infinity }) },
    }];
    assert.equal((await assertOpenedRecordDetail({ ...current.input, timeoutMs: 300 })).actualWidth, 960);
  });

  await t.test('opening styles can be installed several frames after the drawer mounts', async () => {
    const current = mounted({}, (frame, { surface }) => {
      if (frame === 3) {
        surface.box = rectangle(1256 - 960, 960);
        current.content.box = { ...current.content.box, left: 320, right: 520 };
      }
    });
    current.surface.box = rectangle(1256, 960);
    current.content.box = { ...current.content.box, left: 1276, right: 1476 };
    assert.equal((await assertOpenedRecordDetail(current.input)).actualWidth, 960);
  });

  await t.test('a finite animation that never finishes times out', async () => {
    const current = mounted();
    current.surface.getAnimations = () => [{
      pending: true, playState: 'running', effect: { getComputedTiming: () => ({ endTime: 400 }) },
    }];
    await assert.rejects(assertOpenedRecordDetail({ ...current.input, timeoutMs: 25 }), /超时|稳定/);
  });

  await t.test('create and edit Drawer geometry is verified against its own container contract', async () => {
    const normal = mounted({ width: 1256 * 0.6 });
    const full = mounted({ width: 1256 });
    const expectedBounds = { left: 0, right: 1256 };
    assert.equal((await assertRecordFormSize({ surface: normal.surface, expectedWidth: 1256 * 0.6, expectedBounds })).actualWidth, 753.6);
    assert.equal((await assertRecordFormSize({ surface: full.surface, expectedWidth: 1256, expectedBounds })).actualWidth, 1256);
    await assert.rejects(assertRecordFormSize({ surface: normal.surface, expectedWidth: 1256, expectedBounds }), /宽度/);
  });

  await t.test('the correctly sized form must align with the right edge of its owning area', async () => {
    const expectedBounds = { left: 240, right: 1080 };
    const current = mounted({ width: 504 });
    const input = { surface: current.surface, expectedWidth: 504, expectedBounds };
    current.surface.box = rectangle(1080 - 504, 504);
    assert.equal((await assertRecordFormSize(input)).actualWidth, 504, 'an inner workspace column can own the Drawer');

    current.surface.box = rectangle(1256 - 504, 504);
    await assert.rejects(assertRecordFormSize(input), /承载区|右侧/);
    current.surface.box = rectangle(500, 504);
    await assert.rejects(assertRecordFormSize(input), /承载区|右侧/);
  });

  await t.test('fullscreen form that is still sliding offscreen cannot pass on width alone', async () => {
    const current = mounted({ viewport: 1024, width: 1024 });
    current.surface.box = rectangle(1023, 1024);
    await assert.rejects(assertRecordFormSize({
      surface: current.surface, expectedWidth: 1024, expectedBounds: { left: 0, right: 1024 },
    }), /承载区|右侧|越界/);
  });

  await t.test('form bounds must come from a finite independent owning area', async () => {
    const current = mounted({ width: 1024 });
    const input = { surface: current.surface, expectedWidth: 1024 };
    await assert.rejects(assertRecordFormSize(input), /承载区/);
    await assert.rejects(assertRecordFormSize({
      ...input, expectedBounds: { left: 1024, right: 1024 },
    }), /承载区/);
    await assert.rejects(assertRecordFormSize({
      ...input, expectedBounds: { left: 100, right: Infinity },
    }), /承载区/);
  });
});

test('real DOM ownership/style checks run with explicit dependencies; rectangle substitutes remain labeled', {
  skip: flags.has('dependencies') ? false : 'explicit --dependencies not provided; real DOM checks skipped, no browser claim',
}, () => {
  const require = createRequire(join(flags.get('dependencies'), '__record_surface_dom__.cjs'));
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<main><section role="dialog" style="width:960px;box-sizing:border-box">实际详情</section></main>');
  try {
    const surface = dom.window.document.querySelector('section');
    Object.defineProperty(dom.window, 'innerWidth', { value: 1256 });
    surface.getBoundingClientRect = () => rectangle(1256 - parseFloat(surface.style.width), parseFloat(surface.style.width));
    const input = { design: design(), mode: 'detail', presentation: 'desktop', surface };
    assert.equal(assertRecordDetailPresentation(input).actualWidth, 960);
    surface.style.width = '560px';
    assert.throws(() => assertRecordDetailPresentation(input), /960|宽度/);
    surface.style.width = '960px'; surface.style.filter = 'opacity(0)';
    assert.throws(() => assertRecordDetailPresentation(input), /可见/);
    surface.style.filter = 'opacity(.25)';
    assert.equal(assertRecordDetailPresentation(input).actualWidth, 960);
    surface.parentElement.style.filter = 'opacity(0%)';
    assert.throws(() => assertRecordDetailPresentation(input), /可见/);
    surface.parentElement.style.filter = ''; surface.parentElement.style.opacity = '0';
    assert.throws(() => assertRecordDetailPresentation(input), /可见/);
  } finally { dom.window.close(); }
});

test('copied public declarations compile and disallow applying the gate to phone/create workflows', {
  skip: flags.has('dependencies') ? false : 'explicit --dependencies not provided; public declarations not compiled',
}, async () => {
  const copy = await mkdtemp(join(tmpdir(), 'makeui detail types '));
  try {
    await cp(declaration, join(copy, 'record-surface-acceptance.d.mts'));
    await cp(filename, join(copy, 'record-surface-acceptance.mjs'));
    await cp(join(browserAssets, browserFilename), join(copy, browserFilename));
    await cp(join(browserAssets, browserDeclaration), join(copy, browserDeclaration));
    await writeFile(join(copy, 'consumer.mts'), `import {assertRecordDetailPresentation, isRecordElementVisible} from './record-surface-acceptance.mjs';
import {assertOpenedRecordDetail, assertRecordFormSize} from './record-detail-browser-acceptance.mjs';
declare const surface:Element;
declare const content:Element;
const input={design:{choices:{detailOpening:'wide-drawer' as const}},mode:'detail' as const,presentation:'desktop' as const,surface};
const evidence=assertRecordDetailPresentation(input);evidence.actualWidth satisfies number;
(await assertOpenedRecordDetail({...input,content})).actualWidth satisfies number;
(await assertRecordFormSize({surface,expectedWidth:960,expectedBounds:{left:0,right:1256}})).actualWidth satisfies number;
isRecordElementVisible(surface) satisfies boolean;
// @ts-expect-error form checks require independent owning-area bounds
await assertRecordFormSize({surface,expectedWidth:960});
// @ts-expect-error browser call requires a real business content node
await assertOpenedRecordDetail(input);
// @ts-expect-error phone retains its independent presentation contract
assertRecordDetailPresentation({...input,presentation:'phone'});
// @ts-expect-error create is not ordinary detail
assertRecordDetailPresentation({...input,mode:'create'});
`);
    const result = spawnSync(process.execPath, [join(flags.get('dependencies'), 'typescript/bin/tsc'), '--strict', '--noEmit', '--skipLibCheck', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', '--lib', 'ES2022,DOM', join(copy, 'consumer.mts')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally { await rm(copy, { recursive: true, force: true }); }
});
