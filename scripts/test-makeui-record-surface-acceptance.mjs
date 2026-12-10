import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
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

const design = (detailOpening = 'wide-drawer', widths, detailWidths) => ({
  choices: { detailOpening },
  ...(widths || detailWidths ? { layout: { structure: { widths, detailWidths } } } : {}),
});
const versionedDesign = (mode = 'wide-drawer', widths = { drawer: '50%', wideDrawer: '88%' }) => ({
  contract: 'makedesign-plan/v1',
  layout: { detail: { mode, widths } },
});
const rectangle = (left, width, height = 800) => ({ left, right: left + width, top: 0, bottom: height, width, height });

// Deterministic DOM/style/rectangle substitutes test the guard logic, not browser layout.
function fixture({ choice = 'wide-drawer', viewport = 1250, width = 1100, dialog = true, widths, detailWidths } = {}) {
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
      this.classList = [];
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
  surface.classList.push('makeui-record-mode-detail');
  if (dialog) surface.role = 'dialog';
  return { input: { design: design(choice, widths, detailWidths), mode: 'detail', presentation: 'desktop', surface }, surface, parent, document, Element };
}

// JSDOM supplies real Element/HTMLDialogElement, closest and computed styles, but no layout engine.
// Rectangle substitutes isolate container classification; these checks do not prove browser geometry.
function realDomFixture({ choice = 'wide-drawer', viewport = 1250, width = 1100, container = 'native' } = {}) {
  const require = createRequire(join(flags.get('dependencies'), '__record_surface_native_dom__.cjs'));
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<main></main>');
  const document = dom.window.document;
  Object.defineProperty(dom.window, 'innerWidth', { value: viewport });
  Object.defineProperty(dom.window, 'innerHeight', { value: 900 });
  const outer = document.createElement(container === 'native' ? 'dialog' : 'section');
  outer.classList.add('makeui-record-mode-detail');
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

test('only a native or clearly declared ordinary dialog can vouch for a detail Drawer', realDomOptions, () => {
  for (const container of ['role', 'native']) {
    const current = realDomFixture({ container });
    try {
      for (const role of [' dialog ', '\tdialog\nregion', 'dialog alertdialog', 'unknown-role dialog', 'widget dialog']) {
        current.outer.setAttribute('role', role);
        assert.equal(assertRecordDetailPresentation(current.input).kind, 'drawer');
      }
      for (const role of [' alertdialog ', 'alertdialog dialog', 'unknown-role alertdialog']) {
        current.outer.setAttribute('role', role);
        assert.throws(() => assertRecordDetailPresentation(current.input), /详情容器必须为公开 dialog/);
      }
      if (container === 'role') {
        current.outer.setAttribute('role', 'region dialog');
        assert.throws(() => assertRecordDetailPresentation(current.input), /详情容器必须为公开 dialog/);
      }
    } finally { current.dom.window.close(); }
  }
});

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
    ['drawer', 1600, 800], ['wide-drawer', 1600, 1408],
    ['drawer', 768, 384], ['wide-drawer', 768, 675.84],
    ['drawer', 767, 767], ['wide-drawer', 767, 767],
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
        const evidence = assertRecordDetailPresentation({ ...current.input, surface });
        assert.equal(evidence.kind, container === 'page' ? 'page' : 'drawer');
        assert.equal(evidence.actualWidth, 1100, 'the mode-bearing container owns the measurement');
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
      assert.throws(() => assertRecordDetailPresentation({ ...current.input, surface }), /宽度/);
      current.outer.style.width = '1100px';
      current.outer.style.display = 'none';
      assert.throws(() => assertRecordDetailPresentation({ ...current.input, surface }), /可见/);
      current.outer.style.display = '';
    }
  } finally { current.dom.window.close(); }
});

