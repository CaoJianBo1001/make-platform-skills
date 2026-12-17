# Sorting UI and Drag

Use this reference for the sorting trigger, panel, dnd-kit behavior, and CanvasTable
header linkage.

## Contents

- Package and public controller choice
- Draft lifecycle and visible states
- Package-owned drag acceptance
- Layout and styles
- MakeDesign panel theme
- CanvasTable header linkage

## Package choice

Install `@qfei-design/make-app-sort@^0.1.0` and consume its public core, React
component/controller, adapter, and stylesheet after reading
`package.ai.json.readOrder`.

dnd-kit is a package-internal dependency. The host does not install,
configure, or directly import dnd-kit and must not implement drag behavior again.
If a required drag behavior is missing, fix and release the shared package rather
than adding a host fallback.

Use the host project's component library for Popover, Select, Button, Tooltip,
icons, and messages. Do not introduce another UI library only for sorting.

Before implementing table-header actions, read the installed CanvasTable
`package.ai.json` and every `readOrder` entry through
`canvas-table-integration`. Confirm that the installed version exposes a public API
for the required header menu/suffix click, close, refresh, and positioning
mechanics. A missing public API is a blocker: stop and report the package version
and missing capability instead of deep-importing internals or guessing canvas
coordinates.

## Public component contract

Use the package controller contract:

```ts
const controller = useRecordSortController({
  fields,
  value: appliedSort,
  onConfirm: persistSortOnly,
  onApplied: setAppliedSortSynchronously,
  onApplyError: reportSafeApplyError,
  resetKey: presetContextToken,
  onOpenChange: setOpen,
});

<RecordSortPanel
  components={components}
  {...controller.panelProps}
/>
```

`onConfirm` only PATCHes the Preset. `onApplied` synchronously replaces controlled
applied state and must not return a Promise. Records are requested by a separate
lifecycle keyed by the permission-aware object context plus applied filter/sort and
other session query inputs, with cancellation and stale-result protection.
`onApplyError` is required because persistence may have succeeded even if applying
state or closing the host container fails.

`presetContextToken` is a stable primitive renewed only when entity or
permission-enabled context changes. Do not pass a newly allocated object on every
render.

The header integration calls
`controller.openWithField(fieldKey, order?)`. This opens the same panel used by
the toolbar:

- update the existing draft row when the field is already present
- otherwise append a row when fewer than five rules exist
- reject unknown or non-sortable fields
- default a missing direction to `asc`
- do not save, close, or reload records

At five (5) rules, `openWithField` for a new table-header field keeps the current draft
unchanged, opens the panel, and shows the same five-level limit error/message used
by validation. Do not fail silently.

Do not create a separate table-header sort state.

## Draft lifecycle

Keep `value` as applied state and internal rows as draft state:

1. open: copy sanitized applied rules; create one empty row only when applied is
   empty and sortable fields exist
2. edit/add/delete/clear/drag: update draft only
3. close by outside click, escape, or trigger: discard draft and restore applied
4. confirm: validate draft, await `onConfirm`, then close on success
5. save failure: keep the panel open, keep the draft, show the local error

Before confirm, the component must not call the records endpoint or change applied
sort. Disable conflicting edits while a save is in flight, and prevent duplicate
confirm requests.

Use package default panel labels and behavior. The host trigger shows `排序` or
`N 排序`; do not add `恢复默认`. Hide all sort triggers/header actions when no
sortable fields exist. Optional header priority badges derive only from applied
sort.

## Package-owned drag acceptance

The package owns all dnd-kit implementation and accessibility mechanics. The host
must not reproduce or configure them. Consumer acceptance tests verify only
observable behavior:

- dragging from the visible handle changes array priority
- dragging Select, direction, or delete controls does not reorder
- keyboard reordering remains available from the handle
- cancelled or no-op drops preserve order
- overlay feedback does not resize or shift the panel

When behavior is missing, fix and release the shared npm package. Keep package
implementation recipes and tests in the package repository, not in a generated
Make host or this consumer Skill.

## Layout and styles

Import package `styles.css` once. The package owns panel layout and internal styles;
the host owns outer Popover placement, padding, arrow, portal, z-index, and active
trigger styling. Scope any necessary outer override to this overlay only.

## MakeDesign panel theme

For a desktop/tablet sort panel that follows the imported plan, use the optional
`theme?: RecordSortTheme` prop on either public panel:

- `RecordSortPanel` from `@qfei-design/make-app-sort/react`
- `AntdRecordSortPanel` from `@qfei-design/make-app-sort/adapters/antd`

The React entry point also exports the `RecordSortTheme` type. This API is
verified in the published `@qfei-design/make-app-sort@0.1.2`. Check the resolved
artifact before using it on another version. Without an imported plan, keep the
host's existing explicit `theme` if configured. Omit the prop when the host has
no explicit theme so the package defaults apply. Keep existing compatible
dependency locks unless the project needs the theme API or requests an upgrade.
The published 0.1.2 declarations were verified with TypeScript Bundler
resolution. NodeNext can fail to resolve the package's extensionless declaration
re-exports. Check types against the existing workspace configuration before adoption.

Use the host's resolved [public component theme](../../makeui/references/public-component-theme.md).
The package applies the same theme to the panel and its actual drag overlay even
when the overlay is portalled to `document.body`. Pass resolved values or CSS
variables visible from both mount points, including a custom portal if used.
Keep the outer Popover and host adapter controls on the host's public theme APIs.

In a browser, check the actual panel and the active drag overlay under light,
dark, and no-plan configurations. In no-plan mode, check the existing host
theme and the package default when the host has no explicit theme. Change the
plan while the panel is open and verify that the draft survives and dragging
still works. Confirm zero Preset writes and record requests during the theme
change. Use the established confirmation and query lifecycle when applying the sort.

## CanvasTable header linkage

Use `canvas-table-integration` for the actual header menu/suffix API. The host menu
may show `升序` and `降序` only for fields that pass
`isSortableRecordField(field)`.

Clicking a direction:

1. close the table header menu
2. call `recordSortRef.current?.openWithField(fieldKey, order)`
3. leave applied sort and records untouched until panel confirm

Table scroll, entity switch, outside click, and unmount close the header menu and
restore the header suffix to its normal hover-only state.
