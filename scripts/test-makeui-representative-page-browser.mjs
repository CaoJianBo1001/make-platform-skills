import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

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

    await page.goto(url);
    const report = page.locator('#case-report[data-state="done"]');
    await report.waitFor();
    const items = report.locator('li');
    assert.equal(await items.count(), 50);
    assert.deepEqual(await report.locator('li[data-outcome="fail"]').allTextContents(), []);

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
