---
name: canvas-table-integration
description: "Use when integrating `@qfei-design/canvas-table` into an app or page. Covers consumer-side local, virtual, large-data fast-scroll, and grouped tables; public props/methods/events; row-head and header menus; selection, Shift 200 条上限, row colors, drag, fixed columns, summaries, empty states, async row sync, canvas interactions, cell editing, and Make schema field display. Make record lists use make-app-actions for the default selectable record-action workflow. Use make-app-sort for record sorting and header sort controllers. Route Make record-list grouping behavior, Preset, groupFilter, and leaf pagination to make-app-group. Route Service-side AbortSignal propagation to make-app-service. Only supports `@qfei-design/canvas-table`, not UI-library tables. Does not own Make DSL (use makedsl), page layout (use makeui), or table-library maintenance. Read package AI docs, choose Track A or C, layer Track B for editing, and use public APIs only."
metadata:
  version: 0.1.35
---

# canvas-table-integration

URL 字段与宿主详情／手机共享 [值与安全语义](../makeui/references/url-field-display.md)，表格默认仍按本 Skill 的蓝色、溢出及公开 shape 点击合同；明确接入公共组件主题后，宿主自有 renderer 读取同一语义链接色并随更新重绘，不能将 canvas 表格改为 DOM 链接。

Make 的 Date/DateTime 展示与单元格编辑必须优先使用 `field.properties.format`，读取 [日期 format 主合同](../makeui/references/date-format-contract.md)。Canvas renderer 与宿主表单／详情复用既有日期适配；仅未提供 format 时才用宿主／平台已明确记录的统一默认，不发明默认值，不覆盖已配置 format。不支持已配置格式时报告能力缺口，不能默认分钟。展示格式不决定字段类型或提交形状，隐藏秒仍须保留；具体接线见字段展示与编辑参考。

Number／Currency／Percent 的展示必须优先消费各自数值元数据，读取 [数值展示主合同](../makeui/references/numeric-display-contract.md)。`0` 与 `false` 是有效配置；分组开关必须实际生效，位数上限不等于固定补零。renderer 与宿主字段适配共享这套语义，展示符号和分隔符不进入业务值；具体交接见字段展示与编辑参考。

相关前端展示交接以 makeui 0.4.104 为配套基线，核对当前安装是否包含日期、数值合同及对应验收工具。需要补齐时，沿用同一通道和安装范围。资源缺失时仅暂停依赖它的交接并指出缺少的 makeui 文件。非 Make 表格不要求为此安装 UI Skill 或更改角色。

明确纳入 Canvas 主题同步时，读取 [公共组件语义主题](../makeui/references/public-component-theme.md)，由宿主唯一适配层将固定方案转为公开 `ITableStyle`，沿原 `updateProps({style})` 更新，不销毁表格或按风格 ID 写分支。已核验正式 `@qfei-design/canvas-table@1.3.8` 的语义主题字段和 `CANVAS_TABLE_THEME_CONTRACT`；新主题接入使用此基线，旧项目未要求升级时保留锁版与原兼容路径。保留旧接口默认外观、业务行色优先级、选择／滚动／编辑，未解析 CSS 颜色须在宿主边界求值；不以普通 CSS 覆盖 Canvas 绘制，也不把 PC 表格布局带入手机。

明确启用业务草稿的项目，列表可按权限展示保存状态，但该业务管理字段不可进入单元格编辑；普通单元格提交保持记录原状态，使用原单元格/字段接口，不复用会改变保存状态的整单保存。参见 [业务草稿合同](../make-app-service/references/business-record-drafts.md)，未要求草稿时不新增字段或限制。

Use this skill only for **consumer-side integration** of `@qfei-design/canvas-table`. It does not support Ant Design Table, Arco Table, TDesign Table, native HTML tables, or any other table implementation as the product table.

This skill uses two base tracks and one optional enhancement:

- **Track A base**: non-Make local/virtual tables, public APIs, row-head actions, optional selection/drag/summary, and lightweight canvas interactions.
- **Track C base**: Make schema-driven columns, the shared host field-display registry at `apps/ui/src/lib/make-field-types.ts` or the host equivalent, pure value normalization, field renderers, and overflow-only tooltips.
- **Track B enhancement**: cell editing layered on the selected base track through `customEdit`, controlled commits, popup ownership, host field editors, and rollback.

