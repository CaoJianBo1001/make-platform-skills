---
name: make-app-service
description: "Use when generating, refactoring, reviewing, or debugging Make App apps/service APIs and UI-Service contracts, including 重复请求、切菜单慢、Schema 复用 and server-side aggregation for dashboards, charts and 统计/汇总. Covers route design, apps/docs/api.md, layered structure, Make adapters, direct Make response passthrough, schema fields/createFields and defaultValue, opt-in record drafts, CRUD, record-write-permission and records/bulk, list filter/sort/groupFilter parsing, record groups, Entity Preset, candidate/lookup/file proxies, runtime config, login-context forwarding, AbortSignal propagation, validation, logging, and tests. Always coordinate /api/make/app/principal/permission through make-app-permission. Use make-app-actions for action semantics, make-app-sort for sorting, make-app-filter for filtering, and make-app-group for grouping. Does not own UI layout, auth, permission policy, build/runtime, DSL, Make CLI deployment, or CanvasTable internals."
metadata:
  version: 0.2.44
---

# make-app-service

生成新 App 的记录保存链路时，Service 沿用原权限和校验。在最终 Make 请求核对授权字段的显式 `null`、合法文本空串（Text、TextArea、RichText）和未提交字段的缺 key 语义。读取保持原响应合同，空多选控件由 UI 适配。若 makeui 的 [新项目表单空值的保存与回显](../makeui/references/component-usage.md#新项目表单空值的保存与回显) 章节可读，可用它核对宿主表单。makeui 未安装或缺少该章节时，按本段核对 Service 请求。存量 App 继续使用原接口适配。

仅在用户明确需要持久化业务草稿时读取 [业务草稿合同](references/business-record-drafts.md)：接入按钮意图、Record URL 参数、项目保存状态及正式业务消费者资格。无此需求不生成草稿功能。字段固定默认值独立支持，Schema 归一化保留字段顶层 `defaultValue`；见 [字段合同](../makedsl/references/FieldDesign.md#字段默认值--default-value)。

明确的业务报表、趋势、构成、排名或分析指标需求用 [make-app-analytics](../make-app-analytics/SKILL.md) 规划口径、固定可视化和建设规模；本 Skill 继续拥有统计链路、宿主 API 和 Make 适配器。宿主声明业务群体、日期、分母、目标及公式含义，通用编排和派生／分组序列计算复用分析包，不在每个 App 重写算法。普通初始化不因此新增分析接口／探查；PRD 已要求分析时按范围实施。现有列表 total 与临时查数沿用原流程。包发布、Skill 安装与宿主验收分别核验；列表联动的完整条件与参数能力按 [筛选交接](../make-app-analytics/references/list-filter-integration.md) 验证，不静默扩大统计范围。

统计接入前读取 [聚合查询规划](references/aggregate-query-planning.md)：同范围兼容指标合并，重复来源复用，避免逐对象 N+1；区分必要授权复核和重复网络初始化，使用有界并发、分页及请求预算。按会话和独立请求测量真实下游调用，不能只通过增大并发／超时或缓存业务结果解决慢页。

授权或身份变化时先按[拒读范围](../make-app-permission/references/scoped-route-feedback.md#识别拒读范围)停用失效内容，再判断能否复用。排查普通 Schema 重读时，沿预设、排序、筛选和分组追到[字段读取入口](references/make-data-adapter.md#schema-adapter)。[普通 Schema 复用边界](references/request-reuse.md#service-边界)不覆盖审批表单，START、TASK 和实例各用对应 Workflow 响应及授权。

扩展分析模板按[公共合同](../make-app-analytics/references/release-017.md)注册，DateTime按[自然日范围合同](../make-app-analytics/references/datetime.md)接入；制品基线归分析Skill统一维护。本Skill负责业务来源、真实范围、目标唯一匹配及执行端口；排名先取完整候选，散点／热力不按点补查，多图和明细复用同份结果。

审批对象的 `bpmDefinitionKey` 按 [独立绑定查询合同](../make-app-approval/references/entity-bindings.md) 从 Workflow 获取；先限定当前可访问对象，再查询绑定，不读取 Schema 旧属性。保持 UI → Service → Make 的可信配置、错误透传及取消链路，失败不能降级普通创建。

应用显示名称从运行时接口归一为共享 appName，后台改名后随既有刷新更新，禁止用配置或 DSL 固定名称覆盖；见 [应用名称来源](references/make-data-adapter.md#应用名称来源)。

For administrator-contact feedback, reuse the published auth namespace proxy described by `make-app-auth/references/access-help.md`. Preserve completed denial status/body (including reason and permissionKey), Cookie and trusted forwarded host/proto; do not gate contact help on a successful business request or add a broad gateway proxy.

Apply the [shared App context contract](../make-app-auth/references/auth-app-context.md) in the existing Make client for every Service-to-Gateway call, including auth/oauth and internal callers. This transport context does not replace authentication or permission checks.

Use this skill for Make App Service API work in `apps/service`.

`make-app-service` owns the Service API contract between `apps/ui` and `apps/service`, thin Make Data API orchestration, Service route shape, Make adapter runtime config semantics, direct Make response passthrough, Service-side validation, boundary logging, and Service API tests.

It does not own record-action behavior (`make-app-actions`), sorting behavior (`make-app-sort`), filtering behavior (`make-app-filter`), grouping behavior (`make-app-group`), Make AI 助手 transport semantics (`make-ai-assistant`), UI layout (`makeui`), authentication implementation (`make-app-auth`), single-app permission logic (`make-app-permission`), runtime build/start contracts (`make-app-runtime`), DSL modeling (`makedsl`), Make CLI execution (`makecli`), or CanvasTable rendering/editing (`canvas-table-integration`).

## Quick start

1. Inspect `apps/docs/api.md`, `apps/service/src`, `apps/service/src/config.ts` or host-equivalent config entry, existing tests, and the host project's declared data flow.
2. Preserve the host API contract. Update `apps/docs/api.md` before or with any Service route or response-shape change.
3. For Make Deploy's default route split, treat published browser-facing Service routes as `/api/**`. Prefix-free `/app/**`, `/auth/**`, or `/health` routes may be local compatibility only; do not document them as the published UI contract unless the deploy route actually exposes them.
4. Classify every route before implementation. Ordinary direct Make proxies preserve completed 2xx, 4xx, and 5xx status, Content-Type, and body; file downloads also preserve Content-Disposition and stream bytes. **Make AI assistant is an explicit exception for errors:** apply the selected adapter's safe public-error contract below, not generic raw-error passthrough. A genuine aggregation/normalization route may define its own successful result only when `apps/docs/api.md` names it as non-proxy; ordinary completed Make errors remain unchanged.
5. For a new Make POC Service, use the platform layered source tree by default: `app.ts`, `server.ts`, `config.ts`, `logger.ts`, `make-client/`, `services/`, `utils/`, with tests beside the route/adapter/helper they cover.
6. Do not read local DSL/YAML as a published runtime data source. Runtime schema and data come from Make/backend APIs or the host Service adapter.
7. Use shared adapters for Make Meta/Data/Preset calls, candidate APIs, lookup, files, and schema normalization. Build Make adapter URLs and `appKey` from normalized runtime config, not from route-local domains or UI input.
8. Every generated or refactored Make App must implement the single-app permission proxy through `make-app-permission`, including `/api/make/app/principal/permission`. Verify [subject continuity](../make-app-permission/references/service-principal-permission.md#跨请求主体一致性) on ordinary reads and [in-flight list reuse and cancellation](references/request-reuse.md#列表在途复用与取消) during rapid navigation.
9. Preserve permission-trimmed Schema collections independently: normalize `fields` and `createFields` separately; missing `createFields` means an empty create collection with no fallback to `fields`. Preserve unknown response properties, including `editableFields`, but leave their permission semantics to `make-app-permission`.
10. Follow [请求复用与验收](references/request-reuse.md#验收矩阵) for every UI–Service read path. Reuse valid permission and Schema results across menus when they cover the current need. For unqueried scopes follow [按需补查](references/request-reuse.md#按需补查). Keep Service reads request-local unless a trusted lifecycle permits sharing. Use [assert-read-step.mjs](scripts/assert-read-step.mjs) stage `enter` only when the browser fetches the full Schema directly. For fixed pages with a separate capabilities endpoint, follow [固定页面验收](../make-app-permission/references/fixed-service-verification.md#验收顺序). Verify counts and results at the production boundaries.
11. For Make record actions, implement the documented `record-write-permission` route before edit UI and the `records/bulk` route for batch edit; use `make-app-actions` for target, permission, one-request semantics, and the established complete UI-Service response contract. Keep its success, HTTP200 partial-denial and select-all403 projections; other completed HTTP failures preserve status, Content-Type and body, including reason, permissionKey and administrator contacts, rather than a generic code/message wrapper.
12. For cancellable or supersedable requests, propagate a request-scoped `AbortSignal` from the Service boundary into every downstream adapter; read `references/service-api-contracts.md` before implementation.
13. For Make AI 助手 or Agent chat, follow the [Agent package contract](../make-ai-assistant/references/package-integration.md) and lock the same SDK release in UI and Service. Service owns the Agent Public API v1 proxy routes, validation, runtime config, safe errors, logging, cancellation and tests.
14. Add or update Service tests for every changed route, adapter, validation path, and error path.
15. Read only the needed reference files from the map below.

## Topic reference map

| Task / topic | Read |
| --- | --- |
| Service route shapes and UI-Service response contracts | `references/service-api-contracts.md` |
| Request cancellation, client disconnect handling, downstream `AbortSignal` propagation | `references/service-api-contracts.md` |
| Schema 缓存刷新、进行中请求复用与取消的组合场景 | `references/service-api-contracts.md`、`references/testing-and-safety.md` |
| Service folder structure, layering, logging, errors | `references/service-layering.md` |
| Make Data API adapter rules, schema `fields` / `createFields`, records, files, lookup, candidates | `references/make-data-adapter.md` |
| Optional persisted business drafts, save-state injection, formal-data eligibility and consumer coverage | `references/business-record-drafts.md` |
| Dashboards, charts, counts, sums, averages, grouped statistics / 聚合统计 | [Aggregate statistics](references/make-data-adapter.md#aggregate-statistics) |
| Opt-in draft TASK management fields, Lookup eligibility and final numeric JSON host verification | `references/draft-host-verification.md`、`scripts/verify-draft-host-boundaries.mjs` |
| 普通业务、重复接口、菜单切换、请求时机、失效及计数 | [请求复用与验收](references/request-reuse.md) |
| 多来源统计、聚合合并、请求预算与大数据验收 | [聚合查询规划](references/aggregate-query-planning.md)；授权元数据复用另见 [复用与失效](references/service-api-contracts.md#分析元数据的复用与失效) |
| Test requirements, contract checks, safety review | `references/testing-and-safety.md` |
| Single-app permission proxy, Make IAM principal permission, app-scope permission payloads | Use `make-app-permission` |
| Auth proxy, cookies, unified login, 401/403 behavior | Use `make-app-auth` |
| Service build output, port `3000`, `dist/server.js`, package scripts, publish readiness | Use `make-app-runtime` |
| UI layout, forms, detail display, visual states | Use `makeui` |
| Make field/table rendering in CanvasTable | Use `canvas-table-integration` |
| Record sorting, sortable capabilities, Preset sort, records sort | Use `make-app-sort` |
| Advanced filter package behavior and Preset filter | Use `make-app-filter` |
| Record grouping, groupable capabilities, Preset group, record-groups, groupFilter | Use `make-app-group` |
| Record action precheck, strict selection target, one-request batch update | Use `make-app-actions` |
| Make App AI 助手、SSE、文件图片、接口域名 | Use `make-ai-assistant` for `/api/make/app/agent/v1/**` and the 25 method/path/Target combinations; Service owns their bounded authenticated proxy |

## Scope boundary

- `make-app-service` defines Service-owned app APIs such as schema, records, candidates, lookup options, file proxy, and thin custom orchestration.
- Every new Make App Service uses `make-app-observability` for the default request Trace ID: validate or create it at the boundary, return `X-Log-Id`, carry safe context into logs, and forward only validated trace headers to Make Gateway. This Skill owns the route and adapter implementation, while `make-app-observability` owns the cross-boundary invariant and audit.
- It may document route names, query/body shapes, response envelopes, and adapter behavior.
- It may define Service-side Make adapter config semantics and environment variable names used by Service source, such as `MAKE_APP_KEY` and `MAKE_API_BASE_URL`, while leaving deployment injection to runtime/operations.
- It must not decide authentication implementation or OAuth/session mechanics; those belong to `make-app-auth`. It may still mount and document the App Service auth proxy path required by the host contract, normally `/api/make/auth/**` and `/api/make/oauth/**` for Make Deploy Service-fronted Apps that use `gatewayBaseUrl: "/api/make"`.
- It must not define single-app permission logic, IAM permission matching, route guards, operation buttons, or field editability; those belong to `make-app-permission`. It should still provide the Service layering, logging, tests, and docs needed by that permission proxy.
- It must not decide build output, Service port, Docker/K8s entrypoint, package scripts, workspace manifests, or publish readiness; those belong to `make-app-runtime`.
- It must not define business models, entities, field meanings, relations, or DSL YAML; those belong to `makedsl`.
- It must not decide UI layout, component choice, Drawer layout, or CanvasTable rendering; those belong to `makeui` and `canvas-table-integration`.
- It must not define Make AI 助手 SSE event semantics or capability negotiation; those belong to `make-ai-assistant`. The current Make App AI adapter does not carry Artifact payloads.
- It must not hard-code environment-to-domain mapping. Make API base URL, gateway routing, and secret injection come from runtime config, backend/operations, or Make tooling.

## Default Service responsibilities

审批新建、`bpmDefinitionKey`、发起/撤回、我的审批任务查询/办理/继续提交、历史和状态传输使用 [make-app-approval](../make-app-approval/SKILL.md)。Service 从 Workflow 独立查询对象绑定，保留记录系统状态/锁字段；审批新建的可写字段来自权威启动配置，普通新建仍用原 `createFields`/IAM 合同，已有记录编辑仍用原更新链路。不要让普通源字段交集二次裁掉审批授权，也不要信任客户端声明的审批模式。BPM 源字段基础信息及任务附件类型核验使用 对应 bpm-start-config、bpm-task、bpm-process GetResource 响应的 data.formMetadata；不另请求元数据；不从普通 entity 或权限过滤的 Schema 补源字段，不覆盖普通 Schema 缓存。任务动作及其 recordPatch 走 [Workflow 接口合同](../make-app-approval/references/workflow-api.md)，不经过普通记录 PATCH 或 Lookup 关系转换；任务附件按当前节点授权预上传。保留完整上游信封、业务错误与 Trace，不把任务办理改成普通 IAM 更新。

Generated or refactored Make App Service code should provide these capabilities when the UI needs them and the host project does not already have equivalent routes:

- public health/config: `/api/health`, `/api/config` for published UI access; `/health` may exist as local or k8s-probe compatibility
- runtime schema: `/api/make/app/schema`, `/api/make/app/entities/:entityKey/fields`
- default single-app permissions: `/api/make/app/principal/permission` through `make-app-permission`
- Agent routes when requested: mount the official proxy from `@qfei-design/make-ai-assistant/server` (or preserve the existing narrow explicit proxy on pre-`/server` lockfiles) per `make-ai-assistant/references/make-app-protocol.md` and `../make-ai-assistant/references/package-integration.md`. Never hard-code platform operation counts or open wildcard passthrough to `/make/agent/v1/**`.
- records: list, get, create, update, delete, cell update
- record actions when the list is writable: row-write permission precheck and one-request batch field update through `make-app-actions`
- current-user Entity Preset: get and sparse filter/sort update when filtering or sorting is enabled
- lookup options and safe lookup relation updates
- user candidates and department candidates
- file upload/delete/download proxy
- thin custom orchestration when requested, for example OCR result creation

Keep route handlers small. Put Make/backend calls in adapter modules, cross-route business orchestration in `services/`, and pure schema/value helpers in `utils/`.

## Hard rules

- `apps/docs/api.md` is the UI-Service contract source. Do not change Service route behavior without updating it.
- For Make Deploy Service-fronted Apps that use `gatewayBaseUrl: "/api/make"`, `apps/docs/api.md` must document published browser paths under `/api/make/**`, for example `/api/make/auth/**`, `/api/make/oauth/**`, and `/api/make/app/**`. Do not document prefix-free `/app/**` as the published path unless the deploy HTTPRoute exposes it. Older `/api` projects may keep `/api/auth/**` and `/api/app/**` only as an explicit legacy contract.
- New generated Make POC Services and non-trivial generated/refactored `apps/service` code must use a layered, componentized source structure instead of flat route/adapter/helper files. For new Make POC Services, default to the platform tree: `app.ts`, `server.ts`, `config.ts`, `logger.ts`, `make-client/` for Make/backend adapters, `services/` for multi-step orchestration, `utils/` for pure helpers, and colocated tests.
- A flat `apps/service/src` tree is a readiness defect for generated POC work when it mixes route registration, Make request construction, schema normalization, lookup/file orchestration, config parsing, logging, and helpers side by side. Split it before reporting the Service as complete.
- Route handlers in `app.ts` or `routes/` only validate input, call a service/adapter, map Service-owned preflight errors, log safe boundary context, and send the documented response. Ordinary direct Make proxies preserve completed HTTP status, Content-Type, and body for 2xx, 4xx, and 5xx; the selected Make AI assistant adapter instead follows its explicit safe-error contract. Do not put raw Make payload construction, schema variant parsing, record lookup orchestration, file proxy mapping, or custom workflow steps directly into route handlers.
- A UI-facing aggregation route may use a documented normalized success shape only when `apps/docs/api.md` explicitly marks it as non-proxy. Start from the default route-response-mode table in `references/service-api-contracts.md`, then document any host-specific exception and its migration. Ordinary completed Make errors remain unchanged; the selected Make AI assistant error contract is a separately documented exception.
- Service route handlers validate query/body/path params before calling Make adapters and return 400 for invalid client input.
- Service adapters own Make request details such as `appKey`, `X-Make-Target`, Make response code checks, pagination translation, file body mapping, and consuming a prepared login/session forwarding context. Auth/session mechanics and shared forwarding helpers belong to `make-app-auth`; publish/runtime proxy header contracts belong to `make-app-runtime`.
- Parse successes by endpoint contract. Existing auth `current-context` consumers follow `make-app-auth/references/service-fronted-mode.md#current-context-consumption`; do not reuse the Meta/Data envelope parser.
- Make-backed record read APIs must call Make gateway Data API through the Service Make adapter. Published runtime uses k8s-internal `/make/data/v1/record`; local preview with `MAKE_APP_LOCAL_PREVIEW=true` uses `makecli configure resolve --target local-preview --output=json` field `make_api_origin` plus `/api/make/data/v1/record`. This applies to record list, record detail, lookup target-record reads, and any custom Service route that reads Make records.
- Service Make adapters must forward the incoming request's established login context to Make gateway for Make-backed data reads and writes. At minimum, preserve the browser `Cookie` session header when the host uses cookie/unified-login auth, preserve an existing `Authorization` header only when the host contract already uses bearer auth, and apply the host gateway context headers such as `X-Forwarded-Host` and `X-Forwarded-Proto` through the shared auth/runtime helper. Do not invent auth policy here; use `make-app-auth` for auth mechanics, but do not drop the login context before calling gateway.
- Published/runtime Service APIs must never use `makecli` as a data source. Do not shell out to `makecli`, `npx makecli`, local makecli config, or makecli JSON stdout to serve schema, records, candidates, lookup options, files, or custom API data. Online Service containers do not have makecli, so runtime data must come from Make gateway/API adapters.
- Make-backed Service config must read its authoritative `appKey` from deployment-injected `MAKE_APP_KEY`; generated production code must not invent, hard-code, or let UI input override that scope. A documented protocol route may carry `appKey` in its query or body only when the Service validates exact equality with `MAKE_APP_KEY` before calling an adapter.
- The shared Service-to-Make adapter sets `X-Make-App-Key` from that config and `X-Make-Source: app` for all Make App requests, including Service-initiated tasks. Do not trust an arbitrary inbound source or app-key header; keep the request body/query contract and Trace headers intact. See `references/make-data-adapter.md` for the Gateway attribution contract and example.
- If `MAKE_APP_KEY` is missing for a Service that calls Make Meta/Data APIs, config loading must fail with a clear non-secret error before the Service is reported ready. Local test fixtures may inject `MAKE_APP_KEY` explicitly.
- New generated Service code reads Make adapter runtime config from `apps/service/src/config.ts` or the host equivalent. `MAKE_API_BASE_URL` is the preferred published gateway-origin env var; `MAKE_SERVER_URL` is a compatibility alias only. Local preview derives its public gateway origin from `makecli configure resolve --target local-preview --output=json` instead of deployment env.
- If neither `MAKE_API_BASE_URL` nor `MAKE_SERVER_URL` is configured for a Make-backed Service, config loading must fail with a clear non-secret error before the Service is reported ready.
- Published `MAKE_API_BASE_URL` / `MAKE_SERVER_URL` values are strict k8s gateway origins such as `http://make-gateway.make-dev`. New generated Service code must not put `/make`, `/api/make`, `/meta`, `/data`, `/auth`, or another service path scope in this env var. Local-preview resolve output must be consumed as `make_api_origin`; if older makecli fallback returns or reads a path-scoped public `/api/make` API base, normalize that only inside the local-preview adapter.
- Make Meta/Data adapters select their service path scope by runtime mode: local preview uses public gateway origin + `/api/make/**`; published uses k8s gateway origin + `/make/**`, such as `http://make-gateway.make-dev/make/meta/**` and `http://make-gateway.make-dev/make/data/**`.
- Agent Service contract follows `make-ai-assistant`: browser `/api/make/app/agent/v1/**`; preview upstream `make_api_origin + /api/make/agent/v1/**`; published upstream trusted Gateway origin + `/make/agent/v1/**`. No new Agent-only origin or token. Validate every POST Origin and the deploy-owned App scope (never concatenate unparsed CEL; use the AI Skill restricted-filter policy or a trusted AST composer). Validate content/query/body with the locked SDK’s public `assertAgentRequest`. Preserve `{code,msg,data,pagination?}`, HTTP status, extensible reason, SSE and download bytes; sanitize malformed/private diagnostics. Multipart uses POST /content, not legacy chunks. Keep auth, Trace, forwarded Host/Proto and AbortSignal on the shared request chain.
- If the same Service calls other gateway services, those adapters define their own explicit service scopes from the same gateway origin. Do not strip `/make` out of `MAKE_API_BASE_URL`, and do not overload a path-scoped base URL to reach unrelated services.
- Published [IAM](../make-app-permission/references/service-principal-permission.md#iam-request) calls retain `/api/make/iam/**`. Keep the shared client’s application and trace headers. Never infer the upstream prefix from the browser path.
- Service source must not hard-code concrete Make dev/test/prod domains, infer namespace-local gateway addresses, or map deployment environments to domains.
- Runtime Service code must not require `apps/dsl/**`, `/dsl/**`, or copied `*.yaml` files to start or serve schema/data in published Apps.
- Schema APIs normalize backend schema variants before UI sees them. Handle known variants such as `entity.properties.fields`, `entity.fields`, or the host-documented equivalent at the Service/API boundary, and preserve field `capabilities.sortable` / `capabilities.groupable` for sorting and grouping.
- Permission-trimmed Schema normalization keeps `fields` and `createFields` as separate collections. Normalize each collection independently; a missing or invalid `createFields` becomes `[]` and never falls back to `fields`. Normalize and preserve `editableFields` independently for ordinary update; `make-app-permission` owns its operation and field-state intersection. Missing is empty, without falling back to visible fields. Bulk uses its own field decision.
- Schema caches and in-flight reuse must not share permission-trimmed entities across principals. Key by tenant, principal/session identity, App, and access generation (or use a request-local cache), and provide an invalidation/reload path that permission refresh can call before data refresh.
- Record list and detail are separate contracts. Do not implement detail by calling list and guessing the first row when a single-record Make call exists.
- Entity Preset GET/PATCH routes must use the Make Preset `/preset/v1/entity` adapter with `MakeService.GetResource` / `MakeService.UpdateResource`, preserve the established login context, and update only submitted dimensions. Use `make-app-sort`, `make-app-filter`, and `make-app-group` for dimension semantics.
- Preset sort and records sort must share shape validation and authoritatively validate fields against current runtime schema `capabilities.sortable === true`. Reject invalid, duplicate, non-sortable, or more-than-five rules before Make calls.
- Sparse Preset updates must preserve sibling dimensions; saving sort must not send filter/group, saving filter must not send sort/group, and saving group must not send filter/sort.
- User and department candidates come from Service routes such as `GET /api/make/app/users` and `GET /api/make/app/departments` or the host equivalent; do not use local demo arrays in generated Service.
- Ordinary Lookup option APIs must resolve target object/field from permission-aware schema metadata and return `{ options, total }`. BPM START/TASK instead follows [node Lookup dependencies](../make-app-approval/references/lookup-metadata.md): recheck current start-field/task authorization, resolve node metadata, its embedded relations and the current Lookup’s targetFieldKey/targetFieldType (no ordinary relation/entity/Schema fallback), and preserve target read permissions. Task candidate details follow [task candidates](../make-app-approval/references/task-detail.md#任务-lookup-候选). Do not expose full target records to selector UIs by default.
- File routes proxy upload/delete/download through Service. UI should not expose raw backend file URLs when a Service download proxy is available.
- Browser resource tags such as `<img src>` cannot attach `Authorization`. When Make file downloads require a bearer token, keep the URL browser-facing through a Service download proxy, verify the current App session first, and let only the Service adapter attach the deployment-injected token. Do not put Make tokens or raw `/data/v1/download/**` URLs in UI state, public config, JSX, or logs.
- Add boundary logs at route/adapter entry, success, and failure. Redact tokens, cookies, Authorization, API keys, signed download query strings, and unnecessary personal data.
- For cancellable or supersedable work, a client disconnect must abort downstream work through a request-scoped `AbortSignal`. Do not stop at ignoring a stale response, and do not treat an expected `AbortError` as a user-visible 5xx failure.
- Tests are required for route contracts, invalid input, adapter payloads, direct Make response status/body passthrough, and any schema/value normalization added by this skill.
- Do not report a generated or refactored Make App Service complete without the default principal permission proxy from `make-app-permission` and its required tests.
- For `record-write-permission` and `records/bulk`, follow `make-app-actions`:
  precheck the complete target with one Make `/data/v1/permission` call, parse the
  explicit-selection HTTP 200 / business-code `20000032` denial and its
  `noPermissionRecordIds` losslessly from the raw response before JavaScript
  `Number` coercion and generic Make error mapping, keep select-all 403 denial
  ID-less, reuse the target for one Make `/data/v1/field` call, and never split
  diagnostics or loop single-record updates.

## Default route baseline

For new Service-fronted Apps, use the browser-facing routes below. Ordinary business routes share `/api/make/app/**`; `gatewayBaseUrl: "/api/make"` lets the UI call the corresponding `/app/**` path through its shared `auth.api` adapter. Public health/config stay outside this namespace. Existing Apps keep their documented equivalent routes and matching adapter without an unrelated API migration.

```text
GET    /api/health
GET    /health
GET    /api/config
GET    /api/make/app/principal/permission
GET    /api/make/app/schema
GET    /api/make/app/entities/:entityKey/fields
GET    /api/make/app/entities/:entityKey/preset
PATCH  /api/make/app/entities/:entityKey/preset
GET    /api/make/app/entities/:entityKey/records
GET    /api/make/app/entities/:entityKey/records/:recordID
POST   /api/make/app/entities/:entityKey/records
POST   /api/make/app/entities/:objectKey/record-write-permission
POST   /api/make/app/entities/:objectKey/records/bulk
PATCH  /api/make/app/entities/:entityKey/records/:recordID
DELETE /api/make/app/entities/:entityKey/records/:recordID
PATCH  /api/make/app/entities/:entityKey/records/:recordID/cells/:fieldKey
GET    /api/make/app/users
GET    /api/make/app/departments
GET    /api/make/app/lookup-options
POST   /api/make/app/entities/:entityKey/records/:recordID/files/:fieldKey
DELETE /api/make/app/entities/:entityKey/records/:recordID/files/:fieldKey
GET    /api/make/app/files/download/*
```

Lookup relation update routes are optional and should be generated only when the UI needs editable lookup relationships and the Service can preserve a full `qfei_relation` snapshot safely.

## Collaboration rules

- With `makeui`: this skill provides Service contracts and normalized API shapes; `makeui` decides how UI renders them.
- With `make-app-permission`: this skill provides Service layering and tests; `make-app-permission` owns the principal permission route, IAM upstream path, App scope payload, and frontend permission contract.
- With `canvas-table-integration`: this skill provides schema/records/candidate APIs and owns Service-side disconnect-to-downstream cancellation; table rendering, editing UI, and browser-side virtual-page scheduling stay in the canvas skill.
- With `make-app-sort`: this skill implements and tests Preset/records routes and Make adapters; `make-app-sort` owns sortable rules, draft/save timing, and header linkage.
- With `make-app-filter`: this skill implements and tests Preset/records routes and Make adapters; `make-app-filter` owns package filter behavior, hydration, and save timing.
- With `make-app-group`: this skill implements and tests Preset group, record-groups, records groupFilter, and Make adapters; `make-app-group` owns groupable rules, groupFilter composition, grouped data timing, and CanvasTable grouped-flow coordination.
- With `make-app-actions`: this skill implements and tests `record-write-permission`, `records/bulk`, strict target parsing, Make adapters, and error mapping; `make-app-actions` owns selection intent, action timing, permission-key choice, frozen snapshots, and UI feedback.
- With `make-ai-assistant`: mount the official Service proxy middleware (or keep the locked explicit proxy), wire trusted `appKey`/gateway origin/auth/Trace forwarding, and run host boundary tests; the AI package owns the App operation projection, Agent DTO validation, state, dual SSE streaming, multipart, OAuth cookie path rewriting, and attachment semantics.
- With `make-app-auth`: this skill may preserve Service-fronted app route shape, but auth proxy and session behavior stay in auth.
- With `make-app-runtime`: this skill writes Service source and tests; runtime build/start/port checks stay in runtime.
