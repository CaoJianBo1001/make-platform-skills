# Preset and Data Flow

Use this reference for permission-aware Entity Preset hydration, save-before-apply,
concurrent saves, records timing, and stale requests.

## Contents

- State and access context
- Hydration and sparse persistence
- Concurrent saves and stale results
- Records query and logs

## State and access context

Keep normalized schema, loaded Preset, applied filter/sort, session search, panel
drafts, Preset loading, active save requests/errors, and records query state
separate. A save failure must not replace the page with a load-error state.

Use `make-app-permission` for object/list access policy. Sorting a user's Preset
does not require record-edit permission, but it must follow the list-access gate.
Represent each request context explicitly:

```ts
const presetContext = { enabled, entityKey, generation };
```

Increment `generation` whenever `entityKey` or permission-enabled state changes.
身份、租户、App 或授权代次变化时，即使对象和 `enabled` 不变也要推进 `generation` 并重置状态。旧页面的在途读取不得写回，迟到保存按共享规则处理失效。
Use that stable monotonic number as `useRecordSortController.resetKey`; never pass a
new object on every render.

When permission becomes disabled or access is revoked, block new schema/Preset GET,
Preset PATCH, and records requests. Invalidate in-flight UI results, close panels,
and clear entity-scoped draft/error state. If an already-sent save commits upstream,
reload Preset after access is enabled instead of applying its stale response.

## Hydration

按[共享 Entity Preset](../../make-app-service/references/request-reuse.md#共享-entity-preset)合并读取，复核已完成的配置，恢复前不抢发默认查询。在访问已启用、当前 Schema 可用后恢复筛选，清洗已保存排序。普通记录按筛选和排序读取，桌面分组按筛选和分组读取。

按[Preset 读取失败](../../make-app-service/references/request-reuse.md#preset-读取失败)分类。身份失效或拒绝时不得降级。仅允许降级的普通错误可在请求结束并提示后，首次用空排序，重读保留仍有效的已应用排序。

Sanitize saved sort so missing, duplicate, malformed,
non-sortable, and sixth-or-later entries never reach records.

## Confirm and sparse persistence

Confirmation follows:

```text
validate draft
  -> PATCH /api/make/app/entities/:entityKey/preset with { sort }
  -> save success in the active context
  -> replace applied sort
  -> reset table/query context
  -> resolve the active plain list or grouped root, reusing data only while verified fresh
```

Save failure keeps previous applied sort and records, preserves the open draft, and
shows a local error. Do not optimistically apply and roll back.

Preset save success is the commit point. A subsequent records or root-group
query failure must keep the new applied sort. Do not roll back Preset.
Close the confirmed panel and retry only that read with the new query.

Writes are sparse:

```json
{ "sort": [{ "fieldKey": "<sortableFieldKey>", "order": "desc" }] }
```

Saving sort must not send a stale `filter` or `group`; saving filter or group must
not send sort. Service and upstream update semantics preserve sibling dimensions
without a client read-modify-write. Clearing uses `{ "sort": [] }`. Session search
is never persisted.

## Concurrent sparse saves

Package controller `saving` prevents duplicate confirmation of one sort draft. The
shared host lifecycle separately tracks concurrent filter and sort PATCHes with a
pending-request count or, preferably, a Set of active request ids:

- register before PATCH and remove that id once in `finally`
- never decrement a replacement context or below zero
- keep shared saving active while any current-generation request remains
- associate each failure with its request and dimension
- a successful save must not clear an error owned by another concurrent save
- stale completion may release only its registered slot and cannot update current
  values, panels, or errors

Do not serialize independent dimensions to simplify a boolean. Concurrency relies
on the atomic sparse-merge contract in `service-contract.md`.

## Stale results

Capture `enabled`, `entityKey`, `generation`, and request id for every Preset
load/save. Apply a result only when all still match the active context.

Treat `A -> B -> A` as three generations. Ignore the first A result even though its
`entityKey` matches again. Permission enable/disable is also a context transition.
The package `resetKey` and host request-generation checks are complementary.

For a disabled, changed, or stale context:

- ignore the result and do not update applied filter/sort
- do not close a current panel or mark the new context ready
- do not request records for the stale context
- log a safe stale-result branch

Entity/access changes close filter/sort/header menus, clear drafts and scoped
errors, hydrate only enabled contexts, and reset CanvasTable virtual-page state.

## Records query

普通记录和分组叶子按已生效的 `sort` 排序。根组和子组按剩余层级的 `group[].order` 排序，不传普通 `sort` 或 `fields`。仅普通排序变化时，仍有效的根组和子组无需重查，清理旧记录页、叶子页和对应在途结果，保留原选择失效与表格重置规则。 分组载荷由 [分组合同](../../make-app-group/references/service-contract.md#record-groups-contract) 定义。下例只适用于普通记录和叶子记录中的筛选、排序部分。

```ts
const query = {
  ...(filter ? { filter } : {}),
  ...(appliedSort.length ? { sort: appliedSort } : {}),
};
```

Encode query-string JSON once in the UI adapter and parse once in Service. Any
applied filter/sort change creates a new query context: cancel or ignore old
record responses, clear affected virtual record pages, and return to the first row/page. Search may
reload records without Preset persistence; refresh retains current applied state
and does not overwrite drafts.

Paginated/virtual lists require a documented stable ordering contract from Make
Data/backend. Forward user sort exactly and never inject a hidden tie-breaker. If
equal values cannot produce stable pages, treat pagination sorting as a blocker
rather than accepting duplicate or missing rows.

## Boundary logs

Log Preset adapter/hook entry, success, failure, clear, and stale branches with
`entityKey`, dimensions, and sort count. Never log expressions, records,
credentials, cookies, Authorization, tokens, or secrets.
