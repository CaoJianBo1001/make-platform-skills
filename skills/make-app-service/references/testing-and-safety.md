# Testing and Safety

Use this reference before finishing Service API changes.

## Test first when changing behavior

For Service behavior changes, add or update tests before implementation when practical:

1. route contract test that fails
2. minimal implementation
3. adapter/unit tests for parsing or Make payload mapping
4. refactor while keeping tests green

If the repository has no Service test setup, add the smallest test harness consistent with the project stack or call out the blocker.

## Required test coverage

Route tests should cover:

- `/api/health`, local/probe `/health` when present, and `/api/config` do not expose secrets
- Service-fronted published routes for `gatewayBaseUrl: "/api/make"` projects use `/api/make/**`: at minimum test `/api/make/auth/**`, `/api/make/oauth/**`, and `/api/make/app/**` or the documented business paths; prefix-free compatibility routes alone are not enough. Older `/api` projects may keep `/api/auth/**` and `/api/app/**` only as an explicit legacy contract
- schema routes return normalized `fields` and `createFields` independently; missing `createFields` returns `[]` and never falls back to visible `fields`
- permission-trimmed Schema caches do not reuse one principal's result for another principal and permission refresh invalidates or reloads the cached generation
- 显式访问恢复时，权限和 Schema 刷新成功后普通读取取得新 Schema；用可控并发顺序验证旧请求晚返回不能覆盖新值，旧请求失败也不能删除新代际缓存，并保留权限刷新失败时的 fail-closed 行为
- record list parses `fields`, `filter`, `groupFilter`, `sort`, `pagination`
- record list sends Make filters as `{ expression }`, omits empty filters, and rejects malformed filter query/body values before calling the adapter
- record-groups parses `filter`, `groupFilter`, `group`, `pagination`, requires non-empty group, and validates `capabilities.groupable === true`
- Entity Preset GET/PATCH routes normalize filter/sort/group, update dimensions sparsely, and forward current login/session context
- Preset and records sort accept at most five unique `{ fieldKey, order }` entries, reject `{ field, order }`, and validate runtime `capabilities.sortable === true` before Make calls; use `make-app-sort` for the behavioral contract
- record list/detail call the Make adapter path selected by runtime mode and forward the required login/session context: local preview public gateway `/api/make/data/v1/record` with server-side makecli auth, published k8s gateway `/make/data/v1/record` with browser session context
- cancellable list/page routes abort their request-scoped signal when the client disconnects, propagate that signal to the downstream adapter, avoid writing a response or reporting a user-visible 5xx for `AbortError`, and remove lifecycle listeners after success, failure, or cancellation
- normal completion does not abort downstream work; test the framework's completion guard such as `res.writableEnded`, a completed flag, or response finished state separately from premature close
- 共享进行中请求时，取消一个调用方后其他有效调用方正常完成；底层共享请求若失败或中止，仍在等待的调用方也必须结清，不能因跳过 `AbortError` 响应处理而挂起
- invalid query/body returns 400 and does not call Make adapter
- a direct Make proxy preserves byte-for-byte status, Content-Type, and body for
  HTTP 200 JSON success, HTTP 403 JSON permission denial, HTTP 500 text error,
  and binary response bodies; it does not return a generic Service error envelope
  or substitute status
- a file download proxy preserves Content-Disposition and sends its first body
  chunk before the upstream download completes; do not accept a buffer-then-send
  implementation as transparent download forwarding
- client cancellation aborts the upstream download and closes the downstream
  response without generating a Service 5xx; listeners are removed afterward
- an upstream body failure before the first downstream write clears staged
  upstream headers and returns the documented transport failure; after the first
  write it preserves the started Make status/body, terminates the connection, and
  never appends or substitutes a Service error envelope
- record-write permission explicit denial maps HTTP 200 and business code
  `20000032` to denied independently of optional `noPermissionRecordIds`;
  ordered string/numeric IDs enrich row feedback, while missing, malformed, or
  out-of-target IDs keep denial with no row IDs rather than 502; select-all 403
  stays denied with no row IDs
- record-write permission and bulk routes retain their documented successful and
  failed UI-Service response shapes; generic direct-proxy/non-proxy rules must not
  rewrite either action contract
- the permission adapter decodes raw JSON losslessly before JavaScript `Number`
  coercion and maps string/numeric `9007199254740993` to the exact request row key;
  equivalent IDs deduplicate, and fractional, non-positive, malformed, out-of-target
  or rounded IDs suppress row feedback without changing confirmed denial
