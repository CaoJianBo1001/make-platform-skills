---
name: make-app-actions
description: "Use when generating, integrating, refactoring, reviewing, or debugging Make record-list actions: CanvasTable actions are the default desktop/tablet selection and batch workflow, while 手机/phone 卡片/card and mobile detail pages reuse single edit/delete actions. Triggered by 复选框, 行操作, 选择操作栏, 编辑, 删除, 批量编辑, 暂无可用的操作, selectAll, Shift selection, selectionIntent, 手机卡片操作, 手机详情操作栏, 行级写权限预检, noPermissionRecordIds, record-write-permission, records/bulk, @qfei-design/make-app-actions, or action tests. Covers headless single-record action reuse, independent update/delete/bulkUpdate permissions, Canvas selection intent, immutable snapshots, Service precheck/bulk contracts, denial feedback, stale safety, and tests. Does not own CanvasTable internals, principal IAM policy, general Service layering, page shell, field editor internals, auth, runtime packaging, DSL, Make CLI, or filter/sort/group semantics."
metadata:
  version: 0.1.29
---

# make-app-actions

点击与提交复用当前 App 访问结果。按 [请求复用与验收](../make-app-service/references/request-reuse.md) 区分普通数据刷新和访问恢复，保留独立操作权限、选择快照、行级预检、锁与提交时的权威校验。

宿主明确启用业务草稿时，按 [业务草稿合同](../make-app-service/references/business-record-drafts.md) 保持项目保存状态只读、局部修改不改状态，并在正式业务批量动作的预检与执行处落实资格。普通编辑/删除草稿仍沿用原权限；未启用时不添加草稿规则。

Treat record operations, permission behavior, row-level precheck, single
edit/delete, and desktop/tablet selection and batch edit as one integrated Make
record-list capability. Desktop/tablet writable lists use CanvasTable selection
and the standard action bar. Phone lists use cards and reuse only the headless
single-record action model; the standard phone experience has no record
selection or batch operations.

This Skill owns the consumer-side action workflow. The package owns reusable
selection/action models and standard UI; the host owns principal state, Service
requests, query context, field controls, business feedback, and list refresh.

## Workflow

业务新建保存/发起恢复、发起人撤回、任务继续提交、流程状态及审批锁边界使用 [make-app-approval](../make-app-approval/SKILL.md)。本 skill 继续负责普通记录操作；其行预检、快捷编辑和批量操作不得绕过真实审批状态/锁。审批新建按钮不从普通选择操作栏模型推导，也不在此实现任务审批动作。业务详情的撤回由审批 skill 的记录生命周期提供独立动作，不套普通编辑/删除预检，也不生成批量撤回；详情保留独立“发起审批”，该动作不套普通编辑/删除预检且不执行普通保存；编辑页仍可“保存并提交”，编辑及数据保存通过原权限链。

1. Inspect the host presentation mode, package manager, Node/React/UI-library compatibility,
   installed CanvasTable version and docs, normalized runtime schema, principal
   permission model, records query state, Service routes, edit/detail surfaces,
   and related tests.
