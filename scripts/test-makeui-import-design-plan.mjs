import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { importDesignPlan } from '../skills/makeui/scripts/import-design-plan.mjs';
import { toFoundationDesign } from '../skills/makeui/assets/design-plan/antd.mjs';
import { validateDesignPlan } from '../skills/makeui/assets/design-plan/contract.mjs';
import { resolveAppPresentation, resolveTypography } from '../skills/makeui/assets/antd-foundation/theme.mjs';
import { projectLegacyHandoff, readLegacySelection } from '../skills/makeui/assets/design-plan/legacy-handoff.mjs';

const legacy = {
  mdv: 1, source: 'design-source',
  choices: { ds: 'notion', theme: 'light', icon: 'thin', motion: 'reduced', detailOpening: 'wide-drawer' },
  colors: { accent: '#123456', bg: '#fafafa', surface: '#ffffff', fg: '#171717' },
  metrics: { padding: 24, rowHeight: 44 },
  typography: { body: 'system-ui', heading: 'system-ui', mono: 'monospace' },
  controls: { style: { '--mk-height': '36px', '--mk-action-height': '34px' }, asset: 'https://make.qfei.cn/design/makeui/controls-v1.json', contract: 'makeui-controls/v1' },
  foundation: { library: 'antd', asset: 'https://make.qfei.cn/design/makeui/antd-foundation-v1.json' },
  layout: {
    structure: { resolvedNavigation: { mode: 'bottom' }, detailWidths: { drawer: '50%', wideDrawer: '88%' } },
    framework: { id: 'canvas', regions: ['rail', 'main', 'aside'], settings: {
      placements: { summary: 'rail', records: 'main', detail: 'aside' },
      regions: { main: { components: ['Input', 'Pagination'], order: ['Input', 'records', 'Pagination'], spacing: 'compact' } },
    }, componentLibrary: { package: 'antd', imports: { Input: ['Input'] } } },
  },
};
const copy = (value) => structuredClone(value);
const full = () => ({
  contract: 'makedesign-plan/v1',
  provenance: { style: 'notion', source: 'design-source' },
  appearance: {
    theme: 'light', colors: { accent: '#123456', bg: '#fafafa', surface: '#ffffff', fg: '#171717' },
    metrics: { padding: 24, rowHeight: 44 }, controls: { fieldHeight: 36, actionHeight: 34 },
    typography: { body: 'system-ui', heading: 'system-ui', mono: 'monospace' },
    icon: 'thin', motion: 'reduced',
  },
  layout: {
    navigation: { mode: 'bottom', widths: { singleSidebar: 208 } },
    detail: { mode: 'wide-drawer', widths: { drawer: '50%', wideDrawer: '88%' } },
    presentation: 'native', surface: 'flat',
    framework: { id: 'canvas', contentSource: 'target-page', regions: [
      { id: 'rail', items: [{ kind: 'view', role: 'summary' }] },
      { id: 'main', spacing: 'compact', items: [
        { kind: 'control', role: 'text-input' }, { kind: 'view', role: 'records' },
        { kind: 'control', role: 'pagination' },
      ] },
      { id: 'aside', items: [{ kind: 'view', role: 'detail' }] },
    ] },
  },
  requiredCapabilities: ['responsive-record-detail', 'framework-regions'],
});

const linkRoot = 'https://make.qfei.cn/design/?mdv=2#plan=';
const encodePacket = (packet) => deflateSync(Buffer.from(JSON.stringify(packet))).toString('base64url');
const planPacket = encodePacket({ designPlan: full() });
const inputUrl = linkRoot + planPacket;
const runCliAsync = promisify(execFile);
const importerFile = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
// One-pixel solid red and blue PNGs.
const redPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
const bluePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64');
const historicalV1 = JSON.parse(readFileSync(new URL('./fixtures/makeui-historical-v1-handoffs.json', import.meta.url), 'utf8'));