- create/update/delete/cell-update call the adapter with the documented payload
- detail uses the single-record adapter
- user and department candidates return `{ users,total }` and `{ departments,total }`
- lookup options reject non-lookup fields and return `{ options,total }`; create-only Lookup source fields may be resolved from `createFields`, while target display fields still come from visible `fields`
- file upload/delete/download call the file adapter with safe path/body mapping
- file download proxy returns binary bytes or a stream with content type/disposition preserved where safe
- when a Service-side download token is configured, unauthenticated download requests fail before the Make download adapter is called
- when a Service-side download token is configured, authenticated download requests validate the App session through make-gateway before the adapter attaches the token
- custom orchestration routes cover success, unsupported input, and Make failure

Config tests should cover:

- `MAKE_APP_KEY` is required for Make-backed Services and is not replaced by an invented production default
- `MAKE_API_BASE_URL` takes precedence over `MAKE_SERVER_URL`
- `MAKE_SERVER_URL` works as a compatibility fallback
- gateway origins are trimmed and trailing slashes are removed
- internal make-gateway base URLs are strict gateway origins, for example `http://make-gateway.make-dev`
- `MAKE_API_BASE_URL=http://make-gateway.make-dev/make` and `MAKE_API_BASE_URL=http://make-gateway.make-dev/api/make` are rejected for new generated Service config
- Make Meta/Data adapters add the runtime-mode service scope when building upstream URLs: `/api/make` only for `MAKE_APP_LOCAL_PREVIEW=true`, `/make` for published runtime
- no Service runtime config or `.env.example` field is added for the fixed Make Meta/Data scope
- Service upstream base URLs reject `/api/make`; that prefix is only for browser or ingress access
- local preview tests cover `makecli configure resolve --target local-preview --output=json`: `make_api_origin` plus `/api/make`, never k8s-internal `/make`
- published-mode tests cover `MAKE_APP_LOCAL_PREVIEW=false` or absent: k8s-internal gateway origin plus `/make`, never public `/api/make`
- missing `MAKE_API_BASE_URL` and `MAKE_SERVER_URL` fails config loading with a non-secret error
- `/api/config` does not expose `appKey`, Make base URLs, tokens, cookies, service keys, or deployment-internal details

Adapter tests should cover:

- all Make App calls, including Service-initiated jobs, use `X-Make-Source: app`, without trusting arbitrary client source values
- `X-Make-App-Key` comes from `MAKE_APP_KEY`, agrees with appKey already required in body/query, and preserves existing auth and Trace headers; cover JSON, GET and multipart without changing their protocols
- where the deployed Gateway and log-query environment are available, verify request and downstream logs for Trace ID, source and actual appId; report unresolvable application ownership rather than claiming all calls are covered

- Make Meta/Data requests include the configured `appKey` when the backend API requires it
- route handlers do not accept `appKey` from UI query/body/header input
- record reads use `/api/make/data/v1/record` in local preview and `/make/data/v1/record` in published mode
- request wrappers preserve required inbound login context for gateway, such as `Cookie` for cookie/unified-login apps and host-approved auth headers when applicable
- no record/candidate/lookup/file/custom route shells out to `makecli` or reads makecli command output as runtime data
- direct Make proxy responses preserve all 2xx/4xx/5xx status, Content-Type, and
  body values; include JSON, text, and binary upstream fixtures, and prove that
  Axios-like `validateStatus: () => true` plus a legacy `error.response` path do
  not produce a Service error envelope
- permission precheck handles `20000032` as the documented expected explicit
  denial before the generic non-200-code branch and preserves
  `noPermissionRecordIds` through a lossless raw-response decoder, including IDs
  above `Number.MAX_SAFE_INTEGER`; select-all 403 remains an opaque denial
- invalid JSON response
- completed 2xx, non-2xx HTTP, text, and binary response passthrough
- headers and target names
- pagination defaults
- filter/sort translation, including `{ expression }` pass-through and empty-filter omission
- group translation, including record-groups `MakeService.ListResources`, records `groupFilter`, Data API `group: []` rejection, and grouped leaf records with omitted group
- Entity Preset `/preset/v1/entity` adapter targets `MakeService.GetResource` / `MakeService.UpdateResource`, injects deployment `appKey`, and sends only submitted dimensions
- file multipart body field names
- download path stripping and query redaction
- download adapter strips inbound browser `Authorization` before attaching a Service-side file download token
- schema variant normalization, including independent `fields` / `createFields`, no fallback when `createFields` is missing, and lossless preservation of unrelated properties such as `editableFields`

## Safety review checklist

Before reporting Service work as ready:

