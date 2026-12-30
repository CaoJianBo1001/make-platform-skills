# Testing and audit

任务节点办理另按 [审批验证矩阵](../../make-app-approval/references/verification.md) 验证：普通 Schema/entity 已省略、但 bpm-task 的 data.formMetadata 返回且当前节点授权的字段可展示并通过任务动作保存；节点定义返回的未授权字段不可进入任务 UI/补丁，普通 CRUD 仍拒绝越权，普通 Schema 缓存不被替换；RETURN 空补丁且不上传，Lookup 保持任务字段格式。任务预上传用 TASK 节点字段定义校验类型。当前 starter 撤回与节点办理、普通 IAM 审计分开，不能要求通用权限函数返回节点授权。

本文件的 `createFields`/IAM 字段集合用例和通用权限一致性适配器验证普通新建。有效审批新建按 [make-app-approval](../../make-app-approval/SKILL.md) 单独增加 UI/Service 启动字段一致性测试：普通集合没有但启动配置授权的字段仍应显示并保存，启动配置的 field key 从同次 data.formMetadata 匹配定义。不得将普通场景的“字段不在 createFields 就不能创建”当成审批分支断言，也不得删除原普通权限回归来通过审批测试。应用、对象、操作资格和关联目标权限仍需共同覆盖。

任务 form 聚合允许已完成且无动作的任务只读访问；Lookup 的辅助目标定义不进入可见/可编辑字段集合。每次任务 lookup-options 搜索/翻页都重查节点授权，撤权后不读元数据或候选；只解析当前字段，仍检查关联目标对象/显示字段/记录读取。不能用普通源字段 IAM 门禁替代节点权限，也不能因为节点可编辑就放宽目标数据权限。

审批测试还应覆盖普通 `createFields` 缺少但启动配置允许的 Lookup/File：Service 对源字段使用最新启动配置，Lookup 目标仍须可见且存在，File 只在已确认预上传合同下提交；审计普通字段交集时不得把这一审批分支判为缺失 `createFields` 的违规创建。

Use this reference before implementation and before reporting permission work complete.

## 验证命令与安装路径

本地验证先定位当前安装的 `make-app-permission` 目录，将 `<skill-dir>` 替换为该目录的绝对路径；`<project-root>`、宿主适配器及配置文件参数也使用实际绝对路径，保留引号。下文的本地命令可从宿主工作目录运行，不要求克隆 Skill 源仓库。适配器继续调用宿主生产代码，不复制权限判断。

