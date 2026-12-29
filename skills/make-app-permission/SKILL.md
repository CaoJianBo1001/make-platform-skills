---
name: make-app-permission
description: "Use when generating, refactoring, reviewing, or debugging Make App single-app permission enforcement: /principal/permission, App-scoped IAM matching, permission-aware Schema, entity/field/operation guards, or permission refresh. Triggered by 权限接口重复调用, 切菜单重查 Schema, 单应用权限, 权限范围, 字段可新建、可见、可编辑, creatable, createFields, data.record.*, fieldAccess, meta.entity.*, meta.field.*, route guards, or URL bypass. Use make-app-actions for selection and batch actions. Does not own platform-admin permissions, auth, generic Service APIs, UI layout, CanvasTable internals, DSL, deployment, or runtime packaging."
metadata:
  version: 0.4.22
---

# make-app-permission

业务草稿和字段默认值不新增权限点、不扩大当前字段授权。对明确启用草稿的对象，项目生成的保存状态仍通过当前普通创建/编辑或 BPM START 白名单，隐藏输入不等于免检；详见 [草稿业务字段](../make-app-service/references/business-record-drafts.md#项目业务字段)。TASK 先验证原始节点授权，再将已登记管理字段收紧为只读；不新增权限点或套用普通 CRUD 字段集。默认值只用于当前有权创建的字段，见 [默认值合同](../makedsl/references/FieldDesign.md#字段默认值--default-value)。

流程绑定按 [实体绑定合同](../make-app-approval/references/entity-bindings.md) 独立查询；Workflow 不过滤对象权限，必须先限定当前权限过滤 Schema 的对象范围。绑定不代表发起授权，不能替代 IAM／节点权限，也不能用 Schema 残留 key 兜底。

Direct URL and runtime resource denial follow [scoped route feedback](references/scoped-route-feedback.md). Place the App guard outside the shell and object/fixed-route guards inside it. Replace the entire denied business content. Keep authorized navigation, the global identity header and any independently authorized App-level Agent in the shell. Require rendered-tree and zero-denied-request regression tests. React renders the verified package through `makeui/references/permission-feedback.md`; this Skill decides scope and access lifecycle, not component styling. Read `make-app-auth/references/access-help.md` for current-App personnel contacts without sending denied business requests.

For new or explicitly upgraded React permission feedback, contact wiring is required even when the query capability is optional. The permission audit rejects unverified missing contact bindings and requires the [production-host feedback gate](references/testing-and-audit.md#administrator-feedback-gate); a successful package verifier, source keyword or pure permission model is not a substitute. Old SDKs and unavailable endpoints keep the documented generic fallback, proven through the host behavior gate rather than rejected by source shape alone.

Use this skill when a request creates, changes, reviews, or debugs Make App single-app permission enforcement. It must be enabled by default for every generated or refactored Make App. Do not omit the IAM proxy, route guards, permission-aware Schema, or permission audits merely because the request focuses on UI, Service, Schema, or runtime work.

This skill owns Make App consumption of configured permission results: navigation, routes, fields, actions, submit allowlists, refresh, and the App's Service boundary. Use `make-app-auth` for login/session, `make-app-service` for Service and Schema transport, `makeui` for rendering, `canvas-table-integration` for cell-editor mechanics, and `make-app-runtime` for packaging/runtime.

仅服务于 Make App。权限配置由 Console 负责，配置校验、策略评估和权限聚合由权限后端负责。本 Skill 使用当前 App 已返回的 data/meta 权限及权限过滤后的 Schema，指导应用展示和提交；不实现其他项目的管理能力，不在前端或 App Service 重建权限引擎，也不以后台配置问题扩大接入范围。

## Quick start

新建 Make App 或复用其他项目骨架时，先按[新项目首次验收](references/testing-and-audit.md#新项目首次验收)跑通一个真实入口，再复用到其他页面。首次授权和普通业务读取均核对[跨请求主体一致性](references/service-principal-permission.md#跨请求主体一致性)。按[字段拒读](references/scoped-route-feedback.md#字段拒读)区分字段收窄与整对象拒读。

1. Inspect `apps/docs/api.md`, Service/UI schema adapters and types, principal-permission code, providers, router, object pages, create/edit forms, submit builders, refresh flow, and tests.
2. Read `references/permission-boundaries.md` before selecting scope, permissionKey, schema collection, or field access state.
3. Read `references/service-principal-permission.md` before changing `/principal/permission` or interpreting IAM `fieldAccess`. Confirm only the response contract needed by this App; questions about Console configuration do not add App features or release prerequisites.
4. Read `references/ui-permission-runtime.md` before changing route/action gates, create/read/update field sets, payload filtering, or refresh.
5. Read `references/system-field-contract.md` before implementing ID/audit create or edit capability.
6. Read `references/testing-and-audit.md` before implementation and before reporting completion.
7. Implement tests first, then the Service/schema boundary, permission pure model, route/action gates, field-set consumers, submit allowlists, and refresh invalidation.
8. Run host tests, the behavioral conformance suite, and `node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"` using the [installed paths](references/testing-and-audit.md#验证命令与安装路径). For nonstandard roots, helper names or create-call signatures use the [audit configuration](references/testing-and-audit.md#audit); do not force the host to match example names. `REVIEW_REQUIRED` is not PASS: retain the result and verify the identified production branches before a manual review conclusion. Wire permission checks into the host's default test, CI, or publish gate; a one-off local run is not a continuous gate.
9. When publishing or installing this Skill, run `check-installed-skill-sync.mjs` with explicit source and installed directories. When the release changes shared Make response/auth/permission guidance, publish the platform package, run `npx skills update qfeius/make-platform-skills`, then run the repository-wide `check-installed-make-platform-skills-sync.mjs` with explicit source and installed Skill roots. Keep these local release checks out of portable host CI.

## Make App permission contract

Read [permission-boundaries.md](references/permission-boundaries.md#platform-authority-and-response-formats) for the bundled Make App permission dictionary, response shapes and field defaults. Use `scripts/permission-registry.mjs` to check concrete names before changing examples, audit rules or test expectations. Existing generated code and a green fixture suite are not protocol evidence.

本 Skill 随包提供权限点清单、principal 响应、Schema 集合及字段规则，使用者无需访问内部设计文档。实际接口与本地合同不一致或语义未定义时，先提出具体疑问，不自行增加权限点或规则。Console 配置方式、配置合法性与权限后端聚合实现不属于本 Skill。

服务端默认只发 App 范围，保留每个授权关口。收窄 IAM 权限点须通过[决策等价验证](references/service-principal-permission.md#权限点精简)和[固定过滤验收](references/principal-filter-verification.md)，核实真实请求和授权结果。

## Required contract

本节的 `createFields ∩ data.record.create 字段状态` 规则适用于普通新建。对象有有效 `bpmDefinitionKey` 时，先按 [make-app-approval](../make-app-approval/SKILL.md) 选择审批新建分支：UI 和 Service 均以启动配置授权字段为准，不再与普通 IAM 字段集合求交；应用、对象及新建操作权限仍保留。此例外不扩展到普通已有记录编辑，也不把“我的审批”固定导航作为业务对象菜单权限项。详细合同见 [审批新建字段](../make-app-approval/references/initiation-contract.md)。我的审批节点办理另按 [任务详情授权](../make-app-approval/references/task-detail.md) 使用当前任务 fieldPermission/actions，字段定义来自 bpm-task 响应的 data.formMetadata，不从普通 entity/Schema 补字段、不套普通 update 字段或启动节点权限；Workflow 执行最终授权。节点元数据不写回普通 Schema/权限缓存。节点附件预上传重查任务授权，发起人撤回依据最新流程 starter；这些能力不放宽普通 CRUD。

- Expose `/api/make/app/principal/permission`; have Service call `/api/make/iam/v1/principal/permission` with App scope, `MakeService.GetResource`, and the established login context. This is a direct Make proxy: return every completed IAM response unchanged, including 2xx/4xx/5xx status, Content-Type, and body. Do not request tenant-root scope or upstream platform permission filters. Before strict normalization, classify rows with `references/permission-boundaries.md`: ignore only clearly unrelated rows, and fail closed for every selected or unclassifiable row.
- Current-context-based tenant resolution follows `make-app-auth/references/service-fronted-mode.md#current-context-consumption`. Only the actual App-scoped IAM response is the principal-permission result, not auth compatibility claims.
- The IAM wire success is `{code:200,data:{principal,scope,permissions}}`, unlike bare auth identity. Service preserves it; the UI request adapter checks code and unwraps data exactly once before permission normalization. Before using grants, [bind the response scope to the trusted tenant and App](references/service-principal-permission.md#核对授权范围). Verify the production UI loader boundary as well as the DTO-only pure model; see `references/testing-and-audit.md`.
- Bind permission results to the current App, entity and operation. Consume the backend's resource/effect/fieldAccess results without adding client-side resource override or policy aggregation rules. Keep the existing UI → App Service → Make API call chain and let Make APIs perform final authorization.
- Keep create, visibility, and editability as separate field-set decisions:
  - create form: permission-filtered Schema `createFields`, `data.record.create` field access containing `creatable|*`, the independent operation gate, and host create capability;
  - list/detail/filter: `fields ∩ meta.field.read fieldAccess(readable states)`;
  - edit/cell edit: visible `fields ∩ editableFields` plus `data.record.update` and its editable field state; batch uses independent `data.record.bulkUpdate` field decisions.
- `meta.field.update` changes Schema structure and cannot grant business data editing. Business write keys must be selected from the documented record operations. Retain the real record keys and valid matching data wildcards. UI controls, submit whitelists, and Service writes must apply the same current field rule and independent record-operation gate.
- Keep entity, field and record authorization independent: `meta.entity.read` controls whether a Schema-present entity appears in navigation and can enter its object route; both the navigation and the dynamic route must reject the entity when this permission is absent. `meta.field.read` controls authorized columns/table headers when business content is rendered; `data.record.read` controls record/detail requests and values. Denied or revoked record read does not remove metadata-authorized navigation or rewrite field grants, but replaces the current record-reading business content as a whole with resource feedback. Unmount its title, toolbar, headers, data and dialogs, skip denied requests, and invalidate cached values and stale work. Do not preserve an empty table shell around the feedback.
- Principal fieldAccess uses arrays of the seven supported access values. Preserve all members; create requires `creatable|*`, edit requires `editable|*`, and metadata visibility has its own allowed members. Do not stringify arrays, take one member, or restore the obsolete state-priority rule. Only readonly/hidden/masked values without the relevant write capability cannot authorize writes. Schema and host capability still bound every field; see the response reference.
- Distinguish all-empty applicable field maps from a nonempty map lacking the requested field and wildcard. Never default a missing map property to `{}` or add editable access for an unlisted field. See `references/permission-boundaries.md` for matching, coexisting results and the principal-only empty-map default.
- Treat missing `createFields` as empty. Never fall back to `fields`, and preserve `editableFields` for ordinary update; do not use it to gate independent bulkUpdate.
- Gate ordinary create entry and submit with `data.record.create`; resolve its fields from permission-aware `createFields` and create-eligible state, not metadata operations. Approval create uses authorized 启动配置 fields from `make-app-approval`. `meta.field.create` exists but creates Schema fields, not business values. Keep update/delete/bulkUpdate operation keys independent.
- Recompute the latest create/edit allowlist before submit and build payloads from it. Never spread the complete form store into a protected mutation.
- Exclude ID and system audit fields from create capability. Keep existing audit-field edit capability when the field is visible, update-authorized, and supported by the host editor.
- Keep create-only invisible fields available only in create mode. `creatable` alone does not grant read or edit; evaluate any coexisting members independently.
- Add App/object/fixed-route guards; hiding menus or buttons is not authorization. Recheck handlers before reads and mutations.
- 浏览器直接读取普通完整 Schema 时，每次通过认证进入 App（含重载）先取权限再取裁剪后的 Schema，各一次。固定页面通过独立能力接口初始化时按[固定页面验收](references/fixed-service-verification.md#验收顺序)计数。菜单往返和普通刷新复用已覆盖的有效结果，业务需要未查范围时[按需补查](../make-app-service/references/request-reuse.md#按需补查)，分别[验收次数](../make-app-service/references/request-reuse.md#验收矩阵)。[显式恢复](references/ui-permission-runtime.md#refresh-generation)先停用旧授权、Schema、表单与记录请求，新权限和 Schema 同时生效后再按授权读取。记录拒读卸载被替换内容及子组件，保留独立创建资格。单次操作被拒保留已授权输入。
- Fail closed on permission or Schema failure. Leave row-level `dataCondition` enforcement to backend APIs.
- Permission and Schema request failures must retain the safe structured `kind/status/title/description/traceId` from the shared request adapter through Provider state to the error outlet. Use `make-app-observability` for request-error classification and card presentation; do not reduce these failures to a plain string or expose raw upstream errors. A denied permission result is still a forbidden state, not a fabricated request failure.
- Add Service/schema, permission-model, route/page, payload, special-field, refresh, and negative audit tests.

## Reference map

| Task | Read |
| --- | --- |
| Platform vs App scope, create/read/update field surfaces, Schema collections, matching | `references/permission-boundaries.md` |
| Service endpoint, IAM request/response and field-state consumption | `references/service-principal-permission.md` |
| Providers, helpers, routes, create/edit flow, payload, refresh, Lookup | `references/ui-permission-runtime.md` |
| Exact ID/audit create exclusions and edit compatibility | `references/system-field-contract.md` |
| Required tests, audit signals, completion blockers | `references/testing-and-audit.md` |
| 固定业务路由、单对象及多对象首存、原页恢复和整页刷新的行为验证 | [固定页面验收](references/fixed-service-verification.md) |
| Auth/session | Use `make-app-auth` |
| Schema/API transport and cache | Use `make-app-service` |
| Form/empty-state presentation | Use `makeui` |
| Table/cell-editor mechanics | Use `canvas-table-integration` |
| Selection, row precheck, batch actions | Use `make-app-actions` |
| Runtime gateway and packaging | Use `make-app-runtime` |

## Audit

普通项目保留原静态审计。只有已核对完整路由清单和唯一创建入口的固定页面，才可按[固定页面验收](references/fixed-service-verification.md)提供 `--fixed-service-adapter`。`--strict-warnings` 将所有警告列为失败。各适配器分别验证自己的范围，不能覆盖其他失败、待复核项或宿主测试。

本地运行先定位当前安装的 Skill 目录，将 `<skill-dir>` 替换为其绝对路径；项目根目录和宿主适配器参数也使用绝对路径，并保留引号。命令可从宿主工作目录执行，详见 [验证命令与安装路径](references/testing-and-audit.md#验证命令与安装路径)。

```bash
node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"
```

When the App imports the packaged permission notice, run the same audit with a thin adapter to its real rendered feedback. After copying the complete tool directory as described in [Host gate integration](references/testing-and-audit.md#host-gate-integration), use this project-local command:

```bash
node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>" \
  --feedback-adapter "<project-root>/test/adapters/administrator-feedback.mjs"
```

The command above is for local verification through the installed Skill. Check production imports before running it. For nonstandard shared modules, pass the same complete `--config` alongside `--feedback-adapter` locally and in the [host gate](references/testing-and-audit.md#host-gate-integration). Use the complete versioned scripts directory for every local gate. No adapter or failing host behavior exits nonzero. Optional SDK/backend absence is covered by the contract. This remains a project gate, not an automatic makecli hook.

按[平台审计回归](references/testing-and-audit.md#平台审计回归)逐表核实实际请求对象、最终行源、权限上下文和刷新来源。分别确认审批历史、导航目标和业务记录的授权依据，追到每个调用方并验证字段单独收窄。按[出站核验](references/principal-filter-verification.md#先核实出站请求)检查 IAM 最终报文，区分请求和响应处理。按[验收规则](references/testing-and-audit.md#completion-rule)分别记录原始审计、宿主行为和发布结果。项目补测不能覆盖审计失败。

仅 `PASS`（0）通过。`FAIL`（1）和 `REVIEW_REQUIRED`（2）均阻断，参数错误（2）按诊断区分。逐项复核警告，保留运行时测试。
For a strictly read-only Make App with zero business-record write surfaces in both UI and Service, do not add fake create/edit/delete paths or skip the audit; instead declare `"recordWriteMode": "read-only"` in a shared `--config <json-file>`. The audit performs a three-state static write-surface scan over raw UI and Service runtime sources (`WRITE_FOUND` fails closed with `read_only_host_has_write_surface` and retains full CRUD checks; `UNPROVEN` unresolved write candidates return `REVIEW_REQUIRED` exit 2 and never auto-pass; only `VERIFIED_READ_ONLY` permits read-only mode) while keeping all IAM, `meta.entity.read`, `meta.field.read`, `data.record.read`, refresh, and feedback checks mandatory. Verified strict read-only hosts pass the same `--config <json-file>` (or standalone `--read-only`) to `permission-conformance-suite.mjs` when omitting write helpers, keep `principal-response-conformance-suite.mjs`, and verify omitted/rejected write routes with zero upstream writes in Service tests instead of `write-permission-conformance-suite.mjs`; see `references/testing-and-audit.md`.
It rejects obvious `fieldAccess` state-array coercion through `String(...)`, text helpers, template interpolation, `.toString()`, or `.join()` when the coerced value affects normalization output or permission evaluation, including direct control-flow conditions. Diagnostic-only logging, comments, and string literals inside a named normalization helper must not fail the audit, regardless of whether the parameter uses a generic or `fieldAccess`-specific name. The executable behavior contract remains authoritative.

Also expose a thin host adapter and run the executable behavior contract:

```bash
node "<skill-dir>/scripts/permission-conformance-suite.mjs" "<host-adapter-module>"
```

Also verify UI submit and Service rejection through production boundaries:

```bash
node "<skill-dir>/scripts/write-permission-conformance-suite.mjs" "<host-write-adapter-module>"
```

Use the write harness contract in `references/testing-and-audit.md`; a passing pure model cannot replace this check.

Also run the wire-response contract against a thin adapter to the production UI permission loader:

```bash
node "<skill-dir>/scripts/principal-response-conformance-suite.mjs" "<host-loader-adapter-module>"
```

This protects business-code validation, one-time unwrap, empty IAM grants and retained denial contacts; the existing pure-model suite does not exercise SDK response decoding. The adapter contract and host-gate instructions are in `references/testing-and-audit.md`.

If the adapter is TypeScript, run the same command through the host's existing TypeScript runner. Do not add a runtime dependency only for this check. The adapter must delegate to the production permission helpers and create-capability guard; it must not reimplement them in the test.
Keep the audit and conformance runner project-local or install them through a versioned dependency before making them a host gate. Follow [Host gate integration](references/testing-and-audit.md#host-gate-integration) to retain sibling script dependencies. Do not hardcode another workspace checkout or a developer home-directory Skill path into portable CI.

For local Skill install/release verification, run from the Skill source repository root and compare the complete source and installed directories:

```bash
node skills/make-app-permission/scripts/check-installed-skill-sync.mjs \
  skills/make-app-permission <installed-skill-dir>
```

The checker reports source-only, installed-only, and content-mismatch files. Pass an explicit install directory; do not embed a developer home path in the Skill or in host CI.

For a release that changes the shared Service/auth/permission contract, update the
installed platform package first, then verify all affected Make App Skills:

```bash
npx skills update qfeius/make-platform-skills
node scripts/check-installed-make-platform-skills-sync.mjs \
  skills <installed-skills-dir>
```

Run this only after the source revision has been published through the platform
Skill release flow. It is a local release verification, not portable host CI.
