# UI permission runtime

权限及 Schema 初次加载、刷新校验的占位遵循 [区域加载态](../../makeui/references/app-shell-layout.md#区域加载态)：Shell 已挂载时填满主内容区并水平、垂直居中，尚未挂载时使用有完整高度的启动 fallback；禁止左上角裸文本。布局不得提前开放受保护内容，不改变 Provider 顺序、失败关闭及错误出口。

以下普通编辑/更新字段规则不用于我的审批节点办理。任务表单按 [审批任务详情](../../make-app-approval/references/task-detail.md) 消费当前节点 fieldPermission/actions，字段定义读取 bpm-task 响应的 data.formMetadata，不从普通 entity 或权限过滤的 Schema 补齐；节点定义不并入普通权限缓存。任务附件重查节点权限并用同一节点元数据来源校验类型，任务写入交 Workflow，不经普通记录更新门禁，也不以此放宽普通 CRUD。

Use this reference for frontend permission providers, matching, route/action gates, field sets, payloads, and refresh.

## Contents

- Provider and data sources
- Permission model
- Route and operation gates
- Create flow
- Read/edit flow
- Special fields and Lookup
- Refresh generation
- Readiness blockers

## Provider and data sources

Mount identity, permission, permission-aware Schema, then router/pages:

```jsx
<AuthGate>
  <PermissionProvider>
    <SchemaProvider>
      <AppRouter />
    </SchemaProvider>
  </PermissionProvider>
</AuthGate>
```

The global error outlet must remain mounted outside conditional `PermissionProvider` and `SchemaProvider` success branches, under its shared error-state owner. It must still receive the first permission request failure when `AppRouter` and the page Shell have not mounted. Keep the provider order above for authorization and Schema loading; placing the outlet in a persistent app-root layer does not change that order.

在路由外由唯一入口持有访问状态。以运行环境、租户、App、已验证主体和会话隔离，区分本次进入及授权代次。先确认身份，再读取当前 App 权限，校验成功后才读权限裁剪的 Schema。相同代次、相同范围的并发调用共享在途加载，成功后两者一起在当前文档内存生效。失败不记为成功。浏览器刷新或真正重新进入必须取得新值，不能从持久化快照或上代次在途请求恢复。退出、切换身份或可信上下文失效时立即停用旧结果，清理敏感数据，取消旧工作并忽略迟到响应。

首次渲染就检查当前访问上下文，切换会话的第一帧不能沿用旧快照或等挂载后的 Effect 再清空。按 [matchesAppScope 的适用条件](service-principal-permission.md#核对授权范围)校验 IAM 及同代次 Schema，不能用响应自行确定当前应用。

菜单、对象、页签、列表与详情、搜索、筛选、分页、主题、窗口聚焦、重连和端布局切换复用已覆盖的有效访问。业务需要未查的权限点或普通 Schema 时[按需补查](../../make-app-service/references/request-reuse.md#按需补查)，校验通过前阻断依赖操作。导航用现有应用内路由，不因路径更改整体重载。检查 Provider 祖先、React key、Effect 依赖和查询库的重新挂载、聚焦、重连、定时更新配置，不能让 `pathname`、选中对象或不稳定引用驱动初始化。测 StrictMode 重挂载和生产构建，禁止用永久的“已加载”标志吞掉真实的换身份、失败恢复和新代次。登录 SDK 的真实会话校验照旧。

Schema 的 `entities` 是候选集。仅有新建资格的对象也可在其中，菜单和普通对象路由仍检查 `meta.entity.read`，读取记录还需 `data.record.read`。`createFields`、`editableFields` 是字段候选集，空集不能否定操作资格，非空也不能授权。同一访问代次只能复用仍有效的授权和字段定义。业务结果须单独按 [时效和失效条件](../../make-app-service/references/request-reuse.md#是否发起一次新读取) 判断。按下文对同一代次建立对象和字段索引。点击、提交按当前状态重算授权和白名单，已覆盖时不重拉权限。保留真实行级预检、Service 和后端授权。

该边界已对照 Meta `5afd583` 的 `MetaEntityAccessResolver.selectAccessibleEntities` 和 `AppSchemaMetaTargetServiceTest.getAppSchema_shouldIncludeCreateOnlyEntityEvenWhenItIsNotReadable`。后者覆盖对象仍在 Schema、可新建但不可读取的情形。不能从返回的数组反推额外授权。

Use the host API adapter for `/app/principal/permission`; never raw-fetch IAM from UI.

The IAM wire response is `{code: 200, data: {principal, scope, permissions}}`. Follow `service-principal-permission.md`: the request adapter checks the business code and unwraps data exactly once before `normalizeAccess`. Do not pass the whole envelope into the pure model, unwrap a shared adapter's already-decoded DTO again, or reuse the bare `current-context` identity parser. Test this real UI loader boundary as well as the pure permission helpers.

When permission or permission-aware Schema loading fails, keep a safe structured request error in Provider state through the error outlet: `kind/status/title/description/traceId`. The status is optional when no HTTP response exists, and description may be absent. Preserve the request Trace ID even on the first load, when the page route has not mounted yet. The error title and description must already be safe user text; do not pass a raw Error, upstream response body, or stack to the UI. Continue to fail closed for authorization, but render the failure through the shared `make-app-observability` card. Ordinary permission denial stays a forbidden state and does not acquire a synthetic Trace ID. If nearby copy tells users to provide a Trace ID, confirm the card actually receives and displays a valid one.

Normalize each entity's permission-trimmed Schema collections independently:

- `fields`: list, detail, filter, edit upper bound;
- `createFields`: create upper bound; missing means `[]`, with no fallback to `fields`;
- `editableFields`: ordinary update field upper bound; preserve and intersect with visible fields. Bulk uses its own field decision.

## Permission model

Normalize to `{ principal, scope, appResource, permissions }`, deriving `appResource` only from the validated response `scope` rather than trusting an independently supplied value. Before normalizing `permissionKey`, `resource`, `effect`, and `fieldAccess`, apply the deterministic selection table in `permission-boundaries.md`. Ignore only clearly unrelated rows; selected and unclassifiable rows are strict-validation inputs and therefore fail closed when malformed. Ignored rows must never grant or deny App access or block the permission-to-Schema loading flow.

Provide pure helpers:

- `canUseEntityOperation(access, entityKey, permissionKey)`
- `canCreateEntityField(access, entityKey, fieldKey)`
- `canReadEntityField(access, entityKey, fieldKey)`
- `canUpdateEntityField(access, entityKey, fieldKey, operation = "data.record.update")`
- `creatableFieldKeysForEntity(access, entityKey, createFields)`
- `visibleFieldsForEntity(access, entityKey, fields)`
- `editableFieldKeysForEntity(access, entityKey, visibleFields, operation, editableFields)`

Use only the documented data/meta keys consumed by this App. The permission backend supplies the configured result; UI helpers apply it to routes, controls and submit allowlists. Keep policy aggregation, configuration validation and unrelated project authorization out of the App.

Do not require exactly one matching allow result. Preserve the returned access arrays and use the named-field/wildcard lookup and operation-specific membership rules in the response reference. Do not restore state priority or require every member to allow the operation. UI submit and App Service validation use the same rule, independent of response order.

Field eligibility by dimension (each still requires its operation and Schema bound):

```text
create:  *, creatable
meta.field.read structure: *, editable, readonly, partialMask, fullMask
update:  *, editable
```

Principal responses carry arrays of supported members, including multi-value arrays, as specified in [the bundled response contract](service-principal-permission.md#response-and-field-access). Normalize legacy strings to arrays; preserve every member and test the capability required by the operation. `creatable` alone grants neither ordinary metadata visibility nor editing; `editable` alone does not grant creation. Data API value-read permission and masking remain server responsibilities.

Collect applicable named-field members before wildcard members. Nonempty maps without either entry do not grant the field. When all applicable maps are empty, the principal + Schema consumption may add no further restriction, as defined in [the response contract](permission-boundaries.md#platform-authority-and-response-formats); it still cannot expand Schema or host capabilities. Never enumerate arbitrary payload keys as authorized fields.

For selected rows, missing `fieldAccess` is incomplete, not an empty map. Fail the snapshot closed rather than inserting `{}`. Explicit `null`, a non-object, an array used as the map itself, a blank field key, an empty state array, or an unknown/non-string member is malformed. Supported multi-value arrays are valid. Report invalid input visibly instead of successful empty grants. Reject invalid effects, non-three-part permission keys, missing/non-App scopes, arbitrary namespaces, and wildcard tenant/App resources; never discard a malformed selected row while keeping sibling allows. Classify clearly unrelated rows before validation; pure normalization of null/primitive envelopes or rows and non-array `permissions` must deny without throwing.

## Route and operation gates

- Validate App entry and dynamic entity membership against permission-aware Schema, and require `meta.entity.read` before exposing an entity in left navigation or entering its dynamic object route. The route itself must return the host forbidden result before it mounts the object page; hiding the sidebar is not a route guard. When a host `ProtectedRoute`/`RouteGuard` is used instead of an explicit forbidden branch, return that guard from the dynamic route and bind it to the resolved current `entityKey`; merely declaring an unrelated guard does not protect the object page.
- Bind fixed routes to an entity and permissionKey.
- Require `data.record.read` before list/detail loading. A denial replaces that record-reading business content, not the authorized shell/navigation. Do not reinterpret it as a metadata or field-permission revoke.
- Require `data.record.create` for create routes, create entry, open handler, and submit.
- Resolve ordinary create fields from `createFields` and `data.record.create` field states; `meta.field.create` changes Schema structure. Do not require metadata read for create-only fields.
- Require `data.record.update` for edit routes/entry/submit/cell commit.
- Keep delete and bulkUpdate independent.
- Do not use field-count conditions to hide create or normal edit entries.
- Recheck each handler before its protected read or mutation.

If create is allowed but no creatable fields remain, keep the create entry and render a “暂无可新建字段” empty state. Disable save unless the documented business API explicitly supports empty-record creation.

## Entity navigation and table surface

Derive the object surface in three independent steps:

```text
canViewEntity = canUseEntityOperation(access, entityKey, 'meta.entity.read')
visibleFields = visibleFieldsForEntity(access, entityKey, entity.properties.fields ?? [])
canReadRecords = canUseEntityOperation(access, entityKey, 'data.record.read')
sourceRows = recordState.items
tableRows = canReadRecords ? sourceRows : []
```

Render the navigation item and resolve the object route only when `canViewEntity` is true and the entity exists in permission-aware Schema. In the dynamic route, return the host resource-forbidden result when it is false. Before mounting the record page, check `canReadRecords` and any confirmed object-wide read denial. Apply [field restrictions](scoped-route-feedback.md#字段拒读) to the affected fields and queries. Authorized tables derive their columns from `visibleFields`, not by rewriting field grants through `canReadRecords`.

When metadata is authorized but record read is denied, keep the authorized navigation and global identity header, not the object's business UI. Replace the full content subtree (business title, toolbar/search, statistics, table headers, rows, forms and dialogs) with `inline/resource` feedback. Do not execute `onDataLoad` or preserve an empty table around it. Keep denial state outside the replaced subtree so unmounting the page cannot reset the error and restart its requests. On refresh/revocation clear the actual `sourceRows` store and counts/selections, invalidate old requests, and reject late results. `tableRows` above is a stale-row safety bound, not a requirement to mount the table. A record read grant never expands field visibility; a field read grant never authorizes a record request.

关联记录和共享列表按当前主体、应用、源记录、目标对象、授权代次、实际查询和获准字段集合隔离。检查实际行、虚拟分页源、详情缓存、选中项及导出等消费者。保留业务刷新与访问上下文刷新的独立触发条件。

验收时固定关联键和记录 ID，分别模拟整表撤权与字段单独收窄。先加载两列，再仅允许其中一列，分别在已有结果和旧请求在途时操作。立即清理旧数据或按当前授权重新投影，迟到响应不得回填被撤销的字段。不能只隐藏列头。重新授予后核实只消费当前授权下的有效结果。若宿主保证切换时卸载重建，须用真实权限提供器和调用方验证该路径，不能假定每次都会卸载。

检查最终传给组件的行、字段、虚拟分页源和加载回调。调用状态更新函数后仍要核对本次渲染。字段缓存、局部状态补丁及格式化函数不能按记录 ID 把旧代次的值拼回当前行。菜单筛选后也要核对最终键和点击目标。按[最终输入验收](testing-and-audit.md#从授权判断验证到最终输入)覆盖共享引用、调用方和实际呈现分支。

## Create flow

先按 [独立绑定查询](../../make-app-approval/references/entity-bindings.md) 判断普通新建或审批新建，不从 Schema 取 key。以下计算、提交步骤及普通 create 的就绪检查适用于绑定查询成功而无有效 `bpmDefinitionKey` 的场景，绑定加载／失败暂停创建并允许重试；有效审批的新建字段、附件和 Lookup 源字段白名单按 [审批发起合同](../../make-app-approval/references/initiation-contract.md) 切换，UI/Service 同步执行，不能把本文件的普通源字段交集再次套到审批字段。目标对象授权、类型能力与已有记录编辑规则保持不变。

Compute create fields only from the create collection and create permission:

```text
createSchemaFields = entity.properties.createFields ?? []
creatableKeys = creatableFieldKeysForEntity(access, entityKey, createSchemaFields)
createFormFields = createSchemaFields
  .filter(field => creatableKeys.has(field.key))
  .filter(supportsCreateInput)
```

Do not require the field to be in visible `fields`, readable, or editable. A create-only invisible field must render and accept a value in create mode, then disappear from list/detail/edit.

Before submit:

1. Use the latest access generation and recheck `data.record.create` for the operation.
2. Re-read latest `createFields` and recompute creatable keys from `data.record.create` field states.
3. Validate only authorized, rendered fields, including `validations.isRequired` and type-specific validation.
4. Build an allowlist payload from those fields; never spread all form values.
5. Build relation/Lookup payloads from the same allowlist.
6. Reject DevTools-injected, stale, hidden, or unauthorized values before the request.

Created-record response mapping may use visible `fields`; it must not use visible `fields` to filter the create request data.

## Read/edit flow

Use:

```text
visible = visibleFieldsForEntity(access, entityKey, entity.properties.fields ?? [])
singleUpdateSchema = entity.properties.editableFields ?? []
singleKeys = editableFieldKeysForEntity(access, entityKey, visible, "data.record.update", singleUpdateSchema)
editable = visible.filter(field => singleKeys.has(field.key) && isEditCapableField(field))
bulkKeys = editableFieldKeysForEntity(access, entityKey, visible, "data.record.bulkUpdate")
batchEditable = visible.filter(field => bulkKeys.has(field.key) && isEditCapableField(field))
```

- Render list, detail, filter, and edit fields only from `visible`.
- Mark visible non-editable form fields readonly/disabled.
- Do not attach cell editors or required validation to non-editable fields.
- Build update payloads from latest visible/editable allowlists.
- Preserve and use backend `editableFields` for ordinary update, intersected with visible fields, `data.record.update` and its field state. Batch edit uses its own `data.record.bulkUpdate` decision; do not couple it to single update.
- A create revoke closes create only. An update revoke closes edit only. A `data.record.read` revoke unmounts the current record-reading business content and its dialogs but keeps entity-authorized navigation; it does not revoke independently authorized create-only routes. A `meta.entity.read` revoke also removes the object navigation entry. Operation-only denial keeps allowed drafts; it must not masquerade as whole-resource denial.

## Special fields and Lookup

- Exclude ID and system-managed create/update audit fields from create capability even if malformed input Schema/permission includes them.
- Preserve audit field edit capability when the field is visible, update-authorized, and host-editable.
- Treat the exact type `Make.Field.File` as a host-contract capability, not an implicit permission result. The host adapter must declare which upload contract it implements: (a) persisted-record FileField routes such as `POST .../records/:recordID/files/:fieldKey`, which require an existing record identity and therefore make File create-incapable; or (b) an explicit pre-upload/direct-create contract that returns the backend-approved attachment array without requiring `recordID`, in which case the field may remain create-capable and only that attachment array enters `data[fieldKey]`. Never infer mode (b) merely from `required`, `createFields`, or a File permission. Apply this capability guard after the mode-specific source authorization: ordinary create uses `createFields ∩ data.record.create 字段状态`, approval create uses authorized start-config fields. In mode (a), do not render, required-validate, or submit the File field during create. Its read/edit path remains independent and uses visible fields, update permission, an existing record identity, and the host edit-capability guard.
- Treat the exact type `Make.Field.Lookup` as a relation-backed control only when mode-specific relation metadata and the host relation-write contract both support it; otherwise it is read-only/unsupported for write even if field permission allows it. Load ordinary candidates through the host Lookup option route (normally `GET .../lookup-options?sourceEntityKey=&lookupFieldKey=&keyword=&page=&size=`), and BPM candidates through the scene-specific provider; never use an unrestricted target list. 普通场景使用 Schema 关系；BPM START/TASK 按 [节点 Lookup 依赖合同](../../make-app-approval/references/lookup-metadata.md) 使用节点内 relations 和目标 key/type，不回退普通 relation/entity/Schema。
- Resolve a Lookup source definition by mode: 普通新建 may use visible `fields` first and then `createFields` for a create-only source field; 审批新建 must use the authorized 启动配置 field definition as its source, even when an ordinary visible field has the same key. Ordinary mode resolves the target entity and display field from visible target `fields`; BPM uses the node dependency contract above and still checks target object, field and record read permissions. Never use target `createFields` or BPM metadata alone to bypass read visibility. Candidate values are target `recordID` strings; labels and option objects are presentation only.
- Split ordinary and Lookup values before persistence, then filter both by the latest mode-specific field allowlist. For create, exclude Lookup field keys from ordinary `data`; UI sends `{ data: ordinaryAllowlistedData, relations: { [lookupFieldKey]: recordID | recordID[] | null | [] } }` to `POST .../records`. Service must reject any client-provided raw `data.qfei_relation` or Lookup key hidden in `data`, re-authorize each `relations` key against 普通新建的 permission-trimmed `createFields` 或 审批新建的权威 启动配置 字段白名单, validate relation metadata, cardinality, target visibility/existence and exact target `recordID`, then synthesize the Make payload `data.qfei_relation: [{ entityKey, id }]`. For edit, never let UI submit a partial raw `qfei_relation`; send authorized changes as `{ values: { [lookupFieldKey]: recordID | recordID[] | null | [] }, data?: ordinaryAllowlistedData }` to `PATCH .../records/:recordID/lookup-relations`. Service must re-authorize each source field, validate ordinary `data` against the current permission-trimmed visible/update contract, read the exact current source record, fail closed on malformed unrelated relation entries, preserve unrelated relations, and synthesize the complete `qfei_relation`. Reject client-provided raw `qfei_relation`, non-allowlisted fields, invalid cardinality, invisible targets, and missing/mismatched source or target identities. Because the backend `qfei_relation` item contains only `{ entityKey, id }`, relationKey is not encoded; if more than one independently writable relation from the source can point to the same target entity, this generic field-key route is ambiguous and must fail closed unless the host documents and tests a backend contract that disambiguates it.

## Refresh generation

当前权限与 Schema 已覆盖需求且有效时，列表刷新、手机下拉、报表刷新、保存回读只更新业务结果。启动时返回 `forbidden` 尚无已验证身份，使用[认证启动](../../make-app-auth/references/sdk-integration.md#startup-shape)的 `onRetry`。以下**访问恢复**顺序仅在已有有效身份时使用，例如权限加载失败重试、用户明确重新检查或可信失效协议要求的更新。保留 [局部拒绝与恢复](scoped-route-feedback.md) 的范围。按既有分类区分会话失效、资源读取拒绝与单次操作拒绝。按[请求错误分类](../../make-app-auth/references/request-adapter.md#tests)处理已确认的拒绝，停止并清除对应范围的读取，不自动重放写入。拒绝标记位于业务页面外，命中、切菜单、刷新列表、重新挂载都不能清除。仅成功恢复访问后方可重新判断，不能把写入拒绝扩大为整页拒绝。浏览器刷新重新执行首次进入流程。无授权变更信号的存量页面不承诺感知远端变更。

```text
attempt = blockPreviousAccessAndStartRecovery()
invalidateSchemaCache()
nextAccess = await refreshPermissions()
assertCurrent(attempt)
assertKnownScope(attempt, nextAccess)
const { session, identity } = attempt
if (session.iamPrincipal != null && session.iamPrincipal !== nextAccess.principal) return invalidateSessionAndRequireReentry()
if (Object.hasOwn(identity ?? {}, 'expectedPrincipal')) {
  const expected = identity.expectedPrincipal
  if (typeof expected !== 'string' || !expected.trim()) return blockMissingIdentityProof()
  if (expected !== nextAccess.principal) return invalidateSessionAndRequireReentry()
} else if (identity?.continuityVerified !== true) return blockMissingIdentityProof()
session.iamPrincipal ??= nextAccess.principal
nextSchema = await refreshSchema()
assertCurrent(attempt)
assertTrustedBinding(attempt, nextAccess, nextSchema)
advanceAccessGeneration(nextAccess, nextSchema)
closeOrRecomputeOpenSurfaces()
if (originalQueryAllowed() === true) refreshDataOnlyIfReadAllowed()
```

`assertKnownScope` 按[可信上下文](service-principal-permission.md#核对授权范围)校验租户及已知应用。首次进入也执行[跨请求主体一致性](service-principal-permission.md#跨请求主体一致性)检查。`attempt.identity` 为宿主独立核实的本次身份依据，不能从候选 IAM 填入。经校验的原始 `principal` 首次绑定到当前认证会话 `attempt.session`，不发布候选授权。即使 Schema 失败，重试也保留这项绑定。新认证会话独立建立绑定。

同租户同应用也可能切换主体。标识变化时立即废弃旧会话的身份展示、授权和在途结果，停止本轮，交回[现有认证入口](../../make-app-auth/references/sdk-integration.md#startup-shape)。不能用新 IAM 替换旧身份或反复自动登录。完成新身份和同代次授权校验后再展示。标识相同仍须校验权限和 Schema。

使用等价的查询缓存或 Provider 时，缓存按主体、租户、App 和访问代次隔离。`attempt` 另绑定本次恢复序号。旧权限、Schema、记录、候选和表单请求的成功、失败与清理都不能影响新代次。

从恢复开始阻断受保护读写和提交。`nextAccess` 只作候选，两次 `assertCurrent` 和可信范围核对均通过才原子发布新权限和新 Schema。任一步失败都不恢复旧授权。重算已打开的表单与操作，写入前移除已撤销的字段和动作。浏览器重载或成功恢复后要能看到新授权的创建与读取字段。`originalQueryAllowed` 按新授权同步核对原搜索、筛选等条件。只有明确返回布尔值 `true` 才继续检查读权，条件被清除或无法确认时等待用户确认新查询。按[刷新测试](testing-and-audit.md#refresh-tests)验收。

## Readiness blockers

- Ordinary create form reads `fields` or `editableFields` instead of `createFields`; approval create form ignores the authorized start-config fields.
- Missing ordinary `createFields` falls back to visible fields, or missing approval start-config falls back to ordinary fields.
- Ordinary create fields use metadata operations, omit `createFields`, allow writes without `creatable|*`, or treat `creatable` alone as readable; approval create reapplies the ordinary field intersection.
- Edit skips visibility, ignores supplied `editableFields`, or batch edit borrows the single-update field gate.
- Entries are hidden by writable-field count.
- Submit expands raw form values or relation values without a latest allowlist.
- ID/audit fields can be created; ID fields can be edited or enter update payloads; audit edit is accidentally removed.
- Create-only Lookup reads an invisible target field.
- Permission refresh does not invalidate/reload Schema or accepts stale results.
- Direct URL/handler access bypasses operation checks.

## Scoped route feedback

Read `scoped-route-feedback.md` for App guard -> shell -> object/fixed-route guard composition. React uses a shared host adapter for `MakeAppPermissionNotice` from `@qfei-design/make-app-observability/react`; read `makeui/references/permission-feedback.md` for verified exports/CSS, visual variants and the package release gate. Scope, retry state, allowed return targets and protected-request invalidation remain host-owned; the component cannot authorize or refresh data by itself. Administrator contacts must work without a business request: follow `make-app-auth/references/access-help.md`. If embedded contacts are absent and the installed SDK supports it, use `auth.getAppAdministrators()` independently; a supplied empty list remains authoritative. For a local denial, do not fetch data merely to obtain a 403; retain authorized navigation and replace the business content. Record-read-only denial remains distinct from metadata/App entry denial. Existing non-React host helpers remain compatible without a forced framework migration.

业务字段编辑遵循 [统一规则](permission-boundaries.md#业务数据编辑统一规则)：单条更新使用 `data.record.update`，批量使用独立的 `data.record.bulkUpdate`，并校验该操作返回的字段访问态。`meta.field.update` 只用于字段结构变更，不能作为业务数据编辑授权或兜底。前端控件、提交白名单与 Service 写入校验必须一致，覆盖 readonly、hidden、脱敏、显式拒绝及撤权，禁止通过管理员或扩大为 `*.*.*` 绕过。

已明确启用业务草稿时，TASK 的节点授权之后还要执行 [项目管理字段约束](../../make-app-service/references/business-record-drafts.md#task-管理字段与引用)：先校验原始权限再收紧，不增加节点或普通 CRUD 权限；未登记同名字段保持原规则。