- `apps/docs/api.md` matches changed routes and response shapes
- `apps/docs/api.md` documents the published browser-facing `/api/**` Service paths for Make Deploy Service-fronted Apps, not only local prefix-free paths
- generated Make POC Service code is not left as a flat `apps/service/src` tree; it uses route/app registration, `make-client/`, `services/`, `utils/`, config/logger, and colocated tests or host-equivalent layered folders
- route handlers remain thin: validation, delegation, Service-owned error handling, safe logs, and response sending only
- Make request construction, schema normalization, lookup/file orchestration, and custom workflows live in adapters/services/helpers instead of route-local files
- no runtime code reads local DSL/YAML as required schema/data source
- no permission-trimmed Schema cache is keyed only by `appKey` or shared across principals; refresh has an explicit invalidation/reload path
- no published runtime route uses `makecli`, `npx makecli`, local makecli config, or makecli stdout as a data source
- Make-backed record reads go through the runtime-mode gateway scope and preserve the established login/session context: makecli token only in local preview, browser Cookie only in published runtime
- every completed direct Make response preserves its original 2xx/4xx/5xx status, Content-Type, and body; no route wraps or substitutes its code/message
- every changed response contract has a documented versioned migration or an atomic UI-Service release; no old UI may be deployed against a changed Service envelope
- browser-facing transparent routes have an approved Make upstream error-body safety contract; unsafe backend error bodies block release rather than being rewritten by Service
- invalid client input is rejected before Make calls
- Entity Preset updates cannot overwrite sibling filter/sort/group dimensions
- no tokens, cookies, service keys, or signed URLs appear in logs or public config
- no Make Data raw download URL is used directly as an image/PDF preview URL in UI; previews point to the Service download proxy
- Make adapter gateway origins come from normalized Service config or `makecli configure resolve --target local-preview --output=json` in local preview, and the gateway scope is an explicit runtime-mode decision rather than a route-local string hack or env override
- Published Service internal gateway requests use gateway-origin plus explicit `/make` service scope, such as `/make/meta/**` or `/make/data/**`, not bare-host `/meta|data|auth/**` and not `/api/make/**`
- Local preview Service gateway requests use makecli resolve `make_api_origin` plus `/api/make/**`; tests must prove this branch is gated by `MAKE_APP_LOCAL_PREVIEW=true`
- UI/Service integration tests prove `auth.api("/app/**")` reaches `/api/make/app/**` when `gatewayBaseUrl` is `/api/make`; do not ship a published App whose UI requests `/app/**` directly under the UI static route. For older `/api` projects, keep equivalent legacy tests explicit instead of mixing the contracts
- candidate endpoints use real host/Make data sources, not demo arrays
- lookup updates preserve unrelated relations
- file upload requires persisted record identity
- UI does not bypass Service when the host project contract is `UI -> Service -> Make Data API`
- auth/session changes were handled by `make-app-auth`
- build/start/port changes were handled by `make-app-runtime`

## 普通业务与分析共用的请求验收

