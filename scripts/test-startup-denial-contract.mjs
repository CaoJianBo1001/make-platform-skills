import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const startup = await readFile(new URL('../skills/make-app-auth/references/sdk-integration.md', import.meta.url), 'utf8');
const requests = await readFile(new URL('../skills/make-app-auth/references/request-adapter.md', import.meta.url), 'utf8');
const authGuide = await readFile(new URL('../skills/make-app-auth/SKILL.md', import.meta.url), 'utf8');
const startupBody = startup.match(/const auth = createMakeAppAuth\(\{[\s\S]*?\n\}\);\n([\s\S]*?)\n```/u)?.[1];
assert.ok(startupBody, 'execute the actual documented SDK startup consumer');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const renderStartup = new AsyncFunction('auth', 'renderApp', 'renderLoginExpired', 'renderForbidden',
  'renderLoading', 'renderAuthFailure', 'validContext',
  startupBody + '\nreturn { startApp, invalidate: () => invalidateStartup() };');
const contacts = [{ userId: 'admin-1', name: '管理员一', avatarUrl: null }];

test('Service paths in auth guidance and diagnostics use SDK methods, never a callable api object', async () => {
  for (const doc of [authGuide, startup, requests]) assert.doesNotMatch(doc, /\bauth\.api\s*\(/);
  for (const file of ['make-app-auth/references/service-fronted-mode.md', 'make-app-auth/references/troubleshooting.md',
    'make-app-auth/scripts/audit-auth-contract.mjs', 'make-app-service/references/testing-and-safety.md']) {
    assert.doesNotMatch(await readFile(new URL('../skills/' + file, import.meta.url), 'utf8'), /\bauth\.api\s*\(/, file);
  }
});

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
  const forbidden = (payload, actions) => events.push({ view: 'forbidden', payload, options: actions });
  Object.assign(host, await renderStartup({ init, login }, render('app'), render('relogin'), forbidden,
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

for (const step of ['init', 'login']) {
  test(`startup denial after ${step} retries the same identity check once before mounting`, async () => {
    let calls = 0, granted = false;
    const check = async options => {
      assert.deepEqual(options, { redirect: true });
      calls++;
      return granted ? { status: 'authenticated', context: identity } : { status: 'forbidden', payload: 'blocked' };
    };
    const expired = () => ({ status: 'unauthenticated', reason: 'state_expired' });
    const events = step === 'login' ? await start(expired, check) : await start(check);
    if (step === 'login') {
      assert.equal(calls, 0);
      await events[0].options.onRelogin();
    }
    assert.equal(calls, 1);
    assert.equal(events.at(-1).payload, 'blocked');
    const { onRetry } = events.at(-1).options;
    await Promise.all([onRetry(), onRetry()]);
    await onRetry();
    assert.equal(calls, 2);
    assert.equal(events.at(-1).view, 'forbidden');
    granted = true;
    await events.at(-1).options.onRetry();
    assert.equal(calls, 3);
    const initial = step === 'login' ? ['relogin'] : [];
    assert.deepEqual(events.map(event => event.view), [...initial, 'forbidden', 'forbidden', 'app']);
  });
}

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
  assert.match(startup, /503.*network.*current-context.*0 → 1 → 2/u);
  assert.match(startup, /reload.*0\.1\.5.*expiry/i);
  assert.match(requests, /迟到.*403.*复查.*(详情|列表).*未通过/);
  assert.match(requests, /403 复查.*身份 A.*B.*另一菜单.*旧数据不可见/);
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
  const ts = await import(pathToFileURL(join(sdkModules, 'typescript/lib/typescript.js')));
  const examples = [...requests.matchAll(/```ts\n([\s\S]*?)\n```/gu)].map(match => match[1]);
  const init = examples.find(code => code.includes('const makeRequestInit'));
  const makeRequestInit = new Function(ts.transpile(init, { target: ts.ScriptTarget.ES2022 }) + '\nreturn makeRequestInit')();
  await t.test('the entry-point permission example sends one authenticated GET to the Service', async () => {
    const expression = authGuide.match(/`(auth\.api[^`]*\/app\/principal\/permission[^`]*)`/u)?.[1];
    assert.ok(expression);
    const calls = [];
    const auth = sdk.createMakeAppAuth({
      gatewayBaseUrl: '/api/make', unifiedLogin: true, locationLike: { href: 'https://app.example.invalid/' },
      fetchImpl(url, init) {
        calls.push([url, init.method, init.credentials]);
        const headers = new Headers(init.headers);
        assert.equal(headers.get('X-Make-Source'), 'app');
        assert.equal(headers.get('X-Log-Id'), 'trace');
        assert.equal(headers.get('traceparent'), 'parent');
        assert.ok(!headers.has('X-Make-App-Key'));
        return Response.json({ code: 200 });
      },
    });
    await new Function('auth', 'init', 'return ' + expression)(auth, makeRequestInit({ 'X-Log-Id': 'trace', traceparent: 'parent' }));
    assert.deepEqual(calls, [['/api/make/app/principal/permission', 'GET', 'include']]);
  });
  await t.test('Service supplies authoritative log headers without replacing routing or trace', async () => {
    const guide = await readFile(new URL('../skills/make-app-service/references/make-data-adapter.md', import.meta.url), 'utf8');
    const code = guide.match(/function withMakeLogContext\([\s\S]*?\n\}/u)?.[0];
    assert.ok(code);
    const setLogContext = new Function(ts.transpile(code, { target: ts.ScriptTarget.ES2022 }) + '\nreturn withMakeLogContext')();
    const existing = { 'X-Make-Target': 'MakeService.ListResources', 'X-Log-Id': 'trace', traceparent: 'parent' };
    const headers = setLogContext({ ...existing, 'X-Make-App-Key': 'browser', 'X-Make-Source': 'browser' }, { appKey: 'runtime' });
    assert.equal(headers.get('X-Make-App-Key'), 'runtime');
    assert.equal(headers.get('X-Make-Source'), 'app');
    for (const [name, value] of Object.entries(existing)) assert.equal(headers.get(name), value);
  });
  const adapters = examples.filter(code => code.includes('function listRecords('));
  assert.equal(adapters.length, 2);
  await t.test('gateway and Service list examples type-check with exact optional request options', async t => {
    const nodeGuide = await readFile(new URL('../skills/make-app-auth/references/service-fronted-node-example.md', import.meta.url), 'utf8');
    const host = `import { createMakeAppAuth } from '@qfeius/make-app-auth';
      declare function requestWithTrace<T>(send: (headers: { traceparent: string; 'X-Log-Id': string }) => T): T;`;
    const dir = await mkdtemp(join(tmpdir(), 'make-auth-options-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const files = ['gateway.ts', 'service.ts', 'node.ts'].map(name => join(dir, name));
    for (const [i, code] of adapters.entries()) {
      await writeFile(files[i], `${host}\ndeclare const auth: ReturnType<typeof createMakeAppAuth>;\n${init}\n${code}`);
    }
    await writeFile(files[2], host + '\n' + init + '\n' + nodeGuide.match(/```ts\n([\s\S]*?)\n```/u)[1]);
    const program = ts.createProgram(files, { noEmit: true, strict: true, exactOptionalPropertyTypes: true,
      target: ts.ScriptTarget.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler, baseUrl: sdkModules, types: [] });
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), []);
  });
  for (const example of [...adapters, requestBody]) {
    await t.test('shared cancellation reaches SDK fetchImpl for ' + example.match(/listRecords\(.*?\)/u)[0], async () => {
      const calls = [], controller = new AbortController();
      const auth = sdk.createMakeAppAuth({
        unifiedLogin: true, apiAuthRedirect: true, locationLike: { href: 'https://app.example.invalid/' },
        fetchImpl(url, options) {
          calls.push({ ...options, url });
          if (options.signal) return new Promise((_, reject) =>
            options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
          return Response.json({ code: 200 });
        },
      });
      const code = ts.transpileModule(init + '\n' + example.replaceAll('export async', 'async'),
        { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
      const list = new Function('auth', 'requestWithTrace', 'MakeAppUnauthorizedError', 'MakeAppForbiddenError',
        'onSessionExpired', code + '\nreturn listRecords')(auth, run => run({ 'X-Log-Id': 'trace', traceparent: 'parent' }),
        sdk.MakeAppUnauthorizedError, sdk.MakeAppForbiddenError, assert.fail);
      const args = example.includes('entityKey: string') ? ['sample'] : [{ entityKey: 'sample' }];
      if (example.includes('appKey: string')) args.push('example-app');
      if (example.includes('onPermissionDenied')) args.push(assert.fail);
      await list(...args);
      const pending = list(...args, controller.signal);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls.length, 2);
      assert.equal(Object.hasOwn(calls[0], 'signal'), false);
      assert.equal(calls[1].signal, controller.signal);
      assert.equal(calls[1].credentials, 'include');
      for (const call of calls) {
        const headers = new Headers(call.headers);
        const service = example.includes('entityKey: string');
        assert.equal(call.url, service ? '/api/make/app/entities/sample/records' : '/api/make/data/v1/record');
        assert.equal(call.method, service ? 'GET' : 'POST');
        assert.equal(headers.get('X-Make-Target'), service ? null : 'MakeService.ListResources');
        assert.equal(headers.get('X-Log-Id'), 'trace');
        assert.equal(headers.get('traceparent'), 'parent');
        assert.equal(headers.get('X-Make-Source'), 'app');
        assert.equal(headers.get('X-Make-App-Key'), service || example === requestBody ? null : 'example-app');
      }
      controller.abort();
      await assert.rejects(pending, { name: 'AbortError' });
      assert.equal(calls.length, 2);
    });
  }
  for (const reason of ['state_expired', 'challenge_expired']) for (const failure of [503, 'offline']) {
    await t.test(`${reason} → manual login → ${failure} → one retry resumes login`, async () => {
      const page = 'https://app.example.invalid/records?tab=open';
      const target = page + '#detail';
      const calls = [], views = [];
      const settings = {
        unifiedLogin: true, apiAuthRedirect: true,
        locationLike: { href: page + '&make_auth_error=session_expired&make_auth_reason=' + reason + '#detail' },
        async fetchImpl(url) {
          const request = new URL(url, target);
          calls.push([request.pathname, request.searchParams.get('return_url')]);
          if (calls.length > 1) return Response.json(identity);
          if (failure === 'offline') throw new TypeError('offline');
          return Response.json({}, { status: failure });
        },
      };
      const render = view => options => views.push({ view, options });
      await renderStartup(sdk.createMakeAppAuth(settings), render('app'), render('relogin'), assert.fail, assert.fail, render('error'),
        context => context.userId === identity.userId && context.tenantId === identity.tenantId);
      const prompt = views[0].options;
      assert.equal(prompt.message, '登录已过期，请重新登录');
      assert.equal(calls.length, 0);
      await prompt.onRelogin();
      assert.deepEqual(views.map(event => event.view), ['relogin', 'error']);
      const check = ['/api/make/auth/current-context', target];
      assert.deepEqual(calls, [check]);
      await prompt.onRelogin();
      assert.equal(calls.length, 1);
      await views[1].options.onRetry();
      assert.deepEqual(calls, [check, check]);
      assert.deepEqual(views.map(event => event.view), ['relogin', 'error', 'app']);
      // SDK 0.1.5 的已知限制。返回目标干净时，当前地址仍可能带有过期标记。
      const reload = await sdk.createMakeAppAuth(settings).init({ redirect: true });
      assert.equal(reload.status, 'unauthenticated');
      assert.equal(reload.reason, reason);
      assert.equal(calls.length, 2);
      const clean = sdk.createMakeAppAuth({ ...settings, locationLike: { href: target } });
      assert.equal((await clean.init({ redirect: true })).status, 'authenticated');
      assert.deepEqual(calls, [check, check, check]);
    });
  }
  const route = await readFile(new URL('../skills/make-app-permission/references/scoped-route-feedback.md', import.meta.url), 'utf8');
  const bind = route.match(/function bindReadDenial\([\s\S]*?\n\}/u)?.[0];
  assert.ok(bind);
  const guard = requests.match(/function checkReadDelivery\([\s\S]*?\n\}/u)?.[0];
  assert.ok(guard, 'the adapter must distinguish original transport loss from a lost SDK response');
  for (const [check, late, status = 403, secondOffline = false] of [
    [200, true], [503, true], ['offline', true], [503, false], ['offline', false],
    ['offline', false, 401], [200, false, 401], ['stale', false, 401],
    ['offline', false, 401, true], ['offline', false, 403, true],
    ['switched', false], ['stale', false], ['ordinary', false],
  ]) {
    await t.test(`SDK 0.1.5 overlapping reads: ${check}, original ${check === 'ordinary' ? 'offline' : status}, late=${late}, secondOffline=${secondOffline}`, async () => {
      const first = Promise.withResolvers(), checking = Promise.withResolvers(), context = Promise.withResolvers();
      const events = [];
      const owner = {
        suspendRead: key => events.push('suspend ' + key),
        blockFields(key, fields) {
          events.push('restrict ' + key + '.' + fields.join(','));
          owner.clearData();
        },
        blockRead: key => events.push('block ' + key),
        clearData: () => { owner.detail = undefined; },
        notify: () => events.push('notify'),
      };
      let active = owner;
      const expire = () => { events.push('expired'); owner.clearData(); active = undefined; };
      const protect = new Function('currentAccess', 'MakeAppUnauthorizedError', 'MakeAppForbiddenError', 'onSessionExpired',
        guard + '\nreturn checkReadDelivery')(() => active, sdk.MakeAppUnauthorizedError, sdk.MakeAppForbiddenError, expire);
      const onDenied = new Function('currentAccess', bind + '\nreturn bindReadDenial')(() => active)(
        'A', (_key, payload) => {
          if (payload.permissionKey === 'data.record.read') return { kind: 'object' };
          if (payload.permissionKey === 'meta.field.read') return { kind: 'field', keys: payload.fieldKeys };
        });
      const statuses = new Map();
      let reads = 0, checks = 0, attempts = 0;
      const auth = sdk.createMakeAppAuth({
        unifiedLogin: true, apiAuthRedirect: true, locationLike: { href: 'https://app.example.invalid/' },
        async fetchImpl(url, options) {
          if (url.includes('/auth/current-context')) {
            checks++;
            checking.resolve();
            return context.promise;
          }
          if (++reads === 2 && secondOffline) throw new TypeError('second offline');
          const response = reads === 1 ? await first.promise : Response.json({ code: 200, data: ['new'] });
          statuses.set(new Headers(options.headers).get('X-Log-Id'), response.status);
          return response;
        },
      });
      const controller = new AbortController();
      const trace = async run => {
        const id = String(++attempts).padStart(32, '0');
        try {
          return await run({ 'X-Log-Id': id, traceparent: `00-${id}-0000000000000001-01` });
        } catch (error) {
          const originalStatus = statuses.get(id);
          protect(owner, 'A', originalStatus, error);
          throw Object.assign(new Error('read failed', { cause: error }), { status: originalStatus });
        } finally {
          statuses.delete(id);
        }
      };
      const list = createList(auth, trace, makeRequestInit, sdk.MakeAppUnauthorizedError,
        sdk.MakeAppForbiddenError, assert.fail, expire);
      const old = list({ entityKey: 'A' }, onDenied, controller.signal).catch(error => error.cause);
      const deny = async () => {
        const scope = !late && (check === 503 || check === 'offline')
          ? { permissionKey: 'meta.field.read', fieldKeys: ['title'] } : { permissionKey: 'data.record.read' };
        first.resolve(Response.json(status === 401 ? {} : { reason: 'permission_denied', ...scope }, { status }));
        await Promise.race([checking.promise, old]);
      };
      // 既测晚到的 403，也测先收到 403、复查还未结束时取消并重开。
      if (!late && check !== 'ordinary') await deny();
      controller.abort();
      owner.detail = 'existing';
      const next = list({ entityKey: 'A' }, onDenied);
      if (secondOffline) await assert.rejects(next, error => error.cause?.message === 'second offline' && error.status === undefined);
      else owner.detail = (await next).data[0];
      if (late) await deny();
      assert.deepEqual(events, []);
      assert.equal(owner.detail, secondOffline ? 'existing' : 'new');
      if (check === 'stale') active = {};
      if (check === 'ordinary') first.reject(new TypeError('offline'));
      else if (check === 'offline' || check === 'stale') context.reject(new TypeError('offline'));
      else context.resolve(Response.json(check === 'switched' ? { ...identity, userId: 'other' } : identity,
        { status: check === 503 ? 503 : 200 }));
      const error = await old;
      assert.deepEqual([reads, checks], [2, check === 'ordinary' ? 0 : 1]);
      if (check === 'ordinary' || check === 'stale') {
        assert.equal(error.message, 'offline');
        assert.deepEqual(events, []);
        assert.equal(owner.detail, 'new');
      } else if (status === 401) {
        assert.deepEqual(events, ['expired']);
        assert.equal(active, undefined);
        assert.equal(owner.detail, undefined);
      } else if (check === 'offline') {
        assert.equal(error.message, 'offline');
        assert.deepEqual(events, ['suspend A', 'notify']);
        assert.equal(owner.detail, undefined);
      } else {
        assert.equal(error.status, 403);
        assert.deepEqual(events, [!late && check === 503 ? 'restrict A.title' : 'block A', 'notify']);
        assert.equal(owner.detail, undefined);
        // 0.1.5 loses the new identity. A scoped refusal alone cannot validate other cached pages.
        if (check === 'switched') assert.equal(error.context, undefined);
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
