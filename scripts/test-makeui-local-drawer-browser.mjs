import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const options = process.argv.slice(2);
const dependencies = options.find(argument => argument.startsWith('--dependencies='))?.slice('--dependencies='.length);
const legacyDependencies = options.find(argument => argument.startsWith('--legacy-dependencies='))?.slice('--legacy-dependencies='.length);
const serve = options.includes('--serve');
const browserCheck = options.includes('--browser');
if (options.some(argument => !['--serve', '--browser', `--dependencies=${dependencies}`, `--legacy-dependencies=${legacyDependencies}`].includes(argument)) ||
  options.length !== new Set(options).size || serve && browserCheck || (serve || browserCheck) && !dependencies ||
  browserCheck && !legacyDependencies) {
  throw new Error('Pass --dependencies=<node_modules> with --serve or --browser; --browser also needs --legacy-dependencies=<AntD 5 node_modules>');
}

const html = (entry, stylesheet = '') => `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>详情与下拉控件回归</title>${stylesheet}
<body><div id="app"></div><div id="popup-host"></div><script src="/${entry}.js" defer></script></body></html>`;

async function startFixture() {
  const dependencyRoot = resolve(dependencies);
  const require = createRequire(join(dependencyRoot, 'makeui-local-drawer-fixture.cjs'));
  const { build } = require('esbuild');
  const root = await mkdtemp(join(tmpdir(), 'makeui local drawer '));
  let outputFiles;
  try {
    const skill = fileURLToPath(new URL('../skills/makeui/', import.meta.url));
    const installedAssets = join(root, 'skills/makeui/assets');
    const entry = join(root, 'scripts/fixtures/makeui-local-drawer-browser.tsx');
    const legacyEntry = join(root, 'scripts/fixtures/makeui-select-antd5-browser.tsx');
    const gate = join(installedAssets, 'record-page-patterns');
    await mkdir(join(root, 'scripts/fixtures'), { recursive: true });
    await mkdir(gate, { recursive: true });
    await Promise.all([
      copyFile(new URL('./fixtures/makeui-local-drawer-browser.tsx', import.meta.url), entry),
      copyFile(new URL('./fixtures/makeui-select-antd5-browser.tsx', import.meta.url), legacyEntry),
      cp(join(skill, 'assets/antd-foundation'), join(installedAssets, 'antd-foundation'), { recursive: true }),
      cp(join(skill, 'assets/design-plan'), join(installedAssets, 'design-plan'), { recursive: true }),
      copyFile(join(skill, 'assets/record-page-patterns/record-detail-browser-acceptance.mjs'), join(gate, 'record-detail-browser-acceptance.mjs')),
      copyFile(join(skill, 'assets/record-page-patterns/select-trigger-browser-acceptance.mjs'), join(gate, 'select-trigger-browser-acceptance.mjs')),
      copyFile(join(skill, 'scripts/record-surface-acceptance.mjs'), join(gate, 'record-surface-acceptance.mjs')),
    ]);
    const bundle = (name, fixture, nodeModules) => build({
      entryPoints: { [name]: fixture }, bundle: true, write: false, outdir: join(root, 'out'),
      jsx: 'automatic', nodePaths: [nodeModules], define: { 'process.env.NODE_ENV': '"production"' },
    });
    const primary = bundle('fixture', entry, dependencyRoot);
    const legacy = legacyDependencies && bundle('legacy-select', legacyEntry, resolve(legacyDependencies));
    outputFiles = (await Promise.all(legacy ? [primary, legacy] : [primary])).flatMap(bundle => bundle.outputFiles);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const assets = new Map(outputFiles.map(file => [`/${basename(file.path)}`, file.contents]));
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/' || pathname === '/legacy-select' && assets.has('/legacy-select.js')) {
      const document = pathname === '/'
        ? html('fixture', '<link rel="stylesheet" href="/fixture.css">')
        : html('legacy-select');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(document);
      return;
    }
    const asset = assets.get(pathname);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    const contentType = pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
    response.writeHead(200, { 'content-type': contentType }).end(asset);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}/`, server, require };
}

// Playwright's locator.click scrolls into view. Check the original visible hit
// point and click those screen coordinates to expose clipped controls.
async function clickablePoint(locator) {
  return locator.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    return element.contains(element.ownerDocument.elementFromPoint(center.x, center.y)) ? center : null;
  });
}

async function clickVisible(page, locator, name) {
  const point = await clickablePoint(locator);
  assert.ok(point, `${name} must accept a real click before scrolling the page for the assertion`);
  await page.mouse.click(point.x, point.y);
}

async function openScrolledRecord(page, url) {
  await page.goto(url);
  const list = page.locator('#record-list');
  await list.hover();
  const distance = 344;
  await page.mouse.wheel(0, distance);
  await page.waitForFunction(expected => Math.abs(document.querySelector('#record-list').scrollTop - expected) <= 1, distance);
  const scrollTop = await list.evaluate(element => element.scrollTop);
  await clickVisible(page, page.getByRole('button', { name: '打开记录 12', exact: true }), 'scrolled record');
  await page.waitForFunction(() => document.querySelector('#detail-content')?.textContent.includes('CT-12'));
  return { list, scrollTop };
}

async function loadSelectFixture(page, url, parameters = '') {
  await page.goto(`${url}?scenario=select-trigger${parameters}`);
  await page.locator('.select-under-test .select-arrow').waitFor();
}

async function waitForAffix(page, selector, visible) {
  await page.waitForFunction(([selector, visible]) => {
    const node = document.querySelector(selector);
    return node && Number(getComputedStyle(node).opacity) === (visible ? 1 : 0);
  }, [selector, visible]);
}

if (serve) {
  const fixture = await startFixture();
  console.info('MakeUI record detail and Select regression fixture', {
    url: fixture.url,
    clipped: `${fixture.url}?mount=scroll`,
    identity: `${fixture.url}?identity=1`,
    select: `${fixture.url}?scenario=select-trigger`,
  });
} else {
  test('record detail and Select browser acceptance', {
    skip: !browserCheck && 'CI invokes --browser with pinned AntD, React, esbuild and Playwright',
  }, async context => {
    const { url, server, require } = await startFixture();
    context.after(() => new Promise((done, reject) => server.close(error => error ? reject(error) : done())));
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    context.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1160, height: 720 } });
    const closeButton = page.getByRole('button', { name: '关闭', exact: true });

    await context.test('official AntD 5 measures its inner border and sibling arrow', async () => {
      await page.goto(new URL('legacy-select', url).href);
      await page.locator('.legacy-select-under-test .ant-select-arrow svg').waitFor();
      assert.equal(await page.locator('[data-antd5-version]').getAttribute('data-antd5-version'), '5.29.3');
      const measured = await page.evaluate(() => window.checkLegacySelectTrigger());
      assert.ok(measured.endInset >= 9 && measured.contentGap > 0);
      const fault = await page.addStyleTag({ content: '.legacy-select-under-test .ant-select-arrow { inset-inline-end: 1px !important; }' });
      try {
        await assert.rejects(page.evaluate(() => window.checkLegacySelectTrigger()), /图标.*内边距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
    });

    await context.test('a padded full-width search input leaves its actual text area clear', async () => {
      for (const direction of ['ltr', 'rtl']) {
        await loadSelectFixture(page, url, `&field=padded-input&direction=${direction}`);
        assert.deepEqual(await page.evaluate(() => window.checkSelectTrigger()), { endInset: 10, contentGap: 14 });
        const fault = await page.addStyleTag({ content: '.select-under-test .select-value { padding-inline-end: 20px !important; }' });
        try {
          await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /内容区与尾部图标的间距/);
        } finally {
          await fault.evaluate(style => style.remove());
        }
      }
    });

    await context.test('the official AntD loading spinner keeps its inset across different animation phases', async () => {
      await loadSelectFixture(page, url, '&field=loading');
      const boxes = await page.evaluate(() => {
        // Pin two natural frames of the real CSS animation without changing its shape or layout styles.
        return ['select-under-test', 'select-reference'].map((root, index) => {
          const slot = document.querySelector(`.${root} .select-arrow`);
          const icon = slot.querySelector('svg');
          const animation = slot.getAnimations({ subtree: true })
            .find(effect => effect.effect.getTiming().iterations === Infinity);
          if (!animation) throw new Error('Fixture must render the real AntD loading animation');
          animation.pause();
          animation.currentTime = index === 0 ? 125 : 0;
          return icon.getBoundingClientRect().width;
        });
      });
      assert.ok(boxes[0] > boxes[1] + 2, 'the two genuine spinner phases must have different SVG bounds');
      assert.deepEqual(await page.evaluate(() => window.checkSelectTrigger()), { endInset: 11, contentGap: 6 });
      for (const scaling of ['transform: scale(1.25); transform-origin: top left;', 'zoom: 1.25;']) {
        const sharedScale = await page.addStyleTag({ content: `main { ${scaling} }` });
        try {
          const measured = await page.evaluate(() => window.checkSelectTrigger());
          assert.ok(Math.abs(measured.endInset - 11) < 0.25 && Math.abs(measured.contentGap - 6) < 0.25);
        } finally {
          await sharedScale.evaluate(style => style.remove());
        }
      }
      const boundedSpinner = await page.addStyleTag({ content: '.select-under-test .select-arrow { overflow: hidden; }' });
      try {
        await page.evaluate(() => window.checkSelectTrigger());
      } finally {
        await boundedSpinner.evaluate(style => style.remove());
      }
      for (const css of [
        '.select-under-test .select-arrow { height: 1px; overflow: hidden; }',
        `.select-under-test .select-arrow { overflow: hidden; }
         .select-under-test .select-arrow svg { transform: scale(2); }`,
      ]) {
        const fault = await page.addStyleTag({ content: css });
        try {
          await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /图标.*裁剪/);
        } finally {
          await fault.evaluate(style => style.remove());
        }
      }
    });

    await context.test('arrows clipped by their inner wrapper fail even when their coordinates are unchanged', async () => {
      await loadSelectFixture(page, url);
      await page.evaluate(() => window.checkSelectTrigger());
      for (const clipping of ['height: 1px; overflow: hidden; align-items: center', 'clip-path: inset(100%)']) {
        const fault = await page.addStyleTag({ content: `.select-under-test .select-arrow { ${clipping}; }` });
        try {
          const visibleHeight = await page.locator('.select-under-test .select-arrow svg').evaluate(icon =>
            new Promise(resolve => {
              const observer = new IntersectionObserver(([entry]) => {
                resolve(entry.intersectionRect.height);
                observer.disconnect();
              });
              observer.observe(icon);
            }),
          );
          assert.ok(visibleHeight <= 1, 'the real browser must observe actual clipping inside the trigger');
          await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /图标.*裁剪/);
        } finally {
          await fault.evaluate(style => style.remove());
        }
      }
      await page.evaluate(() => window.checkSelectTrigger());
    });

    await context.test('a visible Select arrow flush against its inner border must fail', async () => {
      await loadSelectFixture(page, url);
      await page.evaluate(() => window.checkSelectTrigger());
      const fault = await page.addStyleTag({ content: '.select-under-test { padding-inline-end: 0 !important; }' });
      try {
        await page.waitForFunction(() => {
          const trigger = document.querySelector('.select-under-test');
          const arrow = trigger.querySelector('.select-arrow svg');
          const innerRight = trigger.getBoundingClientRect().right - parseFloat(getComputedStyle(trigger).borderRightWidth);
          return Math.abs(innerRight - arrow.getBoundingClientRect().right) < 0.5;
        });
        await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /图标.*内边距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
      await page.evaluate(() => window.checkSelectTrigger());
    });

    await context.test('the theme baseline still catches inset drift when a host rule reaches both controls', async () => {
      await loadSelectFixture(page, url);
      const minimum = await page.evaluate(() => window.checkSelectTrigger());
      const fault = await page.addStyleTag({
        content: '.select-under-test, .select-reference { padding-inline-end: 2px !important; }',
      });
      try {
        await assert.rejects(page.evaluate(minimum => window.checkSelectTrigger('arrow', minimum), minimum), /图标.*内边距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
    });

    await context.test('two visible icons must retain separate space in the same trigger', async () => {
      await loadSelectFixture(page, url, '&two-icons');
      await page.evaluate(() => window.checkSelectTrigger());
      const fault = await page.addStyleTag({ content: '.select-under-test .select-chevron { transform: translateX(-8px); }' });
      try {
        await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /尾部图标重叠/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
    });

    await context.test('an off-trigger arrow clipped by the control must fail even with its original inset', async () => {
      await loadSelectFixture(page, url);
      const fault = await page.addStyleTag({ content: `
        .select-under-test { overflow: hidden; }
        .select-under-test .select-arrow { transform: translateY(70px); }
      ` });
      try {
        await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /图标.*超出触发器/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
    });

    await context.test('selected long values reserve room in a narrow Select', async () => {
      await loadSelectFixture(page, url, '&field=long');
      await page.evaluate(() => window.checkSelectTrigger());
      const content = page.locator('.select-under-test .select-value');
      assert.match(await content.textContent(), /长期项目业务线/);
      assert.ok(await content.evaluate(element => {
        const style = getComputedStyle(element);
        return element.scrollWidth > element.clientWidth && style.overflowX === 'hidden' && style.textOverflow === 'ellipsis';
      }), 'the long value must exercise clipped text with ellipsis');
      const fault = await page.addStyleTag({ content: '.select-under-test .select-value { margin-inline-end: -12px !important; }' });
      try {
        await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /内容区与尾部图标的间距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
      await page.evaluate(() => window.checkSelectTrigger());
    });

    await context.test('clear replacing the arrow retains its inset and can be clicked', async () => {
      await loadSelectFixture(page, url, '&field=long');
      await page.locator('.select-reference').hover();
      await waitForAffix(page, '.select-reference .select-clear', true);
      const minimum = await page.evaluate(() => window.readClearReference());
      await page.locator('.select-under-test').hover();
      await waitForAffix(page, '.select-under-test .select-clear', true);
      await waitForAffix(page, '.select-under-test .select-arrow', false);
      await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /实际图标必须是实际可见节点/);
      await page.evaluate(minimum => window.checkSelectTrigger('clear', minimum), minimum);
      const fault = await page.addStyleTag({ content: '.select-under-test .select-clear { inset-inline-end: 0 !important; }' });
      try {
        await assert.rejects(page.evaluate(minimum => window.checkSelectTrigger('clear', minimum), minimum), /图标.*内边距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
      await clickVisible(page, page.locator('.select-under-test .select-clear'), 'Select clear button');
      await page.locator('.select-under-test .select-clear').waitFor({ state: 'detached' });
      await waitForAffix(page, '.select-under-test .select-arrow', true);
      await page.locator('.select-under-test').getByText('请选择业务线', { exact: true }).waitFor();
    });

    await context.test('multiple, disabled and error states keep the inset, including RTL', async () => {
      for (const field of ['multiple', 'disabled', 'error']) {
        await loadSelectFixture(page, url, `&field=${field}&direction=rtl`);
        await page.evaluate(() => window.checkSelectTrigger());
      }
      const fault = await page.addStyleTag({ content: '.select-under-test { padding-inline-end: 0 !important; }' });
      try {
        await assert.rejects(page.evaluate(() => window.checkSelectTrigger()), /图标.*内边距/);
      } finally {
        await fault.evaluate(style => style.remove());
      }
    });

    await context.test('the former mount in the scrolled list clips the close button', async () => {
      await openScrolledRecord(page, `${url}?mount=scroll`);
      assert.equal(await clickablePoint(closeButton), null);
      await assert.rejects(page.evaluate(() => window.checkLocalDrawer()), /局部抽屉/);
    });

    for (const [detail, choice] of [['standard', 'drawer'], ['wide', 'wide-drawer']]) {
      await context.test(`${detail} Drawer and Select above the scrolled list`, async () => {
        const { list, scrollTop } = await openScrolledRecord(page, `${url}?detail=${detail}`);
        const checked = await page.evaluate(() => window.checkLocalDrawer());
        assert.equal(checked.choice, choice);
        assert.equal(await list.evaluate(element => element.scrollTop), scrollTop);
        assert.equal(await page.locator('#record-shell > .makeui-antd-surface').count(), 1);

        await clickVisible(page, page.locator('.record-status-trigger'), 'Select trigger');
        const popup = page.locator('#popup-host .record-status-popup');
        const archived = popup.getByRole('option', { name: '归档', exact: true });
        await archived.waitFor();
        assert.ok(await archived.evaluate(option => option.getBoundingClientRect().bottom >
          document.querySelector('#record-shell').getBoundingClientRect().bottom),
        'the selectable option must extend past the scroll-layer edge');
        await clickVisible(page, archived, 'projected Select option');
        await page.waitForFunction(() => document.querySelector('#record-status').textContent === '归档');
        await popup.waitFor({ state: 'hidden' });

        await clickVisible(page, closeButton, 'Drawer close button');
        await closeButton.waitFor({ state: 'hidden' });
        assert.equal(await list.evaluate(element => element.scrollTop), scrollTop);
      });
    }

    await context.test('the real record title and number reject transparent text and preserve painted text', async () => {
      await page.goto(`${url}?identity=1`);
      await page.getByRole('button', { name: '运行身份文字验收', exact: true }).click();
      const report = page.locator('#identity-report');
      await report.waitFor();
      const cases = [
        ['plain', 'accepted'],
        ['transparent-color', 'rejected'],
        ['wide-gamut-alpha', 'rejected'],
        ['wide-gamut-missing-alpha', 'rejected'],
        ['wide-gamut-default-alpha', 'accepted'],
        ['transparent-fill', 'rejected'],
        ['visible-fill', 'accepted'],
        ['nonzero-alpha', 'accepted'],
        ['visible-stroke', 'accepted'],
        ['transparent-shadow', 'rejected'],
        ['mixed-shadow', 'accepted'],
        ['clipped-gradient', 'accepted'],
      ];
      const checkStyle = {
        'transparent-color': ({ color }) => assert.match(color, /rgba\([^)]*, *0\)/),
        'wide-gamut-alpha': ({ color }) => assert.match(color, /^color\(display-p3 [^)]*\/ 0\)$/),
        'wide-gamut-missing-alpha': ({ color }) => assert.match(color, /^color\(display-p3 [^)]*\/ none\)$/),
        'wide-gamut-default-alpha': ({ color }) => assert.match(color, /^color\(display-p3 [^/)]+\)$/),
        'transparent-fill': ({ color, fill }) => {
          assert.match(color, /^rgb\(/);
          assert.match(fill, /rgba\([^)]*, *0\)/);
        },
        'visible-fill': ({ color, fill }) => {
          assert.match(color, /rgba\([^)]*, *0\)/);
          assert.match(fill, /^rgb\(/);
        },
        'nonzero-alpha': ({ color }) => assert.match(color, /rgba\([^)]*, *0\.35\)/),
        'visible-stroke': ({ strokeWidth }) => assert.equal(strokeWidth, '1px'),
        'transparent-shadow': ({ shadow }) => assert.match(shadow, /rgba\([^)]*, *0\)/),
        'mixed-shadow': ({ shadow }) => {
          assert.match(shadow, /rgba\([^)]*, *0\)/);
          assert.match(shadow, /rgb\(/);
        },
        'clipped-gradient': ({ backgroundClip, backgroundImage }) => {
          assert.equal(backgroundClip, 'text');
          assert.match(backgroundImage, /^linear-gradient\(/);
        },
      };

      assert.equal(await report.locator('tbody tr').count(), cases.length);
      for (const [name, expected] of cases) {
        const row = report.locator(`tr[data-case="${name}"]`);
        for (const [target, text] of [['title', '合同 A'], ['number', '合同编号 CT-01']]) {
          const cell = row.locator(`[data-target="${target}"]`);
          const proof = JSON.parse(await cell.getAttribute('data-proof'));
          assert.equal(proof.text, text, `${target}/${name} must come from native innerText`);
          assert.equal(proof.hasTextBox, true, `${target}/${name} must have a nonzero native Range rectangle`);
          checkStyle[name]?.(proof);
          assert.equal(await cell.getAttribute('data-outcome'), expected, `${target}/${name}`);
        }
      }
      assert.equal(await report.getAttribute('data-status'), 'passed');
    });
  });
}