接入项目测试／CI／发布门禁时，按 [Host gate integration](#host-gate-integration) 将工具纳入项目或使用版本化依赖，不能把本机安装路径写入可移植门禁。

## 新项目首次验收

1. 固定本次 Skill 来源、SDK 实际锁版和审计脚本版本。复用旧模板也要按当前[认证启动](../../make-app-auth/references/sdk-integration.md#startup-shape)和权限合同验证。未登录、启动拒绝或身份无效时，不请求 IAM、Schema 或业务资源。
2. 从真实 SDK → 共享请求层 → 权限加载器 → 普通 Schema 或固定页面能力 → 首次业务读取逐层核实。下方响应套件在 SDK 请求边界注入，不要直接替换负责编码、错误分类和解包的共享请求层。另按[认证测试](../../make-app-auth/references/request-adapter.md#tests)在真实共享封装下方注入网络故障，保留生产 Trace 和 SDK 配置。验证启动拒绝后手动恢复、登录成功原地重载、复查换人及迟到拒绝。
3. 先用最小授权账号或受控响应验证桌面和手机导航、直接地址、字段与列表的授权和撤权。按[请求计数](../../make-app-service/references/request-reuse.md#验收矩阵)验证菜单往返和失败恢复。分开记录原始静态审计、运行结果和未验证项，模拟响应不代表真实租户验收。

明确限定的只读项目仍可能命中通用的写入检查。核实 UI 和 Service 均无对应写入口，用负向测试验证无法写入。禁止为消除诊断补造写操作或授权，保留原始失败和退出码，单独记录适用范围及证据。

## Service and Schema tests

- Principal permission route, App scope, IAM `/api/make/iam/**`, target header, login forwarding, tenant resolution, errors, and runtime-mode scopes.
- Keep the established trusted-tenant path without adding an auth request. If it already consumes current-context, run [the auth conformance suite](../../make-app-auth/references/service-fronted-mode.md#current-context-consumption) (`current-context-conformance-suite.mjs`) against the production Service handler. For a verified fixed filter, supply the same paired evidence and independent target.
- Test frontend startup auth → actual IAM → Schema by response type, not HTTP 200 alone. Invalid IAM stops Schema; legacy Mock `app_admin` claims with empty IAM rows cannot grant object access.
- Use a bare successful current-context fixture and a complete IAM `{code:200,data:{principal,scope,permissions}}` fixture. Keep Service passthrough assertions byte-for-byte; at the actual UI request adapter prove code validation and one-time unwrap, valid empty grants, malformed success failure, and retained 401/known403/503 errors with administrator contacts. A DTO-only helper test does not cover this boundary.
- 在真实授权入口注入另一租户、同租户另一应用的整份 IAM，授权行也改成对应范围。已知错配时 Schema 请求为 0。若应用绑定只能在普通 Schema 返回后完成，错配时不发布候选。两种路径都要求业务请求为 0。保持旧请求在途切换身份，首帧、迟到成功和迟到失败均不得出现旧内容。
- Principal permission route preserves every completed IAM response's HTTP status, Content-Type, and body unchanged, including 2xx success plus 4xx/5xx errors; only a no-response transport failure may use a documented Service-generated error.
- Preserve and normalize `fields` and `createFields` independently across Service, shared types, and UI adapters.
- Missing/null/invalid `createFields` becomes empty and never falls back to `fields`.
- Ordinary update preserves and consumes `editableFields`; bulkUpdate does not borrow the single-update field set.
- Permission-trimmed Schema cache/in-flight work is isolated by principal, tenant, App, and access generation.
- Permission refresh invalidates or reloads Schema before protected page data.
- Lookup source resolution uses visible `fields`, then `createFields`; target display fields remain visible-only.

## Permission model tests

Cover documented permission-key/resource matching and deny behavior. Consume the backend results according to the response contract; do not implement resource priority or policy aggregation in the App, and do not derive platform semantics from historical adapter expectations. Prove that a named entity grant does not leak to another entity. Exercise every row-selection-table outcome: malformed tenant-root and other-App rows remain ignored; a malformed unsupported current-App key such as `data.record.export` remains ignored; a malformed supported current-App key fails closed; and an unclassifiable resource fails closed even when its key is unrelated. Add adversarial rows for invalid effects, non-three-part permission keys, missing/non-App scope, an independently supplied App resource that conflicts with scope, arbitrary namespace, wildcard tenant/App resources, missing `fieldAccess`, explicit `null` fieldAccess, invalid containers, blank field keys, empty state lists, unknown states, and mixed non-string state lists. A malformed selected current-App row poisons the whole access snapshot; do not discard it while preserving sibling allows. Null/primitive payloads or rows and non-array `permissions` must return a denied snapshot without throwing.

Also prove that `meta.entity.read` is independent from `data.record.read`: an entity can be navigation/route-authorized while its record operation is denied, and a record permission alone cannot add an entity to navigation.

Required field cases:

| Case | Expected |
| --- | --- |
| Metadata read only | visible structure; no business create/update grant |
| `data.record.create` + createFields + create-eligible state | ordinary create permitted, including invisible create-only fields |
| `data.record.create` deny | operation and ordinary create fields denied |
| `data.record.create` allow + metadata read deny | create-only field may remain creatable in createFields |
| `data.record.update` + visible field + editable state | single edit permitted without meta.field.update |
| `data.record.bulkUpdate` only + bulk editable state | batch edit permitted; single update denied |
| `data.record.*` / `data.*.*` | matches real record operations, respects field limits and deny |
| metadata update only | no business edit grant |
| only readonly / hidden / partialMask / fullMask, without the operation's write member | writes rejected |
| explicit operation deny / revoked grants | no UI request and no Service write |
| all applicable field maps empty, with operation allow | principal adds no extra field restriction; UI and Service still enforce Schema and host capabilities |
| nonempty maps without requested field or wildcard | no field grant; never synthesize editable |
| named field values plus `'*'` baseline | use applicable named values; use wildcard only if no named value exists |
| selected row missing the entire field map, including beside a valid allow | invalidate the snapshot; no UI submit or Service persistence |
| compatible exact and wildcard results coexist, in either order | field stays available; UI submit and Service write succeed |
| named readonly/hidden/mask without editable, beside a wildcard grant | named members control the field; stale UI and direct Service writes cannot persist |
| readonly and editable coexist, either in one array or separate applicable results | edit capability remains; no obsolete priority reduction or first-result-only check |
| principal `{"*": ["*"]}` | preserve through Service/UI loading; operation and field helpers accept it; UI submit and Service write still enforce Schema bounds |
| single-element readonly/hidden/mask arrays | preserve the member restriction; reject injected or stale writes |
| `["readonly","creatable"]` vs `["readonly","editable"]` | first permits create only; second permits edit only; both preserve structure visibility |
| known multi-value arrays with hidden/mask members | preserve all members and evaluate operation capability; backend projection/masking remains effective |
| Schema collections vs principal fieldAccess values | consume each response contract separately; do not reject valid IAM arrays |

协议核对依据（2026-10-29）：真实 IAM 调用确认数组形态；PermissionService 的 `PrincipalPermissionItemResponse`、`mergeFieldAccessValues` 及多值响应测试确认保留/去重；共享 `PermissionFieldAccess` 与 Meta/Data 的字段消费代码确认按能力成员判断。当前 UI/Service 回归须覆盖相同数据经真实加载器、权限模型和提交边界，不以文档关键词或假造最终单值代替。权限服务 `c1d92d5e`（同字段实现也见 dev `3b052dc6`）、make-base dev `868d834b`、Meta dev `15bb4826`、Data dev `ed30755a` 为本次核对版本；这是证据记录，不要求应用访问源码仓库。

## Page and payload tests

- An entity with `meta.entity.read` and readable `meta.field.read` fields but without `data.record.read` remains in authorized navigation, but its whole record-reading business content is replaced with resource feedback. Assert that the business title, search/toolbar, statistics, table headers, forms and dialogs are absent, with no records/detail/pagination request. Cover a card/non-table layout as well.
- A missing `meta.entity.read` hides the navigation item and blocks the dynamic object route even if `data.record.read` or `meta.field.read` is present.
- A classified object-wide read 403 or an object-level `data.record.read` revoke removes the entire affected record-reading subtree and cached records/counts/selections. Keep authorized navigation and the global identity header, ignore late responses and verify that page unmount does not reset denial or restart requests. Disabling only the records query or emptying only table rows is insufficient. Unknown 403/401/service errors do not become permission denial.
- 按[拒读范围](scoped-route-feedback.md#识别拒读范围)分别验证普通 Schema 缺对象、仅对象读权撤销、单条 404 和写入拒绝。单条拒读还要覆盖在途分页、跨页全选与批量提交，确认首次渲染即移除被拒目标，其他合法记录和另一对象的同号记录不受影响。切菜单或刷新列表不能清除拒绝。
- A create-only invisible field renders and submits in create mode only.
- A field outside `createFields`, or a non-create-eligible field in the data creation decision, is absent from create.
- Create operation with zero fields keeps the entry, shows “暂无可新建字段”, and prevents unsupported empty submission.
- Create entry/handler depends only on current `data.record.create`; create field sets depend on current `createFields ∩ data.record.create 字段状态`.
- Edit remains visible-first, checks the record operation and its field state, and uses `editableFields` for single update only.
- ID/audit fields are absent from create; ID fields are also absent from edit forms, cell editors, and update payloads; audit fields remain editable when visible/update-authorized.
- Persisted-record-only `Make.Field.File` is absent from create render/required/payload; an explicitly implemented pre-upload/direct-create contract may include only its backend-approved attachment array without a `recordID`. Read/edit behavior stays independent and follows visible fields, update permission, and the host edit capability.
- `Make.Field.Lookup` candidate requests use the dedicated option route without exposing invisible target fields. Create sends `{ data, relations }` and Service validates `relations` before synthesizing `qfei_relation`; edit sends authorized `values` to the snapshot-preserving `lookup-relations` route. Neither path accepts a client-supplied partial raw `qfei_relation` or a Lookup key hidden in ordinary `data`.
- `field.validations.isRequired` and type validation apply only to rendered authorized fields; `required` is a derived UI-control prop, not an alternate Schema metadata key.
- Submit recomputes the current allowlist and removes DevTools-injected/stale/unauthorized values.
- Permission or Schema failure fails closed.
- Permission and permission-aware Schema request failures, including permission 首次加载失败, keep safe `kind/status/title/description/traceId` in Provider state and render the shared error card with a visible valid Trace ID when one exists; the failed load never exposes protected data. Follow `make-app-observability` for the real AppShell visibility test.

## Refresh tests

PC 和手机均按[请求次数矩阵](../../make-app-service/references/request-reuse.md#验收矩阵)测并发挂载、菜单往返、浏览器重载、换主体和拒绝后显式恢复。区分错误业务码、畸形响应、拒绝和成功空授权。覆盖仅可创建、零可填字段、可见不可编辑及批量独立权限。启用过滤另做[全量对照](service-principal-permission.md#权限点精简)。

- 普通业务刷新按当前条件取新值，旧响应不得回填。有效结果已覆盖时，浏览器 App 权限和普通 Schema 各新增 0 次，Service 仍须按原合同复核。分开验证[按需补查](../../make-app-service/references/request-reuse.md#按需补查)和已拒绝时零重试。普通刷新按钮不得触发访问恢复。
- [恢复访问](ui-permission-runtime.md#refresh-generation)先停用旧授权、使旧 Schema 失效。暂停权限请求时不得发 Schema 请求，暂停 Schema 时不得发布新权限。两次响应均核实身份和代次，成功才原子发布。等待或失败时受保护读写均为零。旧请求的迟到响应和清理不得影响新一轮。
- 不预先通知换人。保持租户、应用、授权行和记录 ID 相同，只换主体并用不同值标记结果。按[跨请求主体一致性](service-principal-permission.md#跨请求主体一致性)分别在身份与首次 IAM 之间、重新检查时、普通业务刷新和首次切到未缓存对象时切换。已知错配后依赖请求为 0，返回旧菜单也不能命中旧缓存。检查首帧、页头、列表与详情，禁止跨主体写入缓存。另测同主体恢复、失败后重试及旧响应晚到。正常切菜单不得增加身份复查。
- 宿主只验证适用的主体绑定合同。用标准登录成功但缺少绑定依据作对照，首次授权和普通读取都须阻断并清理，重登和额外身份请求为零。已确认换人时清理旧会话并交回认证入口。记录业务复核、失效信号与 UI 清理的时点。
- 成功后重算资格，新增创建和读取字段可用。撤销新建或编辑须关闭对应入口，撤销读权须替换读取内容及子组件，保留已授权导航和独立创建。撤销对象元数据权限时还须移除对应导航。仅操作被拒时保留允许的草稿输入，不重放写入。
- 保留对象读权，仅撤搜索字段，按[字段拒读](scoped-route-feedback.md#字段拒读)做范围对照。原查询判断返回 `false`、`'false'` 或 Promise 时自动读取均为零。范围不明时，只有当前对象和代次可手动复核。

`access_reload_requires_review` 将普通刷新误调访问恢复、路由依赖、无依赖或重复加载的 Effect、随导航重建的 Provider 列为 `REVIEW_REQUIRED`。静态检查可能漏掉别名、祖先重挂载或库内重取，也可能命中互斥分支。即使静态通过也须核对宿主调用记录。

## Audit

固定业务页面缺少可识别的跨层证据时，先按 [固定页面验收](fixed-service-verification.md) 核对范围、实际入口、拒绝与显式恢复，再决定是否传入 `--fixed-service-adapter`。多对象首存要按实际明细数逐对象撤销创建字段。选择整页刷新恢复的宿主须验证原页停留、导航和新页冷启动三个阶段，并检查每次挂载的表格实例释放。菜单、行源与请求头证据只覆盖实际验证的渲染点和请求。动态实体页面、未覆盖的调用和未证明的权限过滤不得借用固定页面结果。实际会执行的模块须经过审查，不能通过 JSON 配置指定。

按[验收结论](#completion-rule)核对原始输出与退出码。`--strict-warnings` 将未解决的警告计入 `strict_warnings` 失败，原诊断保留。

权限点精简按[固定过滤验收](principal-filter-verification.md)核对最终出站请求。浏览器传入范围、权限点或过滤条件报 `untrusted_permission_filter`，来源或过滤未核实报 `permission_filter_requires_review`。对单一固定表达式或可验证的固定权限点展开使用 `--filter-adapter` 验证[全量对照](service-principal-permission.md#权限点精简)，对照失败阻断。独立业务查询的过滤不属于 IAM。跨文件别名和动态传输还须核对真实请求。

本地执行

```bash
node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"
```

For a nonstandard layout, pass `--config <json-file>` (relative paths resolve from the audited project root):

```json
{
  "uiRoots": ["clients/browser/src"],
  "serviceRoots": ["services/api/src"],
  "sharedRoots": ["packages/access-core/src"],
  "symbols": {
    "PermissionProvider": "AppAccessProvider",
    "canCreateEntityField": "canCreateField"
  },
  "createCalls": [{"name": "saveBusinessRecord", "argument": 1}]
}
```

沿 UI 和 Service 的生产导入核对实际源码目录。只配置与默认值不同的项。默认共享目录为 `apps/packages/permission-runtime/src` 和 `packages/permission-runtime/src` 中存在的目录。`sharedRoots` **替换**该列表，须列全在用的共享权限目录，不能漏掉仍在使用的默认目录。共享代码并入 UI 扫描，不能替代 Service 检查。

Directory and symbol names are host choices, not permission requirements. Symbol keys may be PermissionProvider, refreshPermissions, canUseEntityOperation, canCreateEntityField, canReadEntityField and canUpdateEntityField; values are actual identifiers. Mapping only enables code recognition, never grants access or skips a check. Unknown keys/options and nonexistent directories fail with usage errors. Tests, stories, fixtures and build output are excluded even under configured roots.

`createCalls` identifies actual UI write boundaries, not trusted payload builders. Each entry has a call `name` (identifier or dotted member), zero-based payload `argument`, and optional DTO `property` such as `data`. Defaults are `createRecord` argument 0 and `createMakeEntityRecord` argument 0/property `data`; a configured name replaces that default signature, other names add boundaries. For `createRecordForApproval(entityKey, payload, relations, key)`, configure `{ "name": "createRecordForApproval", "argument": 1 }`. Unknown options, duplicate names, invalid indices and configured names with no actual call fail; no check can be skipped by configuration. A project with no recognized create call cannot pass by merely defining a builder elsewhere.

For a strictly read-only Make App (zero business-record creation, update, bulk update, deletion, or record-attachment write paths in both UI and Service), declare `"recordWriteMode": "read-only"` in `--config <json-file>` instead of inventing dead write stubs or bypassing the audit:

```json
{
  "recordWriteMode": "read-only"
}
```

`"recordWriteMode"` accepts `"read-write"` (default) or `"read-only"`, and `"read-only"` cannot be combined with `createCalls` (exit 2). This is not a check-skip option and operates in three states over **raw** (pre-symbol-alias) non-empty UI and Service runtime sources (`readonly-write-surface-audit.mjs`):

- `WRITE_FOUND` (exit 1 `FAIL`): any business-record, approval-mutation, or record-attachment write surface is detected in UI or Service (record/approval write routes including sub-routers, Make Data/Workflow write targets or methods, adapter/repository write calls and aliased imports, HTTP write requests, active JSX/CanvasTable edit props or events, and static/dynamic runtime `@qfei-design/make-app-actions` imports). The audit emits `read_only_host_has_write_surface` with file/line diagnostics and retains all CRUD write checks.
- `UNPROVEN` (exit 2 `REVIEW_REQUIRED`): no definite write was matched, but an unresolved write candidate exists on a tracked boundary (such as an unresolved route/HTTP URL, unresolved options/Make target on `/data/v1`, or unresolved JSX spread on a record table). The audit suspends CRUD write-existence failures during review so the candidate diagnostics remain distinct, exits nonzero (`2`), and never auto-passes (`read_only_write_surface_unproven`).
- `VERIFIED_READ_ONLY` (exit 0 `PASS` when all read-side checks also pass): all covered UI and Service boundaries are verified write-free (`ui=0, service=0`) after explicitly distinguishing non-record surfaces per call (Auth/OAuth, IAM `/principal/permission`, Make Agent `/agent/v1`, Entity Preset `/preset/v1/entity`, BPM read-only queries, Analytics/read queries, and TypeScript type-only declarations/imports).

Empty or unreadable UI/Service runtime sources fail closed (`no_ui_source`, `no_service_source`, `source_file_unreadable`) and can never obtain read-only mode. Even under `VERIFIED_READ_ONLY`, all IAM proxy, `meta.entity.read` route/navigation, `meta.field.read`, `data.record.read` gating and row-clearing, Schema refresh, administrator feedback, `fieldAccess` array-semantics, and anti-footgun checks (such as rejecting any legacy `canUpdateEntityField` calling `meta.field.update` or `canCreateEntityField` missing `data.record.create`, across function/arrow/object/class definitions) remain mandatory.

优先配置真正的业务创建入口。只在已核实共享传输签名时，新增自定义 `createCalls` 项才可指定 `methodArgument`。例如 `sendRequest(path, method, body, signal)` 使用 `{"name":"sendRequest","argument":2,"methodArgument":1}`。两个下标从零开始且不同，不允许为默认创建函数配置方法下标。仅明确的 GET/HEAD 字面量且载荷缺省或可识别为 `undefined` 才排除。带载荷、动态方法、展开参数及未知写入继续检查。不得按路径猜测读写，必须用实际请求验证配置，证明夹带未授权字段会失败。只剩读请求仍缺少创建证据。

`create calls` 列出识别数 `checked`、局部过滤证据数 `filtered`、来源未证明数 `unproven` 和待复核数 `review`。`checked=0` 报 `create_call_not_recognized`，先核对目录和创建接口配置；`create_payload_unverified_call` 列出已识别调用的文件、行号和载荷参数。跨回调 `prepare → create` 仍不追踪，无法证明时保留 FAIL（退出码 1）；不能直接断言业务授权缺失，也不能据此通过验收，需结合下述生产调用链测试复核。

The audit additionally recognizes generation-based context refresh (permission → fresh Schema → atomic context publication), navigation filtered from that context's Schema, whole-content permission guards and row-clearing enabled hooks consumed by the table. The refreshing effect's dependency array may contain other members alongside its generation key, in any order; an unrelated effect cannot supply that dependency. It checks necessary boolean conditions, including parentheses and guarded alternatives: `true || readable`, inverted permissions and OR between independent required permissions cannot establish a gate. The hook's actual enabled argument must consume the gate; mentioning it in another argument does not count. A nullable context wrapper is recognized only with the corresponding context's guarded generation provider; production tests still verify actual mounting and identity changes.

按[逐表回归](#从授权判断验证到最终输入)核对实际呈现。导航支持直接 visible/enabled、当前项过滤、一层函数组件透传（同文件或相对命名导入），以及同文件或相对命名导入的已证明 Context Hook 两参包装调用（例如 `permission.canUse(entity.key, META_ENTITY_READ)`，前提是该 Context 的全部 Provider 均无展开覆盖且直接委托 `canUseEntityOperation(..., entityKey, permissionKey)`、`createContext` 初始值与单层 `??` 兜底均显式返回 `false`、且调用端 Hook 未被遮蔽或二次取值）。未使用的 JSX、被改写的集合和其他安全菜单均不能作证。共享列表沿页面、委托 Hook 和列表 Hook 的相对命名导入验证。整体卸载时核对实际挂载的 Provider、路由表、同对象守卫和子树清理。保留独立新建资格，不为通过扫描增减授权门槛。

- `delete_surface_unverified` 表示未识别到删除能力。核对 UI、批量入口及 Service 路由，用负例确认没有转发删除请求。发现删除实现仍须证明 `data.record.delete` 和提交授权。没有对应能力不得新增按钮、授权或伪造入口。缺证继续失败，不能自动豁免。

Create checking follows the configured argument through local immutable aliases, DTO properties and simple expression helpers to a consumed allowlist filter. It also recognizes a local field-driven reducer when its actual field argument is filtered and its accumulator only receives that field's key. Unused builders, same-name values in another function/file, mutated aliases, raw spreads and an always-true filter predicate do not establish a safe write. Checks include writes through local child aliases or shallow copies' shared children, and Set mutations before filtering, including optional/computed `add` calls; changing a copy's independent own property or a Set after the payload was materialized does not by itself invalidate the original payload. A prepared `{data: values}` DTO is not itself a mutation; the consuming boundary determines the result. This is a bounded static check, not a full JavaScript interpreter: unsupported builders require inspecting the actual production call chain and extending recognition with positive **and negative** fixtures, not renaming application code or planting keywords.

For a conditional payload such as `approvalConfig ? sessionData : ordinaryFilteredData`, local analysis may prove only the ordinary branch. The tool reports `REVIEW_REQUIRED` with exit 2 rather than PASS. Keep that result separate from the manual review: trace the session's real input filtering and configured create call; exercise both branches through production UI/Service code with extra, hidden and read-only inputs; assert the exact outgoing payload and zero forbidden writes. Confirm that bypassing each filter makes those tests fail. Do not intersect approval fields with ordinary IAM just to satisfy the scanner. A manual review may resolve the identified branch with evidence, but cannot turn the CLI result into an automated pass; an unattended CI gate must keep the nonzero result until its recognizer and production contract are supported. Exit 1 denotes audit failure; exit 2 also denotes usage/configuration errors, which must be corrected and cannot be manually waived.

An imported transform that receives a filtered field list (for example attachment preupload) is also unproven locally. Merging its result with filtered data requires review of the actual transform and its outgoing keys; an unused allowlist or merging raw form values still fails. Exercise unauthorized attachment values as well as allowed values, assert zero uploads for excluded fields, and ensure a transform that enumerates all input keys makes the production-backed test fail.

本地审计与[项目默认门禁](#host-gate-integration)使用同一配置和适用的适配器。核对输出中的 `sources` 和真实调用链，保留补扫前后的诊断及退出码。扫描到权限键不能证明该权限已在页面生效。项目内的工具副本不会自动更新，更新后重跑审计、权限与响应合同及页面测试。

The audit should fail on outbound IAM request filters containing `make.platform.*`, including a platform-key array assigned to a local variable and then passed directly as `body`/`payload`/`request.permissionKeys`; missing `meta.entity.read` dynamic-route or navigation gates; field-column lists computed from `data.record.read` instead of `meta.field.read` through direct props or derived variables; missing empty/cleared rows after a record-read revoke; missing create permission helpers; business create/edit helpers using metadata write keys or unregistered permission keys; missing/overwritten `createFields`; `createFields ?? fields`; `editableFields` used for creation; create fields built from visible/editable sets; unfiltered create payloads; operation entries tied to field count; permission-only refresh without Schema refresh/invalidation; and obvious field-access state-array coercion through `String(...)`, text helpers, template interpolation, `.toString()`, or `.join()`. Whole-content early returns/conditional mounts are valid resource guards, not column-authorization failures. Response-side filtering of surplus platform rows is allowed. A positive navigation, route, or row-clear signal must be consumed by that same surface: a `ProtectedRoute` must be returned by the dynamic object route and use its resolved entity key, and an explicit empty row branch must occur on a Table/Grid/Canvas row prop or flow into it. Unrelated guards, entity filters, row props, store clears, or page components do not satisfy the gate.

The edit-key audit inspects actual call arguments and ignores comments, inert strings, logging arguments and built-in error messages; it is not complete alias or cross-function data-flow analysis. Run the behavior and write contracts as well.

The audit is heuristic. Its stringification rule is a targeted defense against known bad shapes, not complete data-flow proof. It must reject coercion that affects a normalization result or permission branch, including direct `if`/`switch`/loop conditions. It must lexically ignore comments and string literals and must not fail on diagnostic-only logging inside a named normalization helper, including structured log arguments, `fieldAccess`-specific parameter names, and semicolonless code where an earlier return ends through automatic semicolon insertion. Parenthesized, bracketed, or operator-continued returns remain result-affecting and must still fail. Host tests must prove permission matching, actual form field sets, payloads, Lookup target visibility, generation safety, and server-side enforcement.

## Executable behavior conformance

验证权限列表、字段或操作时，从有效的 IAM DTO 出发，只改变待测条件。保留原 `principal` 和 `scope`，不得由适配器补值。其他原因导致的提前拒绝不能算作目标检查通过。

- 写入测试中，严格校验主体的宿主须能正常初始化。仅授予另一种记录写权限时，单条和批量编辑不得互相代用。仅撤销 `meta.field.read` 时保留原写权限和 Schema。两种情形下 Service 都须拒绝写入，持久化次数为零。
- 将合法的空数组 `permissions: []` 与非数组分开验证。非数组在 UI 加载器必须报错并阻断 Schema，在纯模型必须拒绝授权且不抛异常。

Static source signals cannot prove that permission helpers deny missing access. A helper set that always returns `true` is invalid even if every required function name exists. Create a thin adapter that imports the production helpers and exports:

```text
normalizeAccess
canUseEntityOperation
canCreateEntityField
canReadEntityField
canUpdateEntityField
isCreateCapableField
isEditCapableField
```

`isEditCapableField` is the production host-capability guard used before edit rendering, cell-editor attachment, and update payload construction. It must reject both ID types without excluding audit keys by name.

Run:

```bash
node "<skill-dir>/scripts/permission-conformance-suite.mjs" "<adapter-module>"
```

For TypeScript adapters, invoke the command with the project's existing TypeScript runner. The adapter must delegate to production App code rather than duplicate permission logic. Test operation gates, current-App/entity isolation, response validation, field visibility, editability, submit filtering, refresh and host field capabilities. Fixture behavior is not authority for a backend aggregation rule or a client-side resource priority.

For a verified strictly read-only host (passed `audit-make-app-permission.mjs` with `"recordWriteMode": "read-only"` and `VERIFIED_READ_ONLY` `ui=0, service=0`) that omits write helpers (`canCreateEntityField`, `canUpdateEntityField`, `isCreateCapableField`, `isEditCapableField`), pass the same `--config <json-file>` (or standalone `--read-only`) to `permission-conformance-suite.mjs` with a thin adapter exporting `normalizeAccess`, `canUseEntityOperation`, and `canReadEntityField`. Keep `principal-response-conformance-suite.mjs` mandatory. Do not register explicit `app.post`/`patch`/`delete` stub handlers on business-record write paths; instead omit all business-record write routes so Service's default 404 (or framework 405 Method Not Allowed) rejects write requests, and replace `write-permission-conformance-suite.mjs` with Service/UI negative tests asserting 404/405 and zero upstream write calls across `POST`/`PUT`/`PATCH`/`DELETE` for records, bulk, cells, lookup-relations, record files, and applicable approval mutations. Wire both `audit-make-app-permission.mjs --config` and `permission-conformance-suite.mjs --config` to the same checked-in config file in the host's single test/publish gate so both derive read-only mode from one contract.

## UI 提交与 Service 写入边界契约

运行独立的写入契约，不能以纯 helper 返回值替代提交和拒写验证：

```bash
node "<skill-dir>/scripts/write-permission-conformance-suite.mjs" "<host-write-adapter-module>"
```

适配器导出 `createWriteHarness({snapshot, entityKey, operation, onRequest, onWrite})`。每次创建隔离的宿主实例：`snapshot.access` 是原始 IAM DTO，`snapshot.fields` 是当前对象的 Schema 可见字段上限，`snapshot.editableFields` 是普通 update 的 Schema 可编辑集合（批量不得依赖它）；`entityKey` 为对象键，`operation` 为 `data.record.update` 或 `data.record.bulkUpdate`。套件保留 `meta.entity.read`、`data.record.read` 作为进入编辑场景的前置权限，只单独改变待验证的字段或记录写权限。使用字段定义 `{key, type}`，适配器只映射数据形状，不实现权限判断。适配器可准备固定测试记录和选中目标，仍需经真实 UI 提交及 Service 更新处理器。

宿主实例必须连接生产权限上下文、表单提交函数、Service 更新处理函数；只替换真实外部 I/O。回调 `onRequest(values)` 观察前端实际发送的数据字段对象，`onWrite(values)` 替换 Service 最终持久化调用并观察其真实参数；不得由适配器先过滤、先鉴权或伪造回调。对于 HTTP/DTO 包装只提取实际的 data/values，保留所有字段，不可按期望值改写。

返回以下方法，异步方法可返回 Promise：

| 方法 | 必须连接的生产边界 |
| --- | --- |
| `editableFieldKeys()` | 表单、单元格或批量编辑实际消费的可编辑字段键，统一以数组返回。 |
| `refreshUi(snapshot)` | 发布权限和 Schema 新代际的真实 UI 刷新链路；更新后重新计算编辑字段和提交白名单。 |
| `refreshService(snapshot)` | 替换 Service 可信权限/Schema 数据源并按生产刷新机制失效缓存；不可读取 UI 缓存或客户端提交的授权。 |
| `submit(values)` | 打开编辑后提交当前草稿的真实前端处理器；禁止字段不离开 UI，已撤权的旧草稿也必须重新过滤。若没有可提交字段或缺记录操作资格，适配器将宿主真实失败信号转为 rejected Promise。 |
| `requestUpdate(values)` | 绕过 UI，直接调用生产 Service 的单条/批量写入边界；越权返回的真实拒绝信号转为 rejected Promise，不得伪造拒绝。 |
| `dispose()` | 卸载 UI、释放订阅和隔离缓存，避免用例之间共享授权。 |

Service 必须在持久化前独立验证当前记录操作和全部写入字段；混合合法/非法字段时整次拒绝，`onWrite` 调用次数为零。UI 更新白名单时可以只提交仍获授权的字段，但不能发送旧的 readonly/hidden 字段。

套件同时覆盖普通与批量编辑：精确权限与数据通配授权可写，App/对象和通配/精确的兼容结果并存、交换顺序仍可写；全部适用 map 为空时仍受 Schema 边界约束，非空 map 未列且无通配的字段不授权；额外字段、不可见字段和 ID 不提交；仅只读/hidden/脱敏而无编辑能力、精确拒绝、撤权、仅元数据授权、所选结果缺少字段 map、Schema 移除及缺少可读权限不能写；记录操作与字段权限独立。特别保持 UI 在旧授权状态，只刷新 Service，验证旧提交已经产生请求但持久化次数仍为零。前端拒绝路径则要求请求数和写入数同时为零。

仓库中的 `test-write-permission-conformance-suite.mjs` 以本地夹具验证这些边界，并注入原始表单提交、旧白名单、提交仍使用旧白名单、缺字段校验、Service 信任 UI、忽略 Schema 可编辑集合、忽略刷新等错误实现，也验证按 allow 数量拒绝、要求数组全部成员都允许编辑、将未列且无通配的字段视为可写、缺失 map 被自动补空会失败。夹具自身通过仅证明套件有效，不代表任何存量业务项目已经通过。业务项目必须用生产适配器接入默认测试/CI，不能复制夹具作为验收实现；没有宿主证据时只可提交技能候选修复，不能声称已完成实际任务验证或发布。

写入套件覆盖 Make App 的 update/bulkUpdate 控件、提交和 App Service 拒写边界。外部 Make API 被替换时，不能据此声称真实 Make API 的最终授权已经验证。普通创建还需独立 UI 提交与 Service 创建验证，尤其是 create-only、readonly/mask、越界字段及审批例外；不要求实现或测试 Console 配置能力。

## UI wire-response conformance

本地执行 `node "<skill-dir>/scripts/principal-response-conformance-suite.mjs" "<host-loader-adapter-module>"`；接入项目门禁时按下节保留完整工具目录。Export `createPermissionLoader(request)` from a thin host adapter: `request` is an injected SDK-level request function returning parsed JSON (or throwing an HTTP error), and the export returns the actual production permission load function. Delegate to the existing API factory; do not duplicate its parser or model in the adapter. For a factory that accepts `auth.api.request`, this can be:

```javascript
import { createServiceApi } from '../../ui/src/lib/service-api/client';
export const createPermissionLoader = (request) =>
  createServiceApi({ api: { request } }).loadPermission;
```

Adapt the import/factory names to the host without adding a production test switch. Use its existing TypeScript runner when needed:

```bash
node tools/make-app-permission/principal-response-conformance-suite.mjs test/adapters/principal-response.mjs
```

The loader returns a validated `{principal,scope,permissions}` DTO on success. Preserve the IAM principal unchanged. Reject missing, blank or non-string principals, malformed responses and completed failures through the host's actual error path. The suite injects SDK responses covering valid and empty grants, business failures, identity claims and HTTP 401/403/503. HTTP 200 with business code 403 and a confirmed denial must preserve the same reason, permission key and contacts. Missing or invalid `fieldAccess`, empty member arrays, unknown or non-string members in selected rows fail the snapshot even alongside a valid row. Clearly unrelated rows remain outside selected-row validation. Valid empty grants/maps remain valid. Compare the own field keys and their exact state arrays for both plain and null-prototype dictionaries. Reject custom prototypes. Also run the [host recovery tests](#refresh-tests) to verify the session binding and zero dependent requests after invalid IAM.

## Host gate integration

将当前安装 Skill 的完整 `scripts/` 目录复制到项目工具目录，例如 `tools/make-app-permission/`，保留相对导入的依赖；项目已有目录时沿用实际位置，或使用版本化构建依赖。不要按文件名挑选或从其他版本拼接。复制后在没有安装副本的环境运行 `--help` 和真实门禁，缺依赖即失败，不跳过管理员反馈或其他校验。以下为项目根目录运行的门禁示例，工具路径相对于项目，不依赖相邻仓库或本机 Skill 安装。

```bash
node tools/make-app-permission/audit-make-app-permission.mjs .
```

交接时记录可信来源提交、Skill 版本及完整 `scripts/` 摘要。配置、适配器和锁文件放在工具目录外。对同版不同来源、缺文件或依赖漂移，先用可信工具比对，再运行宿主门禁。旧项目按原锁定来源核验，不能用待测副本自己算的摘要作期望。

```bash
node "<skill-dir>/scripts/check-installed-skill-sync.mjs" --scripts-sha256 "<skill-dir>/scripts"
node "<skill-dir>/scripts/check-installed-skill-sync.mjs" --scripts-sha256 tools/make-app-permission "<expected-sha256>"
```

第一条只生成来源摘要。第二条传入已锁定的摘要，匹配返回 0、差异返回 1、参数或读取错误返回 2。缺少可信基线不能声明同版一致。升级后重跑宿主审计，保留升级前后的原始结果。

默认目录覆盖全部权限代码时无需创建配置。使用非默认共享权限目录时须传入 `--config`，使用公共权限提示时须传入[反馈适配器](#administrator-feedback-gate)。两者同时适用时，在同一条命令中保留两项参数。以下示例的 `test/permission-audit.json` 同时覆盖一个默认目录和一个自定义目录。

```json
{"sharedRoots":["apps/packages/permission-runtime/src","packages/access-core/src"]}
```

```bash
node tools/make-app-permission/audit-make-app-permission.mjs . \
  --config test/permission-audit.json --feedback-adapter test/adapters/administrator-feedback.mjs
```

只读范围按对象核对 UI 和 Service 的写入入口，逐个验证未提供的操作在 Service 被拒且下游写请求为 0。保留原始 `FAIL`，不得通过缩小扫描目录或补造权限消除诊断。

- Make the host's default test, CI workflow, or publish verification invoke the audit, pure-model conformance, UI/Service write conformance and UI wire-response conformance. A change record stating that two projects passed once is acceptance evidence, not a continuing gate.
- For a verified strictly read-only host, commit one shared config file (for example `test/permission-audit.json` containing `{"recordWriteMode":"read-only"}`) and wire all four read-only gate checks in `package.json` so `verify:publish` runs them together from that single config. Target the concrete negative test file directly (for example via `--dir apps/service exec node --test <file>` or the host's TypeScript test runner without `--passWithNoTests`) so a missing directory, renamed package, or missing/empty negative test file exits nonzero — never use an unguarded `--filter <pkg> test -- <pattern>` that can exit 0 when zero packages or zero tests match:

```json
{
  "scripts": {
    "permission:audit": "node tools/make-app-permission/audit-make-app-permission.mjs . --config test/permission-audit.json --feedback-adapter test/adapters/administrator-feedback.mjs",
    "permission:conformance": "node tools/make-app-permission/permission-conformance-suite.mjs test/adapters/permission-model.mjs --project-root . --config test/permission-audit.json",
    "permission:wire": "node tools/make-app-permission/principal-response-conformance-suite.mjs test/adapters/principal-response.mjs",
    "permission:readonly-reject": "corepack pnpm --dir apps/service exec node --test test/readonly-write-reject.test.mjs",
    "permission:gate": "corepack pnpm run permission:audit && corepack pnpm run permission:conformance && corepack pnpm run permission:wire && corepack pnpm run permission:readonly-reject"
  }
}
```

- Add a host contract test that asserts the gate commands still exist and that the vendored/current runners contain the multi-state-array audit and behavior cases.
- Treat source-to-installed-Skill comparison as a local install/release verification. Generic CI must not require a developer home-directory copy.

For that local install/release verification, run the directory-level checker from the Skill source repository root with explicit paths:

```bash
node skills/make-app-permission/scripts/check-installed-skill-sync.mjs \
  skills/make-app-permission <installed-skill-dir>
```

It must fail on source-only, installed-only, or content-mismatch files. Do not replace this complete comparison with a hand-maintained file list.

## 平台审计回归

先按[刷新测试](#refresh-tests)实测浏览器和下游调用，核对优化前后权限、字段和业务结果。静态审计不能证明线上调用次数。

源仓库保留 25 组独立样例、2 组跨页面反例、57 组最终输入样例及补充对照，另验固定页面、动态路由、严格警告和适配器组合。按[验收结论](#completion-rule)逐项比对原始终态、退出码和对应诊断。配置错误、异常退出或其他诊断不能代替预期结果。只有审计内部对同一事项的验证可以补充证据。

### 从授权判断验证到最终输入

宿主按真实路由、请求与呈现逐表验证正常、拒绝、撤权、换主体和恢复。仅改解构顺序、路由参数或快照字段名不应改变结论。不得依赖项目名、目录、业务字段或组件名豁免。

| 检查 | 必验行为和反例 |
| --- | --- |
| 路由和菜单 | 从路由、守卫、子组件追到实际读取参数和取消信号。逐项核对所有菜单集合、最终目标和直达路由。对象入口需可用元数据及 `meta.entity.read`，加载记录另验 `data.record.read`。分析等入口按实际资源和操作验证权限。多份权限输入不按名称或顺序选取。导航网格 `MobileWorkbenchGrid` 须确认正式导入、筛选和同键跳转。覆盖直接返回和局部条件 JSX。测试计数正确但传原始菜单、交换集合、覆盖链接，以及 JSX 创建前后通过别名、解构或共享引用改键、追加未授权项。未证实的集合报 `entity_navigation_flow_unverified`。 |
| 最终行源 | 表格、元数据、记录读取和 `onDataLoad` 对应同一权限上下文和对象。拒绝时本次渲染无旧行、无新读取，旧响应迟到不得回填。清空行不代表虚拟分页源失效，另验旧源取消、销毁和停止取数。只调状态更新函数、清空另一张表、未挂载示例、无关清理、重复属性或资格计算后切换主体与对象均不能作证。 |
| 共享列表 | 逐个追踪默认导入、具名默认导入、显式重导出、相对路径和目录入口。各调用方分别核对读权、对象和数据代次。只追到上游 Hook 时 `record_row_owner_requires_review` 列出已识别调用点。一个调用点未绑定、输入不明或来源失配仍报 `record_rows_not_cleared_on_read_revoke`。 |
| 行和字段 | 桌面、移动、列表及关联入口分别测完全撤权和[字段单独收窄](ui-permission-runtime.md#entity-navigation-and-table-surface)。用同 ID、关联键不变、不同授权代次和不同值测试已加载及在途结果。纯格式化允许，按索引或 ID 找旧记录、补一个旧字段、拼接缓存都须拦截。核验实际返回值及迟到响应，不能只看 `map` 和依赖数组。 |
| 审批历史 | 任务、实例、业务记录分别核实 Service 定位及原访问资格。仅正式 `MobileTimeline` 与桌面表在同一返回视图中按同一快照呈现事件时报告 `timeline_access_requires_review`，含实际消费的局部 JSX。废弃变量、未调用回调、不可达分支和另一作用域的表仍逐表检查。切换、拒绝和卸载后不得回填旧历史。 |
| IAM | 按[出站核验](principal-filter-verification.md#先核实出站请求)截获直接、三参数和四参数请求的最终 JSON，区分发送与响应处理。默认只发可信 App 范围。核实原身份和应用范围，覆盖别名、解构、条件、展开、逻辑赋值、`Object.assign` 和覆盖写入。浏览器输入必须拒绝，来源不明保持非零。固定过滤另验全量决策和字段状态等价。 |
| 刷新别名 | 同名业务刷新不能证明访问恢复。菜单触发权限重取或别名用途不明，按 `access_reload_requires_review` 检查实际次数和触发点。 |

按 Make 权限合同分别取证。权限过滤 Schema 也包含仅有创建或更新资格的对象，不能用对象存在证明菜单可读。IAM 的 `principal/permission` 不处理行条件。列表和聚合由 Data 按 `data.record.read` 执行授权计划，宿主不自行编译 `dataCondition`。同主体、同一查询在授权变化前后对照返回行、字段缺失或脱敏、总数和聚合值，另测拒绝时旧结果不回流。换筛选得到空列表本身不能证明撤权。

固定页分别记录挂载行为、未证明的源码位置及宿主复验。独立对照同文件与跨文件调用方、真实授权信号与无关取消信号、同 ID 新行与旧字段合并。检查当前授权下旧请求晚到和换授权后旧请求晚到，均不得覆盖新结果。改变 JSX 属性或解构顺序不改变授权要求。跨模块配置、菜单目标或父级行缓存缺少绑定证据时仍阻断，单凭静态诊断不能认定运行时越权。

## Completion rule

**项目验收**。保留审计工具版本、实际配置、入口、适配器、原始输出和退出码。原始审计只接受 `PASS`（0）。`FAIL`（1）优先于 `REVIEW_REQUIRED`（2），两者均阻断。参数错误也返回 2 并显示用法，不算复核。普通模式的警告须逐项核实并记录。包装脚本、诊断白名单、人工复核和行为补测均不能改写结果。

默认测试、CI 或发布门禁须执行上述审计及生产权限模型、UI 响应、UI／Service 写入、页面撤权和适用的反馈、固定过滤验证。复杂写法按真实调用链补证，不改业务代码迎合扫描器。

**Skill 发布验收**。新增与原有测试、元数据、快速校验、跨 Skill 合同须通过。至少一个未修改的真实参考项目须通过当前工具的原始审计。发布或安装时核对完整安装副本与源目录一致，隔离复制验证不代表实际安装已同步。复杂改动在有独立复验条件时另附复验记录。这些发布检查不引入宿主 CI 的本机路径依赖。

## Administrator feedback gate

New or explicitly upgraded React feedback must pass the existing permission audit with `--feedback-adapter <host-module>`. Detection of the packaged permission component without this adapter fails with `administrator_feedback_behavior_missing`; the audit also identifies absent or fixed-empty contact props. Dynamic props, spreads and SDK method names alone cannot pass. Source signals do not prove the surrounding branch is wrong: a generic old-SDK fallback is valid when the actual host behavior gate passes every named-contact and fallback case. Existing locked Apps do not automatically receive a new audit or dependency version.

The existing `--config <json-file>` may be combined with `--feedback-adapter` in either order; configured source roots, symbol mappings, create-call checks and REVIEW_REQUIRED remain effective alongside feedback verification.

This gate does not validate a lookup URL, require a URL argument, require a caller-supplied `appKey` or inspect SDK query arguments. The established SDK/shared request adapter owns trusted AppKey injection and optional URL handling under `make-app-auth/references/auth-app-context.md`; preserve that implementation. `--feedback-adapter` is a local test-module path, not an endpoint setting.

按 [Host gate integration](#host-gate-integration) 交接同版完整 `scripts/` 目录。按 [拒绝联系人合同](../../make-app-auth/references/access-help.md) 消费拒绝载荷内的 `data.appAdministrators`，显式空数组不再查询，字段缺失按 SDK 能力和原作用域处理。不要假设顶层 `administrators` 等价。锁版应用先确认实际协议，适配器不得改造拒绝载荷或替宿主查联系人。

Export `mountAdministratorFeedback(props)` from a thin test adapter that mounts the App's actual production feedback component using its existing component test stack. Inject only the SDK/network boundary; do not duplicate the contact effect or return invented contact text. `props` contains `auth`, `payload`, `scope`, `contextKey` and optional retry/close callbacks. The mounted result exposes:

| Member | Required behavior |
| --- | --- |
| `snapshot()` | 从本次实际渲染的通知读取 `{text, scope}`。按锁版组件真实作用域标记取值，如 `data-scope` 或 `data-permission-scope`。不得照抄输入 scope、读取内部状态或混入页面其他文本 |
| `flush()` | Flush pending UI work with the host's real test stack; do not reimplement rendering or perform network requests |
| `unmount()` | Clean up the actual mounted component and subscriptions; safe after an earlier unmount |

The adapter must return while an optional query is still pending. The gate supplies unique diagnostic names, verifies the rendered names and SDK call count, and tests App/resource/operation scopes, embedded/explicit-empty contacts, old SDKs, empty directories, 404/401/403/5xx, timeout/invalid responses and late completion after unmount. It also rejects auth/business/retry side effects and rewriting the original denial. These fixtures are offline: do not call deployed Make APIs to pass them. Production context-switch, DOM layout and Toast timing tests remain separately required; this focused gate does not claim to cover them.

```sh
node tools/make-app-permission/audit-make-app-permission.mjs . --feedback-adapter test/adapters/administrator-feedback.mjs
```

Paths resolve from the audited project root. For a TypeScript adapter use the host's existing TypeScript test runner/loader; do not add a runtime dependency. The behavior suite also exports `runAdministratorFeedbackConformance(mountAdministratorFeedback)` for use within the host's existing test framework, but a detached test-only implementation cannot replace the adapter required by the audit. Keep the full audit command in the App's default test/CI or `verify:publish`, fail on its nonzero exit and do not append `|| true`. `makecli app deploy` does not automatically execute this project gate.

Repository CI runs the gate's self-tests and mutation fixtures: absent query, lost rendered contacts, global login on help failure and blocking denial rendering must fail. Those tests validate the gate, not an arbitrary generated App; its own production UI adapter must still pass.

## Scoped feedback acceptance

Read `scoped-route-feedback.md` and wire its direct URL, recovery, refresh and revocation assertions into host tests. Assert visible authorized navigation/global identity header, feedback replacing the whole business content, absence of original business titles/toolbars/headers/forms/dialogs, and zero subsequent denied requests. A scope/text-only assertion or static audit pass is insufficient: the heuristic cannot prove arbitrary business content was fully unmounted. `resource_route_shell_unverified` is a bounded JSX signal; dynamic nesting/aliases require rendered-tree evidence, not a comment or an unrelated business-page shell.

React also follows the installed-package verifier in `makeui/references/permission-feedback.md`. Test the actual package-backed host adapter: embedded and explicit-empty contacts make no independent lookup; missing contacts use only a supported SDK helper; old contact responses cannot replace a new identity/tenant/App; retry failure stays fail-closed; recovery never auto-submits. Assert that `MakeAppPermissionNotice` and host wrapper aliases still sit inside the retained shell for resource denial. Cover `page/app`, `inline/resource`, `inline/operation` and `toast/operation` separately. Keep 401/unknown403/503 and permission/Schema transport failures on the existing request-error path, without duplicating a classified permission denial. SSR/package verification is not proof of host request gating or a deployed administrator endpoint.

Include the staggered-release cases from `make-app-auth/references/access-help.md`: new Skill/npm with a missing SDK method or a 404 administrator endpoint must retain generic guidance and the original access/scope. Contact-only 401/403/503, timeout and invalid-response failures stay local; they must not trigger login, global request-error feedback, permission retries, protected reads or mutation replay. A later entry may discover a newly deployed endpoint. Keep these production-adapter checks in the host test/CI gate; degraded contact help is not an App-readiness blocker or a permission grant.

Do not reuse business permission-reason matching as an additional auth bootstrap gate. Follow `make-app-auth/references/sdk-integration.md#startup-shape` for SDK startup `forbidden`; test old refusal text and new JSON without reason, including zero IAM/Schema/business calls. The unknown-403 request-error requirement above applies to business requests, not this separate SDK startup result. An old SDK must still render contacts already embedded by a new backend; a new query endpoint alone cannot supply a missing SDK method.

业务字段编辑遵循 [统一规则](permission-boundaries.md#业务数据编辑统一规则)：单条更新使用 `data.record.update`，批量使用独立的 `data.record.bulkUpdate`，并校验该操作返回的字段访问态。`meta.field.update` 只用于字段结构变更，不能作为业务数据编辑授权或兜底。前端控件、提交白名单与 Service 写入校验必须一致，覆盖 readonly、hidden、脱敏、显式拒绝及撤权，禁止通过管理员或扩大为 `*.*.*` 绕过。

## Make App 权限合同回归

仓库 CI 同时运行 `test-permission-registry.mjs` 与 `test-platform-permission-contract.mjs`。名称字典只核对文档中的 data/meta 权限，防止使用不存在的权限点；它不提供平台管理或配置能力。App helper 不能授权其他项目，混入的无关结果不能改变业务权限。对宿主运行生产 UI/Service 适配器、真实提交与拒写边界，不能以夹具自测代替。

未启用批量创建时，精确授权、`data.record.*` 和 `*.*.*` 都不能开启该操作。启用后验证 `data.record.bulkCreate` 独立允许、单条创建和批量更新不代授、同对象精确或通配拒绝优先且与顺序无关、其他对象拒绝不串用、命中行畸形时阻断整个快照。无需为验收接入批量创建。

## 范围与协议依据

权限点清单、principal 响应和 Schema 集合按本 Skill 随包提供的 [权限合同](permission-boundaries.md#platform-authority-and-response-formats) 与 [接口合同](service-principal-permission.md#response-and-field-access) 验证。`test-permission-portability-contract.mjs` 防止权限 Skill 再次依赖内部设计文档的地址或章节。测试聚焦 Make App 使用已配置权限后的行为。Console 配置是否合法、权限服务如何聚合属于其他项目，不进入本 Skill 的实现或提测门槛。只有影响当前 App 接口消费的协议疑问需要澄清，不能依据夹具推导规则或扩展应用职责。
