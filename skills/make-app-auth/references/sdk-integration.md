# SDK Integration

Use `@qfeius/make-app-auth` for Make App authentication and Make backend requests.

## Responsibility Boundary

The SDK owns auth bootstrap, unified-login browser state, cookies, redirects, logout, and scoped request helpers under `/api/make/**`.

App code owns page state, user-facing messages, and business feature logic.

The SDK and this skill diagnose auth only. They should answer whether a request is authenticated, unauthenticated, forbidden, expired, missing a cookie, blocked by callback routing, or failing because the Service auth proxy contract is absent.

The SDK should not diagnose runtime schema shape, object-field normalization, canvas-table rendering, white screens, published asset routing, or business data correctness. When authenticated `/api/make/**` requests succeed but UI rendering fails, hand off to `makeui` and the host app smoke tests.

SDK improvement backlog, not current generated-App contract:

- `unauthenticated`
- `forbidden`
- `session_expired`
- `state_expired`
- `challenge_expired`
- `cookie_missing`
- `cookie_not_sent`
- `callback_exchange_failed`
- `auth_proxy_missing`
- `logout_failed`

These labels describe the desired future diagnostic vocabulary only. Do not generate App code that branches on these labels unless the installed SDK type definitions expose them. Current generated App code should branch on the published SDK contract, such as `MakeAppUnauthorizedError`, `MakeAppForbiddenError`, `status`, and `reason`.

Do not add schema, table, route-rendering, or publish-platform labels to SDK diagnostics.

## Dependency

Use the public npm package by default when the SDK behavior is stable:

```json
{
  "dependencies": {
    "@qfeius/make-app-auth": "^0.1.5"
  }
}
```

Install command:

```bash
corepack pnpm add @qfeius/make-app-auth@^0.1.5 --registry=https://registry.npmjs.org/
```

New Make Apps and explicit runtime migrations run this command with the `make-app-runtime` baseline (Node.js `22.20.0`, Corepack `0.34.0`, and `pnpm@10.20.0`). Existing Apps retain their declared runtime during SDK work. Published unified-login Apps require `@qfeius/make-app-auth >= 0.1.5`. Do not generate or publish Apps with older npm dependencies. This generation/publish baseline does not remove the old-SDK runtime compatibility tests or make the optional administrator backend a login prerequisite.

## Startup Shape

Generated Apps use unified login. Direct App entry should call `auth.init({ redirect: true })` and go to the Org login page instead of showing an App-owned login page.

For this SDK startup result, `status: 'forbidden'` is the App-entry denial signal. Do not additionally require `boot.payload.reason === 'permission_denied'` or reuse the business request's permission-payload predicate. Older gateways return refusal text; newer gateways may return `{code:403,msg,data:{appAdministrators}}` without a reason. Preserve either payload and mount App-scope feedback without requesting IAM/Schema/business data. SDK failure, unauthenticated and redirecting states are not permission denial, even if an incidental body contains a permission reason. This rule is specific to the documented SDK startup result, not arbitrary HTTP 403 or an object request.

```js
import {
  createMakeAppAuth
} from '@qfeius/make-app-auth';

const auth = createMakeAppAuth({
  gatewayBaseUrl: '/api/make',
  unifiedLogin: true,
  apiAuthRedirect: true
});

let revision = 0;
function invalidateStartup() {
  revision++;
}

async function startApp(relogin = false) {
  const attempt = ++revision;
  const whenCurrent = action => () => {
    if (attempt === revision) return action();
  };
  let boot;
  try {
    boot = relogin
      ? await auth.login({ redirect: true })
      : await auth.init({ redirect: true });
  } catch {
    boot = { status: 'failed' };
  }
  if (attempt !== revision) return;

  if (boot.status === 'authenticated' && validContext(boot.context)) {
    return renderApp({ auth, context: boot.context, onLogout: whenCurrent(() => auth.logout()) });
  }
  const onRetry = whenCurrent(() => startApp(relogin));
  if (boot.status === 'forbidden') return renderForbidden(boot.payload, { onRetry });
  if (boot.status === 'redirecting') return renderLoading();
  if (boot.status === 'unauthenticated') {
    const expired = boot.reason === 'state_expired' || boot.reason === 'challenge_expired';
    return renderLoginExpired({
      message: expired ? '登录已过期，请重新登录' : '登录未完成，请重新登录',
      onRelogin: whenCurrent(() => startApp(true))
    });
  }
  return renderAuthFailure({ onRetry });
}

await startApp();
```