2. Install `@qfei-design/make-app-actions@^0.3.1`. For desktop/tablet, verify the
   installed CanvasTable satisfies the compatibility range `^1.3.1`. Use the
   [CanvasTable installation baseline](../canvas-table-integration/SKILL.md#pre-flight-check)
   for new installs and requested upgrades.
   A phone-only headless action task does not add a table dependency.
   Read each relevant installed `package.json` first
   and verify its resolved version satisfies the required range; then
   read `package.ai.json`, parse `package.ai.json.readOrder`, read every declared
   file in order, and use public exports only. Read
   `references/package-integration.md` before changing package integration.
3. For desktop/tablet, use the published CanvasTable 1.3.1 contract for the public selection snapshot,
   `clearSelection`, `setRowColors`, and `clearRowColors` APIs required by the
   package adapter. Its public docs must also guarantee that business row colors
   remain visible above selection and hover backgrounds. If the cleanup API or
   precedence guarantee is missing, report a CanvasTable upgrade blocker. Use
   `canvas-table-integration` for CanvasTable mechanics; do not deep-import table
   internals or patch the rendering order with host CSS.
4. On desktop/tablet, enable multiple selection and normalize every public Canvas selection event
   with `resolveCanvasSelectedRecordSnapshot`. Preserve `selectionIntent`; never
   infer select-all from selected and total counts. Treat CanvasTable instance
   replacement and same-query `totalCount` changes with the lifecycle in
   `references/selection-and-operation-snapshot.md`; never replay an action-owned
   selection into a replacement instance. Limit one supported Shift range gesture
   to at most 200 records through the installed CanvasTable public contract; if
   that contract cannot enforce the limit, report a capability blocker instead of
   emulating private selection state in the host. CanvasTable 1.3.1
   `GroupTableComponent` does not support Shift range selection; do not emulate
   Shift ranges in the host unless the installed grouped-table public contract
   explicitly adds that capability.
   For a new App, render the package's generic `RecordSelectionActionBar` with
   host `ActionButton`/`IconButton` wrappers and default Lucide icons through
   `MakeAppActionComponents`, including Ant Design hosts. The published AntD
   action-bar adapter embeds Ant Design icons; retain it only in existing
   integrations outside the requested icon work.
5. Build single edit, single delete, and desktop/tablet multiple batch-edit actions from the
   current cached principal snapshot. Keep `data.record.update`,
   `data.record.delete`, and `data.record.bulkUpdate` independent.
6. On desktop/tablet, validate the resolved selection and package batch limit
   when an action is clicked. On phone, resolve only the clicked/current record;
   no selection or batch limit applies. Perform the applicable package local row
   validation, then freeze one immutable operation snapshot before any
   asynchronous precheck starts.
7. Before opening single edit or batch-edit UI, send that complete frozen target
   to one host Service precheck. Do not call Make from UI and do not split a
   denied multi-record request into diagnostic requests. For explicit selection,
   map authoritative `noPermissionRecordIds` from the documented HTTP 200 business
   denial to exact whole-row error-red feedback. Select-all denial has no row IDs
   and remains toast-only. Preserve completed HTTP failures from precheck/bulk;
   explicit-mode object/operation denial may be HTTP 403 with `reason: "permission_denied"`, not row code `20000032`.
8. For batch edit, filter fields by runtime read/update permissions and package
   capability. New Make App hosts use the package's public generic
   `RecordBatchEditModal` with the selected design system's injected `Modal`,
   `FieldSelect`, and `ModeControl` to meet the default field-icon contract.
   This includes Ant Design hosts: `AntdRecordBatchEditModal` in `0.3.1` does
   not provide a public `FieldSelect` customization entry. Never mix AntD into
   another design system or copy the package modal.
   The host must use its installed design system's public overlay API to keep
   injected popups outside clipping ancestors and above the owning dialog while
   preserving focus, Escape, and outside-click behavior.
   Desktop/tablet batch-edit **field choices** show the default
   [Make field-type icon](../makeui/references/field-type-icons.md) before each
   field name; value, mode and candidate options do not receive field icons.
   Reuse the frozen operation snapshot on submit. When desktop/tablet action
   surfaces are included in the project's MakeDesign scope, follow the
   [theme wiring](references/package-integration.md#makedesign-action-theme).
9. For a cleared MultiSelect, follow [多选清空](references/batch-edit-flow.md#多选清空) and preserve the field key with JSON `null`.
   Send one host Service batch request. Service sends one Make
   `/data/v1/field` request; do not loop single-record updates and do not use
   `runRecordBatchMutation` as the Make default path.
10. Invalidate stale prechecks and submissions on selection, object, access, or
    query-context changes. Clear selection when keyword, filter, sort, group, or
    object context changes. A successful applied-query handoff clears selection;
    draft edits and failed saves/queries do not redefine the action target.
11. For phone cards and detail task pages, read `references/mobile-card-actions.md`:
    use the package root headless core for the clicked/current record, never
    mount CanvasTable or the selection action bar, and do not expose record
    multi-select or batch actions. Card actions and detail actions are separate
    surfaces over the same one-record lifecycle; neither replaces the other.
12. On desktop/tablet, remove edit/delete commands from detail surfaces when
    these actions are owned by the selection bar. Keep detail open as a
    read/display action.
13. Add the tests in `references/testing-and-pitfalls.md` before reporting the
    workflow complete.

## Topic reference map

| Task / topic | Read |
| --- | --- |
| Package installation, UI-library compatibility, public imports, host/package boundary | `references/package-integration.md` |
| Independent operation permissions, cached principal, action visibility, denial UI | `references/action-permission-model.md` |
| Canvas selection intent, 200 limits, query identity, immutable operation snapshot | `references/selection-and-operation-snapshot.md` |
| UI-Service precheck and bulk routes, Make payloads, errors, call-count invariants | `references/service-contract.md` |
| Single action behavior, batch modal fields, submit lifecycle, stale selection safety | `references/batch-edit-flow.md` |
| Phone card and detail single edit/delete, no record selection or batch operations | `references/mobile-card-actions.md` |
| TDD matrix, integration checks, races, readiness blockers | `references/testing-and-pitfalls.md` |
| Canvas selection events, clearSelection, row colors, Shift selection | Use `canvas-table-integration` |
| Principal IAM endpoint, permission resource matching, field access | Use `make-app-permission` |
| Service layering, adapters, validation, logs, request context | Use `make-app-service` |
| Toolbar/table placement, Drawer layout, field controls | Use `makeui` |
| Global filter expression and applied filter state | Use `make-app-filter` |
| Applied sort state | Use `make-app-sort` |
| Group path and `groupFilter` composition | Use `make-app-group` |

## Non-negotiable invariants

- The installed `package.json` is the authoritative package-version source. For
  this Skill, resolve `@qfei-design/make-app-actions@^0.3.1` before reading
  `package.ai.json`; its published `0.3.1` manifest has stale `0.3.0` version and
  install fields that must not downgrade the integration.
- On desktop/tablet, resolve `@qfei-design/canvas-table@^1.3.1` for the published row-color
  precedence and `clearRowColors` contract. Do not accept `1.3.0` for a writable
  CanvasTable record-action list and do not emulate the missing behavior in host code.
  A phone-only headless single-record action integration does not require CanvasTable.
- Desktop/tablet Make CanvasTable record lists get selectable rows and the standard action bar
  by default. A strictly read-only list may opt out explicitly only when
  read-only is an object/product capability, not merely the current user's lack
  of write permissions; a user with no actions still gets scheme two.
- On desktop/tablet, exactly one selected record shows edit/delete according to their independent
  permissions. Two or more selected records show batch edit according only to
  `data.record.bulkUpdate` and available batch-editable fields.
- On desktop/tablet, when no selected action is available, keep scheme two: show the selected count,
  lock icon, `暂无可用的操作`, and close control.
- Phone record lists use cards, not CanvasTable. They do not expose record
  multi-select, select-all, Shift selection, the selection action bar, batch edit,
  or any other batch operation. This does not change multi-select form fields.
- A phone card resolves only the clicked record through the package headless
  core. It may show independent single edit/delete actions, but must not derive
  its target from an old desktop selection snapshot. Unmounting the desktop
  CanvasTable clears action selection; returning starts the new instance empty.
- Use the current cached principal permissions for action clicks and submissions.
  Do not refetch principal per operation.
- Treat package local row checks as immediate feedback, not final authorization.
  The row precheck and final write endpoint remain authoritative.
- Freeze target mode, IDs or exclusions, selected count, object/entity identity,
  `filter`, and `groupFilter` before precheck. Precheck and mutation must use the
  same snapshot. Do not invent an undocumented `snapshotToken`/opaque token or
  replace the target with one; only use such a token when the installed host
  Service contract explicitly defines and verifies it.
- Keep `filter` and `groupFilter` separate and unchanged. They are accepted only
  for select-all targets and are combined by backend semantics, not by UI or
  Service string rewriting.
- Explicit selection and exclusion lists each allow at most 200 IDs. An explicit
  selection over 200 is blocked without opening the modal and keeps selection so
  the user can deselect rows.
- One supported Shift range-selection gesture selects at most 200 records. Enforce
  this through the installed CanvasTable public contract; do not add host-owned
  keyboard/range-selection internals when that capability is unavailable.
- An explicit precheck HTTP 200 business denial with authoritative
  `noPermissionRecordIds` blocks the action, shows the canonical denial toast, and
  marks only those exact rows with the host error-red row style. That semantic
  color must remain visible while a denied row is selected or hovered. Clear the
  action-owned command color through `clearRowColors`; do not use
  `setRowColors(rowKeys, undefined)` as cleanup. A select-all 403 returns no row
  IDs, shows the same toast, and never invents rows to highlight.
- One action produces at most one Make permission-precheck request and one final
  Make mutation request. Never use per-ID diagnostics or per-record update loops.
- Selection/query races must not open stale UI, apply stale feedback, clear a
  newer selection, or submit a target different from the prechecked target.
- CanvasTable instance replacement clears action-owned selection exactly once.
  Same-query total growth re-normalizes the current public snapshot; total shrink
  clears through the installed public `clearSelection()` contract.
- Use runtime schema and field permissions for batch fields. Never downgrade an
  unsupported complex field to a plain input.
- The shared batch modal does not include automation-flow controls.
- Do not introduce Ant Design into an Arco, shadcn/ui, or other non-AntD host.
  Use the package generic `RecordBatchEditModal` with host component injection;
  the host must not copy package modal state or validation behavior.

## Handoffs

- With `canvas-table-integration`: it owns public CanvasTable selection/highlight
  mechanics; this Skill owns how those snapshots drive action state and writes.
- With `make-app-permission`: it owns principal loading and permission matching;
  this Skill consumes the cached result and owns independent action semantics.
- With `make-app-service`: this Skill defines action request contracts and timing;
  Service owns strict parsers, Make adapters, login-context forwarding, logs, and
  tests.
- With `makeui`: it owns the surrounding list, chosen component library, Drawer,
  task-route and card-action visuals; this Skill owns package action state,
  phone single-record action lifecycle, the desktop/tablet standard bottom
  action-bar placement, supported modal adapters, and action lifecycle.
- With filter/sort/group Skills: consume their latest successfully applied query
  context. Any successfully applied query change clears selection and invalidates
  pending action work; draft edits and failed saves/queries preserve the current
  selection. `groupFilter` composition stays with `make-app-group`.
