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
const serve = options.includes('--serve');
const browserCheck = options.includes('--browser');
if (options.some(argument => argument !== '--serve' && argument !== '--browser' && argument !== `--dependencies=${dependencies}`) ||
  options.length !== new Set(options).size || serve && browserCheck || (serve || browserCheck) && !dependencies) {
  throw new Error('Pass --dependencies=<node_modules> with exactly one of --serve or --browser');
}

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>局部详情滚动回归</title><link rel="stylesheet" href="/fixture.css">
<body><div id="app"></div><div id="popup-host"></div><script src="/fixture.js" defer></script></body></html>`;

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
    const gate = join(installedAssets, 'record-page-patterns');
    await mkdir(join(root, 'scripts/fixtures'), { recursive: true });
    await mkdir(gate, { recursive: true });
    await Promise.all([
      copyFile(new URL('./fixtures/makeui-local-drawer-browser.tsx', import.meta.url), entry),
      cp(join(skill, 'assets/antd-foundation'), join(installedAssets, 'antd-foundation'), { recursive: true }),
      cp(join(skill, 'assets/design-plan'), join(installedAssets, 'design-plan'), { recursive: true }),
      copyFile(join(skill, 'assets/record-page-patterns/record-detail-browser-acceptance.mjs'), join(gate, 'record-detail-browser-acceptance.mjs')),
      copyFile(join(skill, 'scripts/record-surface-acceptance.mjs'), join(gate, 'record-surface-acceptance.mjs')),
    ]);
    ({ outputFiles } = await build({
      entryPoints: [entry], bundle: true, write: false, outdir: join(root, 'out'),
      entryNames: 'fixture', jsx: 'automatic', nodePaths: [dependencyRoot],
      define: { 'process.env.NODE_ENV': '"production"' },
    }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const assets = new Map(outputFiles.map(file => [`/${basename(file.path)}`, file.contents]));
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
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

if (serve) {
  const fixture = await startFixture();
  console.info('MakeUI record detail regression fixture', {
    url: fixture.url,
    clipped: `${fixture.url}?mount=scroll`,
    identity: `${fixture.url}?identity=1`,
  });
} else {
  test('record detail uses real browser layout and identity text', {
    skip: !browserCheck && 'CI invokes --browser with pinned AntD, React, esbuild and Playwright',
  }, async context => {
    const { url, server, require } = await startFixture();
    context.after(() => new Promise((done, reject) => server.close(error => error ? reject(error) : done())));
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    context.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1160, height: 720 } });
    const closeButton = page.getByRole('button', { name: '关闭', exact: true });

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
