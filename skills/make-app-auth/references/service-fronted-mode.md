# Service-Fronted Mode

Use this reference when the generated App keeps a Service layer between UI and make-gateway.

## Boundary

Preserve this contract:

```text
UI -> auth.api methods on /app/** -> App Service -> make-gateway -> Make Platform
```

Use the [shared adapter](request-adapter.md#request-shape) for Service routes.
`requestWithTrace` and `makeRequestInit` preserve the trace and application source.

```js
await requestWithTrace((traceHeaders) =>
  auth.api.get('/app/schema', makeRequestInit(traceHeaders)));
await requestWithTrace((traceHeaders) =>
  auth.api.get('/app/entities/customer/records', makeRequestInit(traceHeaders)));
```

UI must not bypass Service by calling `/data/**`, `/meta/**`, meta/data service domains, or k8s-internal service names directly.

## Local Preview

Local preview keeps the same UI and Service source as published mode. UI still uses `createMakeAppAuth({ gatewayBaseUrl: "/api/make", unifiedLogin: true, apiAuthRedirect: true })` and the shared adapter still uses `auth.api` methods with relative `/app/**` paths.

When `MAKE_APP_LOCAL_PREVIEW=true`, the local Service should run `makecli configure resolve --target local-preview --output=json` on the server side, read `make_api_origin`, and use the makecli token only for Service-to-Make requests. The browser must not receive the token, must not configure SDK token mode, and must not read `~/.make/credentials`.

Enable local preview only from the local dev command, for example:

```bash
MAKE_APP_LOCAL_PREVIEW=true corepack pnpm run dev
```

A generated project may wrap that command as `corepack pnpm run dev:preview`, but it must not persist `MAKE_APP_LOCAL_PREVIEW=true` in `.env`, `.env.local`, `.env.example`, generated README setup steps, or any deployment environment. New Make Apps and explicit runtime migrations use the `make-app-runtime` baseline (Node.js `22.20.0`, Corepack `0.34.0`, and `pnpm@10.20.0`); existing Apps retain their declared runtime during auth work. Env files are easy to copy between local and publish paths, so treating the flag as a one-shot process variable keeps preview behavior out of committed and deployed runtime.

Local preview must use the same backend environment that makecli is using. Resolve it with:

```bash
makecli configure resolve --target local-preview --output=json
```

`makecli --context <dev|test|production> configure resolve --target local-preview --output=json` may override the configured backend context for a single command (the old global `--env` flag no longer exists); a local preview script may expose an equivalent explicit context option, but it must not silently hard-code dev. Treat the returned `make_api_origin` as a bare public gateway origin and add `/api/make` inside the adapter. If the installed makecli does not yet support `configure resolve`, legacy fallback may read `configure get environment` plus profile `meta-server-url`, but fallback code must keep the same precedence and normalize path-scoped values such as `https://dev-make.qtech.cn/api/make` back to origin. Public gateway traffic passes through nginx, so Service-to-Make calls in local preview use the browser-facing `/api/make` scope.

Runtime mode matrix:

| Mode | Trigger | Gateway origin | Gateway scope | Credential |
| --- | --- | --- | --- | --- |
| Local preview | temporary process env `MAKE_APP_LOCAL_PREVIEW=true` | `makecli configure resolve --target local-preview --output=json` field `make_api_origin` | `/api/make` | Service-side makecli token and configured tenant/operator headers |
| Published | flag absent or false in deployed runtime | deployment-injected k8s internal origin, for example `http://make-gateway.make-dev` | `/make` for Auth/OAuth and Meta/Data, `/api/make/iam/**` for IAM | Browser App session Cookie plus forwarded host/proto |

Select the gateway origin and credentials by runtime mode. Each adapter applies its upstream scope. Do not hard-code prefixes in individual routes or use local-preview public gateway settings in published runtime.

In local preview, Service should handle:

- `GET /api/make/auth/current-context`: return a preview context with real values available from makecli config/token claims, such as `userId`, `tenantId`, `name`, and `avatar`, plus `authMode: "token"` and `localPreview: true`.
- `GET /api/make/auth/runtime-view`: return a preview runtime view with `authMode: "token"` and `localPreview: true`.
- `/api/make/app/**`: call `make_api_origin + /api/make` with server-side `Authorization: Bearer <makecli token>`, makecli tenant/operator headers when configured, and the `/api/make` path scope.

This is a development-only convenience. Published runtime must keep the deployed chain below and must fail closed if local preview mode is enabled in production.

The preview auth routes must be strictly gated. Do not register or mount preview `current-context` / `runtime-view` handlers unless `MAKE_APP_LOCAL_PREVIEW=true`, or guard them inline before returning any preview response. When the flag is absent or false, `/api/make/auth/current-context` and `/api/make/auth/runtime-view` must fall through to the make-gateway auth proxy.

Match preview auth routes by path only, never by a raw URL string that may include a query string. The SDK can call `/api/make/auth/current-context?return_url=...`; that must still return the local preview context when `MAKE_APP_LOCAL_PREVIEW=true`. In Fetch-style handlers, compare `new URL(request.url).pathname`. In Express handlers mounted at `/api/make/auth`, compare `req.path` to `/current-context` or `/runtime-view`. Do not use exact equality against `req.url` or `req.originalUrl` for these preview routes.

Safe shape:

```ts
if (isLocalPreviewEnabled() && url.pathname === '/api/make/auth/current-context') {
  return localPreviewCurrentContext();
}
// Express equivalent when mounted with app.use('/api/make/auth', ...)
if (isLocalPreviewEnabled() && req.path === '/current-context') {
  return localPreviewCurrentContext();
}
if (url.pathname.startsWith('/api/make/auth/')) {
  return proxyMakeAuth(request, stripBrowserMakePrefix(url));
}
```

Unsafe shape:

```ts
// Wrong: this shadows the published auth proxy.
app.get('/api/make/auth/current-context', localPreviewCurrentContext);
app.use('/api/make/auth', proxyMakeAuth);

// Wrong: SDK requests can append ?return_url=..., so this misses local preview.
if (isLocalPreviewEnabled() && req.originalUrl === '/api/make/auth/current-context') {
  return localPreviewCurrentContext();
}
```

## Deployed Chain

Browser calls stay same-origin under `gatewayBaseUrl=/api/make`.

Meta/Data and [principal permission](../../make-app-permission/references/service-principal-permission.md#iam-request):

```text
browser -> /api/make/app/** -> App Service -> http://make-gateway/make/meta|data/**
browser -> /api/make/app/principal/permission -> App Service -> POST http://make-gateway/api/make/iam/v1/principal/permission
```

Auth APIs:

```text
browser -> /api/make/auth/** -> App Service -> http://make-gateway/make/auth/**
browser -> /api/make/oauth/** -> App Service -> http://make-gateway/make/oauth/**
```

Use the existing Make client with the [shared App context contract](auth-app-context.md) for upstream calls in this mode.

Use the k8s internal gateway origin from `MAKE_API_BASE_URL` / `MAKE_SERVER_URL` for all of these requests. UI code must not call internal routes directly.

Do not publish a Service-fronted unified-login App without namespace-level auth and OAuth proxies. A missing `/api/make/auth/current-context` route means the browser cannot start or verify unified login, even if business routes such as `/api/make/app/schema` work. An endpoint-only allowlist is also incomplete because future auth routes and recovery callbacks must use the same proxy path.

Do not drop the `/make` segment from browser-facing Service-fronted auth routes. Keep the Auth and OAuth namespace mappings above.

Do not fix auth proxy gaps by adding a broad `/api/make/** -> /make/**` passthrough. Auth and OAuth are the default transparent namespaces; Service-owned business APIs stay under explicit `/api/make/app/**` adapters, and unmatched `/api/make/**` paths should fail closed.

Published `/api/make/auth/current-context` must be the make-gateway response. It may return an authenticated context or `401 + authorizationUrl`, but it must not return a local preview context such as `localPreview: true`, `grantVersion: "local-preview"`, `authMode: "token"`, or `userId: "local-preview-user"`.

The Service auth proxy must forward browser auth context:

- request `Cookie`
- request host/proxy headers needed by make-gateway to resolve the published App domain, especially `X-Forwarded-Host` and `X-Forwarded-Proto`
- gateway `Set-Cookie`, `Location`, and status code back to the browser

Do not convert the gateway response into a JSON envelope for auth routes.

## Current-context consumption

Published `GET /make/auth/current-context` succeeds with HTTP 200 and a **bare** JSON identity. Minimal example:

```json
{"userId":"user-1","tenantId":"tenant-1","appId":"AppKey"}
```

`appId` is the historical response field name; its value is the App's `appKey`. Do not rename it or compare it with a separate database App ID.

Apply this contract only when a Service already consumes current-context, such as an existing tenant-resolution or download prerequisite. Do not add another authentication request when trusted config/context already supplies the required identity. Keep SDK login, auth namespace proxies and gateway admission unchanged.

The Service consumer must not apply the Meta/Data `{code,data}` parser or unconditionally read `.data`; SDK normalization does not cover this separate consumer.

| Current-context result | Service behavior |
| --- | --- |
| Valid bare identity | Require non-empty string `userId`/`tenantId`; absent/null/blank `appId` is an unbound App context, not an authentication failure. A non-empty string must match configured `MAKE_APP_KEY`; reject other types. Use configured appKey for the intended IAM scope and preserve session/host context |
| Completed auth failure, such as 401/403/503 | Stop and preserve its status, Content-Type and body, including the login challenge |
| Malformed successful body or conflicting App | Stop with a safe Service contract error (502), not the successful identity response |

Older responses may include `roles`, string `permissions` and a `fallback:...` `grantVersion` from the pre-IAM Mock implementation. These are legacy compatibility fields, not evidence of real IAM roles, permissions or grant freshness. They may be absent or empty and must not be required for authentication or used instead of IAM. This guidance does not remove fields or change Mock admission in the gateway.

After a valid prerequisite, the principal route must call IAM and return **that IAM response**, never the earlier identity HTTP 200. Permission/Schema startup acceptance belongs to `make-app-permission/references/testing-and-audit.md`.

Run the executable HTTP contract against a thin host adapter:

```bash
node skills/make-app-auth/scripts/current-context-conformance-suite.mjs <host-adapter-module>
```

The adapter exports `createPermissionContractHandler({appKey,gatewayOrigin,fetchImpl})` and delegates to the production Node `RequestListener`, injecting only gateway I/O. The runner validates the existing identity → IAM route, session/host forwarding, App scope, failures and malformed success. It accepts missing/empty legacy fields and rejects Mock-based authorization shortcuts. Keep the runner project-local or versioned for CI, not dependent on a sibling checkout. Do not add envelope compatibility by default; `--legacy-envelope` is only for a host that explicitly retains it. Namespace proxies remain transparent.

The standalone runner expects exactly `{scope}` by default. For a fixed filter, first pass the [permission filter audit](../../make-app-permission/references/principal-filter-verification.md), including any required fixed-page binding. Bundle both Skills' `scripts/` directories under their original paths. Use the same `--filter-adapter` module and independently pin `target` in the `currentTarget()` format, including both revisions and the ordered consumer keys. Never derive it from the handler, browser, live adapter result or captures.

In the host test module only, use `export const iamFilterEvidence = { target, adapter, mode: 'expanded' };` for wildcard expansion. This requires matching `routeTarget` and `permissionKeys`. For a literal filter use `mode: 'literal'` or omit `mode`. Any supplied route and inventory must still match. They never select the mode.

The runner rechecks the paired evidence with injected I/O and compares the entire IAM body on each valid identity. Missing or stale proof, a changed route, scope or expression, or extra request fields must fail. Keep the separate permission audit and all normal denial checks. This test adds no production requests.

## Attachment Download Proxy

In Service-fronted apps, file previews and downloads must stay on Service-owned browser paths:

```text
browser img/link -> /api/make/app/files/download/** -> App Service -> make-gateway /make/data/v1/download/**
```

Do not use raw Make download paths such as `/data/v1/download/**`, `/make/data/v1/download/**`, or `/api/make/data/v1/download/**` as UI `src`, `href`, or file metadata URLs when a Service proxy exists.

When the Make download endpoint requires `Authorization`, the browser still must not receive the token. The Service download route must:

- derive forwarded host/proto with the same helper used by auth/business gateway calls
- require the browser App session Cookie
- verify the session first through make-gateway, for example `${makeAuthBaseUrl}/auth/current-context`
- use the deployment-injected download token only after the session check passes
- remove or overwrite any inbound browser `Authorization` before attaching the Service token
- return the upstream binary bytes or stream with safe `Content-Type` and `Content-Disposition`
- keep tokens, cookies, Authorization, and signed query strings out of logs and `/api/config`

## Host Context Helper

Generated Service-fronted Apps must centralize host/proto forwarding in one helper and use it for both auth routes and business routes. Do not trust or pass through client-supplied `X-Forwarded-Host`; derive it from inbound `Host`.

```ts
function applyForwardedHostContext(headers: Headers, source: Headers): void {
  const host = source.get('host');
  if (host) {
    headers.set('x-forwarded-host', firstHeaderValue(host));
  }
  if (!headers.get('x-forwarded-proto')) {
    headers.set('x-forwarded-proto', isLocalHost(headers.get('x-forwarded-host')) ? 'http' : 'https');
  }
}

function firstHeaderValue(value: string): string {
  const commaIndex = value.indexOf(',');
  return commaIndex >= 0 ? value.substring(0, commaIndex).trim() : value.trim();
}

function isLocalHost(host: string | null): boolean {
  const hostname = stripPort(host);
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function stripPort(host: string | null): string | null {
  if (!host) {
    return host;
  }
  const portIndex = host.indexOf(':');
  return portIndex >= 0 ? host.substring(0, portIndex) : host;
}
```

Apply the helper before every upstream make-gateway request:

```ts
const authHeaders = pickProxyHeaders(inboundHeaders, ['cookie']);
applyForwardedHostContext(authHeaders, inboundHeaders);

const businessHeaders = new Headers(init.headers);
applyForwardedHostContext(businessHeaders, inboundHeaders);
```

Internal make-gateway URLs must not use the external `/api` prefix:

<!-- make-upstream-example: published -->
```ts
const makeAuthBaseUrl = 'http://make-gateway/make';
const makeBusinessBaseUrl = 'http://make-gateway/make';
businessHeaders.set('Content-Type', 'application/json');
businessHeaders.set('X-Make-Target', 'MakeService.ListResources');
const recordPayload = { appKey: config.appKey, entityKey, fields, pagination };

// makeFetch is the host's existing shared Make client.
await makeFetch(`${makeAuthBaseUrl}/auth/current-context`, { headers: authHeaders, redirect: 'manual' });
await makeFetch(`${makeBusinessBaseUrl}/data/v1/record`, {
  method: 'POST',
  headers: businessHeaders,
  body: JSON.stringify(recordPayload)
});
```

Local-preview URLs are different because they leave the user's machine through the public gateway resolved by makecli:

<!-- make-upstream-example: local-preview -->
```ts
const publicGatewayOrigin = readMakecliResolveJson().make_api_origin;
const localPreviewBaseUrl = `${publicGatewayOrigin}/api/make`;
const schemaHeaders = new Headers(makecliTokenHeaders);
schemaHeaders.set('Content-Type', 'application/json');
schemaHeaders.set('X-Make-Target', 'MakeService.GetResource');
const dataHeaders = new Headers(makecliTokenHeaders);
dataHeaders.set('Content-Type', 'application/json');
dataHeaders.set('X-Make-Target', 'MakeService.ListResources');

// Reuse the same configured makeFetch from the shared Make client above.
await makeFetch(`${localPreviewBaseUrl}/meta/v1/schema`, {
  method: 'POST',
  headers: schemaHeaders,
  body: JSON.stringify({ appKey: config.appKey })
});
await makeFetch(`${localPreviewBaseUrl}/data/v1/record`, {
  method: 'POST',
  headers: dataHeaders,
  body: JSON.stringify(recordPayload)
});
```

## Session Complete

When proxying `/api/make/auth/session/complete`, Service must return the gateway response to the browser:

- preserve `302`
- preserve `Set-Cookie`
- preserve `Location`

In Node Service code, use `redirect: "manual"` or the equivalent. Do not let server-side fetch follow the redirect internally.

## Validation

These checks belong to the agent, generated tests, CI, or publish pipeline. Do not require the end user to open DevTools or inspect k8s logs after publish to discover the issue.

- Run `scripts/audit-auth-contract.mjs <project-root> --mode service-fronted --published` when a generated project tree is available.
- Browser business requests go to Service-owned `/api/make/app/**` paths.
- Browser auth and OAuth requests go to namespace proxies under `/api/make/auth/**` and `/api/make/oauth/**`.
- `/api/make/auth/current-context` is reachable from the published domain and returns a challenge or authenticated context, not a Service 404.
- In published mode, `/api/make/auth/current-context` and `/api/make/auth/runtime-view` are not served by local preview handlers and do not return `localPreview`, `local-preview-user`, `grantVersion: "local-preview"`, or `authMode: "token"`.
- `/api/make/auth/session/complete` and at least one future/unknown auth-namespaced path use the same proxy mapping instead of a hand-written endpoint list.
- UI uses `createMakeAppAuth({ gatewayBaseUrl: "/api/make", unifiedLogin: true, apiAuthRedirect: true })`, then uses `auth.api` methods for Service-owned routes under `/app/**`.
- Service calls internal business routes such as `http://make-gateway/make/meta/**` and `http://make-gateway/make/data/**`.
- Service calls internal auth routes such as `http://make-gateway/make/auth/**`.
- Run the [shared App context verification](auth-app-context.md#verification).
- Service does not call k8s-internal `/api/make/auth/**`, `/api/make/oauth/**`, `/api/make/meta/**`, or `/api/make/data/**`.
- Local preview calls makecli resolve `make_api_origin` with `/api/make/**`, not k8s-internal `/make/**`.
- Test both modes against the matrix above. With `MAKE_APP_LOCAL_PREVIEW=false` or absent, reject a public origin and verify the published paths, including the IAM POST when used.
- Service does not expose a production catch-all for all `/api/make/**`; unknown paths outside documented auth/oauth/app routes fail closed.
- Service forwards browser cookies on every auth and business request that depends on App session.
- Service derives `X-Forwarded-Host` from inbound `Host`, does not pass through client-supplied `X-Forwarded-Host`, and adds `X-Forwarded-Proto`; auth and business requests share this helper.
- `session/complete` reaches the browser as `302 + Set-Cookie + Location`.
- At least one authenticated schema/meta request and one record-list request pass through the same Service/auth adapter path before reporting publish success.

## Administrator contact help

Reuse the existing `/api/make/auth/**` namespace proxy for `/api/make/auth/app-administrators`, preserving Cookie and trusted forwarded host/proto. Contact help must remain available when the current App business request or current-context is denied. It does not authorize business access and does not require a broad `/api/make/**` proxy; follow `access-help.md`.
