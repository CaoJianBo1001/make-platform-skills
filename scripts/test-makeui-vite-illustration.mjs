import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { toFoundationDesign } from '../skills/makeui/assets/design-plan/antd.mjs';
import { pinDesignAssets } from '../skills/makeui/scripts/import-design-plan.mjs';

const [dependencyOption, unexpected] = process.argv.slice(2);
const dependencies = dependencyOption?.match(/^--dependencies=(.+)$/)?.[1];
if (unexpected || dependencyOption && !dependencies) throw new Error('Expected --dependencies=<node_modules>');

const reference = await readFile(new URL('../skills/makeui/references/antd-foundation.md', import.meta.url), 'utf8');
const example = /<!-- makeui-vite-illustration-example -->\s*\x60\x60\x60js\n([\s\S]*?)\n\x60\x60\x60/.exec(reference)?.[1];
const publicDirExample = /<!-- makeui-vite5-illustration-example -->\s*\x60\x60\x60js\n([\s\S]*?)\n\x60\x60\x60/.exec(reference)?.[1];

test('MakeDesign AntD guidance includes a Vite static import of the pinned illustration', () => {
  assert.ok(example, 'The installed reference must provide an executable Vite illustration example');
  assert.match(example, /'\.\/design-assets\/<sha256>\.png\?no-inline'/);
  assert.match(example, /toFoundationDesign\(snapshot,/);
});

test('MakeDesign AntD guidance includes a Vite 5 publicDir example with the deployment base', () => {
  assert.ok(publicDirExample, 'The installed reference must provide an executable Vite 5 publicDir example');
  assert.match(publicDirExample, /import\.meta\.env\.BASE_URL/);
  assert.match(publicDirExample, /snapshot\.localAssets\.illustration\.path/);
  assert.match(publicDirExample, /toFoundationDesign\(snapshot,/);
});

test('Vite production build uses the pinned project image offline from the deployed asset base', {
  skip: !dependencies && 'CI supplies pinned Vite and jsdom via --dependencies',
}, async (context) => {
  assert.ok(example, 'The installed reference must provide an executable Vite illustration example');
  const require = createRequire(join(dependencies, 'makeui-vite-test.cjs'));
  const viteManifest = require.resolve('vite/package.json');
  const { version, exports } = require(viteManifest);
  const viteExport = exports['.'];
  // Vite 5 uses a separate require() compatibility wrapper.
  const importExport = typeof viteExport === 'string' ? viteExport : viteExport.import;
  const modulePath = typeof importExport === 'string' ? importExport : importExport.default;
  const { build } = await import(pathToFileURL(join(dirname(viteManifest), modulePath)).href);
  const { JSDOM } = require('jsdom');
  context.diagnostic('Vite ' + version);
  const app = await mkdtemp(join(await realpath(tmpdir()), 'makeui vite build '));
  context.after(() => rm(app, { recursive: true, force: true }));

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
  const digest = createHash('sha256').update(png).digest('hex');
  const designPlan = {
    contract: 'makedesign-plan/v1',
    provenance: { style: 'antd' },
    appearance: {
      theme: 'light', icon: 'default', motion: 'system',
      colors: { accent: '#123456', bg: '#fafafa', surface: '#fff', fg: '#171717' },
      metrics: {}, controls: {}, typography: {},
    },
    layout: {
      navigation: { mode: 'single', widths: {} },
      detail: { mode: 'drawer', widths: { drawer: '50%', wideDrawer: '88%' } },
      presentation: 'native', surface: 'flat',
    },
    requiredCapabilities: [],
    illustration: { asset: 'https://make.qfei.cn/design/assets/pinned.png', sha256: digest },
  };
  const snapshotPath = join(app, 'snapshot.json');
  const snapshot = await pinDesignAssets(designPlan, snapshotPath, { fetchImpl: async () => new Response(png) });
  assert.equal(snapshot.localAssets.illustration.path, 'design-assets/' + digest + '.png');
  assert.throws(() => toFoundationDesign(snapshot, 'https://unrelated.example/external.png'), /项目本地静态资源地址/);
  assert.throws(() => toFoundationDesign(snapshot, '//unrelated.example/external.png'), /项目本地静态资源地址/);

  await cp(new URL('../skills/makeui/assets/design-plan', import.meta.url), join(app, 'makeui/assets/design-plan'), { recursive: true });
  await mkdir(join(app, 'makeui/assets/antd-foundation'), { recursive: true });
  await cp(new URL('../skills/makeui/assets/antd-foundation/framework-layouts.mjs', import.meta.url),
    join(app, 'makeui/assets/antd-foundation/framework-layouts.mjs'));
  await writeFile(snapshotPath, JSON.stringify(snapshot));
  await writeFile(join(app, 'index.html'), '<!doctype html><body><img id="illustration"><script type="module" src="/main.js"></script></body>');
  const renderIllustration = "\ndocument.querySelector('#illustration').src = currentDesign.illustration.asset;\n";
  const origin = 'https://make-app.example.test';

  async function runBuild(source, { base, publicDir, explicitAssetBase, deploymentPath, route, publicAssetPath }) {
    await writeFile(join(app, 'main.js'), source + renderIllustration);
    const define = explicitAssetBase === undefined ? undefined : {
      'import.meta.env.VITE_APP_ASSET_BASE': JSON.stringify(explicitAssetBase),
    };
    await build({ root: app, configFile: false, logLevel: 'silent', base, publicDir, define });
    const html = await readFile(join(app, 'dist/index.html'), 'utf8');
    const dom = new JSDOM(html, { url: origin + deploymentPath + route, runScripts: 'outside-only' });
    const emittedFile = (url) => {
      assert.equal(url.origin, origin, 'Expected a project-local build artifact');
      assert.ok(url.pathname.startsWith(deploymentPath), 'Built asset must use the configured deployment path');
      return join(app, 'dist', url.pathname.slice(deploymentPath.length));
    };
    try {
      const script = dom.window.document.querySelector('script[type="module"]');
      const url = new URL(script.src);
      const content = await readFile(emittedFile(url), 'utf8');
      const module = new vm.SourceTextModule(content, {
        context: dom.getInternalVMContext(),
        identifier: url.href,
        initializeImportMeta(meta) { meta.url = url.href; },
      });
      await module.link((id) => { throw new Error('Unexpected bundle dependency: ' + id); });
      await module.evaluate();
      const illustrationUrl = new URL(dom.window.document.querySelector('#illustration').src);
      assert.equal(illustrationUrl.protocol, 'https:');
      if (publicAssetPath) assert.equal(illustrationUrl.pathname, deploymentPath + publicAssetPath);
      assert.deepEqual(await readFile(emittedFile(illustrationUrl)), png);
    } finally {
      dom.window.close();
    }
  }

  const defaultBase = { deploymentPath: '/', route: 'records/42' };
  const customBase = { base: '/console/app/', deploymentPath: '/console/app/', route: 'records/42' };
  const relativeBase = { base: './', deploymentPath: '/console/app/', route: 'index.html#/records/42' };
  if (version.startsWith('5.')) {
    assert.ok(publicDirExample, 'The installed reference must provide an executable Vite 5 publicDir example');
    const publicAssetPath = snapshot.localAssets.illustration.path;
    for (const publicDir of ['public', 'static-files']) {
      const asset = join(app, publicDir, publicAssetPath);
      await mkdir(dirname(asset), { recursive: true });
      await cp(join(app, publicAssetPath), asset);
    }
    await context.test('default publicDir serves the pinned image at a nested history route', () =>
      runBuild(publicDirExample, { ...defaultBase, publicAssetPath }));
    await context.test('custom publicDir and base serve the same pinned bytes at a nested history route', () =>
      runBuild(publicDirExample, { ...customBase, publicDir: 'static-files', publicAssetPath }));
    await context.test('a base without a trailing slash still publishes the illustration inside that directory', () =>
      runBuild(publicDirExample, { ...customBase, base: '/console/app', publicAssetPath }));
    await context.test('a full same-origin base publishes the pinned file on the application origin', () =>
      runBuild(publicDirExample, { ...customBase, base: origin + customBase.deploymentPath, publicAssetPath }));
    await context.test('relative base uses the explicitly configured deployment pathname', () =>
      runBuild(publicDirExample, { ...relativeBase, explicitAssetBase: '/console/app/', publicAssetPath }));
    await context.test('relative base without a configured deployment pathname fails clearly', () =>
      assert.rejects(runBuild(publicDirExample, relativeBase), /同源部署路径/));
    await context.test('a cross-origin absolute deployment base is rejected', () =>
      assert.rejects(runBuild(publicDirExample, { ...relativeBase, explicitAssetBase: 'https://unrelated.example/' }), /同源部署路径/));
    await context.test('a protocol-relative deployment base is rejected even when its host matches', () =>
      assert.rejects(runBuild(publicDirExample, { ...relativeBase, explicitAssetBase: '//make-app.example.test/console/app/' }), /同源部署路径/));
    return;
  }

  const entry = example.replace('<sha256>', digest);
  await context.test('default build preserves the local file at a nested route', () => runBuild(entry, defaultBase));
  await context.test('custom base uses the application asset directory', () => runBuild(entry, customBase));
  await context.test('relative base handles the resolved same-origin asset URL', () => runBuild(entry, relativeBase));
  await context.test('ordinary small-image imports are inlined and hit the local URL guard', async () => {
    const inlineEntry = entry.replace('?no-inline', '');
    assert.notEqual(inlineEntry, entry);
    await assert.rejects(runBuild(inlineEntry, defaultBase), /项目本地静态资源地址/);
    const bundledIndex = await readFile(join(app, 'dist/index.html'), 'utf8');
    const bundle = /src="\/([^"]+\.js)"/.exec(bundledIndex)?.[1];
    assert.ok(bundle);
    assert.match(await readFile(join(app, 'dist', bundle), 'utf8'), /data:image\/png;base64,/);
  });
});
