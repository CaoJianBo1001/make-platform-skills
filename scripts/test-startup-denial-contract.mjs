import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const startup = await readFile(new URL('../skills/make-app-auth/references/sdk-integration.md', import.meta.url), 'utf8');
const requests = await readFile(new URL('../skills/make-app-auth/references/request-adapter.md', import.meta.url), 'utf8');
const startupBody = startup.match(/const auth = createMakeAppAuth\(\{[\s\S]*?\n\}\);\n([\s\S]*?)\n```/u)?.[1];
assert.ok(startupBody, 'execute the actual documented SDK startup consumer');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const renderStartup = new AsyncFunction('auth', 'renderApp', 'renderLoginExpired', 'renderForbidden',
  'renderLoading', 'renderAuthFailure', 'validContext',
  startupBody + '\nreturn { startApp, invalidate: () => invalidateStartup() };');
const contacts = [{ userId: 'admin-1', name: '管理员一', avatarUrl: null }];

test('auth prose does not require login for every business 403', () => {
  for (const source of [startup, requests]) {
    assert.doesNotMatch(source, /401\/403[^\n]*redirects?[^\n]*(?:login|once)|unified-login 401\/403 redirect/iu);
    assert.match(source, /(?:confirmed|classified) business permission denial[^\n]*must not[^\n]*(?:login|redirect)/iu);
  }
});

for (const payload of [
  '无权限，请联系应用管理员授权',
  { code: 403, msg: '无权限，请联系应用管理员授权', data: { appAdministrators: contacts } },
  { code: 403, data: { appAdministrators: [] } },
  { code: 403 },
  { reason: 'permission_denied', data: { appAdministrators: contacts } },
]) {
  test(`startup forbidden keeps its payload without requiring a business reason: ${JSON.stringify(payload)}`, async () => {
    let denied = 0;
    await renderStartup({
      init: async options => { assert.deepEqual(options, { redirect: true }); return { status: 'forbidden', httpStatus: 403, payload }; },
      login() { assert.fail('startup denial must not retry login'); },
      getAppAdministrators() { assert.fail('startup must render before any optional help lookup'); },
    }, () => assert.fail('startup denial must not mount authorized content'),
    () => assert.fail('forbidden is not an expired session'),
    actual => { denied++; assert.equal(actual, payload); },
    () => assert.fail('known SDK forbidden must not remain loading'));
    assert.equal(denied, 1);
  });
}

const identity = { userId: 'u1', tenantId: 't1' };

async function start(init, login = () => assert.fail('no automatic login'), host = {}) {
  const events = [];
  const render = view => options => events.push({ view, options });
  Object.assign(host, await renderStartup({ init, login }, render('app'), render('relogin'), render('forbidden'),
    render('loading'), render('error'), context => context === identity));
  return events;
}

for (const [result, view] of [
  [{ status: 'unauthenticated' }, 'relogin'],
  [{ status: 'unauthenticated', reason: 'challenge_expired' }, 'relogin'],
  [{ status: 'unauthenticated', authorizationUrl: 'https://login.invalid/' }, 'relogin'],
  [{ status: 'forbidden', reason: 'state_expired' }, 'forbidden'],
  [{ status: 'redirecting' }, 'loading'],
  [{ status: 'failed' }, 'error'],
  [{ status: 'authenticated', context: {} }, 'error'],
  [{ status: 'authenticated', context: identity }, 'app'],
]) {
  test(`startup ${JSON.stringify(result)} renders only ${view}`, async () => {
    const events = await start(async () => ({ ...result, payload: { reason: 'permission_denied' } }));
    assert.deepEqual(events.map(event => event.view), [view]);
  });
}

test('a rejected boot is recoverable, only an explicit retry starts another attempt', async () => {
  let attempts = 0;
  const events = await start(async () => {
    if (++attempts === 1) throw Error('private error');
    return { status: 'authenticated', context: identity };
  });
  assert.equal(attempts, 1);
  assert.equal(events[0].view, 'error');
  assert.doesNotMatch(JSON.stringify(events), /private error/);
  await events[0].options.onRetry();
  assert.deepEqual(events.map(event => event.view), ['error', 'app']);
});

test('manual login consumes a non-redirecting SDK result, including a subsequent denial', async () => {
  let calls = 0;
  const events = await start(async () => ({ status: 'unauthenticated', reason: 'state_expired' }),
    async options => {
      assert.deepEqual(options, { redirect: true });
      calls++;
      return { status: 'forbidden', payload: 'blocked' };
    });
  assert.equal(calls, 0);
  await events[0].options.onRelogin();
  assert.equal(calls, 1);
  assert.deepEqual(events[1], { view: 'forbidden', options: 'blocked' });
});

for (const action of ['onRetry', 'onRelogin']) {
  test(`${action} consumes a prompt only once, even after the attempt settles`, async () => {
    const pending = Promise.withResolvers();
    let calls = 0;
    const run = () => { calls++; return pending.promise; };
    const retry = action === 'onRetry';
    let initial = true;
    const events = await start(() => {
      if (!initial) return run();
      initial = false;
      return { status: retry ? 'failed' : 'unauthenticated' };
    }, run);
    const click = events[0].options[action];
    const both = Promise.all([click(), click()]);
    pending.resolve({ status: 'forbidden' });
    await both;
    await click();
    assert.equal(calls, 1);
    assert.deepEqual(events.map(e => e.view), [retry ? 'error' : 'relogin', 'forbidden']);
  });
}

for (const late of ['authenticated', 'forbidden', 'rejected']) {
  test(`a newer session wins over a late ${late} login`, async () => {
    const pending = Promise.withResolvers();
    const host = {};
    const allowed = { status: 'authenticated', context: identity };
    const current = late === 'authenticated' ? { status: 'forbidden' } : allowed;
    let checks = 0;
    const events = await start(() => ++checks === 1 ? { status: 'unauthenticated' } : current,
      () => pending.promise, host);
    const old = events[0].options.onRelogin();
    await host.startApp();
    if (late === 'rejected') pending.reject(Error('offline'));
    else pending.resolve(late === 'authenticated' ? allowed : { status: late });
    await old;
    assert.deepEqual(events.map(e => e.view), ['relogin', current === allowed ? 'app' : 'forbidden']);
  });
}

test('unmount invalidates a pending retry and the old button without another login', async () => {
  const pending = Promise.withResolvers();
  const host = {};
  let calls = 0;
  const events = await start(() => ++calls === 1 ? { status: 'failed' } : pending.promise, undefined, host);
  const retry = events[0].options.onRetry;
  const old = retry();
  host.invalidate();
  pending.resolve({ status: 'authenticated', context: identity });
  await old;
  await retry();
  assert.equal(calls, 2);
  assert.deepEqual(events.map(e => e.view), ['error']);
});

const handlerSource = requests.match(/async function handleMakeRequestError\([\s\S]*?\n\}/u)?.[0];
assert.ok(handlerSource, 'execute the actual documented business-error consumer');
class Unauthorized extends Error {}
class Forbidden extends Error { constructor(payload) { super('fixture'); this.payload = payload; } }
const handleRequest = new Function('MakeAppUnauthorizedError', 'MakeAppForbiddenError', 'showNeutralLoading', 'makeAuthConfig', 'auth',
  `${handlerSource}; return handleMakeRequestError;`)(Unauthorized, Forbidden,
  () => assert.fail('a business 403 is not login expiry'), { apiAuthRedirect: true },
  { login() { assert.fail('a business 403 must not restart login'); } });

for (const payload of ['legacy text', { code: 403 }, { code: 403, data: { appAdministrators: contacts } }]) {
  test(`unknown business 403 remains an error: ${JSON.stringify(payload)}`, async () => {
    const error = new Forbidden(payload);
    await assert.rejects(handleRequest(error, { scope: 'resource', onPermissionDenied() { assert.fail('unknown business 403 must not enter denied feedback'); } }), actual => actual === error);
  });
}
for (const scope of ['resource', 'operation']) {
  test(`known business denial preserves ${scope}, never startup App scope`, async () => {
    const payload = { reason: 'permission_denied', data: { appAdministrators: contacts } };
    const events = [];
    await handleRequest(new Forbidden(payload), { scope, onPermissionDenied: event => events.push(event) });
    assert.deepEqual(events, [{ scope, payload }]);
  });
}

test('401 without a redirect enters session recovery once and never resolves as data', async () => {
  const error = new Unauthorized();
  const events = [];
  await handleRequest(error, { scope: 'resource', onSessionExpired: reason => events.push(reason) });
  assert.deepEqual(events, [error]);
});

const requestBody = requests.match(/async function handleMakeRequestError\([\s\S]*?\n```/u)?.[0]
  .replace(/\n```$/u, '').replace('export async function', 'async function');
const createList = new Function('auth', 'requestWithTrace', 'makeRequestInit', 'MakeAppUnauthorizedError',
  'MakeAppForbiddenError', 'makeBusinessError', 'onSessionExpired', `${requestBody}; return listRecords;`);
for (const [kind, code, reason, denied] of [
  ['success', 200, undefined, false],
  ['http', 403, 'permission_denied', true],
  ['envelope', 403, 'permission_denied', true],
  ['unknown', 403, undefined, false],
  ['unrelated', 500, 'permission_denied', false],
]) {
  test(`documented traced loader handles ${kind} exactly once`, async () => {
    const payload = { code, reason, data: { appAdministrators: contacts } };
    const events = [];
    let calls = 0;
    const list = createList({ api: { post: async () => {
      calls++;
      if (kind === 'http') throw new Forbidden(payload);
      return payload;
    } } }, run => run({}), () => ({}), Unauthorized, Forbidden,
      body => Object.assign(Error('business'), { payload: body }), () => assert.fail('no session restart'));
    const result = list({}, event => events.push(event));
    if (code === 200) assert.equal(await result, payload);
    else await assert.rejects(result, error => error.payload === payload);
    assert.deepEqual(events, denied ? [{ scope: 'resource', payload }] : []);
    assert.equal(calls, 1);
  });
}

test('SDK integration acceptance covers observed redirects and identity recheck failures', () => {
  assert.match(requests, /fetchImpl.*current-context/);
  assert.match(requests, /0\.1\.5.*401.*403.*current-context/);
  assert.match(startup, /authorizationUrl.*redirecting/);
  assert.match(requests, /迟到.*403.*复查.*(详情|列表).*未通过/);
});

// Observe the locked release below auth.api. These delivery limits are specific to 0.1.5.
const sdkModules = process.env.MAKE_AUTH_TEST_DEPENDENCIES;
test('SDK 0.1.5 session rechecks through the documented request adapter', {
  skip: sdkModules ? false : 'runs in the auth CI step with the released SDK',
}, async t => {
  const root = join(sdkModules, '@qfeius/make-app-auth');
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.5');
  const sdk = await import(pathToFileURL(join(root, pkg.exports['.'].import)));
  const route = await readFile(new URL('../skills/make-app-permission/references/scoped-route-feedback.md', import.meta.url), 'utf8');
  const bind = route.match(/function bindReadDenial\([\s\S]*?\n\}/u)?.[0];
  assert.ok(bind);
  for (const check of [200, 503, 'offline']) {
    await t.test(`late read 403 after opening detail, SDK 0.1.5 recheck ${check}`, async () => {
      const first = Promise.withResolvers(), checking = Promise.withResolvers(), context = Promise.withResolvers();
      const events = [];
      const owner = {
        blockRead: key => events.push('block ' + key),
        clearData: () => { owner.detail = undefined; },
        notify: () => events.push('notify'),
      };
      const onDenied = new Function('currentAccess', bind + '\nreturn bindReadDenial("A")')(() => owner);
      let reads = 0, checks = 0;
      const auth = sdk.createMakeAppAuth({
        unifiedLogin: true, apiAuthRedirect: true, locationLike: { href: 'https://app.example.invalid/' },
        fetchImpl(url) {
          if (url.includes('/auth/current-context')) {
            checks++;
            checking.resolve();
            return context.promise;
          }
          return ++reads === 1 ? first.promise : Response.json({ code: 200, data: ['new'] });
        },
      });
      const list = createList(auth, run => run({}), () => ({}), sdk.MakeAppUnauthorizedError,
        sdk.MakeAppForbiddenError, assert.fail, assert.fail);
      const old = list({ entityKey: 'A' }, onDenied).catch(error => error);
      owner.detail = (await list({ entityKey: 'A' }, onDenied)).data[0];
      assert.equal(owner.detail, 'new');
      first.resolve(Response.json({ reason: 'permission_denied', permissionKey: 'data.record.read' }, { status: 403 }));
      await Promise.race([checking.promise, old]);
      assert.deepEqual(events, []);
      if (check === 'offline') context.reject(new TypeError('offline'));
      else context.resolve(Response.json(check === 200 ? identity : {}, { status: check }));
      const error = await old;
      assert.deepEqual([reads, checks], [2, 1]);
      if (check === 'offline') {
        // Known SDK delivery loss, never evidence of successful revocation.
        assert.equal(error.message, 'offline');
        assert.deepEqual(events, []);
      } else {
        assert.equal(error.status, 403);
        assert.deepEqual(events, ['block A', 'notify']);
        assert.equal(owner.detail, undefined);
      }
    });
  }
  await t.test('logout can be retried explicitly after 503, but never from an old session', async () => {
    const redirectUri = 'https://app.example.invalid/';
    const redirects = [];
    let attempts = 0, logout;
    const auth = sdk.createMakeAppAuth({
      unifiedLogin: true,
      locationLike: { href: redirectUri, replace: url => redirects.push(url) },
      async fetchImpl(url) {
        if (url.includes('/auth/current-context')) return Response.json(identity);
        assert.match(url, /\/auth\/logout/);
        return ++attempts === 1 ? Response.json({}, { status: 503 }) : Response.json({ redirectUri });
      },
    });
    const host = await renderStartup(auth, props => { logout = props.onLogout; },
      assert.fail, assert.fail, assert.fail, assert.fail, () => true);
    await assert.rejects(logout(), { status: 503 });
    assert.equal(attempts, 1);
    await logout();
    assert.deepEqual(redirects, [redirectUri]);
    host.invalidate();
    await logout();
    assert.equal(attempts, 2);
  });
  for (const status of [401, 403]) for (const check of ['valid', '503', 'challenge', 'offline']) {
    await t.test(`HTTP ${status}, delayed check: ${check}`, async () => {
      const calls = [], events = [];
      const pending = Promise.withResolvers();
      const started = Promise.withResolvers();
      const url = 'https://login.example.invalid/authorize';
      const payload = status === 403 ? { reason: 'permission_denied', data: { appAdministrators: contacts } } : {};
      const auth = sdk.createMakeAppAuth({
        gatewayBaseUrl: '/api/make', unifiedLogin: true, apiAuthRedirect: true,
        locationLike: { href: 'https://app.example.invalid/', replace: value => calls.push(value) },
        async fetchImpl(target) {
          const path = new URL(target, 'https://app.example.invalid').pathname;
          calls.push(path);
          if (path === '/api/make/auth/current-context') {
            started.resolve();
            return pending.promise;
          }
          return Response.json(payload, { status });
        },
      });
      const list = createList(auth, run => run({}), () => ({}), sdk.MakeAppUnauthorizedError,
        sdk.MakeAppForbiddenError, assert.fail, () => events.push('expired'));
      const result = list({}, event => events.push(event)).catch(error => error);
      await Promise.race([started.promise, result]);
      const expected = ['/api/make/data/v1/record', '/api/make/auth/current-context'];
      assert.deepEqual(calls, expected);
      assert.deepEqual(events, []);
      const offline = new TypeError('offline');
      if (check === 'offline') pending.reject(offline);
      else if (check === 'challenge') pending.resolve(Response.json({ data: { authorizationUrl: url } }, { status: 401 }));
      else pending.resolve(Response.json(identity, { status: check === '503' ? 503 : 200 }));
      const error = await result;
      assert.deepEqual(calls, check === 'challenge' ? [...expected, url] : expected);
      if (check === 'offline') {
        assert.equal(error, offline);
        assert.deepEqual(events, []);
      } else {
        assert.equal(error.status, status);
        assert.deepEqual(events, status === 401 ? ['expired'] : [{ scope: 'resource', payload }]);
      }
    });
  }
});

test('the unified-login guide delegates to the tested startup flow', async () => {
  const guide = await readFile(new URL('../skills/make-app-auth/references/unified-login-mode.md', import.meta.url), 'utf8');
  assert.match(guide, /sdk-integration\.md#startup-shape/);
  assert.doesNotMatch(guide, /await auth\.(init|login)\(/);
});

test('startup distinguishes expired challenges from an unavailable redirect', async () => {
  for (const reason of ['challenge_expired', 'state_expired', undefined]) {
    const [state] = await start(async () => ({ status: 'unauthenticated', reason }));
    assert.equal(state.view, 'relogin');
    assert.equal(state.options.message.includes('过期'), Boolean(reason));
  }
});

test('the documented startup itself meets the published direct-gateway auth audit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'make-auth-startup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../skills/make-app-auth/scripts/audit-auth-contract.mjs', import.meta.url));
  const snippet = startup.split('## Startup Shape')[1].split('```js')[1].split('```')[0];
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/main.mjs'), snippet);
  await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { '@qfeius/make-app-auth': '0.1.5' } }));
  const result = spawnSync(process.execPath, [script, root, '--mode', 'direct', '--published'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