对照[验收矩阵](request-reuse.md#验收矩阵)，在宿主默认测试或 CI 接入 [assert-read-step.mjs](../scripts/assert-read-step.mjs) 的适用阶段。仅浏览器直接读取普通完整 Schema 时用 `enter`，固定页面的独立能力接口按[固定页面验收](../../make-app-permission/references/fixed-service-verification.md#验收顺序)核对。两种路径都要断言真实授权、时序和结果，分别记录浏览器与 Service 出站调用。无服务端跨请求缓存也必须测菜单切换和普通刷新不重取权限或完整 Schema。故意注入重复 Effect、在途请求重复、错误跨用户命中、过期结果复用、写入后遗漏依赖及必要复核被删除的反例。

**普通 Schema 与审批隔离验收**

- 用实际适配器驱动预设、带排序列表、筛选和分组。在 Meta 出站口计数，覆盖同请求并行读取、已有快照和独立请求。故意让字段辅助方法闭包直读原始客户端，即使字段结果相同也要检出多读。再移除必要的字段能力校验，要求非法排序或分组在 Data 调用前被拒绝。
- 普通表单和审批表单覆盖同名字段权限相反、各自独有字段，两种打开顺序都要核对展示、提交白名单和 Service 拒绝行为。退回重提即使与 START 同节点，也必须使用本次 TASK 的定位、字段定义、权限及动作；实例详情保持只读。普通无权不能抹掉节点合法字段，节点可写不能扩大普通编辑权。切换任务或实例后让旧响应晚到，验证新表单与普通快照不被污染。
- 按[授权边界](request-reuse.md#service-边界)逐项注入 START、TASK、实例元数据缺失或版本错配。已有普通缓存也必须阻断，不补查普通 Schema 代替节点定义，不发依赖写请求。绑定检查、Lookup 目标读取和附件授权单独计数，不得为了零次调用删掉必要校验。

## 分析请求的调用次数与性能回归

按 [聚合查询规划](aggregate-query-planning.md) 写调用预算和受控 HTTP 测试，而非仅匹配文档关键字。用真实 Service 路由、现有适配器与可计数上游夹具断言：

- 同范围 count/sum/avg 等合并，多个图形复用标准结果，重复总体的同 analysisId／参数仅执行一次；不同参数、条件及范围不错误合并。新的业务查询仍读取当前值，失败不缓存成成功。
- 无权限时零业务读取；请求内复用保留真实开始与结束复核，身份／权限／Schema 改变后丢弃结果。故障注入删除最终复核后测试应失败；只返回允许的假守卫不能过关。
- Service 已有跨请求元数据复用时，另核对命中后不重复读取、显式访问恢复重取、不同身份及代次隔离。保留必要复核，每次独立执行聚合读取新值。缺少代次／会话保留原路径，客户端代次不授予匿名访问。
- 元数据失败及刷新竞态、单个／全部等待者取消、共享工作中断、正常完成不 abort、Set-Cookie 不入共享响应缓存；普通资源拒绝与整份身份失效分别处理，业务网络重试不破坏其他合法页面。
- 唯一聚合与分页数、最大在途量、必要字段补读、超时及总分组预算均可观察；不因输入万条就逐记录／逐部门扩张请求，不以无限并发或全量浏览器下载通过测试。

将同口径真实接口答案、顺序耗时、生产构建页面和并发／高基数压测分开记录；本地 preview 的身份链路不同，不能直接与线上 published 请求数／耗时混算。性能优化前后保留原业务结果、NULL、单位、完整性与权限错误合同。

## Suggested commands

For new Make Apps and explicit runtime migrations, use the `make-app-runtime` baseline (Node.js `22.20.0`, Corepack `0.34.0`, and `pnpm@10.20.0`) and actual package names. Existing Apps retain their declared runtime during Service work. Common examples:

```bash
corepack pnpm --filter <service-package> test
corepack pnpm --filter <service-package> build
```

When route docs changed, also run any UI/service integration tests that consume `apps/docs/api.md` or generated API clients.

## Common regressions

- route behavior changed but `apps/docs/api.md` stayed stale
- Service started reading `apps/dsl/**` at runtime because schema API was missing
- UI candidate dropdowns were backed by local demo arrays
- Schema normalization replaced missing `createFields` with `fields`, silently exposing visible-only fields on create
- Schema cache reused a permission-trimmed field set across principals or kept stale create fields after permission refresh
- record detail route called list and returned the first row
- Preset PATCH replaced the full object and erased a sibling sort/filter/group dimension
- records accepted a syntactically valid field that runtime schema did not mark `capabilities.sortable === true`
- Make adapter errors were swallowed and returned `{ ok: true }`
- `qfei_relation` partial update cleared unrelated lookup relations
- file route forwarded `fieldKey` when backend expects `field`
- signed download URL query was logged
- image preview used raw Make `/data/v1/download/**` URL and failed because `<img src>` cannot attach `Authorization`
- Service-side file download token was used without first validating the browser App session
- Service route mixed auth/session handling with business API code
- Service route called `makecli` for runtime records, which fails in online containers
- Service adapter dropped the request `Cookie` / login context before calling published gateway `/make/data/v1/record`, or used makecli token outside the local-preview branch
- runtime build or port rules were added here instead of `make-app-runtime`


## 筛选表达式无损透传

记录 filter.expression 与 Entity Preset filter.expression 必须保留表达式原文及括号，不解析、扁平化、去括号或重写 CEL。对非空表达式不要 trim 后覆盖原值；只可用 trim 判断是否空白。测试 Preset PATCH → Make → GET 与记录查询 payload 的原文相等，包含双层条件组括号。编译错误不是空筛选，不应由 Service 兜底为全量查询；宿主先停止失败请求。筛选生成、回显、结构错误和版本门槛交接 make-app-filter 的 [无损回显合同](../../make-app-filter/references/roundtrip-and-errors.md)。filter 与 groupFilter 仍独立透传。

## 业务草稿与默认值的专项验证

变更涉及这些能力时，按 [业务草稿验收](business-record-drafts.md#验证与交付) 补宿主行为测试；不能用文本关键词断言替代以下行为：未启用对象不受影响；Record URL/Target/body 正确；缺必填草稿允许、非法非空值拒绝；转正常完整校验及原 ID 复用；单元格/批量/附件保持状态；权限、锁、流程限制、确定失败可重试及未知写入保护。

数据夹具包含正常、草稿、历史 null、未知、无权及关联草稿；检查正式聚合、分母、分页 total、分组/叶子、导出、选择预检/执行、直接动作、回调与缓存失效。默认值检查缺 key、显式 null/空值/0、更新不补、历史读取不补、对象/数组独立副本、普通与 START 元数据保留和拒写。没有执行真实后端/浏览器/外部消费者验收的项明确列为未验证。

TASK 管理字段、草稿引用及三种保存意图的最终 JSON 按 [草稿宿主验收](draft-host-verification.md) 接入真实宿主，不用纯内存对象断言冒充已发出请求。
