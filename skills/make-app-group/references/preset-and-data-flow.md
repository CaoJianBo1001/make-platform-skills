# Preset and Data Flow

Use this reference for permission-aware Entity Preset hydration, save-before-apply,
concurrent sparse saves, group-data timing, and stale requests.

## State and access context

Keep normalized schema, loaded Preset, applied filter/sort/group, session search,
panel drafts, Preset loading, active save requests/errors, group root data, group
page loading state, leaf page loading state, and ordinary records query state
separate.

Use `make-app-permission` for object/list access policy. Grouping a user's Preset
does not require record-edit permission, but it must follow the list-access gate.

Represent each request context explicitly:

```ts
const presetContext = { enabled, entityKey, generation };
```

Increment `generation` whenever `entityKey` or permission-enabled state changes.
身份、租户、App 或授权代次变化时，即使对象和 `enabled` 不变也要推进 `generation` 并重置状态。旧页面的在途读取不得写回，迟到保存按共享规则处理失效。
Use that stable monotonic number as `useRecordGroupController.resetKey`; never pass
a new object on every render.

When permission becomes disabled or access is revoked, block new schema/Preset GET,
Preset PATCH, record-groups, and records requests. Invalidate in-flight UI results,
close panels, clear entity-scoped draft/error state, and destroy or reset the
current table instance.

## Hydration

按[共享 Entity Preset](../../make-app-service/references/request-reuse.md#共享-entity-preset)合并读取，复核已完成的配置，恢复前不抢发默认查询。在访问已启用、当前 Schema 可用后恢复筛选并清洗排序和分组。手机展示普通卡片。桌面和平板根据生效分组选择普通记录或首个根组页，再挂载 `CanvasTableComponent` 或 `GroupTableComponent`。

按[Preset 读取失败](../../make-app-service/references/request-reuse.md#preset-读取失败)分类。身份失效或拒绝时不得降级。仅允许降级的普通错误可在请求结束并提示后，首次用空分组，重读保留仍有效的已应用分组。

Sanitize saved group so missing, duplicate,
malformed, non-groupable, and fourth-or-later entries never reach records or
record-groups.

## Confirm and sparse persistence

Confirmation follows:

```text
validate draft
  -> PATCH /api/make/app/entities/:entityKey/preset with { group }
  -> save success in the active context
  -> replace applied group
  -> reset table/query/group cache context
  -> resolve records or root groups for the new applied state
```

Save failure keeps previous applied group and data, preserves the open draft, and
shows a local error. Do not optimistically apply and roll back.

Preset save success is the commit point. If the following root-group or records
request fails, keep the new applied group, do not roll back Preset, close the
confirmed panel, and retry with the new query.

Writes are sparse:

```json
{ "group": [{ "fieldKey": "<groupFieldKey>", "order": "asc" }] }
```

Saving group must not send a stale `filter` or `sort`; saving filter or sort must
not send group. Service and upstream update semantics preserve sibling dimensions
without a client read-modify-write. Clearing uses Preset `{ "group": [] }`.
Session search is never persisted.

## Concurrent sparse saves

Package controller `saving` prevents duplicate confirmation of one group draft.
The shared host lifecycle separately tracks concurrent filter, sort, and group
PATCHes with a pending-request count or a Set of active request ids:

- register before PATCH and remove that id once in `finally`
- never decrement a replacement context or below zero
- keep shared saving active while any current-generation request remains
- associate each failure with its request and dimension
- a successful save must not clear an error owned by another concurrent save
- stale completion may release only its registered slot and cannot update current
  values, panels, or errors

Do not serialize independent dimensions to simplify a boolean. Concurrency relies
on the atomic sparse-merge contract in `service-contract.md`.

## Group data lifecycle

普通记录和分组叶子按已生效的 `sort` 排序。根组和子组按剩余层级的 `group[].order` 排序，不传普通 `sort` 或 `fields`。仅普通排序变化时，仍有效的根组和子组无需重查，清理旧记录页、叶子页和对应在途结果，保留原选择失效与表格重置规则。

Applied group drives data, not the draft. Use a request key that includes:

- enabled state, verified session, tenant, App, principal and access generation
- entity key, record/group mode, root/child/leaf, group path and page
- schema generation
- applied filter expression
- requested fields and applied sort for ordinary and leaf records only
- applied group, including group order
- group page size
- leaf page size
- manual refresh token

When applied group is empty or on phones, use ordinary records. For grouped desktop/tablet views:

1. reset old table state and detach stale root and leaf callbacks
2. resolve the first root page through the shared host, fetching on miss or invalidation
3. store root groups and current-level total from the same data version
4. initialize or refresh grouped CanvasTable with that total
5. handle child and leaf page loads through CanvasTable events

Use AbortController or equivalent cancellation for Service requests. If the host
request library cannot cancel, compare the captured request key before applying
results.

## Stale results

Capture `enabled`, `entityKey`, `generation`, and request id for every Preset
load/save, record-groups request, and leaf records request. Apply a result only
when all still match the active context.

Treat `A -> B -> A` as three generations. Ignore the first A result even though its
`entityKey` matches again. Permission enable/disable is also a context transition.
The package `resetKey`, host request-generation checks, and CanvasTable instance
namespace are complementary.

For a disabled, changed, or stale context:

- ignore the result and do not update applied filter/sort/group
- do not close a current panel or mark the new context ready
- do not feed rows or groups into a stale CanvasTable instance
- do not request records for the stale context
- log a safe stale-result branch

Entity/access changes close filter/sort/group/header menus, clear drafts and
scoped errors, hydrate only enabled contexts, and reset CanvasTable virtual-page
state.

## Boundary logs

Log Preset adapter/hook entry, success, failure, clear, and stale branches with
`entityKey`, dimensions, and group count. Log record-groups and leaf-page loading
with entity, depth, page, count, and total. Never log expressions, records,
credentials, cookies, Authorization, tokens, or secrets.
