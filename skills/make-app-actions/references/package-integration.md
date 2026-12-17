# Package integration

## Pre-flight

Locate the host UI package and lockfile. Identify its component library before
choosing a UI adapter, and inspect package `engines` plus peer dependencies.
For a desktop/tablet Make CanvasTable record list, install
`@qfei-design/make-app-actions@^0.3.1`. If CanvasTable needs to be installed or
the user requests an upgrade, follow the [CanvasTable installation baseline](../../canvas-table-integration/SKILL.md#pre-flight-check).
Check an existing CanvasTable lock against the compatibility range below.

Use the host package manager. Do not change package managers or create a second
lockfile.

A phone-only card/detail task uses the actions root headless core from
`mobile-card-actions.md`; it does not install or validate CanvasTable merely for
single-record actions. Canvas version gates, selection adapters and selection-bar
examples below apply to desktop/tablet integration, including dual-mode hosts.

The published package exposes headless core, generic React action-bar and
batch-modal primitives, a CanvasTable adapter, and Ant Design action-bar/modal
adapters:

- Ant Design host: verify compatible React and AntD versions. For a new App, use
  the public generic `RecordSelectionActionBar` and `RecordBatchEditModal`;
  inject AntD button/select/modal controls and default Lucide icons. The AntD
  action-bar adapter in `0.3.1` embeds `@ant-design/icons` and cannot provide
  the default unified icon library.
- Non-AntD host such as Arco or shadcn/ui: use the same generic React action
  bar and `RecordBatchEditModal`. Inject the host design system through
  `MakeAppActionComponents` and `MakeAppBatchEditComponents`. Do not mix AntD
  into the host and do not copy either package modal implementation.

Read the resolved package and its documentation dynamically:

1. Read each `package.json` from the installed packages and verify
   `@qfei-design/make-app-actions` satisfies `^0.3.1` before interpreting its
   `package.ai.json` as potentially stale guidance.
2. Verify `@qfei-design/canvas-table` satisfies `^1.3.1`. CanvasTable 1.3.1 is
   the first published contract where business row colors remain above
   selection/hover and `clearRowColors` restores the underlying row background.
3. Read `package.ai.json`, parse `package.ai.json.readOrder`, and verify every
   declared file exists relative to the installed package.
4. Read the remaining entries in order and use public exports only.

The currently published `0.3.1` package contains a stale `package.ai.json`
minimum or install example for `^0.2.0`, `^0.2.1`, or `^0.3.0`. When the actual
installed `package.json` resolves within `^0.3.1`, ignore only those stale version
and install fields, do not downgrade, report the package-documentation
follow-up, and continue using the manifest's read order and the installed public
API. If the resolved package version falls outside `^0.3.1`, install a compatible
release and reread its public contract before integration.

When working inside the package repository, use the same procedure relative to
the repository root. Do not hardcode unpublished `src`, `dist`, `docs`, or
example paths.

## Public entries

Use the package entries declared by the installed documentation. These imports
are common to every supported host:

```ts
import {
  isRecordSelectionIntentResolved,
  resolveBatchEditClearValue,
  resolveBatchEditableFields,
  resolveRecordSelectionActionState,
  validateRecordBatchEditSelectionLimit,
  validateRecordSelectionAction,
} from "@qfei-design/make-app-actions";
import {
  resolveCanvasSelectedRecordSnapshot,
} from "@qfei-design/make-app-actions/adapters/canvas-table";
import "@qfei-design/make-app-actions/styles.css";
```

New Ant Design and non-AntD React hosts use the public generic entries:

```ts
import {
  RecordBatchEditModal,
  RecordSelectionActionBar,
  type MakeAppActionComponents,
  type MakeAppBatchEditComponents,
} from "@qfei-design/make-app-actions/react";
```

For the generic action bar, provide `MakeAppActionComponents`: the host's
`ActionButton` and `IconButton` wrap its selected design-system buttons, while
`icons.bulkEdit`, `close`, `delete`, `edit`, and `lock` use `lucide-react` by
default. Keep the labels and callbacks supplied by the package. An existing
integration may retain `AntdRecordSelectionActionBar` outside requested icon
changes; migrating it to the generic public bar is required when adopting the
unified icon rule for that action surface. Do not use
`createAntdMakeAppActionComponents` for new Apps because it embeds Ant Design
icons. Add `lucide-react` as a direct UI-package dependency only when the host
imports it, preserving the package manager and compatible installed version.

In `0.3.1`, `AntdRecordBatchEditModal` has no public `FieldSelect` renderer.
It can remain in an existing integration outside a field-icon change, but a new
App uses the generic public modal above. If an existing integration does use it,
it calls
`renderValueControl(field, control)` where `control.disabled` represents the
current submit lock. Forward it to the actual field control. The adapter keeps
one-argument callbacks compatible, but new integrations must consume the second
argument rather than relying on element cloning.

Provide `MakeAppBatchEditComponents` with the host's `Modal`, `FieldSelect`, and
`ModeControl`. The package owns modal state, validation, safe errors, and submit
locking. The host owns design-system components and provides actual Make field
controls through `renderValueControl(field, control)`. Forward `control.value`,
`control.onChange`, `control.disabled`, `control.invalid`, and
`control.ariaDescribedBy` to the real host input. Adapt props at this boundary
instead of changing package state behavior or importing AntD.

The generic component contracts do not define an AntD-style popup-container
prop. Host wrappers must use the installed design system's own public overlay or
portal API and may close over a host-owned overlay target. Do not add
`getPopupContainer` or another library-specific prop to the package-neutral
interfaces.

Import `styles.css` once in the host UI entry. Do not import it per page or add
global AntD overrides for package internals.

## MakeDesign action theme

Use this desktop/tablet integration when the selection bar and batch modal are
included in the project's MakeDesign scope. It was verified with the published
`@qfei-design/make-app-actions@0.3.1`. Check the resolved package's documented
CSS variables and public generic component props before applying the adapter.
Existing projects keep their lockfile and supported interfaces.

The published `0.3.1` `/react` declarations were verified with TypeScript
`Bundler` resolution. Under `NodeNext`, the package's extensionless declaration
re-exports can produce `TS2305` for public types such as
`RecordSelectionActionBarProps` and `MakeAppBatchEditModalShellProps`. Run the
host's existing type check with its current `tsconfig` before adopting the theme
adapter. If it fails for this reason, record the public declaration
compatibility gap and defer the theme change for that workspace.

Read the [makeui theme assets](../../makeui/assets/public-theme/README.md).
Import the shared `public-theme/record-tools.css` once with the package
stylesheet. Call `toActionsTheme` with the shared semantic theme snapshot from
the active project plan. Add its `className` through
`RecordSelectionActionBar.className` and apply its `style` to the local host
wrapper. For `RecordBatchEditModal`, keep the injected `Modal` component stable
and pass the current theme through the host context or its existing controlled
theme boundary. Append the theme class to the package-supplied `className` and
apply its style on the actual modal portal root. Preserve its existing classes
and styles. The shared stylesheet applies the package's public variables at
their declarations. The host design system still owns the dialog surface,
native buttons, injected controls, and child overlays through public APIs.

For the no-plan case, pass `undefined` to the projection and omit its class
and style. The components use the package defaults and keep the original host
wrappers. Use the same fallback when the installed package lacks the required
public interface. Phone cards and detail actions use the existing one-record
headless workflow.

A plan change updates only theme values. Retain the existing operation
snapshot, selection, controlled field drafts, permission checks, row denial
colors and submit lifecycle.

## Ownership boundary

The package owns:

- single-versus-multiple action mode and scheme-two empty state
- local action permission matching and selected-row validation
- batch-edit field capability filtering and clear-value normalization
- generic React and AntD action bars, plus generic and AntD batch-edit modal shells
- Canvas public selection snapshot normalization
- explicit-versus-select-all intent and explicit batch-limit helpers

The host owns:

- principal permission loading/cache and field-access projection
- immutable operation snapshot and query context
- Service precheck, mutation, error mapping, and request logging
- field-specific editors and candidate loading
- confirmation, toast, row highlighting, stale guards, and list refresh

Do not copy or hand-write package action-state reducers, permission matchers,
batch-field filters, Canvas selection adapters, action bars, or generic/AntD
batch modals in the host. Do not add network calls to the package. A host-specific
wrapper may translate its component props into the public generic component
contracts, but must leave modal state and validation in the package.

`runRecordBatchMutation` remains a public optional helper for non-Make hosts that
have no bulk endpoint. It is not the Make batch-edit execution path.
