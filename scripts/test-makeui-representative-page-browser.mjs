import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const skill = new URL('../skills/makeui/', import.meta.url);
const helper = 'representative-page-browser-acceptance.mjs';
const sibling = 'record-surface-acceptance.mjs';
const testMount = 'test-utils/';
const assets = new Map([
  [`${testMount}${helper}`, new URL(`assets/record-page-patterns/${helper}`, skill)],
  [`${testMount}${sibling}`, new URL(`scripts/${sibling}`, skill)],
]);
const fixtureDocument = new URL('./fixtures/makeui-representative-page-browser.html', import.meta.url);

const args = process.argv.slice(2);
const serve = args.includes('--serve');
const browserCheck = args.includes('--browser');
const dependencies = args.find(arg => arg.startsWith('--dependencies='))?.slice('--dependencies='.length);
const accepted = serve ? ['--serve'] : browserCheck && dependencies ? ['--browser', `--dependencies=${dependencies}`] : [];
if (args.length !== accepted.length || !accepted.every(arg => args.includes(arg))) {
  throw new Error('Use --serve or --browser --dependencies=<node_modules>');
}

async function startFixture(mount = '/') {
  const contents = new Map(await Promise.all([...assets].map(async ([path, url]) => [path, await readFile(url)])));
  const document = (await readFile(fixtureDocument, 'utf8')).replace('<meta charset="utf-8">', `<meta charset="utf-8"><base href="${mount}">`);
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === mount || pathname === `${mount}records/42`) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(document);
      return;
    }
    const content = pathname.startsWith(mount) && contents.get(pathname.slice(mount.length));
    if (!content) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(content);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}${mount}` };
}

async function clickCurrentCenter(page, name) {
  const bounds = await page.getByRole('button', { name, exact: true }).boundingBox();
  assert.ok(bounds, `「${name}」需要可测量的浏览器矩形`);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}

function readDetailIdentity(page, moduleURL, requireReady = false) {
  const details = page.getByTestId('active-record-detail');
  const candidates = details.or(details.getByTestId('record-identity'));
  return candidates.evaluateAll(async (nodes, options) => {
    const { readRepresentativeRecordIdentity } = await import(options.moduleURL);
    return readRepresentativeRecordIdentity({
      details: nodes.filter(node => node.dataset.testid === 'active-record-detail'),
      identities: nodes.filter(node => node.dataset.testid === 'record-identity'),
      isDetailReady: options.requireReady
        ? detail => detail.getAttribute('data-record-detail-state') === 'ready'
        : undefined,
    });
  }, { moduleURL, requireReady });
}

if (serve) {
  const { url } = await startFixture();
  console.info(`MakeUI 代表页浏览器验收 ${url}`);
} else {
  test('makeui representative-page check imports from a copied host test directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'makeui representative layout '));
    try {
      await Promise.all([helper, sibling].map(name => copyFile(assets.get(`${testMount}${name}`), join(directory, name))));
      const { assertRepresentativePageLayout, readRepresentativeRecordIdentity } = await import(pathToFileURL(join(directory, helper)).href);
      assert.equal(typeof assertRepresentativePageLayout, 'function');
      assert.equal(typeof readRepresentativeRecordIdentity, 'function');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('representative pages measure real layout and reject geometry regressions in Chromium', {
    skip: !browserCheck && 'CI runs Chromium with --browser and an explicit Playwright dependency directory',
  }, async context => {
    const { server, url } = await startFixture();
    context.after(() => new Promise((done, reject) => server.close(error => error ? reject(error) : done())));
    const require = createRequire(join(resolve(dependencies), 'makeui-representative-browser.cjs'));
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    context.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1250, height: 760 } });
    const moduleURL = new URL(`${testMount}${helper}`, url).href;

    await context.test('foundation example separates workspace identity and page heading', async () => {
      const guide = await readFile(new URL('references/antd-foundation.md', skill), 'utf8');
      const shell = guide.match(/<MakeAppShell [^]*?<\/MakeAppShell>/)?.[0];
      assert.match(shell, /title=\{workspaceTitle\}/);
      assert.match(shell, /bannerHeading=\{heading\}/);
      assert.match(shell, /illustrationSlot=/);
    });

    await context.test('shell places the same local image by semantics without resetting content', async t => {
      const view = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      t.after(() => view.close());
      const foundation = fileURLToPath(new URL('assets/antd-foundation/', skill));
      const bundle = await require('esbuild').build({
        stdin: { resolveDir: foundation, loader: 'tsx', contents: `
          import { createRoot } from 'react-dom/client';
          import { MakeAppShell } from './app-shell';
          const root = createRoot(document.querySelector('#root'));
          window.renderPlan = (illustration, show = true) => root.render(
            <MakeAppShell brand="应用" title="工作台" design={{ illustration }}
              bannerHeading="记录列表" illustrationSlot={show ? <img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'/%3E"/> : null}>
              <input/><button onClick={e => e.currentTarget.textContent = '已选中'}>选择记录</button>
              <div style={{ height: 1600 }} />
            </MakeAppShell>);
        ` },
        bundle: true, write: false, jsx: 'automatic', nodePaths: [resolve(dependencies)],
        define: { 'process.env.NODE_ENV': '"production"' },
      });
      await view.setContent('<body style="margin:0"><div id="root" style="height:100vh"></div></body>');
      await view.addStyleTag({ path: join(foundation, 'styles.css') });
      await view.addScriptTag({ content: bundle.outputFiles[0].text });
      const banner = { variant: 'banner', placement: 'page-header' };
      const render = (art, show = true) => view.evaluate(async ([art, show]) => {
        window.renderPlan(art, show);
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, [art, show]);
      await render(null, false);
      const content = view.locator('.makeui-antd-shell-content');
      const image = view.locator('main img');
      const baseline = await content.boundingBox();
      const input = view.locator('input');
      const title = view.getByText('记录列表', { exact: true });
      await input.fill('保留草稿');
      for (const variant of ['banner', 'illustration']) {
        await render({ variant, placement: 'page-header' });
        assert.equal(await input.inputValue(), '保留草稿');
        assert.equal(await image.count(), 1);
        await image.evaluate(img => img.decode());
        for (const width of [1280, 768]) {
          await view.setViewportSize({ width, height: 600 });
          const art = await image.boundingBox();
          const records = await content.boundingBox();
          assert.equal(await title.count(), 1);
          const heading = await title.boundingBox();
          assert.ok(art.height > 0 && art.y + art.height <= records.y && records.height > 250);
          assert.ok(heading.x + heading.width <= art.x && heading.y < art.y + art.height);
          assert.equal(await image.evaluate(img => getComputedStyle(img).objectFit), variant === 'banner' ? 'cover' : 'contain');
          await input.click({ timeout: 2000 });
          await input.press('End');
          await input.press('x');
          assert.equal(await input.inputValue(), '保留草稿x');
          await input.press('Backspace');
          await content.hover();
          await view.mouse.wheel(0, 300);
          await view.waitForFunction(() => document.querySelector('.makeui-antd-shell-content').scrollTop > 0);
          await content.evaluate(el => { el.scrollTop = 0; });
        }
        for (const width of [767, 390]) {
          await view.setViewportSize({ width, height: 800 });
          assert.equal(await image.isVisible(), false);
          assert.equal(await title.isVisible(), false);
        }
        await view.setViewportSize({ width: 1280, height: 800 });
      }
      await view.getByRole('button', { name: '选择记录' }).click({ timeout: 2000 });
      assert.equal(await view.getByText('已选中').count(), 1);
      await render({});
      assert.equal(await title.count(), 0);
      assert.equal(await view.locator('.makeui-antd-shell-illustration img').count(), 1);
      await render(banner, false);
      assert.deepEqual(await content.boundingBox(), baseline);
      assert.equal(await image.count(), 0);
      assert.equal(await view.locator('input').inputValue(), '保留草稿');
    });

    await context.test('representative layout cases match actual browser geometry', async () => {
      await page.goto(url);
      const report = page.locator('#case-report[data-state="done"]');
      await report.waitFor();
      assert.equal(await report.locator('li').count(), 61);
      assert.deepEqual(await report.locator('li[data-outcome="fail"]').allTextContents(), []);
    });

    await page.goto(`${url}?case=wide-filled`);
    assert.equal(await page.locator('#fixture-result').getAttribute('data-outcome'), 'pass');
    await clickCurrentCenter(page, '添加记录');
    await page.locator('#action-outcome').filter({ hasText: '已添加记录' }).waitFor();

    await page.goto(`${url}?case=page-portal-action`);
    assert.equal(await page.locator('#fixture-result').getAttribute('data-outcome'), 'pass');
    await clickCurrentCenter(page, '添加记录');
    await page.locator('#action-outcome').filter({ hasText: '已添加记录' }).waitFor();

    const details = [
      { actionCase: 'correct-detail', actualRecord: '记录 B', targetOpened: true },
      { actionCase: 'stale-detail', actualRecord: '记录 A', targetOpened: false },
      { actionCase: 'wrong-detail', actualRecord: '记录 C', targetOpened: false },
      { actionCase: 'wrong-detail-with-related-target', actualRecord: '记录 C', targetOpened: false },
      { actionCase: 'hidden-target-detail', actualRecord: '记录 A', targetOpened: false },
      { actionCase: 'clipped-target-identity', rejected: /(?:记录身份|主编号).*(?:可见|裁切)/ },
      { actionCase: 'partially-clipped-target-identity', rejected: /(?:记录身份|主编号).*(?:可见|裁切)/ },
      { actionCase: 'legacy-clip-hidden-identity', rejected: /可见.*记录身份|记录身份.*可见/ },
      { actionCase: 'legacy-clip-partial-identity', rejected: /记录身份.*裁切/ },
      { actionCase: 'legacy-clip-visible-identity', actualRecord: '记录 B', targetOpened: true },
      { actionCase: 'fractional-clip-target-identity', rejected: /记录身份.*裁切/ },
      { actionCase: 'static-legacy-clip-ignored', actualRecord: '记录 B', targetOpened: true },
      { actionCase: 'inset-clip-hidden-identity', rejected: /可见.*记录身份|记录身份.*可见/ },
      { actionCase: 'offscreen-rotated-cached-detail', actualRecord: '记录 B', targetOpened: true },
      { actionCase: 'zero-rotation-clip-identity', actualRecord: '记录 B', targetOpened: true },
      { actionCase: 'visible-rotated-clip-identity', rejected: /无法按矩形量测的裁剪变换/ },
      { actionCase: 'zero-font-target-identity', rejected: /记录身份.*可见/ },
      { actionCase: 'visible-split-target-identity', actualRecord: '记录 B', targetOpened: true },
    ];
    for (const { actionCase, actualRecord, targetOpened, rejected } of details) {
      await context.test(`representative row action checks record identity: ${actionCase}`, async () => {
        await page.goto(`${url}?case=${actionCase}`);
        const readIdentity = () => readDetailIdentity(page, moduleURL);
        const before = await readIdentity();
        assert.equal(before, '记录 A');
        await clickCurrentCenter(page, '打开记录 B');
        if (actionCase === 'offscreen-rotated-cached-detail') {
          const cached = await page.locator('#offscreen-detail').evaluate(node => ({
            detailRight: node.getBoundingClientRect().right,
            identityRight: node.querySelector('[data-testid="record-identity"]').getBoundingClientRect().right,
            rotate: getComputedStyle(node).rotate,
            clipPath: getComputedStyle(node).clipPath,
          }));
          assert.ok(cached.detailRight < 0 && cached.identityRight < 0);
          assert.equal(cached.rotate, '12deg');
          assert.equal(cached.clipPath, 'inset(0px)');
        }
        if (rejected) {
          await page.getByRole('heading', { name: '记录 C 的详情', exact: true }).waitFor();
          await assert.rejects(readIdentity, rejected);
          return;
        }
        const actual = await readIdentity();
        assert.equal(actual, actualRecord);
        assert.equal(actual !== before && actual === '记录 B', targetOpened);
      });
    }

    await context.test('a visible record identity cannot be ignored with its offscreen detail', async () => {
      await page.goto(`${url}?case=visible-identity-in-offscreen-detail`);
      assert.equal(await readDetailIdentity(page, moduleURL), '记录 A');
      await clickCurrentCenter(page, '打开记录 B');
      const rendered = await page.locator('#escaped-identity').evaluate(identity => {
        const box = identity.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return {
          detailRight: identity.parentElement.getBoundingClientRect().right,
          identityLeft: box.left,
          hit: identity.contains(hit),
        };
      });
      assert.ok(rendered.detailRight < 0 && rendered.identityLeft > 0);
      assert.equal(rendered.hit, true, 'the cached record identity must actually be visible at its measured position');
      await assert.rejects(() => readDetailIdentity(page, moduleURL), /记录身份.*复核|(?:可见|活动).*记录(?:详情|身份)/);
    });

    for (const { actionCase, identityOffscreen, textHit, transparent } of [
      { actionCase: 'visible-text-in-offscreen-identity', identityOffscreen: true, textHit: true },
      { actionCase: 'transparent-text-in-onscreen-identity', identityOffscreen: false, textHit: true, transparent: true },
      { actionCase: 'clipped-text-in-onscreen-identity', identityOffscreen: false, textHit: false },
    ]) {
      await context.test(`cached identity checks actual rendered text: ${actionCase}`, async () => {
        await page.goto(`${url}?case=${actionCase}`);
        assert.equal(await readDetailIdentity(page, moduleURL), '记录 A');
        await clickCurrentCenter(page, '打开记录 B');
        const rendered = await page.locator('#cached-identity').evaluate(identity => {
          const text = identity.firstElementChild ?? identity;
          const box = text.getBoundingClientRect();
          const style = getComputedStyle(text);
          return {
            rootRight: identity.parentElement.getBoundingClientRect().right,
            identityRight: identity.getBoundingClientRect().right,
            textLeft: box.left,
            hit: text.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
            fill: style.getPropertyValue('-webkit-text-fill-color'),
            shadow: style.textShadow,
            strokeWidth: style.getPropertyValue('-webkit-text-stroke-width'),
            backgroundClip: style.backgroundClip,
          };
        });
        assert.ok(rendered.rootRight < 0 && rendered.textLeft > 0);
        assert.equal(rendered.identityRight < 0, identityOffscreen);
        assert.equal(rendered.hit, textHit);
        if (transparent) {
          assert.equal(rendered.fill, 'rgba(0, 0, 0, 0)');
          assert.equal(rendered.shadow, 'none');
          assert.equal(rendered.strokeWidth, '0px');
          assert.equal(rendered.backgroundClip, 'border-box');
        }
        if (identityOffscreen) {
          await assert.rejects(() => readDetailIdentity(page, moduleURL), /其他详情.*可见记录身份/);
        } else {
          assert.equal(await readDetailIdentity(page, moduleURL), '记录 B');
        }
      });
    }

    const layeredIdentityURL = new URL('layered-record-identity', url).href;
    const overhangFont = await readFile(new URL('./fixtures/makeui-overhang.woff', import.meta.url), 'base64');
    await page.route(layeredIdentityURL, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><style>
        @font-face {
          font-family: MakeUIOverhangFixture;
          src: url("data:font/woff;base64,${overhangFont}") format("woff");
        }
        body{margin:0;overflow:hidden;background:white;font:22px monospace}
        #cached{position:fixed;left:-600px;top:72px;width:200px;height:105px;z-index:1}
        #stale{position:absolute;left:730px;top:16px;color:#f00;white-space:nowrap}
        #current{position:fixed;left:96px;top:50px;width:510px;height:230px;z-index:2;background:#fff}
        #number{margin:105px 30px 20px;color:#111}
      </style>
      <aside id="cached" data-testid="active-record-detail"><div id="stale" data-testid="record-identity">QA-A-001</div></aside>
      <article id="current" data-testid="active-record-detail" data-record-detail-state="ready">
        <div id="number" data-testid="record-identity">QA-B-002</div>
      </article>`,
    }));
    const blanks = '\u00a0'.repeat(16);
    for (const sample of [
      { name: 'opaque cover', showsStale: false },
      { name: 'opaque cover without pointer events', pointerEvents: 'none', showsStale: false },
      { name: 'translucent cover', background: 'rgb(255 255 255 / 50%)', showsStale: true },
      { name: 'translucent cover layer', opacity: '0.5', showsStale: true },
      { name: 'partial cover', coverLeft: '180px', showsStale: true },
      { name: 'rounded cover leaves a visible corner', coverLeft: '120px', coverRadius: '100px', showsStale: true },
      { name: 'clipped opaque cover', coverClip: 'inset(60px 0 0 0)', showsStale: true },
      { name: 'opaque cover in a lower stacking context', lowerContext: true, showsStale: true },
      { name: 'text shadow escapes an opaque cover', textShadow: '0 -60px #f00', showsStale: true },
      { name: 'first-line shadow escapes an opaque cover', shadowPseudo: '::first-line', showsStale: true },
      { name: 'first-letter shadow escapes an opaque cover', shadowPseudo: '::first-letter', showsStale: true },
      { name: 'glyph overhang escapes a cover matching the text range', fitCoverToRange: true, showsStale: true },
      { name: 'glyph overhang enters the viewport from an offscreen text range', overhangAtViewport: true, showsStale: true },
      { name: 'an explicit paint clip hides the offscreen glyph overhang', overhangAtViewport: true, clipPath: 'inset(0)', showsStale: false },
      { name: 'an opaque cover hides the offscreen glyph overhang', overhangAtViewport: true, coverLeft: '0px', showsStale: false },
      { name: 'uncovered stale number', cacheZIndex: '3', showsStale: true },
      { name: 'trailing blanks only', cacheZIndex: '3', staleLeft: '480px', staleText: `QA-A-001${blanks}`, showsStale: false },
      { name: 'trailing blanks with visible characters', cacheZIndex: '3', staleLeft: '540px', staleText: `QA-A-001${blanks}`, showsStale: true },
      { name: 'leading blanks only', cacheZIndex: '3', staleLeft: '1720px', staleText: `${blanks}QA-A-001`, showsStale: false },
      { name: 'internal blanks only', cacheZIndex: '3', staleText: `QA${blanks}A001`, clipPath: 'inset(0 60px 0 35px)', showsStale: false },
      { name: 'internal blanks with clipped characters', cacheZIndex: '3', staleText: `QA${blanks}A001`, clipPath: 'inset(0 60px 0 5px)', showsStale: true },
    ]) {
      await context.test(`cached identity uses painted characters: ${sample.name}`, async () => {
        await page.goto(layeredIdentityURL);
        await page.evaluate(async ({ pointerEvents = '', background = '', coverLeft = '', coverRadius = '', opacity = '',
          coverClip = '', lowerContext, cacheZIndex, staleLeft = '', staleText, clipPath = '', textShadow = '',
          fitCoverToRange, overhangAtViewport, shadowPseudo }) => {
          const current = document.querySelector('#current');
          Object.assign(current.style, {
            pointerEvents, background, left: coverLeft, opacity, clipPath: coverClip, borderRadius: coverRadius,
          });
          if (lowerContext) {
            const context = document.createElement('div');
            context.style.cssText = 'position:relative;z-index:0';
            current.replaceWith(context);
            context.append(current);
          }
          if (cacheZIndex) document.querySelector('#cached').style.zIndex = cacheZIndex;
          const stale = document.querySelector('#stale');
          Object.assign(stale.style, { left: staleLeft, clipPath, textShadow });
          if (shadowPseudo) {
            const style = document.createElement('style');
            style.textContent = `#stale${shadowPseudo}{text-shadow:0 -60px #f00}`;
            document.head.append(style);
          }
          if (staleText) stale.textContent = staleText;
          if (fitCoverToRange || overhangAtViewport) {
            // The fixture's digit 7 advances 500 units and paints to x=800 in a 1000-unit em.
            const font = '96px MakeUIOverhangFixture';
            const [face] = await document.fonts.load(font, '7');
            const metrics = document.createElement('canvas').getContext('2d');
            metrics.font = font;
            const { width: advance, actualBoundingBoxRight } = metrics.measureText('7');
            if (face?.status !== 'loaded' || !(actualBoundingBoxRight > advance + 2)) {
              throw new Error('the fixture font must paint its digit beyond the right edge of its advance');
            }
            stale.style.font = font;
            stale.textContent = '7';
            const range = document.createRange();
            range.selectNodeContents(stale);
            const { left, right, width } = range.getBoundingClientRect();
            if (overhangAtViewport) {
              stale.style.left = `${stale.offsetLeft - right - 0.5}px`;
              if (range.getBoundingClientRect().right >= 0) throw new Error('the text range must be offscreen');
            } else {
              Object.assign(current.style, { left: `${left}px`, width: `${width}px`, top: '0', height: '480px' });
              document.querySelector('#number').style.cssText = 'margin:240px 0 0;white-space:nowrap';
            }
          }
        }, sample);
        assert.ok(await page.locator('#cached').evaluate(node => node.getBoundingClientRect().right < 0));
        const stale = page.locator('#stale');
        const screenshot = () => page.screenshot({ clip: { x: 0, y: 20, width: 1250, height: 220 } });
        const rendered = await screenshot();
        await stale.evaluate(node => { node.style.visibility = 'hidden'; });
        assert.equal(rendered.equals(await screenshot()), !sample.showsStale,
          'the screenshot must differ from hidden text only when stale characters are visible');
        await stale.evaluate(node => { node.style.visibility = ''; });
        const readIdentity = () => readDetailIdentity(page, moduleURL, true);
        if (sample.showsStale) {
          await assert.rejects(readIdentity, /其他详情.*可见记录身份/);
        } else {
          assert.equal(await readIdentity(), 'QA-B-002');
        }
      });
    }

    await context.test('detached cached detail does not interfere with the visible record identity', async () => {
      await page.goto(`${url}?case=correct-detail`);
      await clickCurrentCenter(page, '打开记录 B');
      const identity = await page.getByTestId('active-record-detail').evaluate(async (detail, url) => {
        const { readRepresentativeRecordIdentity } = await import(url);
        const document = detail.ownerDocument;
        const cached = document.createElement('aside');
        const cachedIdentity = document.createElement('strong');
        cachedIdentity.textContent = '记录 A';
        cached.append(cachedIdentity);
        return readRepresentativeRecordIdentity({
          details: [cached, detail],
          identities: [cachedIdentity, detail.querySelector('[data-testid="record-identity"]')],
        });
      }, moduleURL);
      assert.equal(identity, '记录 B');
    });

    for (const [actionCase, finalRecord] of [
      ['masked-wrong-detail', '记录 C'],
      ['masked-correct-detail', '记录 B'],
    ]) {
      await context.test(`record identity waits for current detail readiness: ${actionCase}`, async () => {
        await page.goto(`${url}?case=${actionCase}`);
        assert.equal(await readDetailIdentity(page, moduleURL), '记录 A');
        await clickCurrentCenter(page, '打开记录 B');
        const hit = await page.getByTestId('record-identity').evaluate(node => {
          const bounds = node.getBoundingClientRect();
          return node.ownerDocument.elementFromPoint(
            bounds.left + bounds.width / 2, bounds.top + bounds.height / 2,
          )?.id;
        });
        assert.equal(hit, 'detail-mask');
        assert.equal(await readDetailIdentity(page, moduleURL), '记录 B');
        assert.equal(await readDetailIdentity(page, moduleURL, true), null,
          'a pending request cannot satisfy the target identity assertion');
        await clickCurrentCenter(page, '结束详情加载');
        await page.getByRole('heading', { name: `${finalRecord} 的详情`, exact: true }).waitFor();
        assert.equal(await readDetailIdentity(page, moduleURL, true), finalRecord);
      });
    }

    await context.test('nominally zero clip can still hide an ambiguous cached identity', async () => {
      await page.goto(`${url}?case=correct-detail`);
      await clickCurrentCenter(page, '打开记录 B');
      const results = await page.getByTestId('active-record-detail').evaluate(async (detail, url) => {
        const { readRepresentativeRecordIdentity } = await import(url);
        const { ownerDocument: document } = detail;
        const cache = document.createElement('aside');
        const identity = document.createElement('strong');
        const width = 40000.03125;
        const scale = 64;
        cache.style.cssText = `position:absolute;left:${500 - width * scale}px;top:130px;width:${width}px;height:20px;transform-origin:0 0;transform:scaleX(${scale});z-index:10`;
        identity.style.cssText = 'position:absolute;left:39999.953125px;white-space:nowrap;font:18px/20px monospace;transform-origin:0 0;transform:scaleX(.015625)';
        identity.textContent = '记录 A';
        cache.append(identity);
        document.body.append(cache);
        try {
          return [width, 40000.015625].map(cut => {
            cache.style.clipPath = `inset(0px 0px 0px ${cut}px)`;
            const clip = getComputedStyle(cache).clipPath;
            const hit = document.elementFromPoint(499.5, 140) === identity;
            let error = null;
            try {
              readRepresentativeRecordIdentity({
                details: [detail, cache],
                identities: [detail.querySelector('[data-testid="record-identity"]'), identity],
              });
            } catch (failure) {
              error = failure.message;
            }
            return { clip, hit, error };
          });
        } finally {
          cache.remove();
        }
      }, moduleURL);
      assert.equal(results[0].clip, results[1].clip);
      assert.deepEqual(results.map(({ hit }) => hit), [false, true]);
      for (const { error } of results) assert.match(error, /裁剪精度.*复核/);
    });

    await context.test('same-origin iframe retains host clipping precision', async () => {
      await page.goto(`${url}?case=wide-filled`);
      const results = await page.evaluate(async moduleURL => {
        const { assertRepresentativePageLayout } = await import(moduleURL);
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:60px;top:10px;width:400.03125px;height:300px';
        const frame = document.createElement('iframe');
        frame.style.cssText = 'border:0;width:100%;height:100%;display:block';
        frame.srcdoc = `<!doctype html><style>
          *{box-sizing:border-box}body{margin:0}main{position:absolute;left:199.5px;width:170px;height:190px}
          #marker{position:absolute;left:.03125px;top:22px;width:.5px;height:24px;background:blue}
          #heading{position:absolute;left:0;top:8px;width:.53125px;height:12px}
          #container{position:absolute;left:8px;top:106px;width:130px;height:40px}p{margin:0 10px}
        </style><main><span id="heading"></span><div id="marker"></div><div id="container"><p>confirmation</p></div></main>`;
        const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
        host.append(frame);
        document.body.append(host);
        try {
          await loaded;
          const target = frame.contentDocument;
          const root = target.querySelector('main');
          const marker = target.getElementById('marker');
          const result = [];
          for (const cut of ['200.03125px', '199.63125px']) {
            host.style.clipPath = `inset(0px 0px 0px ${cut})`;
            const intersectionWidth = await new Promise(resolve => {
              const observer = new frame.contentWindow.IntersectionObserver(([entry]) => {
                observer.disconnect();
                resolve(entry.intersectionRect.width);
              });
              observer.observe(marker);
            });
            const options = {
              root, tolerance: 1,
              alignments: [{ label: '嵌入标记', edge: 'right', elements: [target.getElementById('heading'), marker] }],
              insets: [{ label: '文字内边距', container: target.getElementById('container'), element: target.querySelector('p'), edges: { left: 10 } }],
            };
            let error = null;
            try { assertRepresentativePageLayout(options); } catch (failure) { error = failure.message; }
            result.push({ intersectionWidth, error });
          }
          return result;
        } finally {
          host.remove();
        }
      }, moduleURL);
      assert.equal(results[0].intersectionWidth, 0);
      assert.match(results[0].error, /嵌入标记.*裁剪精度.*复核/);
      assert.ok(results[1].intersectionWidth > 0 && results[1].intersectionWidth < 1);
      assert.equal(results[1].error, null);
    });

    // Exercise the exact host examples, including failure paths, without patching the shared fixture.
    async function example(guide, name) {
      const text = await readFile(new URL('references/' + guide + '.md', skill), 'utf8');
      const source = [...text.matchAll(/```js\n([\s\S]*?)```/g)].find(([, body]) => body.includes('export async function ' + name + '('))?.[1];
      assert.ok(source, name);
      return (await import('data:text/javascript,' + encodeURIComponent(source)))[name];
    }

    await context.test('region spacing comes from each selected case, not the applied CSS', async () => {
      const check = await example('representative-page-acceptance', 'checkRegionGap');
      const view = await browser.newPage();
      try {
        for (const height of [720, 900]) {
          await view.setViewportSize({ width: 1280, height });
          for (const gap of [16, 6]) {
            await view.setContent('<main style="display:grid;gap:' + gap + 'px"><div>搜索</div><section>概览</section></main>');
            const pair = [view.locator('div'), view.locator('section')];
            await check(...pair, gap);
            await assert.rejects(check(...pair, gap === 6 ? 16 : 6), /间距/);
            await assert.rejects(check(...pair, undefined), /间距/);
          }
        }
      } finally { await view.close(); }
    });

    await context.test('page title checks actual pixels independently of pointer hit testing', async () => {
      const check = await example('record-detail-acceptance', 'checkPageTitle');
      const view = await browser.newPage();
      try {
        for (const width of [1280, 1650]) {
          await view.setViewportSize({ width, height: 760 });
          await view.setContent('<h1 style="display:inline-block;margin:0;font:32px monospace">ABC-12345 Contract Overview</h1>');
          const title = view.locator('h1');
          const clean = await view.screenshot({ clip: await title.boundingBox() });
          await check(title, clean);
          await assert.rejects(check(title), /基准/);
          await view.evaluate(() => document.body.append(document.createElement('input')));
          const cover = style => view.locator('input').evaluate((node, css) => {
            node.style.cssText = 'position:fixed;top:0;height:64px;background:white;' + css;
          }, style);
          for (const style of ['left:0;width:48px', 'left:60px;width:68px', 'left:0;width:600px;pointer-events:none']) {
            await cover(style);
            await assert.rejects(check(title, clean), /遮挡/);
          }
          await cover('left:0;width:600px;opacity:0');
          await check(title, clean);
          await title.evaluate(node => { node.style.transform = 'translateY(-24px)'; });
          await assert.rejects(check(title, clean), /出屏/);
        }
      } finally { await view.close(); }
    });

    await context.test('mobile ordinary text rejects inherited white and transparent fills even with unchanged color', async () => {
      const view = await browser.newPage({ viewport: { width: 390, height: 844 } });
      try {
        await view.setContent('<style>article{background:white;color:#15171a}</style><article><h3>QA-002</h3></article><article><h3>QA-002</h3></article>');
        const source = await readFile(new URL('scripts/mobile-form-acceptance.mjs', skill), 'utf8');
        const results = await view.evaluate(async code => {
          const { assertMobileCardBaseline } = await import('data:text/javascript,' + encodeURIComponent(code));
          const [card, reference] = document.querySelectorAll('article');
          const element = card.firstElementChild;
          function check(inherited, direct, freezeTextColor = true) {
            card.style.webkitTextFillColor = inherited;
            element.style.webkitTextFillColor = direct;
            const parts = [{ element, reference: reference.firstElementChild, freezeTextColor }];
            try { assertMobileCardBaseline({ card, reference, actions: [], parts }); }
            catch (error) { return error.message; }
            return 'ok';
          }
          return [check('', 'currentColor'), check('', '#15171a'), check('', 'blue', false),
            check('white', ''), check('', 'transparent')];
        }, source);
        assert.deepEqual(results.slice(0, 3), ['ok', 'ok', 'ok']);
        for (const result of results.slice(3)) assert.match(result, /填充色/);
      } finally { await view.close(); }
    });

    await context.test('mobile search edges must both focus the input independently', async () => {
      const check = await example('record-page-patterns', 'checkSearchEdges');
      const view = await browser.newPage({ viewport: { width: 390, height: 844 } });
      try {
        await view.setContent('<label style="display:grid;padding:4px"><input type="search" style="height:36px;font-size:16px"></label>');
        const args = [view, view.locator('label'), view.locator('input')];
        await check(...args);
        for (const edge of ['top', 'bottom']) {
          await view.setContent('<label style="display:grid;position:relative;padding:4px"><input type="search" style="height:36px;font-size:16px"></label><div style="position:absolute;left:8px;right:8px;height:4px;top:' + (edge === 'top' ? 8 : 48) + 'px"></div>');
          await assert.rejects(check(...args), /聚焦/);
        }
      } finally { await view.close(); }
    });

    await context.test('test assets load under an explicit deployment prefix from a nested route', async () => {
      const { server: prefixed, url: baseURL } = await startFixture('/console/app/');
      try {
        const moduleURL = new URL(`${testMount}${helper}`, baseURL).href;
        assert.equal((await page.request.get(new URL(`/${testMount}${helper}`, baseURL).href)).status(), 404);
        const requestedModule = page.waitForResponse(response => response.url() === moduleURL && response.ok());
        await page.goto(new URL('records/42?case=wide-filled', baseURL).href);
        await requestedModule;
        assert.equal(await page.locator('#fixture-result').getAttribute('data-outcome'), 'pass');
      } finally {
        await new Promise((done, reject) => prefixed.close(error => error ? reject(error) : done()));
      }
    });
  });
}