test('the copied plan link imports normalized data and projects concrete roles only for the chosen adapter', () => {
  const first = importDesignPlan({ designPlan: full() }, { sourceUrl: inputUrl });
  assert.equal(Object.hasOwn(first, 'sourceUrl'), false);
  assert.doesNotMatch(JSON.stringify(first), /\bmdv=|#plan=/);
  const plan = first.designPlan;
  assert.equal(plan.contract, 'makedesign-plan/v1');
  assert.equal(plan.layout.detail.widths.wideDrawer, '88%');
  assert.deepEqual(plan.layout.framework.regions[1].items, [
    { kind: 'control', role: 'text-input' }, { kind: 'view', role: 'records' }, { kind: 'control', role: 'pagination' },
  ]);
  assert.equal(plan.appearance.controls.actionHeight, 34);
  assert.doesNotMatch(JSON.stringify(plan), /foundation|componentLibrary|antd-foundation|controls-v1\.json/);
  const next = importDesignPlan({ designPlan: plan }, { sourceUrl: inputUrl });
  assert.deepEqual(next.designPlan, plan);
  assert.equal(first.revision, next.revision);
  const projected = toFoundationDesign(plan);
  assert.deepEqual(projected.layout.framework.settings.regions.main.order, ['Input', 'records', 'Pagination']);
  assert.equal(projected.layout.structure.detailWidths.wideDrawer, '88%');
  assert.equal(projected.controls.style['--mk-action-height'], '34px');
});

const notionFrameSettings = JSON.stringify(legacy.layout.framework.settings);
const notionCompact = { d: 'w', fw: 'canvas', fc: 'e', fr: notionFrameSettings, l: 'w', i: 't', m: 'r' };
const notionLong = {
  mdv: '1', ds: 'notion', detail: 'wide-drawer', framework: 'canvas', frameContent: 'existing',
  frameSettings: notionFrameSettings, layout: 'workbench', icon: 'thin', motion: 'reduced',
};
function currentNotionHandoff(origin = 'https://make.qfei.cn') {
  const saved = copy(legacy);
  saved.foundation.contract = 'makeui-antd-foundation/v1';
  saved.foundation.asset = origin + '/design/makeui/antd-foundation-v1.json';
  saved.controls.asset = origin + '/design/makeui/controls-v1.json';
  Object.assign(saved.choices, {
    layout: 'workbench', reference: 'energy', navigation: 'system', illustration: 'default',
    recipe: 'document', presentation: 'native', componentLanguage: 'system',
    secondaryCardsEnabled: true, secondaryCardStyle: 'auto',
    tuning: { font: 'default', spacing: 'default', controls: 'default', radius: 'default' },
  });
  saved.layout.structure.resolvedNavigation.mode = 'workspace';
  saved.layout.recipe = { id: 'document', nav: 'workspace', surface: 'boxed', overview: 'ledger', cards: false };
  saved.layout.presentation = { id: 'native' };
  saved.layout.componentSuite = { id: 'system', rules: {} };
  saved.layout.secondaryCards = { enabled: true, style: 'auto', resolvedStyle: 'system' };
  saved.layout.framework.contentSource = 'existing';
  return saved;
}

test('deployed compact and long links import resolved handoffs from their own origin', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-current-handoff-'));
  try {
    const output = join(directory, 'snapshot.json');
    const payload = join(directory, 'browser handoff.json');
    const script = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
    const run = (url, ...args) => spawnSync(
      process.execPath, [script, url, '--output', output, ...args], { encoding: 'utf8' },
    );
    const compact = new URLSearchParams({ ...notionCompact, v: 'e', dt: '周报', da: 'c', dsb: '0' });
    const long = new URLSearchParams({
      ...notionLong, presentation: 'editorial', docTitle: '周报', docAlign: 'center', docSubtitle: '0',
    });
    for (const [origin, search] of [
      ['https://make.qfei.cn', 's=n&' + compact],
      ['https://test-make.qtech.cn', long],
    ]) {
      const url = origin + '/design/?' + search;
      const saved = currentNotionHandoff(origin);
      Object.assign(saved.controls.style, {
        '--mk-hover': 'rgba(10, 20, 30, 0.12)', '--mk-radius': '0px',
        '--mk-action-radius': '8px', '--mk-popup-radius': '12px',
      });
      saved.layout.presentation = { id: 'editorial' };
      saved.layout.secondaryCards.resolvedStyle = 'outline';
      saved.choices.presentation = 'editorial';
      saved.choices.documentData = { title: '周报', alignment: 'center', showSubtitle: false };
      writeFileSync(payload, JSON.stringify(saved));
      assert.match(run(url).stderr, /legacy-handoff/);
      const result = run(url, '--legacy-handoff', payload);
      assert.equal(result.status, 0, result.stderr);
      const snapshot = readFileSync(output, 'utf8');
      const plan = JSON.parse(snapshot).designPlan;
      assert.deepEqual(plan.provenance, { style: 'notion', source: 'design-source' });
      assert.equal(plan.appearance.colors.accent, '#123456');
      assert.equal(plan.appearance.colors['accent-soft'], 'rgba(10, 20, 30, 0.12)');
      assert.deepEqual(plan.appearance.controls, {
        fieldHeight: 36, fieldRadius: 0, actionHeight: 34, actionRadius: 8, popupRadius: 12,
      });
      assert.deepEqual(toFoundationDesign(plan).controls.style, {
        '--mk-height': '36px', '--mk-radius': '0px', '--mk-action-height': '34px',
        '--mk-action-radius': '8px', '--mk-popup-radius': '12px', '--mk-hover': 'rgba(10, 20, 30, 0.12)',
        '--mk-font': 'system-ui', '--mk-heading-font': 'system-ui', '--mk-mono-font': 'monospace',
      });
      assert.deepEqual(plan.layout.detail, { mode: 'wide-drawer', widths: { drawer: '50%', wideDrawer: '88%' } });
      assert.deepEqual(plan.layout.overview, { composition: 'ledger', cardLayout: false });
      assert.deepEqual(plan.layout.document, saved.choices.documentData);
      assert.equal(plan.layout.framework.contentSource, 'existing');
      assert.deepEqual(plan.layout.framework.regions[1].items, full().layout.framework.regions[1].items);
      assert.equal(plan.layout.presentation, 'editorial');
      assert.doesNotMatch(snapshot, /makeui-controls|componentLibrary|sourceUrl|antd-foundation-v1|[?#]mdv=/);
      const withoutFoundation = copy(saved);
      delete withoutFoundation.foundation;
      writeFileSync(payload, JSON.stringify(withoutFoundation));
      assert.equal(run(url, '--legacy-handoff', payload).status, 0);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
      const deployed = copy(saved);
      delete deployed.layout.structure.detailWidths;
      deployed.layout.structure.revision = 'page-structure-2026-10-20-v1';
      deployed.layout.structure.widths = { drawer: 560, wideDrawer: 960 };
      writeFileSync(payload, JSON.stringify(deployed));
      assert.equal(run(url, '--legacy-handoff', payload).status, 0);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
      deployed.layout.structure.widths.wideDrawer = 780;
      writeFileSync(payload, JSON.stringify(deployed));
      assert.match(run(url, '--legacy-handoff', payload).stderr, /缺少可识别的详情尺寸合同/);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
      for (const [wrongUrl, mutate] of [
        [url, value => { value.choices.ds = 'github'; }],
        [url, value => { value.controls.asset = 'https://other.example/design/makeui/controls-v1.json'; }],
        [url, value => { value.foundation.asset = 'https://other.example/design/makeui/antd-foundation-v1.json'; }],
        [url, value => { value.foundation.library = 'other'; }],
        [url, value => { value.foundation = null; }],
        [url, value => { value.choices.detailOpening = 'drawer'; }],
        [url, value => { value.layout.structure.detailWidths.wideDrawer = '99px'; }],
        [url, value => { value.designPlan = {}; }],
        [origin + '/design/?s=n&p=g', () => {}],
        [origin + '/design/?s=n&s=g&d=w', () => {}],
        [origin + '/design/?s=n&z=invalid', () => {}],
        [origin + '/design/?s=n&z=' + encodePacket({ bad: true }) + '&d=w', () => {}],
        [inputUrl, () => {}],
      ]) {
        const mismatch = copy(saved);
        mutate(mismatch);
        writeFileSync(payload, JSON.stringify(mismatch));
        assert.notEqual(run(wrongUrl, '--legacy-handoff', payload).status, 0, wrongUrl);
        assert.equal(readFileSync(output, 'utf8'), snapshot);
      }
      const withVisualChoices = copy(saved);
      withVisualChoices.choices.illustration = 'glass';
      Object.assign(withVisualChoices.choices.tuning, { palette: 'forest', fine: { shadow: 'soft' } });
      writeFileSync(payload, JSON.stringify(withVisualChoices));
      const visualOptions = new URLSearchParams({
        ...Object.fromEntries(compact), s: 'n', cl: '0', a: 'g',
        x: '~' + deflateRawSync(JSON.stringify(withVisualChoices.choices.tuning.fine)).toString('base64url'),
      });
      const compactVisual = origin + '/design/?' + visualOptions;
      const importedVisual = run(compactVisual, '--legacy-handoff', payload);
      assert.equal(importedVisual.status, 0, importedVisual.stderr);
      const visualSnapshot = readFileSync(output, 'utf8');
      assert.equal(JSON.parse(visualSnapshot).designPlan.appearance.palette, 'forest');
      for (const [key, wrong] of [
        ['cl', '1'], ['a', 'c'], ['dt', '日报'], ['dsb', '1'],
        ['x', '~' + deflateRawSync('{"shadow":"raised"}').toString('base64url')],
        ['fr', visualOptions.get('fr').replace('compact', 'standard')],
      ]) {
        const changed = new URL(compactVisual);
        changed.searchParams.set(key, wrong);
        assert.match(run(changed.href, '--legacy-handoff', payload).stderr, /选择不一致/, key);
        assert.equal(readFileSync(output, 'utf8'), visualSnapshot);
      }
      const packed = Buffer.from(compact.toString(), 'utf8');
      const compressed = deflateSync(packed).toString('base64url');
      writeFileSync(payload, JSON.stringify(saved));
      assert.equal(run(origin + '/design/?s=n&z=' + compressed + '#makeui', '--legacy-handoff', payload).status, 0);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a copied v1 plan imports the original pre-foundation handoff without inventing semantic typography', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui historical handoff '));
  try {
    const { link, handoff } = historicalV1.default;
    const output = join(directory, 'snapshot.json');
    const payload = join(directory, 'handoff.json');
    const run = (value, source = link) => {
      writeFileSync(payload, JSON.stringify(value));
      return spawnSync(process.execPath, [importerFile, source, '--output', output, '--legacy-handoff', payload], { encoding: 'utf8' });
    };
    const result = run(handoff);
    assert.equal(result.status, 0, result.stderr);
    const snapshot = readFileSync(output, 'utf8');
    const plan = JSON.parse(snapshot).designPlan;
    assert.equal(plan.layout.navigation.mode, 'top');
    assert.deepEqual(plan.layout.navigation.widths, { primaryRail: 64, secondarySidebar: 184, singleSidebar: 208 });
    assert.deepEqual(plan.layout.detail, { mode: 'system', widths: { drawer: '50%', wideDrawer: '88%' } });
    assert.deepEqual(plan.appearance.typography, {
      body: handoff.controls.style['--mk-font'], heading: handoff.controls.style['--mk-heading-font'],
    });
    const { roles, sources } = resolveTypography(toFoundationDesign(JSON.parse(snapshot)));
    assert.equal(roles.body, 14);
    assert.equal(roles.pageTitle, 24);
    assert.equal(sources.recordTitle, 'official-antd-v6:fontSizeHeading5');
    assert.equal(sources.body, 'legacy:metrics.bodySize');
    assert.equal(sources.pageTitle, 'legacy:metrics.headingSize');
    for (const [mutate, message] of [
      [value => { value.layout.structure.revision = 'unrecognized'; }, /旧方案.*导航/],
      [value => { value.layout.structure.navigation.id = 'double'; }, /旧方案.*导航/],
      [value => { value.layout.structure.widths.primaryRail = undefined; }, /旧方案.*导航/],
      [value => { value.layout.structure.widths.wideDrawer = 990; }, /旧方案.*详情/],
      [value => { value.metrics.bodySize = undefined; }, /字号/],
      [value => { value.typography = null; }, /字号/],
      [value => { value.layout.structure.resolvedNavigation = null; }, /导航/],
      [value => { value.foundation = { contract: 'makeui-antd-foundation/v1', library: 'antd', asset: 'https://other.example/design/makeui/antd-foundation-v1.json' }; }, /同一 MakeDesign 部署/],
    ]) {
      const invalid = copy(handoff);
      mutate(invalid);
      const rejected = run(invalid);
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.match(rejected.stderr, message);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
    }
    const mismatch = run(handoff, link + '&n=d');
    assert.equal(mismatch.status, 1, mismatch.stderr);
    assert.match(mismatch.stderr, /交接与方案链接选择不一致/);
    assert.equal(readFileSync(output, 'utf8'), snapshot);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the historical v1 illustration resolves only a same-deployment asset with a digest', () => {
  const { link, handoff } = historicalV1.illustrated;
  const url = new URL(link);
  const project = (value) => importDesignPlan(projectLegacyHandoff(value, url, readLegacySelection(url))).designPlan;
  const plan = project(handoff);
  assert.equal(plan.layout.navigation.mode, 'double');
  assert.deepEqual(plan.layout.detail, { mode: 'wide-drawer', widths: { drawer: '50%', wideDrawer: '88%' } });
  assert.equal(plan.illustration.asset, 'https://test-make.qtech.cn/design/assets/overview-glass.png');
  assert.equal(plan.illustration.sha256, handoff.illustration.sha256);
  for (const change of [
    (value) => { value.illustration.path = 'assets/../overview-glass.png'; },
    (value) => { value.illustration.path = '//other.example/assets/overview-glass.png'; },
    (value) => { value.illustration.sha256 = undefined; },
    (value) => { value.layout.structure.resolvedNavigation = { mode: 'double' }; },
  ]) {
    const invalid = copy(handoff);
    change(invalid);
    assert.throws(() => project(invalid), /旧版交接/);
  }
});

test('legacy document whitespace is normalized after matching the original title', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-document-handoff-'));
  try {
    const output = join(directory, 'snapshot.json');
    const payload = join(directory, 'browser handoff.json');
    const script = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
    const run = (search, title) => {
      const saved = currentNotionHandoff();
      saved.choices.documentData = { title, alignment: 'center', showSubtitle: false };
      writeFileSync(payload, JSON.stringify(saved));
      return spawnSync(process.execPath, [
        script, 'https://make.qfei.cn/design/?' + search, '--output', output, '--legacy-handoff', payload,
      ], { encoding: 'utf8' });
    };
    for (const title of ['第二季度\t销售复盘', '第二季度\n销售复盘', '第二季度\r\n销售复盘']) {
      const compact = new URLSearchParams({ ...notionCompact, dt: title, da: 'c', dsb: '0' });
      const long = new URLSearchParams({
        ...notionLong, docTitle: title, docAlign: 'center', docSubtitle: '0',
      });
      const packed = deflateSync(compact.toString()).toString('base64url');
      for (const search of ['s=n&' + compact, long, 's=n&z=' + packed]) {
        const result = run(search, title);
        assert.equal(result.status, 0, result.stderr);
        const snapshot = readFileSync(output, 'utf8');
        assert.deepEqual(JSON.parse(snapshot).designPlan.layout.document, {
          title: '第二季度 销售复盘', alignment: 'center', showSubtitle: false,
        });
        assert.match(run(search, '第二季度 销售复盘').stderr, /选择不一致/);
        assert.equal(readFileSync(output, 'utf8'), snapshot);
      }
    }
    const snapshot = readFileSync(output, 'utf8');
    const title = '第二季度\f销售复盘';
    const compact = new URLSearchParams({ ...notionCompact, s: 'n', dt: title, da: 'c', dsb: '0' });
    assert.match(run(compact, title).stderr, /文档排版设置无效/);
    assert.equal(readFileSync(output, 'utf8'), snapshot);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('visible legacy save options reject a stale same-origin handoff without replacing the snapshot', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-visual-handoff-'));
  try {
    const output = join(directory, 'snapshot.json');
    const payload = join(directory, 'browser handoff.json');
    const script = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
    const saved = currentNotionHandoff();
    saved.layout.recipe = { id: 'outline', nav: 'side', surface: 'boxed' };
    saved.layout.structure.resolvedNavigation.mode = 'single';
    saved.layout.presentation = { id: 'bold' };
    saved.layout.componentSuite = { id: 'line', rules: { rowHeight: 44 } };
    saved.layout.secondaryCards = { enabled: false, style: 'accent', resolvedStyle: 'accent' };
    saved.layout.framework.contentSource = 'existing';
    Object.assign(saved.choices, {
      layout: 'workbench', reference: 'bpm-form', recipe: 'outline', presentation: 'bold',
      componentLanguage: 'line', secondaryCardsEnabled: false, secondaryCardStyle: 'accent',
      tuning: { font: 'large', spacing: 'compact', controls: 'large', radius: 'small' },
    });
    const run = (search, handoff) => {
      writeFileSync(payload, JSON.stringify(handoff));
      return spawnSync(process.execPath, [
        script, 'https://make.qfei.cn/design/?' + search, '--output', output, '--legacy-handoff', payload,
      ], { encoding: 'utf8' });
    };
    const selections = {
      l: 'w', b: 'f', i: 't', m: 'r', r: 'c', v: 'b', u: 'l',
      sc: '0', cs: 'a', f: 'l', sp: 'c', h: 'l', rd: 's',
    };
    const combined = new URLSearchParams({ ...notionCompact, ...selections });
    const long = new URLSearchParams({
      ...notionLong, reference: 'bpm-form', recipe: 'outline', presentation: 'bold',
      components: 'line', secondaryCards: '0', cardStyle: 'accent',
      font: 'large', spacing: 'compact', controls: 'large', radius: 'small',
    });
    for (const search of ['s=n&' + combined, long, 's=n&z=' + deflateSync(combined.toString()).toString('base64url')]) {
      const result = run(search, saved);
      assert.equal(result.status, 0, result.stderr);
    }
    const snapshot = readFileSync(output, 'utf8');
    const changes = {
      l: ['layout', 'application'], b: ['reference', 'energy'], i: ['icon', 'default'],
      m: ['motion', 'system'], r: ['recipe', 'document'], v: ['presentation', 'native'],
      u: ['componentLanguage', 'system'], sc: ['secondaryCardsEnabled', true], cs: ['secondaryCardStyle', 'auto'],
    };
    const presetChanges = { f: 'font', sp: 'spacing', h: 'controls', rd: 'radius' };
    for (const key of Object.keys(selections)) {
      const stale = copy(saved);
      if (changes[key]) {
        const [field, wrong] = changes[key];
        stale.choices[field] = wrong;
        if (key === 'r') stale.layout.recipe.id = wrong;
        if (key === 'v') stale.layout.presentation.id = wrong;
        if (key === 'u') stale.layout.componentSuite.id = wrong;
        if (key === 'sc') stale.layout.secondaryCards.enabled = wrong;
        if (key === 'cs') stale.layout.secondaryCards.style = wrong;
      } else {
        stale.choices.tuning[presetChanges[key]] = 'default';
      }
      const result = run('s=n&' + combined, stale);
      assert.equal(result.status, 1, key);
      assert.match(result.stderr, /选择不一致/, key);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('omitted v1 choices match only the published defaults and never overwrite a snapshot', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-default-handoff-'));
  try {
    const output = join(directory, 'snapshot.json');
    const payload = join(directory, 'browser handoff.json');
    const script = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
    const saved = copy(legacy);
    saved.foundation.contract = 'makeui-antd-foundation/v1';
    saved.choices = {
      ds: 'github', layout: 'application', reference: 'energy', theme: 'light', icon: 'default',
      motion: 'system', illustration: 'default', recipe: 'repository', navigation: 'system', detailOpening: 'system',
      presentation: 'native', componentLanguage: 'system', secondaryCardsEnabled: true, secondaryCardStyle: 'auto',
      tuning: { font: 'default', spacing: 'default', controls: 'default', radius: 'default' },
    };
    delete saved.layout.framework;
    saved.layout.structure.resolvedNavigation.mode = 'top';
    saved.layout.recipe = { id: 'repository', nav: 'top', surface: 'boxed' };
    saved.layout.presentation = { id: 'native' };
    saved.layout.componentSuite = { id: 'system', rules: {} };
    saved.layout.secondaryCards = { enabled: true, style: 'auto', resolvedStyle: 'system' };
    const run = (search, handoff) => {
      writeFileSync(payload, JSON.stringify(handoff));
      return spawnSync(process.execPath, [
        script, 'https://make.qfei.cn/design/?' + search, '--output', output, '--legacy-handoff', payload,
      ], { encoding: 'utf8' });
    };
    const defaults = 's=g';
    const accepted = run(defaults, saved);
    assert.equal(accepted.status, 0, accepted.stderr);
    const original = readFileSync(output, 'utf8');
    const mismatches = [
      ['layout', value => { value.choices.layout = 'dual-navigation'; }],
      ['reference', value => { value.choices.reference = 'bpm-form'; }],
      ['icon', value => { value.choices.icon = 'thin'; }],
      ['motion', value => { value.choices.motion = 'reduced'; }],
      ['recipe', value => { value.choices.recipe = value.layout.recipe.id = 'projects'; }],
      ['presentation', value => { value.choices.presentation = value.layout.presentation.id = 'bold'; }],
      ['components', value => { value.choices.componentLanguage = value.layout.componentSuite.id = 'line'; }],
      ['secondary cards', value => { value.choices.secondaryCardsEnabled = value.layout.secondaryCards.enabled = false; }],
      ['card style', value => {
        value.choices.secondaryCardStyle = value.layout.secondaryCards.style = value.layout.secondaryCards.resolvedStyle = 'accent';
      }],
      ...Object.entries({ font: 'large', spacing: 'compact', controls: 'large', radius: 'small' })
        .map(([field, choice]) => [field, value => { value.choices.tuning[field] = choice; }]),
      ['theme', value => { value.choices.theme = 'dark'; }],
      ['navigation', value => { value.choices.navigation = value.layout.structure.resolvedNavigation.mode = 'double'; }],
      ['illustration', value => { value.choices.illustration = 'glass'; }],
      ['palette', value => { value.choices.tuning.palette = 'forest'; }],
      ['fine', value => { value.choices.tuning.fine = { shadow: 'raised' }; }],
    ];
    for (const form of [defaults, 'mdv=1&ds=github', 's=g&z=' + deflateSync('k=2').toString('base64url')]) {
      const valid = run(form, saved);
      assert.equal(valid.status, 0, valid.stderr);
      assert.equal(readFileSync(output, 'utf8'), original);
    }
    const acceptedMismatches = [];
    for (const [name, mutate] of mismatches) {
      const stale = copy(saved);
      mutate(stale);
      const result = run(defaults, stale);
      const unchanged = readFileSync(output, 'utf8') === original;
      if (result.status !== 1 || !/选择不一致/.test(result.stderr) || !unchanged) acceptedMismatches.push(name);
      if (!unchanged) writeFileSync(output, original);
    }
    const selected = copy(saved);
    selected.choices.layout = 'workbench';
    const workbench = 's=g&l=w';
    const documentDefault = run(workbench, selected);
    assert.equal(documentDefault.status, 0, documentDefault.stderr);
    const noOverride = readFileSync(output, 'utf8');
    assert.equal(JSON.parse(noOverride).designPlan.layout.document, undefined);
    const withTitle = copy(selected);
    withTitle.choices.documentData = { title: '第二季度\t销售复盘', alignment: 'left', showSubtitle: true };
    const docMismatch = run(workbench, withTitle);
    if (docMismatch.status !== 1 || !/选择不一致/.test(docMismatch.stderr)) acceptedMismatches.push('workbench title');
    assert.deepEqual(acceptedMismatches, []);
    assert.equal(readFileSync(output, 'utf8'), noOverride);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the neutral importer exposes no AntD adapter types or runtime exports', async () => {
  const script = '../skills/makeui/scripts/import-design-plan.mjs';
  assert.deepEqual(Object.keys(await import(script)), ['importDesignPlan', 'pinDesignAssets']);
  const declaration = readFileSync(new URL(script.replace(/\.mjs$/, '.d.mts'), import.meta.url), 'utf8');
  assert.doesNotMatch(declaration, /\bantd\b|toFoundationDesign/);
  const adapter = readFileSync(new URL('../skills/makeui/assets/design-plan/antd.d.mts', import.meta.url), 'utf8');
  assert.match(adapter, /from ['"]..\/antd-foundation\/types\.js['"]/);
});

const dependencyOption = process.argv.find((option) => option.startsWith('--dependencies='));
if (dependencyOption) {
  test('installed importer and AntD adapter declarations compile in strict Node16 and NodeNext hosts', () => {
    const deps = resolve(dependencyOption.slice('--dependencies='.length));
    const tsc = join(deps, 'typescript', 'bin', 'tsc');
    assert.equal(existsSync(tsc), true, 'TypeScript compiler required for portable declarations check');
    const directory = mkdtempSync(join(tmpdir(), 'makeui design types '));
    try {
      const neutral = join(directory, 'neutral');
      const antD = join(directory, 'antd');
      const skill = fileURLToPath(new URL('../skills/makeui/', import.meta.url));
      for (const workspace of [neutral, antD]) {
        mkdirSync(join(workspace, 'makeui', 'scripts'), { recursive: true });
        mkdirSync(join(workspace, 'makeui', 'assets', 'design-plan'), { recursive: true });
        for (const name of [
          'scripts/import-design-plan.mjs', 'scripts/import-design-plan.d.mts',
          'assets/design-plan/contract.mjs', 'assets/design-plan/contract.d.mts',
          'assets/design-plan/legacy-handoff.mjs',
        ]) cpSync(join(skill, name), join(workspace, 'makeui', name));
      }
      symlinkSync(deps, join(antD, 'node_modules'), 'junction');
      cpSync(join(skill, 'assets', 'antd-foundation'), join(antD, 'makeui', 'assets', 'antd-foundation'), { recursive: true });
      for (const file of ['antd.mjs', 'antd.d.mts'])
        cpSync(join(skill, 'assets', 'design-plan', file), join(antD, 'makeui', 'assets', 'design-plan', file));
      writeFileSync(join(neutral, 'consumer.mts'), [
        "import { importDesignPlan } from './makeui/scripts/import-design-plan.mjs';",
        "const snapshot = importDesignPlan({});",
        "snapshot.designPlan.layout.detail.widths.drawer satisfies \`\${number}%\`;",
      ].join('\n'));
      writeFileSync(join(antD, 'consumer.mts'), [
        "import { importDesignPlan } from './makeui/scripts/import-design-plan.mjs';",
        "import { toFoundationDesign } from './makeui/assets/design-plan/antd.mjs';",
        "const snapshot = importDesignPlan({});",
        "const projected = toFoundationDesign(snapshot, snapshot.localAssets?.illustration.path);",
        "projected.illustration?.asset satisfies string | undefined;",
        "projected.choices?.detailOpening satisfies 'system' | 'page' | 'drawer' | 'wide-drawer' | undefined;",
        "projected.choices?.documentData satisfies typeof snapshot.designPlan.layout.document;",
        "// @ts-expect-error the adapter result must retain the document alignment choices",
        "projected.choices?.documentData?.alignment satisfies 'right';",
        "// @ts-expect-error the adapter must expose a typed shape, not any",
        "projected.unknownProviderOption;",
        "// @ts-expect-error the adapter result cannot use an unsupported container",
        "projected.choices?.detailOpening satisfies 'popup';",
      ].join('\n'));
      for (const module of ['Node16', 'NodeNext']) {
        for (const cwd of [neutral, antD]) {
          const result = spawnSync(process.execPath, [
            tsc, '--strict', '--noEmit', '--module', module, '--target', 'ES2022',
            // Check real consumer types. AntD's own dependency declarations contain
            // unrelated TS2430/TS1541 under the Node module resolvers.
            ...(cwd === antD ? ['--skipLibCheck'] : []),
            '--jsx', 'react-jsx', 'consumer.mts',
          ], { cwd, encoding: 'utf8' });
          assert.equal(result.status, 0, module + ' in ' + cwd + ': ' + result.stdout + result.stderr);
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('malformed or unsupported new disclosures never fall back to legacy', () => {
  for (const plan of [null, {}, { ...full(), contract: 'makedesign-plan/v9' }]) {
    assert.throws(() => importDesignPlan({ ...legacy, designPlan: plan }), /合同|方案/);
  }
  assert.throws(() => importDesignPlan({ ...legacy, designPlan: undefined }), /方案/);
  assert.throws(() => importDesignPlan({ ...full(), requiredCapabilities: ['new-resizable-panel'] }, { capabilities: [] }), /new-resizable-panel/);
  assert.throws(() => importDesignPlan({}, { sourceUrl: inputUrl }), /方案/);
  assert.throws(() => importDesignPlan(full(), { sourceUrl: 'https://other.example/design/?mdv=2#plan=' + planPacket }), /入口/);
  assert.doesNotThrow(() => importDesignPlan(full(), { sourceUrl: 'http://127.0.0.1:5175/?mdv=2#plan=' + planPacket }));
  assert.throws(() => importDesignPlan(legacy), /合同|方案/);
  assert.throws(() => importDesignPlan(legacy, { sourceUrl: inputUrl }), /合同|方案/);
});

test('geometry, placements, role capabilities, assets and snapshots are validated', () => {
  const plan = full();
  const forgeries = [
    [value => { value.layout.detail.widths.wideDrawer = '960px'; }, /比例/],
    [value => { value.layout.framework.regions.pop(); }, /业务区域|布局/],
    [value => { value.layout.framework.regions[1].items[0].role = 'future-control'; }, /future-control/],
    [value => { value.layout.framework.regions[0].items.push({kind:'view',role:'records'}); }, /记录|重复/],
    [value => { value.illustration = { asset: 'https://other.example/demo.svg' }; }, /资源/],
  ];
  for (const [mutate, expected] of forgeries) {
    const invalid = copy(plan);
    mutate(invalid);
    assert.throws(() => importDesignPlan(invalid, {sourceUrl: inputUrl}), expected);
  }
  const updated = copy(plan);
  updated.appearance.colors.accent = '#abcdef';
  updated.layout.detail.widths.wideDrawer = '85%';
  const snapshot = importDesignPlan(updated, { sourceUrl: inputUrl });
  assert.notEqual(snapshot.revision, importDesignPlan(plan).revision);
  assert.equal(snapshot.designPlan.layout.detail.widths.wideDrawer, '85%');
  assert.throws(() => importDesignPlan({ ...snapshot, revision: 'sha256:bad' }), /修订/);
  assert.equal(importDesignPlan(snapshot).revision, snapshot.revision);
});

test('the shared plan validator only accepts a safe illustration filter value', () => {
  const plan = full();
  plan.illustration = { asset: 'https://make.qfei.cn/design/assets/banner.png',
    filter: 'hue-rotate(-16deg)' };
  assert.doesNotThrow(() => validateDesignPlan(plan));
  for (const filter of ['none; invalid', 'url(placeholder)', null]) {
    plan.illustration.filter = filter;
    assert.throws(() => validateDesignPlan(plan), /插图/);
    assert.throws(() => importDesignPlan(plan), /插图/);
  }
});

test('CLI decodes the only supplied link into a portable snapshot and keeps it on rejected updates', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-plan-'));
  try {
    const output = join(directory, 'make-design.json');
    const script = new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url);
    const useLink = (url, ...args) => spawnSync(process.execPath, [script.pathname, url, '--output', output, ...args], { encoding: 'utf8' });
    const run = (...args) => useLink(inputUrl, ...args);
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const snapshot = readFileSync(output, 'utf8');
    assert.deepEqual(JSON.parse(snapshot), importDesignPlan(full()));
    assert.doesNotMatch(snapshot, /sourceUrl|[?#]mdv=|#plan=/);
    assert.equal(snapshot.includes(planPacket), false);
    const previousFileArgument = spawnSync(process.execPath, [script.pathname, inputUrl, 'handoff.json', '--output', output], {
      encoding: 'utf8',
    });
    assert.notEqual(previousFileArgument.status, 0);
    const host = join(directory, 'host.json');
    writeFileSync(host, JSON.stringify({ navigationModes: ['bottom'], controlRoles: ['pagination'] }));
    const unsupported = run('--host-capabilities', host);
    assert.notEqual(unsupported.status, 0);
    assert.match(unsupported.stderr, /text-input/);
    writeFileSync(host, JSON.stringify({ navigationModes: ['bottom'], controlRoles: ['pagination', 'text-input'] }));
    assert.equal(run('--host-capabilities', host).status, 0);

    const compressed = Buffer.from(planPacket, 'base64url');
    const corrupted = Buffer.from(compressed);
    corrupted[corrupted.length - 1] ^= 1;
    for (const invalid of [
      '-', 'https://make.qfei.cn/design/?s=n', inputUrl + '&view=agent', inputUrl + '&view=record-preview',
      linkRoot + encodePacket(full()), linkRoot + encodePacket({ designPlan: full(), editorQuery: '?mdv=1' }),
      linkRoot + encodePacket({ designPlan: {} }), linkRoot + corrupted.toString('base64url'),
      linkRoot + compressed.subarray(0, -2).toString('base64url'),
      linkRoot + Buffer.concat([compressed, Buffer.from([0])]).toString('base64url'),
      linkRoot + encodePacket({ designPlan: full(), padding: 'A'.repeat(256 * 1024) }),
    ]) {
      assert.notEqual(useLink(invalid).status, 0);
      assert.equal(readFileSync(output, 'utf8'), snapshot);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a CLI host manifest cannot enable a required capability outside the supported contract', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-unsupported-capability-'));
  try {
    const output = join(directory, 'snapshot.json');
    const manifest = join(directory, 'host-capabilities.json');
    const plan = full();
    plan.requiredCapabilities.push('future-feature');
    const capabilities = plan.requiredCapabilities;
    assert.deepEqual(importDesignPlan(plan, { capabilities }).designPlan.requiredCapabilities, capabilities);
    const run = (link, ...args) => spawnSync(process.execPath, [importerFile, link, '--output', output, ...args], { encoding: 'utf8' });
    assert.equal(run(inputUrl).status, 0);
    const previous = readFileSync(output);
    writeFileSync(manifest, JSON.stringify({ capabilities }));
    const link = linkRoot + encodePacket({ designPlan: plan });
    const rejected = run(link, '--host-capabilities', manifest);
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /future-feature/);
    assert.deepEqual(readFileSync(output), previous);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('malformed explicit host manifests leave the existing project snapshot untouched', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-host-manifest-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, 'snapshot.json');
  const manifestFile = join(directory, 'host capabilities.json');
  const original = spawnSync(process.execPath, [importerFile, inputUrl, '--output', output], { encoding: 'utf8' });
  assert.equal(original.status, 0, original.stderr);
  const previousBytes = readFileSync(output);
  const updated = full();
  updated.appearance.colors.accent = '#abcdef';
  const args = [importerFile, linkRoot + encodePacket({ designPlan: updated }), '--output', output];
  const run = (manifest) => {
    writeFileSync(manifestFile, JSON.stringify(manifest));
    return spawnSync(process.execPath, [...args, '--host-capabilities', manifestFile], { encoding: 'utf8' });
  };

  for (const [label, manifest] of [
    ['数组', []],
    ['字符串', 'stale config'],
    ['空值', null],
    ['数字', 0],
    ['拼错字段', { capabilites: [] }],
    ['混合已知和未知字段', { navigationModes: ['bottom'], controlRole: [] }],
    ['非字符串数组', { navigationModes: [false] }],
  ]) {
    await context.test(label, () => {
      writeFileSync(output, previousBytes);
      const result = run(manifest);
      assert.notEqual(result.status, 0, result.stderr);
      assert.match(result.stderr, /项目能力清单无效/);
      assert.deepEqual(readFileSync(output), previousBytes);
    });
  }

  writeFileSync(output, previousBytes);
  const unsupported = run({ capabilities: [] });
  assert.notEqual(unsupported.status, 0, unsupported.stderr);
  assert.match(unsupported.stderr, /responsive-record-detail/);
  assert.deepEqual(readFileSync(output), previousBytes);
  const wrongNavigation = run({ navigationModes: ['single'] });
  assert.notEqual(wrongNavigation.status, 0, wrongNavigation.stderr);
  assert.match(wrongNavigation.stderr, /不支持所选导航方式/);
  assert.deepEqual(readFileSync(output), previousBytes);

  const partial = run({ controlRoles: ['text-input', 'pagination'] });
  assert.equal(partial.status, 0, partial.stderr);
  assert.deepEqual(JSON.parse(readFileSync(output)), importDesignPlan(updated));
  const allowedWithoutConstraints = run({});
  assert.equal(allowedWithoutConstraints.status, 0, allowedWithoutConstraints.stderr);
});

test('CLI preserves the existing snapshot and writes no asset when image responses are invalid', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-invalid-art-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, 'snapshot.json');
  await runCliAsync(process.execPath, [importerFile, inputUrl, '--output', output]);
  const previousBytes = readFileSync(output);
  const html = Buffer.from('<!doctype html><title>Design SPA fallback</title>');
  const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
  const gifImage = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
  // Cut a valid GIF within a comment sub-block whose data contains a trailer-like byte.
  const commentedGif = Buffer.concat([
    gifImage.subarray(0, 19), Buffer.from([0x21, 0xfe, 3, 0x61, 0x3b, 0x62, 0]), gifImage.subarray(19),
  ]);
  const truncatedGif = commentedGif.subarray(0, 24);
  // A real AVIF prefix cut off immediately after its metadata box header.
  const truncatedAvif = Buffer.from('00000018667479706176696600000000617669666d6966310000014a6d657461', 'hex');
  // Same file with complete metadata and its entire media data box removed.
  const metadataOnlyAvif = Buffer.from(
    'AAAAGGZ0eXBhdmlmAAAAAGF2aWZtaWYxAAABSm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAA' +
    'AAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVp' +
    'bmZlAgAAAAABAABhdjAxAAAAAKppcHJwAAAAiGlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlz' +
    'cGUAAAAAAAAAAgAAAAIAAAAoY2xhcAAAAAEAAAABAAAAAQAAAAH/wAAAAIAAAP/AAAAAgAAAAAAACWlyb3QAAAAAEHBp' +
    'eGkAAAAAAwgICAAAAAxhdjFDgQAMAAAAABppcG1hAAAAAAAAAAEAAQeBAgMGh4SFAAAAHmlsb2MAAAAARAAAAQABAAAA' +
    'AQAAAXIAAAAv',
    'base64',
  );
  const jpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEA' +
    'AKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAA' +
    'ABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkK' +
    'C//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYn' +
    'KCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqy' +
    's7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAAB' +
    'AgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoW' +
    'JDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZ' +
    'mqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwIC' +
    'AwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQE' +
    'BxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQAC' +
    'EQMRAD8A+L6KKK/lM/38P//Z',
    'base64',
  );
  // A real JFIF picture may contain a separate JPEG thumbnail inside an APP0 segment.
  const thumbnailHeader = Buffer.from([0xff, 0xe0, 0, 0, 0x4a, 0x46, 0x58, 0x58, 0, 0x10]);
  thumbnailHeader.writeUInt16BE(thumbnailHeader.length - 2 + jpeg.length, 2);
  const thumbnailOnlyJpeg = Buffer.concat([jpeg.subarray(0, 20), thumbnailHeader, jpeg]);
  const jpegWithThumbnail = Buffer.concat([thumbnailOnlyJpeg, jpeg.subarray(20)]);
  const cases = [
    ['fallback.png', 200, 'text/html; charset=utf-8', html],
    ['wrong-header.png', 200, 'image/png', html],
    ['not-found.png', 404, 'text/html', html],
    ['empty.png', 200, 'image/png', Buffer.alloc(0)],
    ['truncated.png', 200, 'image/png', pngSignature],
    ['truncated.avif', 200, 'image/avif', truncatedAvif],
    ['metadata-only.avif', 200, 'image/avif', metadataOnlyAvif],
    ['truncated.gif', 200, 'image/gif', truncatedGif],
    ['thumbnail-only.jpeg', 200, 'image/jpeg', thumbnailOnlyJpeg],
    ['wrong-type.png', 200, 'image/png', gifImage],
  ];
  const validFormats = [
    ['full-comment.gif', 200, 'image/gif', commentedGif],
    ['full-thumbnail.jpeg', 200, 'image/jpeg', jpegWithThumbnail],
  ];
  const formats = [...cases, ...validFormats];
  let repairedFallback = false;
  const server = createServer((request, response) => {
    const [name, status, type, image] = formats.find(([entry]) => request.url === '/design/assets/' + entry);
    if (name === 'fallback.png' && repairedFallback) {
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(redPng);
      return;
    }
    response.writeHead(status, { 'Content-Type': type });
    response.end(image);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolveClose) => server.close(resolveClose)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const [name] of cases) {
    await context.test(name, async () => {
      writeFileSync(output, previousBytes);
      rmSync(join(directory, 'design-assets'), { recursive: true, force: true });
      const asset = origin + '/design/assets/' + name;
      const link = origin + '/design/?mdv=2#plan=' + encodePacket({ designPlan: { ...full(), illustration: { asset } } });
      await assert.rejects(runCliAsync(process.execPath, [importerFile, link, '--output', output]), /插图/);
      assert.deepEqual(readFileSync(output), previousBytes);
      assert.equal(existsSync(join(directory, 'design-assets')), false);
    });
  }
  for (const [name, , , bytes] of validFormats) {
    await context.test(name + ' pins successfully', async () => {
      const asset = origin + '/design/assets/' + name;
      const link = origin + '/design/?mdv=2#plan=' + encodePacket({ designPlan: { ...full(), illustration: { asset } } });
      await runCliAsync(process.execPath, [importerFile, link, '--output', output]);
      const result = JSON.parse(readFileSync(output));
      assert.deepEqual(readFileSync(join(directory, result.localAssets.illustration.path)), bytes);
      rmSync(join(directory, 'design-assets'), { recursive: true, force: true });
    });
  }
  await context.test('legacy cache cannot make a fallback page pass', async () => {
    const asset = origin + '/design/assets/fallback.png';
    const sha256 = createHash('sha256').update(html).digest('hex');
    const path = 'design-assets/' + sha256 + '.png';
    const cached = {
      ...importDesignPlan({ ...full(), illustration: { asset, sha256 } }),
      localAssets: { illustration: { path, sha256 } },
    };
    const original = JSON.stringify(cached, null, 2) + '\n';
    writeFileSync(output, original);
    mkdirSync(join(directory, 'design-assets'));
    writeFileSync(join(directory, path), html);
    const link = origin + '/design/?mdv=2#plan=' + encodePacket({ designPlan: { ...full(), illustration: { asset } } });
    await assert.rejects(runCliAsync(process.execPath, [importerFile, link, '--output', output]), /图片格式/);
    assert.equal(readFileSync(output, 'utf8'), original);
    assert.deepEqual(readFileSync(join(directory, path)), html);

    repairedFallback = true;
    const explicitLink = origin + '/design/?mdv=2#plan=' + encodePacket({ designPlan: { ...full(), illustration: { asset, sha256 } } });
    await assert.rejects(runCliAsync(process.execPath, [importerFile, explicitLink, '--output', output]), /摘要/);
    assert.equal(readFileSync(output, 'utf8'), original);

    await runCliAsync(process.execPath, [importerFile, link, '--output', output]);
    const repaired = JSON.parse(readFileSync(output));
    assert.notEqual(repaired.revision, cached.revision);
    assert.equal(repaired.designPlan.illustration.sha256, createHash('sha256').update(redPng).digest('hex'));
    assert.deepEqual(readFileSync(join(directory, repaired.localAssets.illustration.path)), redPng);
    assert.deepEqual(readFileSync(join(directory, path)), html);
  });
});

test('the CLI runs when the Skill is reached through a directory alias', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-plan-alias-'));
  try {
    const skill = fileURLToPath(new URL('../skills/makeui/', import.meta.url));
    const alias = join(directory, 'linked skill');
    symlinkSync(skill, alias, 'junction');
    const output = join(directory, 'snapshot.json');
    const script = join(alias, 'scripts', 'import-design-plan.mjs');
    const result = spawnSync(process.execPath, [script, inputUrl, '--output', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), importDesignPlan(full()));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the first illustration-free import creates the requested project directory', () => {
  const directory = mkdtempSync(join(tmpdir(), 'makeui-plan-first-import-'));
  try {
    const project = join(directory, 'app', 'design');
    const output = join(project, 'make-design.json');
    const script = fileURLToPath(new URL('../skills/makeui/scripts/import-design-plan.mjs', import.meta.url));
    const run = (link) => spawnSync(process.execPath, [script, link, '--output', output], { encoding: 'utf8' });
    assert.notEqual(run(linkRoot + encodePacket({ designPlan: {} })).status, 0);
    assert.equal(existsSync(project), false, 'an invalid link must not create the output directory');
    const result = run(inputUrl);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), importDesignPlan(full()));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('normalized plans strip vendor instructions and validate the actual host bindings', () => {
  const plan = full();
  plan.foundation = legacy.foundation;
  plan.appearance.typography.imports = ['antd'];
  plan.layout.framework.componentLibrary = { package: 'antd' };
  plan.layout.framework.regions[1].items[0].props = { onClick: 'untrusted source' };
  const snapshot = importDesignPlan(plan);
  assert.doesNotMatch(JSON.stringify(snapshot.designPlan), /foundation|componentLibrary|antd|onClick/);
  assert.throws(() => importDesignPlan(plan, { controlRoles: ['pagination'] }), /text-input/);
  assert.throws(() => importDesignPlan(plan, { navigationModes: ['single'] }), /bottom/);
  assert.throws(() => importDesignPlan(plan, { sourceUrl: 'https://make.qfei.cn/design/?mdv=2&plan=' + planPacket }), /链接/);
});

test('workbench document settings and overview layout survive the AntD projection', () => {
  const chosen = full();
  chosen.layout.document = { title: '设备周报', alignment: 'center', showSubtitle: false };
  for (const overview of [
    { composition: 'ledger', cardLayout: true },
    { composition: 'strip', cardLayout: false },
  ]) {
    const snapshot = importDesignPlan({ ...chosen, layout: { ...chosen.layout, overview } });
    const projected = toFoundationDesign(snapshot);
    assert.deepEqual(projected.choices.documentData, chosen.layout.document);
    assert.equal(projected.layout.recipe.overview, overview.composition);
    assert.equal(projected.layout.recipe.cards, overview.cardLayout);
    assert.deepEqual(resolveAppPresentation(projected).overview, overview);
  }
});

test('required capabilities are derived from the selected features and URL versions are explicit', () => {
  const plan = full();
  plan.requiredCapabilities = [];
  assert.throws(() => importDesignPlan(plan, { capabilities: [] }), /responsive-record-detail.*framework-regions/);
  for (const suffix of [
    '?s=n', '?mdv=1&ds=notion', '?mdv=987', '?mdv=2', '?mdv=2&plan=' + planPacket, '?mdv=2#plan=',
    '?mdv=2&mdv=2#plan=' + planPacket, '?mdv=2&s=n#plan=' + planPacket, '?mdv=2&view=agent#plan=' + planPacket,
    '?mdv=2#makedesign-plan', '?mdv=2#plan=' + planPacket + '&plan=' + planPacket,
    '?mdv=2#plan=' + planPacket + '&view=agent', '?mdv=2#plan=' + planPacket + '&view=record-preview',
    '?mdv=2#plan=' + planPacket + '&view=agent&view=agent', '?mdv=2#plan=' + planPacket + '&view=unknown',
    '?mdv=2#plan=' + planPacket + '&other=x', '?mdv=2#plan=bad*packet', '?mdv=2#plan=' + 'A'.repeat(100001),
  ]) {
    assert.throws(() => importDesignPlan(full(), { sourceUrl: 'https://make.qfei.cn/design/' + suffix }), /链接|方案/);
  }
});

test('the URL validates the deployment for import without becoming project data', () => {
  const project = importDesignPlan(full(), { sourceUrl: inputUrl.replace('?mdv=2', '?mdv=2&utm_source=fixture') });
  assert.deepEqual(project, importDesignPlan(full()));
  assert.deepEqual(importDesignPlan({ ...project, sourceUrl: inputUrl }), project);
  assert.deepEqual(importDesignPlan({ ...project, sourceUrl: 'https://make.qfei.cn/design/?s=n' }), project);
  const plan = full();
  plan.illustration = { asset: 'https://test-make.qtech.cn/design/assets/workspace-ribbon.webp' };
  assert.doesNotThrow(() => importDesignPlan(plan));
  assert.throws(() => importDesignPlan(plan, { sourceUrl: inputUrl }), /同部署/);
  assert.doesNotThrow(() => importDesignPlan(plan, { sourceUrl: inputUrl.replace('make.qfei.cn', 'test-make.qtech.cn') }));
});

test('explicit navigation, secondary cards and spacing survive; unknown visual treatments fail', () => {
  const chosen = full();
  delete chosen.layout.framework;
  chosen.layout.navigation.mode = 'double';
  chosen.layout.secondaryCards = { enabled: true, resolvedStyle: 'accent' };
  chosen.appearance.metrics.padding = 36;
  const plan = importDesignPlan(chosen).designPlan;
  assert.equal(plan.layout.navigation.mode, 'double');
  assert.deepEqual(plan.layout.secondaryCards, chosen.layout.secondaryCards);
  assert.equal(plan.appearance.metrics.padding, 36);
  const unsupported = full();
  unsupported.layout.presentation = 'future-surface';
  assert.throws(() => importDesignPlan(unsupported), /视觉|future-surface/);
});

test('public asset pinning verifies the plan and supplied revision before any asset IO', async () => {
  const { pinDesignAssets } = await import('../skills/makeui/scripts/import-design-plan.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'makeui-pin-boundary-'));
  try {
    const output = join(directory, 'snapshot.json');
    const plan = full();
    plan.illustration = { asset: 'https://make.qfei.cn/design/assets/banner.png' };
    const snapshot = importDesignPlan(plan);
    let requests = 0;
    const fetchImpl = async () => { requests++; return new Response(redPng); };
    await assert.rejects(pinDesignAssets({ ...snapshot, revision: 'sha256:stale' }, output, { fetchImpl }), /修订摘要/);
    const invalidPlan = copy(plan);
    invalidPlan.illustration.asset = 'https://other.example/banner.png';
    await assert.rejects(pinDesignAssets(invalidPlan, output, { fetchImpl }), /同部署/);
    assert.equal(requests, 0);
    assert.equal(existsSync(join(directory, 'design-assets')), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('illustration bytes are pinned by content before a project can use them offline', async () => {
  const { pinDesignAssets } = await import('../skills/makeui/scripts/import-design-plan.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'makeui-plan-assets-'));
  try {
    const image = redPng;
    const digest = createHash('sha256').update(image).digest('hex');
    const plan = full();
    plan.illustration = {
      asset: 'https://make.qfei.cn/design/assets/banner.png', sha256: digest,
    };
    const snapshot = importDesignPlan(plan, { sourceUrl: inputUrl });
    const output = join(directory, 'make-design.json');
    await assert.rejects(pinDesignAssets(snapshot, output, { fetchImpl: async () => new Response(bluePng) }), /摘要/);
    const pinned = await pinDesignAssets(snapshot, output, { fetchImpl: async () => new Response(image) });
    assert.deepEqual(readFileSync(join(directory, pinned.localAssets.illustration.path)), image);
    assert.equal(pinned.revision, snapshot.revision);
    assert.equal(toFoundationDesign(pinned).illustration.asset, pinned.localAssets.illustration.path);
    assert.equal(toFoundationDesign(pinned, '/app/assets/pinned-banner.png').illustration.asset,
      '/app/assets/pinned-banner.png');
    assert.throws(() => toFoundationDesign(snapshot), /固定/);
    assert.throws(() => toFoundationDesign(pinned, plan.illustration.asset), /本地/);
    assert.throws(() => toFoundationDesign({ ...pinned, localAssets: {
      illustration: { sha256: digest, path: 'design-assets/../outside.png' },
    } }), /固定/);
    const cached = await pinDesignAssets(snapshot, output, { fetchImpl() { throw new Error('offline'); } });
    assert.deepEqual(cached, pinned);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an unavailable or changed illustration cannot retry at an inferred path or replace project data', async () => {
  const { pinDesignAssets } = await import('../skills/makeui/scripts/import-design-plan.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'makeui-archived-art-'));
  try {
    const image = redPng;
    const digest = createHash('sha256').update(image).digest('hex');
    const plan = full();
    plan.illustration = {
      asset: 'https://make.qfei.cn/design/assets/workspace-ribbon.png', sha256: digest,
    };
    const output = join(directory, 'plan.json');
    writeFileSync(output, 'existing project snapshot');
    const fetched = [];
    await assert.rejects(pinDesignAssets(importDesignPlan(plan), output, {
      fetchImpl: async (url) => {
        fetched.push(String(url));
        return new Response(String(url).endsWith('/' + digest + '.png') ? image : bluePng);
      },
    }), /摘要/);
    assert.deepEqual(fetched, [plan.illustration.asset]);
    assert.equal(readFileSync(output, 'utf8'), 'existing project snapshot');
    assert.throws(() => readFileSync(join(directory, 'design-assets', digest + '.png')), { code: 'ENOENT' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a direct older plan without a checksum assigns the actual image to its revision and reuses it offline', async () => {
  const { pinDesignAssets } = await import('../skills/makeui/scripts/import-design-plan.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'makeui-unversioned-art-'));
  try {
    const plan = full();
    plan.illustration = { asset: 'https://make.qfei.cn/design/assets/workspace-ribbon.png' };
    const input = importDesignPlan(plan);
    const output = join(directory, 'plan.json');
    const pin = (name, bytes) => pinDesignAssets(input, name, {
      fetchImpl: async () => new Response(bytes),
    });
    const first = await pin(output, redPng);
    const elsewhere = await pin(join(directory, 'other.json'), bluePng);
    assert.equal(first.designPlan.illustration.sha256, first.localAssets.illustration.sha256);
    assert.notEqual(first.revision, elsewhere.revision);
    assert.equal(importDesignPlan(first).revision, first.revision);
    writeFileSync(output, JSON.stringify(first));
    await pinDesignAssets(input, output, {
      fetchImpl() { assert.fail('an existing verified pin must work offline'); },
    }).then((cached) => assert.deepEqual(cached, first));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a removed legacy handoff cannot enable relative resource imports', () => {
  const saved = copy(legacy);
  saved.illustration = { id: 'glass', path: 'assets/overview-glass.png', sha256: 'a'.repeat(64) };
  assert.throws(() => importDesignPlan(saved), /合同|方案/);
  const plan = full();
  plan.illustration = { asset: 'assets/overview-glass.png' };
  assert.throws(() => importDesignPlan({ designPlan: plan }, { sourceUrl: inputUrl }), /资源|地址/);
});
