---
name: make-app-auth
description: Use when generating, modifying, reviewing, or debugging Make App unified login and authenticated /api/make requests with @qfeius/make-app-auth. Covers unified login, OAuth/ngrok mode, 401/403 handling, logout, current-user/account-drawer auth wiring, current-context identity, Feishu-container logout visibility, cookies, sessions, redirect callbacks, and Make App auth troubleshooting. Preserve authenticated context for the default /api/make/app/principal/permission flow. Does not cover UI layout, account menu placement, page structure, build output, Service API contracts, permission logic, DSL modeling, or canvas-table internals; use makeui for account surfaces and make-app-permission for single-app permission enforcement.
metadata:
  version: 0.1.37
---

# make-app-auth

认证启动的加载 fallback 遵循 [区域加载态](../makeui/references/app-shell-layout.md#区域加载态)，在启动区域内水平、垂直居中；Shell 已挂载时按所属内容区呈现，不把加载文本放在角落。该布局不改变 SDK 登录、重定向或认证错误行为。

Read `references/access-help.md` before changing any forbidden page or 403 handler. Preserve denial payloads and scope; independent current-App administrator help does not authorize business access. React feedback uses the verified package through `makeui/references/permission-feedback.md`; auth does not render or style the denial page.

Administrator lookup is an optional enhancement across staggered releases: a missing SDK method or undeployed endpoint keeps generic authorization guidance, not a login or App-readiness failure. Existing auth/IAM requirements still apply.

Keep startup and business denial classifiers separate. `auth.init()` returning `status: 'forbidden'` renders App-entry feedback without requiring `payload.reason`; the business request classifier in `request-adapter.md` must not be reused as an extra bootstrap gate. Only `redirecting` stays in loading after startup settles. Handle failed startup and manual relogin as shown in `references/sdk-integration.md#startup-shape`.

Use this skill for **Make App authentication and authenticated Make API access**.

## Scope

This skill covers:

- `@qfeius/make-app-auth` SDK integration
- unified login as the default generated/published Make App auth mode
- unified login, OAuth, SSO, ngrok, cookie, logout, and callback testing
- direct Make gateway `/api/make/**` authenticated requests
- Service-fronted published App auth under the deployed App Service prefix, normally `/api/make/auth/**`
- 401, 403, and logout behavior
- current-context identity normalization and host runtime signals needed by account surfaces
- cookie, session, redirect, and callback troubleshooting

This skill does not cover:

- UI layout, component design, or Make App page structure; use `makeui`.
- Service build output, packaging, image entrypoints, or publish runtime readiness; use `make-app-runtime`.
- runtime schema normalization, object-field mapping, table rendering, blank-page diagnosis, or business data correctness; use `makeui` and the host app tests.
- DSL modeling or Make resource definitions; use `makedsl`.
- makecli command execution; use `makecli`.
- make-gateway or Org server implementation changes.
- single-app permission enforcement; use `make-app-permission`.

## Default Behavior

Default generated and published Make Apps use **unified login** with `unifiedLogin: true`, `apiAuthRedirect: true`, and `auth.init({ redirect: true })`.

This skill only supports unified login for generated and reviewed Make Apps. Missing unified-login prerequisites are blockers, not reasons to switch modes. Do not generate browser token mode, mock mode, or any no-login bypass from this skill.

Local preview exception: a Service-fronted App may provide a Service-only local preview adapter guarded by `MAKE_APP_LOCAL_PREVIEW=true`. Enable that flag only as a temporary process environment variable from the local dev command, for example `MAKE_APP_LOCAL_PREVIEW=true corepack pnpm run dev` or a project-owned `dev:preview` script. New Make Apps and explicit runtime migrations use the `make-app-runtime` baseline (Node.js `22.20.0`, Corepack `0.34.0`, and `pnpm@10.20.0` through Corepack); existing Apps retain their declared runtime during auth work. Do not persist the flag in `.env`, `.env.local`, `.env.example`, generated README setup steps, or deployment environment. The adapter should resolve the effective public Make origin with `makecli configure resolve --target local-preview --output=json`, consume `make_api_origin`, add the browser-facing `/api/make` scope, and attach the token only on Service-to-Make requests. It must not expose the token to UI, must not change the published unified-login contract, and must fail closed in production.

## Hard Rules

- Always use `@qfeius/make-app-auth`; do not fork a separate auth implementation.
- Direct-gateway business requests to Make backend must go through `auth.api` under `/api/make/**`.
- Ordinary frontend Make backend requests go through `auth.api`, including schema/meta, record CRUD, ordinary file/lookup/user/department requests. The fixed Make App Agent Public API v1 `/agent` contract is a narrow exception: its `AgentAuthenticatedTransport` needs HTTP status, headers and raw `AsyncIterable<Uint8Array>` for the Agent JSON envelope, SSE and file bytes, which `auth.api` does not expose. Implement that bridge only under same-origin `/api/make/app/agent/v1/**` inside the shared authenticated adapter, preserve unified-login cookie handling, and follow `make-ai-assistant` for its exact scope and lifecycle. This does not authorize generic raw fetch for other `/api/make/**` calls.
- Generated Apps must centralize Make backend access in a shared API adapter or data-source layer that wraps `auth.api`.
- Every new Make App's shared authenticated business-request adapter must apply the `make-app-observability` Trace ID contract: send `traceparent` and matching `X-Log-Id` without exposing tokens or changing unified-login behavior. Authentication remains owned here; Trace generation, propagation, and error display belong to `make-app-observability`.
- Direct-gateway App business requests set `X-Make-Source: app` in that same adapter and include the actual app key as `X-Make-App-Key` when available from the established App runtime context. Service-fronted requests follow the Service adapter contract in `make-app-service`; do not expose Service-only configuration to the browser or invent a new browser app-key source.
- Service-fronted Apps must preserve the `UI -> Service -> make-gateway` contract; do not let UI bypass Service for meta/data calls.
- Service-fronted Apps must preserve this contract for the default permission call. The shared UI adapter calls `auth.api.get("/app/principal/permission", init)` with the [traced request options](references/request-adapter.md#request-shape), and the single-app permission behavior belongs to `make-app-permission`.
- Service-fronted published Apps use `gatewayBaseUrl: "/api/make"` in UI. `auth.api` is a client object. Use the matching method or `auth.api.request(path, init)` with the explicit HTTP method. A Service path under `/app/**` reaches `/api/make/app/**`. Auth bootstrap and OAuth callbacks must stay under `/api/make/auth/**` and `/api/make/oauth/**`; do not generate `/api/auth/**`, `/api/oauth/**`, or `gatewayBaseUrl: "/api"` for this mode.
- Do not scatter raw `window.fetch('/api/make/...')` in UI components or for ordinary Make business APIs. The Agent v1 `AgentAuthenticatedTransport` bridge above is the sole raw-response exception; reject arbitrary origins/scopes and never read browser tokens or cookies in App code.
- Do not hand-write `Authorization`.
- Browser resource requests such as `<img src>`, `<object data>`, and plain `<a href>` cannot attach custom `Authorization` headers. If a Make file download requires a bearer token, UI must use a same-origin Service download proxy URL, and the Service must validate the current App session before using any deployment-injected download token.
- `gatewayBaseUrl` is the SDK option for the Make backend API base. Reuse the host Make backend config first; for local preview, prefer `makecli configure resolve --target local-preview --output=json` and its `make_api_origin` field instead of creating a second environment concept for the same URL.
- `gatewayBaseUrl` is not the unified login or account-center URL. Prefer `/api/make` for both same-origin direct-gateway Apps and Service-fronted published Apps; the difference is whether UI business calls use direct Make backend paths such as `/data/**` or Service-owned paths such as `/app/**`.
- Do not configure or hard-code unified login, Org, or account-center URLs in generated App code; make-gateway returns those URLs.
- Do not read, write, persist, or delete `zs_session` or `make_app_session` in App code.
- Do not construct Org OAuth URLs, `redirect_uri`, `state`, `code_challenge`, token exchange, or Org logout URLs in generated App code.
- Browser code cannot read `~/.make/credentials`.
- Do not generate browser-side `unifiedLogin: false`, `accessToken`, `token`, `tokenProvider`, local credential loading, `VITE_MAKE_AUTH_MODE=token`, or equivalent token-mode switches.
- Service-only local preview may use makecli credentials only behind a temporary process-level `MAKE_APP_LOCAL_PREVIEW=true`. Do not persist this flag in env files or generated docs. Resolve `make_api_origin` with `makecli configure resolve --target local-preview --output=json` and append `/api/make` in the preview adapter. Published Service uses the k8s-internal gateway with `/make` for Auth/OAuth and Meta/Data. [IAM](../make-app-permission/references/service-principal-permission.md#iam-request) keeps `/api/make/iam/**` in both modes. current-context/runtime-view must be explicit preview responses, route matching must ignore query strings such as `return_url`, and business requests must attach the token only inside Service.
- Local preview auth routes must not shadow published auth proxy routes. In published runtime, `/api/make/auth/current-context` and `/api/make/auth/runtime-view` must reach make-gateway through the auth namespace proxy and must not return `localPreview`, `local-preview-user`, `authMode: "token"`, or other preview context.
- Service consumers of auth `current-context` follow `references/service-fronted-mode.md#current-context-consumption`, not the Meta/Data envelope parser. Auth namespace proxies remain transparent.
- Do not silently downgrade generated Apps from unified login because local OAuth prerequisites are missing; report the blocker.
- Before reporting publish/login readiness, verify the auth path with the agent or platform checks. Do not leave domain access, DevTools, k8s logs, or cookie inspection as user-only validation steps.
- For Service-fronted Apps, `/api/make/auth/**` and `/api/make/oauth/**` are required namespace-level Service proxy contracts under the published App Service prefix, not optional convenience routes or endpoint-by-endpoint allowlists.
- For Service-to-Gateway appKey injection, follow the [shared App context contract](references/auth-app-context.md).
- Every Service-fronted Make App must ensure the default `/api/make/app/principal/permission` route receives the established browser session context.
- Do not implement auth readiness by adding a broad `/api/make/**` passthrough. Only auth/oauth are default transparent namespaces; Service-owned business requests stay under explicit `/api/make/app/**` routes, and unknown `/api/make/**` paths fail closed.
- For Service-fronted Apps, Service must preserve the App host context for every make-gateway call: derive `X-Forwarded-Host` from inbound `Host`, do not trust client-supplied `X-Forwarded-Host`, add `X-Forwarded-Proto`, and share the same helper for auth and business proxy requests.
- Preserve display identity from authenticated current-context responses, including `name`, `avatar`, and `tenantName`, while keeping it untrusted for server authorization. The mobile account drawer consumes this normalized identity through `makeui`; do not discard `tenantName` merely because desktop UI does not render it.
- 生成的认证 App 壳层必须在当前用户菜单或宿主既有账户区域提供调用 `auth.logout()` 的退出操作。视觉表面归 `makeui`，本 Skill 负责认证 handler 与退出行为。标准例外是检测到的飞书容器：移动账户表面隐藏退出入口，但不得删除或替换认证 handler。不得通过清理 cookie、重写 Org URL，或在无关页面操作中隐藏退出实现该行为。
- Keep Feishu-container detection in one pure, tested host helper. Prefer an established host/runtime signal; otherwise check `window.lark`, `window.feishu`, or `window.LarkJSBridge`, then use a case-insensitive `Lark|Feishu` user-agent match only as fallback. Do not infer the container from `tenantName`, deployment environment, screen width, or the mobile package. Pass the resulting boolean to the `makeui` account surface.
- For `unauthenticated` with `state_expired` or `challenge_expired`, show the expiry prompt and call `auth.login({ redirect: true })` on user action. Wire the retry button to the failed step (`init` or `login`) and [test the actual clicks](references/sdk-integration.md#tests-to-add-when-touching-auth).

## Pre-flight Workflow

1. Use unified login. If unified-login prerequisites are missing, report the blocker instead of switching modes.
2. Read `references/sdk-integration.md` before generating or changing auth code.
3. Read the relevant mode reference unless troubleshooting requires more.
   - Default unified login: `references/unified-login-mode.md`
   - 401, 403, logout: `references/logout-and-401.md`
   - Incident/debugging: `references/troubleshooting.md`
4. Read `references/service-fronted-mode.md` when the App keeps a Service layer between UI and make-gateway.
5. Read `references/request-adapter.md` whenever generating or reviewing Make backend requests.
6. Keep auth bootstrap thin. Business features must consume the project Make API adapter and auth state, not auth internals.
7. Before claiming publish/login readiness, verify the auth path: current-context route, unified redirect, session callback, cookie-preserving business requests, and Service-fronted auth proxy when applicable.
8. Run `scripts/audit-auth-contract.mjs <project-root> --published` for generated Apps when a project tree is available; use `--mode service-fronted` when the App keeps a Service layer. Raw-request analysis checks the UI workspace's compiler API capabilities and compatible official entries; missing capabilities fail explicitly. The narrow Agent exemption and its evidence limits are described in [request-adapter](references/request-adapter.md).
9. When changing generated code, add or update tests for the touched auth path: unauthenticated session, expired session, 403, logout, unified-login redirect, callback proxy, business-request 401 handling, current-context identity normalization, or normal-browser/Feishu account visibility.

## Reference Selection

- SDK contract and request wrapper: `references/sdk-integration.md`
- Shared request adapter and 401/403 handling: `references/request-adapter.md`
- Default unified login mode: `references/unified-login-mode.md`
- Service-fronted unified-login mode: `references/service-fronted-mode.md`
- Service-to-Gateway appKey injection: [shared App context](references/auth-app-context.md)
- 401, 403, and logout behavior: `references/logout-and-401.md`
- Auth incident diagnosis: `references/troubleshooting.md`
- Minimal Service-fronted route-shape example: `references/service-fronted-node-example.md`; read it only after `references/service-fronted-mode.md`.

## Deterministic Checks

Use `scripts/audit-auth-contract.mjs` on generated App projects to catch contract drift before publish:

```bash
node skills/make-app-auth/scripts/audit-auth-contract.mjs <project-root> --published
node skills/make-app-auth/scripts/audit-auth-contract.mjs <project-root> --mode service-fronted --published
```

The audit is auth-scoped. It checks unified-login readiness, raw `/api/make` fetch usage, Service-fronted `/api/make/auth/**` and `/api/make/oauth/**` namespace proxy presence, local-preview auth shadowing, broad `/api/make/**` passthrough risk, and obvious direct-vs-Service route mismatches. It does not verify schema rendering or UI blank-page behavior. Also exercise the locked SDK through the [request adapter tests](references/request-adapter.md#tests) and the real startup gate. A static pass cannot establish successful redirects or delivery of a denial.

For a principal route that already consumes current-context, run `scripts/current-context-conformance-suite.mjs <host-adapter-module>` against its production handler. Follow [current-context consumption](references/service-fronted-mode.md#current-context-consumption) for the default scope-only body or an independently verified fixed filter. Keep other routes' trusted tenant resolution unchanged.

Audit expectations:

- UI design-system theme fields named `token` are not auth token mode. Only flag token-mode options inside auth configuration, auth environment switches, browser credential access, or explicit `authMode: "token"` paths.
- Service namespace proxies may be expressed as direct string routes, constants, `.startsWith(...)`, or equivalent regex route mounts, as long as `/api/make/auth/**` and `/api/make/oauth/**` map to internal `/make/auth/**` and `/make/oauth/**`.
- Cookie forwarding may use `req.headers.cookie`, `req.header("cookie")`, Fetch `headers.get("cookie")`, or an equivalent inbound-header adapter.
- Keep tests in `scripts/test-audit-auth-contract.mjs` updated when changing audit heuristics, especially for false-positive and false-negative cases discovered in generated Apps.
- Run that audit test as `node scripts/test-audit-auth-contract.mjs "<workspace-with-typescript>"`; it creates isolated consumers without changing the supplied workspace. CI supplies a pinned test-only parser.

## Project-local audit

For a project-owned publish gate, copy the complete bundle from this Skill's actual installation directory into the App workspace, preserving the names and relative imports. Copy every listed file when updating an existing audit; copying only the entrypoint will fail to load its modules. Do not reference a developer's absolute Skill path in project scripts.

| Source under this Skill | Target under the App workspace |
| --- | --- |
| `scripts/audit-auth-contract.mjs` | `scripts/audit-auth-contract.mjs` |
| `scripts/agent-byte-bridge-contract.mjs` | `scripts/agent-byte-bridge-contract.mjs` |
| `scripts/load-typescript-compiler.mjs` | `scripts/load-typescript-compiler.mjs` |

From that workspace, run `node scripts/audit-auth-contract.mjs --help` to check module loading, then run the full published audit against the App root. Module loading alone does not verify authentication. The loader checks `typescript`, `@typescript/typescript6`, then the official `typescript-compiler-api` alias by required functions and enums. Keep the App's TypeScript 7/build; add a compatible official API only as a development tool (for example `typescript-compiler-api: npm:typescript@6.0.3`) or pass `--compiler-workspace=<tooling-workspace>`. An explicit tooling directory must exist and supply the API; failure reports `compiler_api_unavailable` without falling back to the consumer or scanning global/private installations. Logs distinguish package version from API version. From this Skill's installation directory, `node scripts/test-auth-audit-portable-copy.mjs` verifies this table's copy procedure in an isolated workspace using only Node.js.

## Collaboration With makeui

When `makeui` is generating or editing Make App frontend code, this skill owns all authentication decisions. `makeui` may design UI states around auth results, but it must not invent OAuth, cookie, token, logout, or `/api/make/**` request logic.

`make-app-auth` reports whether the user is authenticated, unauthenticated, forbidden, expired, or blocked by an auth proxy/callback problem. It should not diagnose schema shape mismatches, missing fields, render crashes, white screens, or record-table behavior after authenticated Make requests are already reaching the backend.