test('ordinary desktop/tablet detail compares the original choice against measured drawer widths', () => {
  for (const [choice, viewport, width] of [
    ['wide-drawer', 1600, 1408], ['drawer', 1600, 800],
    ['wide-drawer', 1000, 880], ['drawer', 1000, 500],
    ['wide-drawer', 768, 675.84], ['drawer', 768, 384],
    ['wide-drawer', 767, 767], ['drawer', 767, 767],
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

test('fixed old widths and the default 60% drawer cannot pass an explicit proportional plan', () => {
  for (const width of [560, 960, 1250 * 0.6]) {
    assert.throws(() => assertRecordDetailPresentation(fixture({ width }).input), /宽度/);
  }
});

test('custom percentages are respected and old pixel values select the new defaults without mutating the plan', () => {
  const { input } = fixture({ width: 725, widths: { wideDrawer: 960 }, detailWidths: { drawer: '47%', wideDrawer: '58%' } });
  const original = structuredClone(input.design);
  assert.equal(assertRecordDetailPresentation(input).expectedWidth, 725);
  assert.deepEqual(input.design, original);
  for (const [choice, width, widths] of [
    ['drawer', 625, { drawer: 560 }], ['wide-drawer', 1100, { wideDrawer: 960 }],
  ]) {
    const old = fixture({ choice, width, widths });
    assert.equal(assertRecordDetailPresentation(old.input).expectedWidth, width);
    assert.equal(assertRecordDetailPresentation(fixture({ choice, viewport: 767, width: 767, widths }).input).expectedWidth, 767);
  }
  for (const width of [0, -1, NaN, Infinity, '960']) {
    const bad = fixture({ widths: { wideDrawer: width } });
    assert.throws(() => assertRecordDetailPresentation(bad.input), /方案.*宽度/);
  }
  for (const width of [88, '0%', '101%', '88px', '88%\n', 'calc(50% + 5px)', null]) {
    const bad = fixture({ detailWidths: { wideDrawer: width } });
    assert.throws(() => assertRecordDetailPresentation(bad.input), /方案.*宽度/);
  }
});

test('the fixed project snapshot and detached plan preserve the chosen detail mode and percentage', () => {
  for (const [choice, width, ratios] of [
    ['drawer', 625, { drawer: '50%', wideDrawer: '88%' }],
    ['wide-drawer', 1100, { drawer: '50%', wideDrawer: '88%' }],
    ['wide-drawer', 725, { drawer: '50%', wideDrawer: '58%' }],
  ]) {
    const raw = versionedDesign(choice, ratios);
    const stored = { revision: 'sha256:test', designPlan: raw };
    const { input } = fixture({ width });
    for (const design of [raw, stored, { ...stored, choices: { detailOpening: 'page' } }]) {
      assert.equal(assertRecordDetailPresentation({ ...input, design }).expectedWidth, width);
    }
    assert.deepEqual(stored.designPlan.layout.detail, { mode: choice, widths: ratios });
  }
  const page = fixture({ dialog: false });
  assert.equal(assertRecordDetailPresentation({ ...page.input, design: versionedDesign('page') }).kind, 'page');
});

test('a malformed versioned plan never falls back to legacy choices or percentages', () => {
  const { input } = fixture();
  for (const raw of [
    null, {}, { ...versionedDesign(), contract: 'makedesign-plan/v9' },
    versionedDesign('system'), versionedDesign('modal'), versionedDesign('wide-drawer', { drawer: '50%' }),
    versionedDesign('wide-drawer', { drawer: '50%', wideDrawer: '960px' }),
  ]) {
    assert.throws(() => assertRecordDetailPresentation({
      ...input, design: { ...input.design, designPlan: raw },
    }), /方案|比例/);
  }
  assert.throws(() => assertRecordDetailPresentation({
    ...input, design: { ...versionedDesign('drawer'), contract: 'makedesign-plan/v9', choices: { detailOpening: 'wide-drawer' } },
  }), /方案合同/);
});

test('viewport sizing measures the available document width after any classic scrollbar', () => {
  const { input, surface, document } = fixture({ viewport: 1250, width: 1100 });
  document.documentElement = { clientWidth: 1250 };
  document.defaultView.innerWidth = 1266;
  assert.equal(assertRecordDetailPresentation(input).expectedWidth, 1100);
  surface.box = rectangle(1266 - 1100, 1100);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|视口/);
});

test('ordinary drawers use the available width and right edge of an independent owning area', () => {
  const smallArea = { left: 500, right: 1100 };
  const narrow = fixture({ viewport: 1600, width: 600 });
  const input = { ...narrow.input, expectedBounds: smallArea };
  narrow.surface.box = rectangle(500, 600);
  assert.equal(assertRecordDetailPresentation(input).expectedWidth, 600);
  narrow.surface.box = rectangle(510, 600);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|承载区/);
  narrow.surface.box = rectangle(500, 600);
  for (const expectedBounds of [
    { left: 1100, right: 1100 }, { left: -10, right: 1100 }, { left: 500, right: 1700 },
    { left: 500, right: Infinity }, { right: 1100 },
  ]) {
    assert.throws(() => assertRecordDetailPresentation({ ...input, expectedBounds }), /承载区/);
  }

  const wideArea = { left: 200, right: 1400 };
  const wide = fixture({ viewport: 1800, width: 1056 });
  wide.surface.box = rectangle(344, 1056);
  assert.equal(assertRecordDetailPresentation({ ...wide.input, expectedBounds: wideArea }).expectedWidth, 1056);
  wide.surface.box = rectangle(440, 960);
  wide.surface.style.width = '960px';
  assert.throws(() => assertRecordDetailPresentation({ ...wide.input, expectedBounds: wideArea }), /宽度/);
});

test('the observed dialog mode must identify a detail even when create and edit have the selected 60% width', realDomOptions, () => {
  for (const viewport of [1024, 1250, 1600]) {
    const current = realDomFixture({ choice: 'drawer', viewport, width: viewport * 0.6, container: 'role' });
    try {
      const expected = versionedDesign('drawer', { drawer: '60%', wideDrawer: '88%' });
      const input = { ...current.input, design: expected, surface: current.content };
      assert.equal(assertRecordDetailPresentation(input).expectedWidth, viewport * 0.6);
      // Surrounding or nested content cannot vouch for the nearest dialog.
      current.outer.parentElement.classList.add('makeui-record-mode-detail');
      current.content.classList.add('makeui-record-mode-detail');
      for (const mode of ['', 'create', 'edit', 'task']) {
        current.outer.className = mode ? 'makeui-record-mode-' + mode : '';
        assert.throws(() => assertRecordDetailPresentation(input), /实际.*详情|模式/);
      }
      current.outer.className = 'makeui-record-mode-detail makeui-record-mode-create';
      assert.throws(() => assertRecordDetailPresentation(input), /实际.*详情|模式/);
    } finally { current.dom.window.close(); }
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
  assert.equal(assertRecordDetailPresentation({ ...input, surface: child }).actualWidth, 1100);
});

test('CSS width and painted rectangle must agree, with content-box border compensation only', () => {
  const { input, surface } = fixture();
  surface.style.width = '1098px'; surface.style.boxSizing = 'content-box';
  surface.style.borderLeftWidth = '1px'; surface.style.borderRightWidth = '1px';
  assert.equal(assertRecordDetailPresentation(input).computedWidth, 1100);
  surface.style.width = '560px';
  assert.throws(() => assertRecordDetailPresentation(input), /计算|宽度/);
  surface.style.width = '88%';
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
    assert.equal(assertRecordDetailPresentation(current.input).actualWidth, 1100, filter);
  }
});

test('the right drawer must remain within and aligned to its actual document viewport', () => {
  const { input, surface } = fixture();
  surface.box = rectangle(100, 1100);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|视口/);
  surface.box = rectangle(-50, 1100);
  assert.throws(() => assertRecordDetailPresentation(input), /右侧|视口/);
});

test('a fully copied script/declaration is portable and has no React, DOM global or sibling runtime import', async () => {
  const copy = await mkdtemp(join(tmpdir(), 'makeui detail gate 中文 '));
  try {
    await cp(filename, join(copy, 'record-surface-acceptance.mjs'));
    await cp(declaration, join(copy, 'record-surface-acceptance.d.mts'));
    const independent = await import(pathToFileURL(join(copy, 'record-surface-acceptance.mjs')));
    assert.equal(independent.assertRecordDetailPresentation(fixture().input).actualWidth, 1100);
    assert.doesNotMatch(await readFile(filename, 'utf8'), /^import\s/m);
  } finally { await rm(copy, { recursive: true, force: true }); }
});

test('following the documented file list upgrades both browser checks together in an existing host', async (t) => {
  const host = await mkdtemp(join(tmpdir(), 'makeui existing browser host 中文 '));
  t.after(() => rm(host, { recursive: true, force: true }));
  const representative = 'representative-page-browser-acceptance.mjs';
  const checks = [browserFilename, representative];

  // Model an existing host retaining the old shared module's public exports.
  const legacy = `export { assertRecordDetailPresentation, findRecordSurfaceRoot, getRecordRenderedAncestry, getRecordViewportSize, isRecordElementVisible } from ${JSON.stringify(pathToFileURL(filename).href)};\n`;
  await writeFile(join(host, basename(filename)), legacy);
  await writeFile(join(host, basename(declaration)), legacy);
  const load = (check) => spawnSync(process.execPath, ['--input-type=module', '--eval', 'await import(process.argv[1])', `./${check}`], {
    cwd: host, encoding: 'utf8',
  });
  for (const check of checks) {
    await cp(join(browserAssets, check), join(host, check));
    const result = load(check);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /does not provide an export named/);
  }

  const guideDir = join(skill, 'references');
  const guide = await readFile(join(guideDir, 'representative-page-acceptance.md'), 'utf8');
  const upgrade = /(?:^|\n)## 验收模块配套升级\n([\s\S]*?)(?=\n## |$)/.exec(guide)?.[1] ?? '';
  const linkedFiles = [...upgrade.matchAll(/\]\((\.\.\/[^)]+\.(?:d\.mts|mjs))\)/g)].map(match => resolve(guideDir, match[1]));
  const expectedFiles = [filename, declaration, ...checks.flatMap(check => [
    join(browserAssets, check), join(browserAssets, check.replace(/\.mjs$/, '.d.mts')),
  ])];
  assert.deepEqual(linkedFiles.toSorted(), expectedFiles.toSorted());
  for (const source of linkedFiles) await cp(source, join(host, basename(source)));
  for (const source of linkedFiles) {
    assert.equal(await readFile(join(host, basename(source)), 'utf8'), await readFile(source, 'utf8'));
  }
  for (const check of checks) {
    const result = load(check);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('the copied browser checks reject offscreen content and wait for the actual panel to settle', async (t) => {
  const copy = await mkdtemp(join(tmpdir(), 'makeui detail browser '));
  t.after(() => rm(copy, { recursive: true, force: true }));
  await cp(filename, join(copy, 'record-surface-acceptance.mjs'));
  await cp(join(browserAssets, browserFilename), join(copy, browserFilename));
  const { assertOpenedRecordDetail, assertRecordFormSize, readRecordIdentityText } = await import(pathToFileURL(join(copy, browserFilename)));

  await t.test('record identity rejects zero-alpha glyph fill and preserves supported visible text', realDomOptions, async (t) => {
    const require = createRequire(join(flags.get('dependencies'), '__record_identity_text__.cjs'));
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<h2>合同 <span id="suffix">A</span></h2>');
    t.after(() => dom.window.close());
    const heading = dom.window.document.querySelector('h2');
    const suffix = dom.window.document.querySelector('#suffix');
    // JSDOM has no innerText or laid-out text rectangles.
    let renderedText = '合同 A';
    Object.defineProperty(heading, 'innerText', { get: () => renderedText });
    let unlaidFragment;
    dom.window.Range.prototype.getClientRects = function () {
      return this.startContainer === unlaidFragment ? [] : [rectangle(0, 16, 18)];
    };

    for (const [label, css, computedProperty, computedValue] of [
      ['transparent foreground', 'color:transparent', 'color', 'rgba(0, 0, 0, 0)'],
      ['zero percent alpha', 'color:rgb(255 32 32 / 0%)', 'color', 'rgba(255, 32, 32, 0)'],
      ['wide-gamut zero alpha', 'color:color(display-p3 1 0 0 / 0)', 'color', 'color(display-p3 1 0 0 / 0)'],
      ['wide-gamut missing alpha', 'color:color(display-p3 1 0 0 / none)', 'color', 'color(display-p3 1 0 0 / none)'],
      ['missing text fill alpha overrides a visible foreground', 'color:teal;-webkit-text-fill-color:oklch(0.75 0.3 33 / none)', '-webkit-text-fill-color', 'oklch(0.75 0.3 33 / none)'],
      ['zero alpha text fill overrides a visible foreground', 'color:teal;-webkit-text-fill-color:transparent', '-webkit-text-fill-color', 'rgba(0, 0, 0, 0)'],
    ]) {
      await t.test(label, () => {
        suffix.style.cssText = css;
        assert.equal(dom.window.getComputedStyle(suffix).getPropertyValue(computedProperty), computedValue);
        assert.throws(() => readRecordIdentityText(heading), /记录身份文字存在不可见内容/);
      });
    }

    await t.test('foreground inheritance uses the fragment’s computed color', () => {
      heading.style.color = 'transparent';
      suffix.style.color = 'teal';
      suffix.style.removeProperty('-webkit-text-fill-color');
      assert.equal(dom.window.getComputedStyle(suffix).color, 'rgb(0, 128, 128)');
      assert.throws(() => readRecordIdentityText(heading), /记录身份文字存在不可见内容/);
      heading.firstChild.data = '';
      renderedText = 'A';
      assert.equal(readRecordIdentityText(heading), 'A', 'the visible override must not inherit a color-based rejection');
      heading.firstChild.data = '合同 ';
      renderedText = '合同 A';
      heading.style.color = '';
    });

    await t.test('explicitly transparent shadows cannot paint a transparent glyph', () => {
      for (const shadows of [
        '0px 0px 1px rgba(0, 0, 0, 0)',
        '0px 0px 1px rgba(0, 0, 0, 0), 0px 0px 2px color(display-p3 1 0 0 / 0)',
        '0px 0px 1px rgba(0, 0, 0, 0), 0px 0px 2px color(display-p3 1 0 0 / none)',
      ]) {
        suffix.style.cssText = `color:transparent;text-shadow:${shadows}`;
        assert.equal(dom.window.getComputedStyle(suffix).textShadow, shadows);
        assert.throws(() => readRecordIdentityText(heading), /记录身份文字存在不可见内容/);
      }
    });

    for (const [label, css] of [
      ['nonzero alpha', 'color:rgb(255 32 32 / .01)'],
      ['omitted alpha keeps its opaque default', 'color:color(display-p3 1 0 0)'],
      ['missing hue does not affect alpha', 'color:oklch(0.75 0.3 none / 0.35)'],
      ['explicit visible text fill', 'color:transparent;-webkit-text-fill-color:teal'],
      ['visible text stroke', 'color:transparent;-webkit-text-stroke-width:1px;-webkit-text-stroke-color:teal'],
      ['visible text shadow', 'color:transparent;text-shadow:0 0 1px teal'],
      ['a visible shadow alongside a transparent one', 'color:transparent;text-shadow:0px 0px 1px rgba(0, 0, 0, 0), 0px 0px 2px teal'],
    ]) {
      await t.test(label, () => {
        suffix.style.cssText = css;
        assert.equal(readRecordIdentityText(heading), '合同 A');
      });
    }

    await t.test('an ancestor can paint its descendants’ transparent text through a clipped background', () => {
      suffix.style.cssText = 'color:transparent';
      heading.style.cssText = 'background-image:linear-gradient(red, blue);background-clip:text';
      assert.equal(dom.window.getComputedStyle(heading).backgroundClip, 'text');
      assert.equal(readRecordIdentityText(heading), '合同 A');
    });

    await t.test('an SVG descendant can paint its own text fill', () => {
      heading.style.cssText = '';
      suffix.style.cssText = '';
      suffix.insertAdjacentHTML('beforeend', '<svg><text style="color:transparent;fill:teal">图标</text></svg>');
      const svgText = suffix.querySelector('text');
      try {
        assert.equal(dom.window.getComputedStyle(svgText).color, 'rgba(0, 0, 0, 0)');
        assert.equal(dom.window.getComputedStyle(svgText).fill, 'rgb(0, 128, 128)');
        assert.equal(readRecordIdentityText(heading), '合同 A');
      } finally {
        suffix.querySelector('svg').remove();
      }
    });

    await t.test('a transparent fragment without text rectangles is not evidence', () => {
      heading.style.cssText = '';
      suffix.style.cssText = 'color:transparent';
      unlaidFragment = suffix.firstChild;
      renderedText = '合同';
      assert.equal(readRecordIdentityText(heading), '合同');
    });
  });

  // Simulated frames and rectangles exercise the adapter, not browser layout.
  function mounted(fixtureOptions, onFrame = () => {}) {
    const current = fixture(fixtureOptions);
    const { Element, surface, document } = current;
    const content = new Element(surface);
    content.box = { left: surface.box.left + 20, right: surface.box.left + 220,
      top: 150, bottom: 182, width: 200, height: 32 };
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

  await t.test('the first screen excludes both classic scrollbar strips in the owner document', realDomOptions, async (t) => {
    const load = createRequire(join(flags.get('dependencies'), '__record_surface_viewport__.cjs'));
    const { JSDOM } = load('jsdom');
    const dom = new JSDOM('<!doctype html><iframe></iframe>', { pretendToBeVisual: true });
    try {
      const parent = dom.window.document;
      const document = parent.querySelector('iframe').contentDocument;
      assert.notEqual(document.defaultView, dom.window);
      document.open();
      document.write('<!doctype html><section class="makeui-record-mode-detail" style="width:1009px;box-sizing:border-box"><div>正文</div></section>');
      document.close();
      assert.equal(document.compatMode, 'CSS1Compat');
      const view = document.defaultView;
      Object.defineProperties(view, { innerWidth: { value: 1024 }, innerHeight: { value: 768 } });
      Object.defineProperties(parent.documentElement, { clientWidth: { value: 1440 }, clientHeight: { value: 900 } });
      Object.defineProperties(document.documentElement, { clientWidth: { value: 1009 }, clientHeight: { value: 753 } });
      Object.defineProperties(document.body, { clientWidth: { value: 900 }, clientHeight: { value: 700 } });
      const surface = document.querySelector('section');
      const content = document.querySelector('section > div');
      const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
      surface.getBoundingClientRect = () => box(0, 0, 1009, 753);
      const input = { design: versionedDesign('page'), presentation: 'desktop', surface, content };
      for (const [label, bounds] of [
        ['inside the vertical scrollbar', box(1010, 10, 12, 15)],
        ['touching the right edge without intersection', box(1009, 10, 12, 15)],
        ['inside the horizontal scrollbar', box(10, 754, 16, 12)],
        ['touching the bottom edge without intersection', box(10, 753, 16, 12)],
      ]) {
        await t.test(label, async () => {
          content.getBoundingClientRect = () => bounds;
          await assert.rejects(assertOpenedRecordDetail(input), /首屏.*视口/);
        });
      }
      content.getBoundingClientRect = () => box(1008, 752, 12, 12);
      assert.equal((await assertOpenedRecordDetail(input)).viewportWidth, 1009,
        'one visible pixel still intersects the iframe content viewport');
      surface.getBoundingClientRect = () => box(0, 754, 1009, 10);
      assert.throws(() => assertRecordDetailPresentation({ ...input, mode: 'detail' }), /实际详情矩形.*视口/);
    } finally { dom.window.close(); }
  });

  await t.test('quirks mode uses its body viewport and falls back independently from zero client metrics', realDomOptions, async () => {
    const { dom, outer: surface, content, input } = realDomFixture({ choice: 'drawer', viewport: 1024, width: 504.5, container: 'role' });
    try {
      const document = dom.window.document;
      assert.equal(document.compatMode, 'BackCompat');
      Object.assign(dom.window, { requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout });
      Object.defineProperties(document.documentElement, { clientWidth: { value: 980 }, clientHeight: { value: 700 } });
      Object.defineProperties(document.body, { clientWidth: { value: 1009 }, clientHeight: { value: 0 } });
      surface.getBoundingClientRect = () => rectangle(504.5, 504.5);
      content.getBoundingClientRect = () => ({ left: 990, top: 875, right: 1009, bottom: 895, width: 19, height: 20 });
      const evidence = await assertOpenedRecordDetail({ ...input, content });
      assert.equal(evidence.viewportWidth, 1009);
      assert.equal(evidence.expectedWidth, 504.5);
    } finally { dom.window.close(); }
  });

  await t.test('the content belongs to the opened record and cannot be an unrelated visible element', async () => {
    const current = mounted();
    const unrelated = new current.Element(current.parent);
    unrelated.box = current.content.box;
    await assert.rejects(assertOpenedRecordDetail({ ...current.input, content: unrelated }), /正文|内容/);
  });

  await t.test('nested dialogs and marked child pages cannot supply the parent detail body', async () => {
    for (const choice of ['drawer', 'page']) {
      const current = mounted({ choice, dialog: choice === 'drawer', width: 625 });
      const nested = new current.Element(current.surface);
      current.content.parentElement = nested;
      for (const [role, mode] of [
        ['dialog', 'create'], ['dialog', 'detail'], ['dialog', null], [null, 'detail'],
      ]) {
        nested.role = role;
        nested.classList = mode ? [`makeui-record-mode-${mode}`] : [];
        await assert.rejects(assertOpenedRecordDetail(current.input), /正文.*同一.*容器/);
      }
    }
  });

  await t.test('nested whitespace-normalized and fallback dialog roles remain ownership boundaries', async () => {
    const current = mounted({ choice: 'page', dialog: false, width: 900 });
    const wrapper = new current.Element(current.surface);
    current.content.parentElement = wrapper;
    for (const role of [' dialog ', 'alertdialog', '\talertdialog\ndialog', 'unknown-role dialog', 'unknown-role alertdialog', 'window dialog']) {
      wrapper.role = role;
      await assert.rejects(assertOpenedRecordDetail(current.input), /正文.*同一.*容器/);
    }
    for (const role of ['region', 'region dialog', 'alert alertdialog']) {
      wrapper.role = role;
      assert.equal((await assertOpenedRecordDetail(current.input)).kind, 'page');
    }
  });

  await t.test('the body cannot move to a nested record container while waiting for stable geometry', async () => {
    const current = mounted({}, (frame) => {
      if (frame === 2) {
        const nested = new current.Element(current.surface);
        nested.role = 'dialog';
        nested.classList.push('makeui-record-mode-detail');
        current.content.parentElement = nested;
      }
    });
    await assert.rejects(assertOpenedRecordDetail(current.input), /正文.*同一.*容器/);
  });

  await t.test('content ownership follows rendered slots past nested modal boundaries', realDomOptions, async () => {
    for (const [choice, container, width] of [['page', 'page', 900], ['drawer', 'role', 625]]) {
      const { dom, outer, content, input } = realDomFixture({ choice, container, width });
      try {
        Object.assign(dom.window, { requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout });
        const host = dom.window.document.createElement('div');
        outer.append(host);
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<dialog open><slot></slot></dialog>';
        host.append(content);
        assert.equal(content.assignedSlot.parentElement.localName, 'dialog');
        await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /正文.*同一.*容器/);

        root.innerHTML = '<div role="alertdialog"><slot></slot></div>';
        await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /正文.*同一.*容器/);
      } finally { dom.window.close(); }
    }
  });

  await t.test('the same detail can own rendered shadow children, populated slots and active fallback', realDomOptions, async () => {
    const { dom, outer, content, input } = realDomFixture({ choice: 'page', container: 'page', width: 900 });
    try {
      Object.assign(dom.window, { requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout });
      const host = dom.window.document.createElement('div');
      outer.append(host);
      const root = host.attachShadow({ mode: 'open' });
      root.append(content);
      assert.equal((await assertOpenedRecordDetail({ ...input, content })).kind, 'page');
      assert.equal(assertRecordDetailPresentation({ ...input, surface: content }).kind, 'page');
      host.style.opacity = '0';
      await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /首屏.*可见/);
      host.style.opacity = '1';

      root.innerHTML = '<div style="opacity:0"><slot></slot></div>';
      host.append(content);
      await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /首屏.*可见/);
      root.innerHTML = '<div><slot></slot></div>';
      assert.equal((await assertOpenedRecordDetail({ ...input, content })).kind, 'page');

      content.slot = 'unknown';
      assert.equal(content.assignedSlot, null);
      await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /正文.*同一.*容器|首屏.*可见/);
      const slot = root.querySelector('slot');
      slot.append(content);
      assert.equal((await assertOpenedRecordDetail({ ...input, content })).kind, 'page');
      host.append('assigned text suppresses fallback');
      await assert.rejects(assertOpenedRecordDetail({ ...input, content }), /正文.*同一.*容器|首屏.*可见/);
    } finally { dom.window.close(); }
  });

  await t.test('a newly adopted parent must finish its finite entry animation before detail passes', async () => {
    let frames = 0;
    const current = mounted({ choice: 'page', dialog: false, width: 900 }, (frame) => {
      frames = frame;
      if (frame === 2) current.content.parentElement = wrapper;
    });
    const wrapper = new current.Element(current.surface);
    wrapper.getAnimations = () => [{
      playState: frames < 8 ? 'running' : 'finished',
      effect: { getComputedTiming: () => ({ endTime: 500 }) },
    }];
    assert.equal((await assertOpenedRecordDetail(current.input)).kind, 'page');
    assert.ok(frames >= 11, 'wait for the new motion and four stable frames even when the measured boxes never change');
  });

  await t.test('a changed ancestor chain restarts the frame count without requiring a change in rectangles', async () => {
    let frames = 0;
    const current = mounted({ choice: 'page', dialog: false, width: 900 }, (frame) => {
      frames = frame;
      if (frame === 4) current.content.parentElement = wrapper;
    });
    const wrapper = new current.Element(current.surface);
    assert.equal((await assertOpenedRecordDetail(current.input)).kind, 'page');
    assert.ok(frames >= 7, 'the new ancestor chain needs its own four stable frames');
  });

  await t.test('a descendant locator waits for the marked page root to finish resizing', async () => {
    const current = mounted({ choice: 'page', dialog: false, width: 900 }, (frame, { surface }) => {
      const width = 900 + Math.min(frame, 6) * 10;
      surface.box = rectangle(0, width);
      surface.style.width = `${width}px`;
    });
    const locator = new current.Element(current.surface);
    locator.box = rectangle(100, 500);
    current.content.parentElement = locator;

    const evidence = await assertOpenedRecordDetail({ ...current.input, surface: locator });
    assert.equal(evidence.actualWidth, 960);
  });

  await t.test('the browser helper forwards independent detail bounds after the drawer settles', async () => {
    const current = mounted({ viewport: 1600, width: 600 });
    current.surface.box = rectangle(500, 600);
    const expectedBounds = { left: 500, right: 1100 };
    assert.equal((await assertOpenedRecordDetail({ ...current.input, expectedBounds })).expectedWidth, 600);
    current.surface.box = rectangle(490, 600);
    await assert.rejects(assertOpenedRecordDetail({ ...current.input, expectedBounds }), /右侧|承载区/);
  });

  await t.test('the local drawer and its close button must stay inside the independently measured viewport', async () => {
    const { input, surface, parent: container, content, Element } = mounted({ choice: 'drawer', viewport: 1600, width: 450 });
    const closeButton = new Element(surface);
    container.box = { left: 300, right: 1200, top: 70, bottom: 810, width: 900, height: 740 };
    Object.assign(container, { clientTop: 5, clientHeight: 730 });
    const panelBox = { left: 750, right: 1200, top: 75, bottom: 805, width: 450, height: 730 };
    const closeBox = { left: 1150, right: 1180, top: 90, bottom: 120, width: 30, height: 30 };
    surface.box = panelBox;
    closeButton.box = closeBox;
    content.box = { left: 770, right: 970, top: 390, bottom: 422, width: 200, height: 32 };
    const detail = { ...input, expectedBounds: { left: 300, right: 1200 }, localViewport: { container, closeButton } };
    assert.equal((await assertOpenedRecordDetail(detail)).expectedWidth, 450);

    // A scrolled containing layer moves the absolute panel up even though its width and first field still pass.
    surface.box = { ...panelBox, top: -105, bottom: 625 };
    closeButton.box = { ...closeBox, top: -90, bottom: -60 };
    await assert.rejects(assertOpenedRecordDetail(detail), /局部抽屉.*上下边界/);

    surface.box = panelBox;
    closeButton.box = { ...closeBox, top: 68, bottom: 98 };
    await assert.rejects(assertOpenedRecordDetail(detail), /局部抽屉关闭按钮.*可见范围/);

    closeButton.box = closeBox;
    closeButton.parentElement = container;
    await assert.rejects(assertOpenedRecordDetail(detail), /局部抽屉关闭按钮.*同一实际容器/);
  });

  await t.test('the browser helper rejects a 60% create surface before returning detail evidence', async () => {
    const current = mounted({ choice: 'drawer', viewport: 1250, width: 750 });
    const expected = versionedDesign('drawer', { drawer: '60%', wideDrawer: '88%' });
    const input = { ...current.input, design: expected };
    assert.equal((await assertOpenedRecordDetail(input)).expectedWidth, 750);
    current.surface.classList = ['makeui-record-mode-create'];
    await assert.rejects(assertOpenedRecordDetail(input), /实际.*详情|模式/);
  });

  await t.test('the browser helper accepts the persisted design snapshot without an AntD adapter', async () => {
    const current = mounted({ viewport: 1250, width: 725 });
    const stored = { designPlan: versionedDesign('wide-drawer', { drawer: '50%', wideDrawer: '58%' }) };
    assert.equal((await assertOpenedRecordDetail({ ...current.input, design: stored })).expectedWidth, 725);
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
        surface.box = rectangle(1250 - 1100, 1100);
      }
    });
    current.surface.box = rectangle(1250, 1100);
    current.parent.getAnimations = () => [{
      playState: 'running', effect: { getComputedTiming: () => ({ endTime: 400 }) },
    }];
    assert.equal((await assertOpenedRecordDetail(current.input)).actualWidth, 1100);
  });

  await t.test('infinite decorative animation does not block reduced-motion geometry checks', async () => {
    const current = mounted();
    current.content.getAnimations = () => [{
      playState: 'running', effect: { getComputedTiming: () => ({ endTime: Infinity }) },
    }];
    assert.equal((await assertOpenedRecordDetail({ ...current.input, timeoutMs: 300 })).actualWidth, 1100);
  });

  await t.test('opening styles can be installed several frames after the drawer mounts', async () => {
    const current = mounted({}, (frame, { surface }) => {
      if (frame === 3) {
        surface.box = rectangle(1250 - 1100, 1100);
        current.content.box = { ...current.content.box, left: 320, right: 520 };
      }
    });
    current.surface.box = rectangle(1250, 1100);
    current.content.box = { ...current.content.box, left: 1276, right: 1476 };
    assert.equal((await assertOpenedRecordDetail(current.input)).actualWidth, 1100);
  });

  await t.test('a finite animation that never finishes times out', async () => {
    const current = mounted();
    current.surface.getAnimations = () => [{
      pending: true, playState: 'running', effect: { getComputedTiming: () => ({ endTime: 400 }) },
    }];
    await assert.rejects(assertOpenedRecordDetail({ ...current.input, timeoutMs: 25 }), /超时|稳定/);
  });

  await t.test('create and edit Drawer geometry is verified against its own container contract', async () => {
    const normal = mounted({ width: 1250 * 0.6 });
    const full = mounted({ width: 1250 });
    const expectedBounds = { left: 0, right: 1250 };
    assert.equal((await assertRecordFormSize({ surface: normal.surface, expectedWidth: 1250 * 0.6, expectedBounds })).actualWidth, 750);
    assert.equal((await assertRecordFormSize({ surface: full.surface, expectedWidth: 1250, expectedBounds })).actualWidth, 1250);
    await assert.rejects(assertRecordFormSize({ surface: normal.surface, expectedWidth: 1250, expectedBounds }), /宽度/);
  });

  await t.test('create and edit keep caller widths while staying within the usable document viewport', async () => {
    const current = mounted({ viewport: 1024, width: 605.4 });
    current.document.documentElement = { clientWidth: 1009, clientHeight: 885 };
    const input = { surface: current.surface, expectedWidth: 605.4 };
    current.surface.box = rectangle(403.6, 605.4);
    assert.equal((await assertRecordFormSize({ ...input, expectedBounds: { left: 0, right: 1009 } })).actualWidth, 605.4);
    current.surface.box = rectangle(418.6, 605.4);
    await assert.rejects(assertRecordFormSize({ ...input, expectedBounds: { left: 0, right: 1024 } }), /视口|越界/);
  });

  await t.test('the correctly sized form must align with the right edge of its owning area', async () => {
    const expectedBounds = { left: 240, right: 1080 };
    const current = mounted({ width: 504 });
    const input = { surface: current.surface, expectedWidth: 504, expectedBounds };
    current.surface.box = rectangle(1080 - 504, 504);
    assert.equal((await assertRecordFormSize(input)).actualWidth, 504, 'an inner workspace column can own the Drawer');

    current.surface.box = rectangle(1250 - 504, 504);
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
  const dom = new JSDOM('<main><section role="dialog" class="makeui-record-mode-detail" style="width:1100px;box-sizing:border-box">实际详情</section></main>');
  try {
    const surface = dom.window.document.querySelector('section');
    Object.defineProperty(dom.window, 'innerWidth', { value: 1250 });
    surface.getBoundingClientRect = () => rectangle(1250 - parseFloat(surface.style.width), parseFloat(surface.style.width));
    const input = { design: design(), mode: 'detail', presentation: 'desktop', surface };
    assert.equal(assertRecordDetailPresentation(input).actualWidth, 1100);
    surface.style.width = '560px';
    assert.throws(() => assertRecordDetailPresentation(input), /宽度/);
    surface.style.width = '1100px'; surface.style.filter = 'opacity(0)';
    assert.throws(() => assertRecordDetailPresentation(input), /可见/);
    surface.style.filter = 'opacity(.25)';
    assert.equal(assertRecordDetailPresentation(input).actualWidth, 1100);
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
    await writeFile(join(copy, 'consumer.mts'), `import {assertRecordDetailPresentation, findRecordSurfaceRoot, getRecordRenderedAncestry, getRecordViewportSize, isRecordElementVisible} from './record-surface-acceptance.mjs';
import {assertOpenedRecordDetail, assertRecordFormSize} from './record-detail-browser-acceptance.mjs';
declare const surface:Element;
declare const content:Element;
declare const container:HTMLElement;
declare const closeButton:HTMLElement;
const input={design:{choices:{detailOpening:'wide-drawer' as const},layout:{structure:{detailWidths:{wideDrawer:'88%' as const}}}},mode:'detail' as const,presentation:'desktop' as const,surface};
const expectedBounds={left:500,right:1100};
const evidence=assertRecordDetailPresentation({...input,expectedBounds});evidence.actualWidth satisfies number;
(await assertOpenedRecordDetail({...input,content,expectedBounds})).actualWidth satisfies number;
(await assertOpenedRecordDetail({...input,content,expectedBounds,localViewport:{container,closeButton}})).actualWidth satisfies number;
const designPlan={contract:'makedesign-plan/v1',layout:{detail:{mode:'wide-drawer',widths:{drawer:'50%',wideDrawer:'88%'}}}} as const;
assertRecordDetailPresentation({...input,design:designPlan}).actualWidth satisfies number;
(await assertOpenedRecordDetail({...input,design:{designPlan},content})).actualWidth satisfies number;
(await assertRecordFormSize({surface,expectedWidth:960,expectedBounds:{left:0,right:1250}})).actualWidth satisfies number;
isRecordElementVisible(surface) satisfies boolean;
findRecordSurfaceRoot(surface)?.element satisfies Element | undefined;
getRecordRenderedAncestry(surface) satisfies readonly Element[] | null;
getRecordViewportSize(surface.ownerDocument).height satisfies number;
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