Choose Track C as the base for every Make schema table; choose Track A only when columns are not Make schema-driven. Add Track B only when editing is explicitly requested or already established. Track B never replaces the selected display base.

Hard Track B rule: every CanvasTable cell edit / 单元格编辑 implementation must follow Track B plus `references/make-cell-edit-defaults.md`. Non-popup editors keep only the CanvasTable active edit border; inner controls must fill the cell and remain borderless. Missing immediate popup opening, post-scroll positioning, normalized values, or unchanged-value save skipping is a readiness blocker.

## Quick start

1. Confirm this is a consumer-side table integration, not table-library maintenance.
2. Check the installed `@qfei-design/canvas-table` version and read its package AI docs in the required order below. Use the [verified installation baseline](#pre-flight-check) for new integrations or requested CanvasTable upgrades. Integrations that combine business row colors with selection or hover require the published `@qfei-design/canvas-table@^1.3.1` contract.
3. Choose base Track A or Track C. Add Track B as an editing enhancement when required; for editable Make schema tables use Track C plus Track B.
4. For Make schema tables, select normalized fields from the current authorized App Schema before table initialization. Follow [请求复用与验收](../make-app-service/references/request-reuse.md) for Make page changes. Build `IColumn[]` plus renderers from the normalized field types, schema `field.properties`, and the shared field type registry. Desktop/tablet field headers also get the default Lucide type icon through the public `prefixRender` API; use [makeui's field-type icon contract](../makeui/references/field-type-icons.md) for the exact mapping.
5. Read only the base-track references and, when editing is in scope, the Track B references from the topic map.
6. Start from the package recipe/example when available, then adapt with the smallest project-local diff.
7. Enable table row defaults unless the user explicitly opts out: `showSN` sequence numbers and the [row-head detail action](references/row-head-action-patterns.md) through `bodyRowHeadSuffixOptions`, with the corresponding keyboard entry.
8. For every writable Make record list, enable multiple selection and route the default edit/delete/batch-edit action workflow to `make-app-actions`. Only an explicitly read-only list opts out.
9. CanvasTable 1.3.1 publishes the business-row-color contract: explicit `setRowColors` / `rowStyleOptions` colors remain visible above selection and hover, and `clearRowColors` restores the underlying row style or built-in background. Resolve `^1.3.1` before using that path; do not repair an older package's rendering order with host CSS or private imports.
10. For Make schema tables, apply the platform field-renderer defaults, including [compact Tag width](references/make-field-display-patterns.md#compact-tag-width) for select and department values. Text-bearing overflow must show ellipsis. A field-value tooltip is enabled by default only for ellipsized overflow or hidden `+N` content.
11. When the object/entity/schema key changes, reset table interaction state and scroll position. Do not carry the previous object's horizontal or vertical scroll into the next object.
12. Keep table initialization independent of row count: create the table after container size plus schema/columns are ready, then apply the latest rows with `setData(latestRows)` in local mode. In virtual mode, select the page-only or identity-aware callback from the installed public docs and preserve its page/request contract. Empty rows remain valid and must still render headers and the empty state.
13. For large-data, fast-scroll, or scrollbar-drag virtual loading, follow `references/virtual-table-patterns.md`; installed-contract selection, request identity, bounded scheduling, stale-request cancellation, pending-page release, atomic total/page writes, and cache limits are delivery requirements for that path.
14. If Track B is in scope, verify the mandatory cell-edit standard before finishing; a non-standard cell editor is not a shippable partial result.
15. Add only the capabilities the user explicitly needs now. Pagination, sorting, grouping, and cell editing remain opt-in; Make record-list selection actions are the default through `make-app-actions`.
16. When table-header sorting is requested, use this Skill only for the documented header menu/suffix mechanics and route sorting behavior, `openWithField`, Preset, and records timing to `make-app-sort`.
17. When Make record-list grouping is requested, use this Skill only for `GroupTableComponent` public API mechanics and route grouping behavior, Preset, `record-groups`, `groupFilter`, and leaf-page timing to `make-app-group`.
18. Before finishing, read the relevant pitfalls reference and verify one concrete table path.

## Do not use this skill for

- publishing `@qfei-design/canvas-table`
- editing the table library itself
- generating or keeping another product table implementation instead of `@qfei-design/canvas-table`
- maintaining `package.ai.json`, `recipes.json`, examples, or docs inside the table library repo
- configuring private npm registries
- treating grouped-table architecture as the default answer
- forcing a new UI component library into a project that already has an editor/component system
- designing or generating Make DSL YAML; use `makedsl` for schema modeling
- designing Service routes, server disconnect handling, or downstream cancellation adapters; use `make-app-service`

## Pre-flight check

Use the verified `@qfei-design/canvas-table@1.3.8` release for new installs and requested CanvasTable upgrades. Keep a compatible existing lock when an upgrade is outside the task. Read the public docs from the version that is actually installed.

Before editing code:

1. Confirm `@qfei-design/canvas-table` is installed in the current project.
2. If there is no `package.json`, stop and tell the user the current directory is not an npm package.
3. If the package is missing, detect the package manager from the lockfile and install it before continuing:
   - `pnpm-lock.yaml`:
     - Make App: for a new App or explicit runtime migration, verify the `make-app-runtime` baseline `"packageManager": "pnpm@10.20.0"`, Node.js `22.20.0`, and Corepack `0.34.0`, then run `corepack pnpm add @qfei-design/canvas-table@1.3.8 --save-exact`. For an existing Make App, preserve its declared runtime and use Corepack to resolve that declared pnpm version; do not migrate the runtime merely to add CanvasTable.
     - non-Make pnpm project: run `pnpm add @qfei-design/canvas-table@1.3.8 --save-exact` and preserve the project's existing package-manager workflow; do not introduce Corepack solely for this integration.
   - `yarn.lock` -> `yarn add @qfei-design/canvas-table@1.3.8 --exact`
   - `package-lock.json` -> `npm install @qfei-design/canvas-table@1.3.8 --save-exact`
4. If no lockfile exists:
   - Make App: a new App or explicit runtime migration must first establish the `make-app-runtime` baseline, then run `corepack pnpm add @qfei-design/canvas-table@1.3.8 --save-exact`. For an existing Make App with no lockfile, stop and hand the package-manager, workspace and CI/install workflow reconciliation to `make-app-runtime`; do not assume pnpm, generate a lockfile, or migrate the runtime merely to add CanvasTable.
   - non-Make project: default to `npm install @qfei-design/canvas-table@1.3.8 --save-exact`.
5. If install fails, stop and report the command and error.

Use `@qfei-design/canvas-table` consistently. If an existing codebase uses a different package name, stop and ask before changing the consumer app dependency.

If an existing Make record list uses another table component, the expected integration target is still `@qfei-design/canvas-table`. Do not preserve a UI-library table as the main record table unless the user explicitly says this page is out of scope for canvas-table.

## Required read procedure

1. Locate the installed package root, or the source package root whose `package.json` name is `@qfei-design/canvas-table`.
2. Read `<package-root>/package.ai.json` first.
3. Parse `package.ai.json.readOrder`, resolve each entry relative to the package root, and verify every declared file exists.
4. Read the remaining entries in the declared order, skipping the already-read `package.ai.json` entry.

`package.ai.json.readOrder` is the source of truth. Do not hardcode `docs/`, `examples/`, monorepo folder names, or other package-internal documentation paths. If a declared file is missing, report the exact path and package version instead of inferring from internal source.

## Topic reference map

| Task / topic | Read |
| --- | --- |
| Public props, methods, events, setup, cleanup | `references/core-props-methods-events.md` |
| Row-head sequence number or open-detail action | `references/row-head-action-patterns.md` |
| Make record-list default selection and edit/delete/batch-edit actions | Use `make-app-actions` |
| Virtual loading, paginated backend integration, large-data fast scrolling, or scrollbar dragging | `references/virtual-table-patterns.md` |
| Schema/meta to `IColumn[]` | `references/column-patterns.md` |
| Default Make field-type icon before ordinary and grouped table headers | [makeui field-type icon contract](../makeui/references/field-type-icons.md) plus `references/column-patterns.md` |
| Custom clickable cell shapes | `references/shape-render-patterns.md` |
| Track A pitfalls | `references/common-pitfalls.md` |
| Cell-edit contract | `references/edit-contract.md` |
| Host-side edit architecture | `references/edit-host-architecture.md` |
| Edit lifecycle, positioning, close/commit/rollback | `references/edit-interaction-lifecycle.md` |
| Platform Make editable-cell defaults | `references/make-cell-edit-defaults.md` |
| Field editor mapping | `references/field-editor-patterns.md` |
| Host component choice | `references/editor-component-selection.md` |
| Attachment editor integration | `references/attachment-editor-patterns.md` |
| Track B pitfalls | `references/edit-common-pitfalls.md` |
| Make field display | `references/make-field-display-patterns.md` |
| Proven downstream usage and unvalidated areas | `references/validated-usage-notes.md` |
| Track workflows, capability checklists, output templates | `references/track-workflows.md` |
| Table-header asc/desc behavior, shared sort panel, Preset and records sort | Use `make-app-sort` |
| Make record grouping, Preset group, record-groups, groupFilter, grouped leaf pagination | Use `make-app-group` |
| Service route cancellation, server disconnect handling, downstream `AbortSignal` propagation | Use `make-app-service` |

### For base Track A

Read as needed:

- `references/core-props-methods-events.md`
- `references/row-head-action-patterns.md` when adding an icon or action to the body row head / sequence-number area
- `references/virtual-table-patterns.md` when using paginated virtual loading, especially for large data, fast scrolling, or scrollbar dragging
- `references/column-patterns.md` when shaping columns
- `references/shape-render-patterns.md` when adding custom clickable cell content
- `references/common-pitfalls.md` before finalizing changes

### For base Track C

Read:

- `references/make-field-display-patterns.md`
- `references/shape-render-patterns.md` when adding canvas shapes
- `references/column-patterns.md` when deriving `IColumn[]` from field schemas
- `references/common-pitfalls.md` before finalizing changes

### Add Track B for cell editing

Read in this order:

1. the selected base-track references; Make schema editable tables must preserve the Track C display baseline
2. package-level cell-edit docs declared by `package.ai.json.readOrder`
3. `references/edit-contract.md`
4. `references/edit-host-architecture.md`
5. `references/edit-interaction-lifecycle.md`
6. `references/make-cell-edit-defaults.md`
7. `references/field-editor-patterns.md`
8. `references/editor-component-selection.md`
9. `references/attachment-editor-patterns.md` when attachment fields are in scope
10. `references/edit-common-pitfalls.md` before finalizing changes

If any required package file is missing, stop and tell the user exactly which file is missing.

## Track composition

- Track A and Track C are mutually exclusive display bases.
- Track B is an enhancement layer, not a replacement base.
- A non-Make editable table uses Track A plus Track B.
- A Make schema editable table uses Track C plus Track B so display normalization and renderer behavior remain intact while editing is added.
- Detailed workflows, capability checklists, and field groupings live in `references/track-workflows.md` and `references/make-field-display-patterns.md`.

## Safety rules and defaults

Treat these as safety rules:

- browser / client-only; never instantiate during SSR
- use a real DOM container with explicit width and height
- use only documented public APIs
- never import from `src` or `dist`
- use `@qfei-design/canvas-table` for product tables; do not substitute UI-library tables
- use `table.tableId` as the namespace key for `globalEventBus.onWithNamespace(...)`
- destroy the table instance on unmount / cleanup
- reset scroll and transient table state when switching object/entity/schema routes. Reusing the same React component for `/objects/:objectKey` is fine only if the table is keyed by that identity or the integration explicitly resets the canvas-table instance/state on identity change
- never pass raw meta directly into the table runtime
- convert meta into `IColumn[]` before creating the table
- for Make schema tables, do not create the table with generic placeholder columns or row-key-inferred columns while waiting for schema
- do not use `records.length`, `rows.length`, or business totals as the gate for creating the table. Empty rows are a valid table state: keep headers visible and show the built-in empty state after `setData([])`
- when rows can arrive before the CanvasTable instance is ready, store the latest rows and call `setData(latestRows)` immediately after instance creation; do not let early data updates disappear because `tableRef.current` was `null`
- never render numeric parser failures as `NaN`, `Infinity`, or exception text; normalize them to an empty display value before canvas rendering
- never accept formatted currency or percent text as the normal backend contract. Values such as strings containing `¥`, `￥`, `%`, or thousands separators are dependency defects; render `-` or surface the data-contract issue instead of silently treating them as API-ready values
- for Make schema tables, preserve normalized `field.properties` on generated columns/edit configs so renderers and editors can use `Number.precision`, `Date.format`, `DateRange.begin/end`, `Currency.symbol/decimalPlaces/useGrouping`, `Percent.decimalPlaces`, `File.maxCount`, and multi identity `maxCount`
- number, currency, and percent cell editors must preserve raw plain-decimal input text and enforce `Number.precision`, `Currency.decimalPlaces`, or `Percent.decimalPlaces` before parsing and commit. Decimal overflow keeps the editor active, shows `最多保留 N 位小数` through a tooltip or external validation surface, and must not call the save API; silent rounding is forbidden unless the host project explicitly documents it
- numeric cell editors must keep the last committed digits intact during invalid IME composition and must not commit the cell when Enter is used to choose an unfinished IME candidate. Follow the numeric editor behavior and verification guidance in `references/field-editor-patterns.md`
- do not put `aria-hidden` or `inert` on the visual canvas-table host, or on any ancestor that can contain the package-created focusable canvas
- if a screen-reader fallback table is needed, keep it as a separate visually-hidden structure and give the visual host its own non-hidden accessible label
- pagination is opt-in: do not add visible pagination controls, page-size selectors, page state, page query params, total-count handling, paginated fetch logic, `virtualOptions`, or `data:load` wiring unless the user explicitly asks for pagination, virtual loading, or paginated backend integration
- when installed docs expose a virtual-page request context, claim it synchronously and pass the same request to the network signal plus `setData` / `setVirtualPageData` or `markPageLoadFailed`; use the legacy page-only path only when that is the installed public contract
- virtual loading failures and cancellations must release the package pending-page marker through the installed package's documented public API; large-data or fast-scroll paths must also use a bounded host scheduler instead of firing every transient viewport page immediately
- sorting is opt-in: when requested, expose header asc/desc only through the host's documented CanvasTable header menu/suffix API, then call the shared `make-app-sort` controller. Do not sort records locally, keep separate header sort state, or call records directly from a header action
- grouping is opt-in: for Make record lists, use `make-app-group` for the package panel, Preset, Service, `groupFilter`, and records timing. This Skill may instantiate `GroupTableComponent` and wire `group:load` / `group:data:load`, but must not define grouping semantics itself
- Make record actions are default: this Skill wires public selection snapshots, `clearSelection`, supported Shift/select-all behavior, and row colors; `make-app-actions` owns action state, permissions, precheck, batch modal, and mutation timing. Under the CanvasTable 1.3.1 contract, `GroupTableComponent` does not support Shift range selection; do not emulate it in the host
- Treat CanvasTable 1.3.1 semantic row-color precedence and cleanup as the minimum record-action contract: business row colors must remain visible above selection and hover, and command colors must be removed with documented `clearRowColors(rowKeys)`. `setRowColors(rowKeys, undefined)` is not a cleanup fallback. Require `@qfei-design/canvas-table@^1.3.1` instead of overriding canvas internals in the host
- For ordinary Make `CanvasTableComponent` record lists, one Shift
  range-selection gesture may select at most 200 records. Enforce the limit only
  through the installed public selection contract; if that capability is absent,
  report a blocker instead of implementing host keyboard anchors, range expansion,
  or private selection state

## Detailed workflows and maintenance references

- For track workflows, capability checklists, avoid lists, deferred topics, and final response templates, read `references/track-workflows.md`.
- Before using a capability that is not obviously covered by the current project or package docs, read `references/validated-usage-notes.md` to distinguish validated downstream patterns from less-proven package capabilities.
