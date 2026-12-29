# Service principal permission

Use this reference for the current principal permission Service route and IAM response interpretation.

## Contents

- UI-Service endpoint
- IAM request
- [权限点精简](#权限点精简)
- Identity and forwarding
- Response and field access
- Failure behavior

## UI-Service endpoint

Expose for Service-fronted Apps:

```text
GET /api/make/app/principal/permission
```

Call it through the host auth/API adapter, usually `auth.api.get("/app/principal/permission")`. Do not call IAM directly from UI. Keep a legacy `/api/principal/permission` route only when the deployed host contract requires it.

Keep the Service route thin: log safe entry context, derive request context, and call the IAM adapter. This is a direct Make proxy: when the IAM request completes, preserve the upstream HTTP status, response body, and Content-Type unchanged for every status, including 2xx, 4xx, and 5xx. Do not map an IAM failure to a Service error envelope, replacement status, or generic message such as `Make request failed (403)`.

## IAM request

Call Make IAM through the gateway:

```text
POST <gateway-origin>/api/make/iam/v1/principal/permission
X-Make-Target: MakeService.GetResource
Content-Type: application/json
Accept: application/json
```

Default body:

```json
{
  "scope": "make://<tenantId>/meta/app/<appKey>"
}
```

Do not add a tenant-root scope or platform permission filter. Keep the scope-only request unless the following equivalence checks pass.

## 权限点精简

先按 App 逐项盘点菜单、动态路由、字段、操作、提交白名单、Service、分析、独立页面等实际消费者。对照 [决策清单与行分类](permission-boundaries.md#permission-row-selection) 和随包 `permission-registry.mjs`。启用导出、附件或自定义功能时核对其真实授权来源，不从功能名称猜权限点。平台管理能力不属于本查询。

**仅在下列条件全部成立后**，由 Service 在可信配置中固定所需业务权限点的并集。浏览器进入时一次查询，不按菜单或按钮拆请求。后续业务确需首次未覆盖的权限点时，由 Service 按该业务的可信合同[补查](../../make-app-service/references/request-reuse.md#按需补查)，重新核对过滤等价性及通配拒绝。保留各 Service 请求的独立授权。UI 入口保持不变，不接受浏览器指定的范围、权限点或表达式。例中七项只覆盖当前标准普通对象决策，不是所有 App 的固定清单。`permissionKeys` 可以是宿主适配器内部选项，IAM 的实际请求字段是 `filter.expression`。

<!-- app-permission-filter -->
```json
{
  "scope": "make://<tenantId>/meta/app/<appKey>",
  "filter": {
    "expression": "permissionKey in ['meta.entity.read', 'meta.field.read', 'data.record.read', 'data.record.create', 'data.record.update', 'data.record.delete', 'data.record.bulkUpdate']"
  }
}
```

1. 确认目标 IAM 版本、存量数据及实际网关都支持该查询，过滤前后授权语义相同。`in` 是精确匹配。若存在字面 `data.record.*`、`*.record.update` 或 `*.*.*` 等通配允许或拒绝，单列精确键会漏行。例如更新允许与通配拒绝并存时，丢失拒绝会错误放行。不能只凭新写策略会展开通配符就认定历史结果也已展开。
2. 核实过滤不会隐藏必须失败的异常输入，包括非法键、不可分类资源、缺失字段映射。用同一可信上下文与固定数据，分别通过真实适配器处理全量和候选响应，比较主体、scope、所有消费点的允许与拒绝、字段状态集合、脱敏、提交白名单和错误处理。覆盖多角色、不同对象、App／实体及通配资源、显式拒绝、具名与通配字段、多值、空授权和撤权。验证失败仍关闭受保护内容，不能用字段集合或授权行数代替决策对照。
3. 以目标服务保证和全量对照共同证明等价，单个账号或样例一致不够。未证明等价、版本不明、策略格式或消费范围改变时，保留原 App 范围查询并记录原因。显式拒绝、畸形行导致的失败与合法空授权分别比较，不能只看两次按钮是否都隐藏。对照在测试中进行，线上不双查，不在过滤请求失败后自动放宽或重试。保留原始返回及安全错误链。冷、热路径分别测传输字节和延迟，响应行数减少不保证耗时下降。

启用前按 [固定过滤验收](principal-filter-verification.md) 留存部署保证和宿主对照证据。自动对照覆盖其中的固定字面量和固定权限点通配展开两种写法。不得通过精简权限判断、替换消费者或忽略审计退出码来获得通过。

核验依据为 IAM `apps/decision/impl/service.go` 的精确键提取、`repository.go` 的策略条件下推及 `apps/policy/impl/service.go` 的写入展开逻辑（核验版本 `6fcb7d1`）。它们能说明参数能力，不能证明目标部署和全部存量策略的等价性。

Published IAM uses `/api/make/iam/**`; do not rewrite it to `/make/iam/**`. Other published Service-to-gateway Meta/Data/Auth paths may use `/make/**`, while local preview uses the host public `/api/make/**` contract.

## Identity and forwarding

Resolve `appKey` from trusted runtime config such as `MAKE_APP_KEY`, never from browser input.

Resolve `tenantId` from trusted config, trusted request context, or an authenticated current-context request using the same login context. Parse known tenant/org fields or a trusted Make scope.

If tenant resolution already consumes current-context, follow `make-app-auth/references/service-fronted-mode.md#current-context-consumption`. Its legacy Mock claims cannot replace IAM rows or authorize objects; this principal route returns the actual IAM result.

Forward the established login context:

- Cookie for cookie sessions;
- Authorization only when the host already uses bearer auth;
- `X-Make-Target: MakeService.GetResource`;
- trusted tenant/operator headers when available;
- derived `X-Forwarded-Host` and host-correct `X-Forwarded-Proto`.

Never log Cookie, Authorization, token, API key, or full signed URL values.

## 核对授权范围

`/principal/permission` 仍原样转发 IAM 已完成的响应。Service 内部用 IAM 做业务决策时，核对返回的 `scope` 与本次可信请求完全一致。UI 消费端也要独立核对。实际会话、主体和授权代次必须仍然有效。保留非空字符串 `principal` 原值用于[同一会话的变化检测](ui-permission-runtime.md#refresh-generation)，不能据此授予权限。若平台合同明确了主体映射，还须校验它与当前主体一致，禁止从展示名或自行拼接的用户标识推断。

```js
// 只比较可信上下文和响应范围。完整 DTO、授权行和字段校验仍须执行。
function matchesAppScope(scope, tenantId, appKey) {
  const valid = value => typeof value === 'string' && /^[^/\s*]+$/u.test(value);
  return valid(tenantId) && valid(appKey) && scope === `make://${tenantId}/meta/app/${appKey}`;
}
```

可信租户和应用已知时，错配立即阻断，不能继续请求 Schema 或业务数据。不能用响应自身或任一授权行构造期望值。按[身份合同](../../make-app-auth/references/service-fronted-mode.md#current-context-consumption)，缺少可选 `appId` 不代表登录失败。若 UI 只能从同一会话由 Service 校验的普通 Schema 确认应用，先核对租户、规范的 App 范围和完整 IAM 数据，仅保留未生效的候选。取得 Schema 后核对应用再一并生效。缺少可信依据或结果冲突时不授权，不额外发起身份请求。

### 跨请求主体一致性

同租户、同应用、同权限行仍可能换人。按平台已确认的合同选用下列一种依据。[启动示例](ui-permission-runtime.md#refresh-generation)中的名称仅表示宿主内部判断，不能新增为 SDK 字段、请求头或 IAM 参数。

- 平台明确提供身份与 IAM 主体的对应关系时，按该合同独立取得 `expectedPrincipal`，与 IAM 原值精确比较。应有的映射缺失、无效或冲突时停止，不得转用其他分支。
- 没有这种映射时，仅在已核实登录、IAM 和实际业务请求绑定同一会话，且换人必使原绑定失效时，才满足 `continuityVerified`。不能写死为真，也不能以同源 Cookie、相同 scope 或未收到通知作证。

仅有标准 `current-context` 身份字段不足以证明绑定。缺少必要依据时，`blockMissingIdentityProof` 立即阻断受保护读写，清除不可信的授权、数据和在途工作，通过已有错误入口说明缺失的合同。不得要求重新登录、轮询或切菜单补查。已确认主体冲突时优先按换人处理。

普通读取必须关联到页面原先绑定的登录会话。即使本次 Service 身份与 IAM 均为 B，也不能将结果交给仍绑定 A 的页面。Service 按已有可信上下文独立复核，发现错配即停止后续 Data 调用，不能用客户端传值验权。若只有 Service 能发现变化，须验证现有失效信号在发布结果前使 UI 旧绑定失效。保留 IAM 代理原样透传。

已有业务合同能向 UI 提供可信 IAM 主体时，在写缓存和展示前执行下例。`owner` 是发起请求时的授权代次，`iamPrincipal` 来自本次已生效的绑定。必需的证据缺失也要停止。普通列表没有主体字段时按已验证的会话合同处理，不假定有该字段，不从记录创建者推断。

```js
function acceptReadPrincipal(owner, principal) {
  if (!owner || owner !== currentAccess()) return false;
  if ([owner.iamPrincipal, principal].some(id => typeof id !== 'string' || !id.trim())) blockMissingIdentityProof();
  else if (principal !== owner.iamPrincipal) invalidateSessionAndRequireReentry();
  else return true;
  return false;
}
```

同代次发现主体冲突时，在查询序号和页面订阅判断之前清除旧身份、权限、Schema、业务缓存和在途工作，交回认证入口。匹配仅说明主体一致，仍按原权限和时效条件消费结果。还须覆盖 [SDK 内部复查换人](../../make-app-auth/references/request-adapter.md#tests)。若换人后旧缓存仍可用，不能声明会话连续性已验证。

## Response and field access

本节定义经真实接口、权限服务及下游消费源码核实的 IAM 响应合同；字段默认态及多条结果的消费规则见 [本地权限合同](permission-boundaries.md#platform-authority-and-response-formats)。The wire success is a `{code: 200, data: ...}` envelope, not the bare identity returned by auth `current-context`. The following response uses the array shape observed through a real App Service IAM adapter (identifiers replaced):

```json
{
  "code": 200,
  "msg": "ok",
  "data": {
    "principal": "user:<principalId>",
    "scope": "make://<tenantId>/meta/app/<appKey>",
    "permissions": [
      {
        "permissionKey": "data.record.update",
        "resource": "make://<tenantId>/*/app/<appKey>",
        "effect": "allow",
        "fieldAccess": {
          "*": ["*"]
        }
      }
    ]
  }
}
```

Service forwards that envelope unchanged. At the UI request boundary, validate `code === 200`, unwrap `data` once, then validate/normalize the `{principal, scope, permissions}` DTO. SDK `auth.api` returns parsed JSON, not an automatically unwrapped business DTO. If the host's shared business API adapter already checks code and returns data, consume its DTO without a second `.data`. Do not apply either IAM parser to auth `current-context`.

Malformed or non-success IAM responses must stop permission-to-Schema loading; never default them to a successful empty snapshot. A successful `permissions: []` is authoritative absence of grants, not a transport error. HTTP denial/error payloads, including administrator contacts, stay on the established request-error/permission path. The pure `normalizeAccess` behavior suite takes the decoded DTO; it cannot prove that the UI wire boundary unwraps correctly. Also run the production-loader contract from `testing-and-audit.md`.

Consume `fieldAccess` according to [the App response contract](permission-boundaries.md#platform-authority-and-response-formats). The example above is the backend's principal-permission result; the App forwards and consumes it.

- `meta.entity.read` controls Schema-present entity navigation and its dynamic route.
- `meta.field.read` controls field structure visibility; it cannot grant business creation or update.
- `data.record.read` controls record requests and server field projection/masking; denial replaces the record-reading business content, preserving authorized navigation.
- `data.record.create` controls ordinary creation; Schema `createFields` contains create-eligible fields (`creatable|*`). `editable` alone does not grant creation. Workflow approval creation keeps its own field authorization.
- `data.record.update` plus its field state controls ordinary edit; preserve Schema `editableFields`. `data.record.bulkUpdate` and its field state control batch edit independently.
- `meta.field.create/update` exist for Schema structure operations. Neither grants business value writes.

`fieldAccess` 是 `Record<string, string[]>`。2026-10-29 经真实 App Service 在 dev/default 调用本接口观察到 `{"*": ["*"]}`；权限服务的 `PrincipalPermissionItemResponse` 也声明 `map[string][]string`，`mergeFieldAccessValues` 保留全部命中值并去重，不再按状态优先级覆盖。旧字符串仅作为历史兼容输入归一为单元素数组，不能反过来限制当前响应。

| 检查维度 | 数组成员要求 |
| --- | --- |
| 普通创建字段 | 包含 `creatable` 或 `*` |
| 普通更新/批量更新字段 | 包含 `editable` 或 `*` |
| `meta.field.read` 的字段结构可见性 | 包含 `readonly`、`editable`、`partialMask`、`fullMask` 或 `*`；仅 `creatable` 不补普通可见性 |
| Data API 的业务值读取 | 下游按 `readonly` 或 `*` 判断，并执行投影、脱敏和行条件；不由前端自行重建数据权限 |

合法成员为 `* / hidden / readonly / creatable / editable / partialMask / fullMask`。纯权限模型保留数组，可按首次出现顺序去重；接口透传层保持原响应。不能 `String(array)`、`join()`、取首项、选“最高优先级”或要求全部成员都允许。`["readonly","editable"]` 保留编辑能力，`["readonly","creatable"]` 可创建而不可编辑；只有 readonly/hidden/mask、没有对应写能力的字段仍不可写。`*` 只用于当前匹配操作，不代替其他操作、Schema 或宿主能力。

脱敏成员必须保留给展示链路，不能把能力判断结果改写成未脱敏原值，也不能把脱敏占位直接作为编辑原值提交。该接口不能替代具体请求的最终行级授权。未知成员仍按合同不支持处理，保留原响应并反馈，不能按字符串真值自动放行。

同一 App/对象/操作命中多条结果时，先处理该操作的显式 deny，再消费 allow 中返回的字段能力。具名字段值存在时收集所有适用结果中该字段的数组；不存在时收集 `'*'` 基线。按上表的成员资格判断，不能按响应顺序选择一条，也不对不同状态重建优先级。保留原始结果，不产生新权限或合并策略配置。

Do not make the UI readiness transition depend on every row returned by IAM. Apply the deterministic selection table in `permission-boundaries.md` before strict row validation: only clearly unrelated rows may be ignored, while selected and unclassifiable rows fail closed. Ignored rows must never grant or deny App access or block the subsequent Schema request. Keep the Service request App-scoped; local response selection is not a reason to add a tenant-root scope or upstream platform permission filter.

所有适用 allow 的字段 map 都为 `{}` 时，Meta 的 principal 消费链把它视为不额外限制，仍以对应 Schema 集合和宿主能力为上限。非空 map 中未列字段且没有 `'*'` 时，不自行补 editable；一个空 map 也不能覆盖其他结果的具名字段限制。此默认只用于 principal + Schema 的应用消费，不照搬到 Data API 的 `/decision/plan`：实际数据请求仍由后端逐字段校验。见 [字段边界](permission-boundaries.md#independent-field-dimensions)。

For selected current-App business rows, a missing `fieldAccess` property is an incomplete response, not `{}`; fail closed instead of inserting an empty map. Explicit `null`, a non-object, an array used as the entire map, a blank field key, an empty state array, a non-string member or an unknown state stops the snapshot at the consuming validation/normalization boundary, with visible feedback rather than successful empty grants. Known multi-value arrays are valid. The Service proxy still forwards the original response. Do not discard a malformed selected row while keeping sibling allows. Reject invalid effects, non-three-part permission keys, arbitrary namespaces or wildcard tenant/App resources instead of guessing intent. Pure normalization of null/primitive payloads or rows and non-array `permissions` denies without throwing; the loading boundary reports the invalid response.

The Service preserves resources such as `make://<tenantId>/*/app/<appKey>`; UI segment matching treats that namespace wildcard as the same current App family represented by response scope.

## Make App consumption boundary

聚合由权限后端完成。Make App 的 Service 透传结果，UI 按当前 App 的权限和 Schema 更新页面、控件及提交字段。不在这里实现 Console 配置校验、策略合并或记录级字段配置判断，也不增加决策接口调用。业务 API 的真实拒绝按现有错误处理链路展示。

## Failure behavior

When IAM returns a response, return its status, Content-Type, and body unchanged so the UI receives the real backend result, including its error code and message. UI must still fail closed: clear protected access, avoid protected reads/mutations, invalidate permission-dependent Schema, and render a visible retry/error/forbidden state from that real response. Only a transport failure with no IAM response may use a documented Service-generated error.

业务字段编辑遵循 [统一规则](permission-boundaries.md#业务数据编辑统一规则)：单条更新使用 `data.record.update`，批量使用独立的 `data.record.bulkUpdate`，并校验该操作返回的字段访问态。`meta.field.update` 只用于字段结构变更，不能作为业务数据编辑授权或兜底。前端控件、提交白名单与 Service 写入校验必须一致，覆盖 readonly、hidden、脱敏、显式拒绝及撤权，禁止通过管理员或扩大为 `*.*.*` 绕过。