`validContext` is the host's existing identity check. Validate the authenticated subject and tenant for the current session, and reject a conflicting App binding. Follow the [current-context contract](service-fronted-mode.md#current-context-consumption) without adding a request. Mounting the authenticated root starts the permission gate. It grants no business access by itself.

An `authorizationUrl` alone does not prove `redirecting`. After settlement, an unauthenticated session needs a user action even without an expiry reason. Only the current prompt may start another attempt. Keep protected views unmounted on failure.

Bind both “刷新权限” on startup denial and “重试” on startup failure to the current attempt’s `onRetry`. No verified identity exists yet. Repeat `auth.init` for initial entry or `auth.login` for manual relogin. Calling `init` after manual relogin can consume the same expiry callback again. Leave callback parameters and redirects to the SDK. Once authenticated, use the existing [permission recovery](../../make-app-permission/references/ui-permission-runtime.md#refresh-generation) without restarting login.

Keep the attempt counter in the existing App session owner, outside page renders. Call `invalidateStartup()` synchronously on teardown, session expiry or identity/tenant/App change, alongside the host's existing access invalidation. Start a fresh gate for the new context. This guards host callbacks only. The SDK still owns redirects.

## Business Requests

`renderForbidden(payload, { onRetry })` is the host App-scope wrapper. In React it mounts the shared adapter from `makeui/references/permission-feedback.md` with App scope and forwards `onRetry`. Preserve the payload and follow `access-help.md`. Object and operation denials use local feedback.

Use `auth.api` for ordinary Make backend calls. The fixed Make App Agent Public API v1 raw-byte bridge is the only exception described in `request-adapter.md`; it preserves the same unified-login session while returning HTTP status, headers and bytes to the public AI Client. In direct gateway mode, the auth SDK handles `/api/make`, cookies, JSON request bodies, and unified auth errors for ordinary calls.

`gatewayBaseUrl` is the SDK option for the Make backend API base. In Make tooling the effective local-preview backend origin is resolved by `makecli configure resolve --target local-preview --output=json`; consume the returned `make_api_origin` and add `/api/make` in Service-only local preview. Legacy `configure get environment` / `configure get meta-server-url` probing is only a fallback for older makecli installations. Reuse that host Make backend config when generating App configuration; do not invent a separate backend URL setting.

For a deployed same-origin direct-gateway unified-login App, prefer the SDK default `/api/make`. For a Service-fronted published App, also configure `gatewayBaseUrl: "/api/make"` and keep business calls as `auth.api("/app/**")`, which normally reaches `/api/make/app/**`. Browser code must not read `~/.make/config` directly.

`gatewayBaseUrl` is not the unified login, Org, or account-center URL.

Business code should pass relative paths to `auth.api`, for example `/data/v1/record`. Do not generate absolute business URLs. If an absolute URL is unavoidable, it must be under the same origin and path scope as `gatewayBaseUrl`; otherwise the SDK rejects it.

Available helpers:

```js
auth.api.get(path, init);
auth.api.post(path, body, init);
auth.api.put(path, body, init);
auth.api.patch(path, body, init);
auth.api.delete(path, init);
auth.api.request(path, init);
```

For shared adapter, 401/403, request headers, and no-scattered-`auth.api` rules, read `request-adapter.md`.

For Service-fronted Apps where UI calls App Service and Service calls make-gateway, read `service-fronted-mode.md`; keep browser auth/oauth paths under `/api/make/**` and keep Service upstream paths under internal `/make/**`.

For published/vibe Apps, auth integration is not complete until the agent or platform has verified the domain entry path, current-context challenge/context path, callback/session completion, and at least one authenticated business request through the generated adapter. Run `scripts/audit-auth-contract.mjs <project-root> --published` when a generated project tree is available. Do not make the user discover these failures by opening DevTools after publish.

## Tests To Add When Touching Auth

- Test startup `forbidden` after initial entry and after manual relogin. Double-click “刷新权限” and expect one identity check. A repeated refusal keeps the entry blocked and offers a fresh retry. Grant access and retry from that prompt. Verify one identity check, then one run of the App’s [normal access checks](../../make-app-service/references/request-reuse.md#验收矩阵) after identity validation.
- Startup `forbidden` with old text, new JSON without reason, embedded/empty/missing contacts and a future explicit reason; the original payload survives, optional help failure stays local, and no IAM/Schema/business request occurs. Keep the existing relogin behavior for SDK session-expiry states.
- Old SDK with a new backend: embedded contacts still display; a missing query method makes no request and retains generic help even when the endpoint exists. Test both runtime decoding and TypeScript compatibility without requiring a new SDK.
- Unknown business 403, including one with contacts but no documented permission reason, still follows the request-error path rather than App-entry feedback. Add the startup and business-negative cases to the host's default test/CI gate; the repository executes both guide examples in `scripts/test-startup-denial-contract.mjs`.
- Unified-login API 401 with `apiAuthRedirect: true` follows the SDK's existing session recovery and loop protection. A confirmed business permission denial must not trigger another login or redirect; optional contact lookup failures stay local.
- Exercise the production gate with a missing challenge, expired challenge, suppressed redirect, failed response, thrown network error and incomplete identity. Assert the visible state, no automatic login retry, and zero IAM, Schema and protected reads. A manual login can authenticate without navigation, fail or return forbidden.
- Double-click retry and relogin. Each prompt starts at most one check. After switching sessions or unmounting, deliver the old success, refusal and network failure last. None may update the new view or start IAM, Schema or business reads.
- Business-request 401 from schema/list/create/update/delete enters the shared expired-session handler.
- Make backend calls are routed through the shared adapter; no raw `window.fetch('/api/make/...')` outside the fixed Agent v1 byte bridge, and no scattered unhandled `auth.api` calls in UI components.
- In the host's default tests, open each expired callback (`state_expired`, `challenge_expired`) with the installed SDK. Click “重新登录”, fail it with HTTP 503 and, in a separate run, a network error. Click “重试” once with a valid identity response. Assert cumulative `current-context` requests of 0 → 1 → 2, the original return target without expiry parameters, and one authenticated mount with the existing permission checks. No second expiry prompt. As a control, retry a failed initial check through `init`.
- After in-place login success, reload the actual browser address. Expect normal entry with the original business query and fragment. SDK 0.1.5 can retain the expiry markers even with a clean `return_url`. If the prompt recurs, record a failed reload and report the SDK limitation. Do not rewrite the callback in the App or retry automatically.
- Authenticated unified-login state exposes a visible logout action wired to `auth.logout()`, preferably in the top-header current-user menu defined by `makeui`.
- After a failed logout, allow an explicit retry from the still-current session. Verify one redirect on success, no automatic retry and zero requests from expired callbacks. Never restore invalidated access to enable retry.
- Logout does not consume or rewrite `orgSsoLogoutUrl` in App code; the SDK calls make-gateway logout and follows gateway `redirectUri`, which should be an App return URL rather than an account-center or Org logout URL.
- Service-fronted unified-login Apps proxy `/api/make/auth/current-context`, `/api/make/auth/session/complete`, and logout through Service without swallowing redirect or cookie headers.

## Never Generate

- Reading, storing, or forwarding Org access tokens.
- Reading, writing, or deleting `zs_session` or `make_app_session`.
- Browser code that tries to read `~/.make/credentials`.
- Raw `Authorization` header logic outside the SDK.
- Token-mode SDK options such as `unifiedLogin: false`, `accessToken`, `token`, or `tokenProvider`.
- Token-mode environment switches such as `VITE_MAKE_AUTH_MODE=token`.
- Using makecli credentials in UI. If local preview needs makecli token, keep it in Service-only code guarded by `MAKE_APP_LOCAL_PREVIEW=true`.
- Hard-coded Org, unified-login, or account-center domains in App code.
- Passing arbitrary absolute URLs to `auth.api`.
- Constructing Org OAuth URLs, `redirect_uri`, `state`, or `code_challenge`.
- Constructing Org logout URLs or adding App-side fallback logic for `token不能为空`.
- Handling Org OAuth `code` in the App.
- Raw `window.fetch('/api/make/...')` for ordinary Make backend calls or outside the narrow shared Make App Agent Public API v1 `AgentAuthenticatedTransport` bridge.
- Monkey-patching `window.fetch`.
- Treating browser context data as server-trusted authorization.
