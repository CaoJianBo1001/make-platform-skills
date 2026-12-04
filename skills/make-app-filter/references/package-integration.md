# Package Integration

Use this reference when wiring `@qfei-design/make-app-filter` into a Make App host.

Choose the capability mode in `SKILL.md` first. Search-only `filter.expression`
uses the package core compiler without a filter Preset GET/PATCH, controller,
panel, React adapter, stylesheet or mobile panel-layout gate. The advanced-filter
integration below applies only when that capability is requested or already
established; sibling sort/group Preset work remains owned by their Skills.

## Package version baseline

历史功能下限仅用于辨认已有能力；本次接入必须先通过 [修复产物门槛](roundtrip-and-errors.md#修复产物门槛)，不能仅安装下列最低版本后宣称条件组问题已修复。

Use `@qfei-design/make-app-filter@^1.0.0` for compiler-only and desktop/tablet advanced-filter integrations. This baseline covers Lookup filtering with source-field CEL expressions and the fixed panel structure. Phone advanced filtering uses `@qfei-design/make-app-filter@^1.1.0` and `@qfei-design/make-app-mobile@^0.1.11` together. The mobile package adds the filter Sheet and Select in 0.1.10, then the 32px Select/date-trigger fit and direct date-trigger `className` in 0.1.11. Filter 1.1.0 makes all injected `middle` controls 32px and marks controls in `layout="mobile"` with a mobile-scoped class. Verify the resolved public exports and types before integrating; declared ranges alone are insufficient.

仅在启用高级筛选且需要 PC 深色接入时，按 [PC 深色主题](ui-style.md#pc-深色主题) 核对实际锁定版本的公开样式能力。无此需求的存量项目继续沿用自己的锁版。

## Public package surface

Use only public package entrypoints:

- `@qfei-design/make-app-filter`
- `@qfei-design/make-app-filter/react`
- `@qfei-design/make-app-filter/adapters/antd`
- `@qfei-design/make-app-filter/styles.css`

Never import from `src`, `dist`, or package-internal files.

## Package provides

- Filter IR helpers
- Make field operator matrix
- value defaults
- validation and active-condition summary
- CEL compile and parse
- `AdvancedFilterPanel`
- `useAdvancedFilterController`
- candidate source props
- optional Ant Design adapter
- internal panel stylesheet

## Host provides

- normalized Make field metadata
- resolved Lookup relation and target-field metadata from the complete runtime schema
- applied advanced-filter state
- toolbar trigger placement
- Popover, Modal, Drawer, or other mounting container
- container width, max height, and scrolling
- host CSS for the fixed panel container and `.advanced-filter__body { overflow-y: auto; }`
- candidate APIs for users and departments
- Service request adapter and record reload timing
- permission-aware `{ enabled, entityKey, generation }` Preset context
- shared request-ID-based pending state for concurrent filter/sort saves
- desktop/tablet CanvasTable header filter UI/menu and `openWithField` linkage
- optional URL/deep-link encoding and parsing policy

## Integrated Make App baseline

On desktop/tablet Make record-list pages, an advanced-filtering request is one integrated feature:

- toolbar advanced filter uses this package
- header `按该字段筛选` UI/menu is implemented by the host through CanvasTable
- header action calls the same package controller, usually `openWithField(fieldKey)`
- both paths commit through the same advanced-filter draft and Service `filter.expression`

On desktop/tablet, do not ship only the toolbar package panel or only the table header filter menu.

When advanced filtering is enabled, phone uses the same package panel/controller, Preset and Service `filter.expression`, but only a toolbar entry plus `AdvancedFilterPanel layout="mobile"` inside `MobileFilterSheet`: no CanvasTable or header linkage, including hidden instances. Use `MobileFilterSelect` for the phone panel's Select adapter, including remote candidate fields; keep the desktop/tablet adapter unchanged. The Sheet provides one height/scroll boundary, safe-area spacing and nested picker stacking. Verify both packages' actual public declarations. The Popover/header examples below are desktop/tablet examples; use `ui-style.md` for phone composition. Search-only phone lists do not require `MobileFilterSheet`, `MobileFilterSelect`, a panel, or a mobile-layout gate.

## Lookup schema handoff

For every `Make.Field.Lookup`, the host must resolve the source field's
`relationKey`, select the opposite Entity from the Relation `from` / `to` ends,
and find `targetFieldKey` in that Entity. Pass the source Lookup field key plus
the resolved target field metadata to the package. If any part cannot be
resolved, leave the field unsupported instead of guessing from record values.

Pass the same normalized fields to `AdvancedFilterPanel`, `compileListFilter`,
validation, search, and `parseCelToAdvancedFilter`. Filter IR and CEL expressions
must use the source Lookup field key. The target field type controls only the
operator set, value editor, value normalization, and validation.

Normalize a resolved Lookup into the public package shape:

```ts
import type { AdvancedFilterField } from "@qfei-design/make-app-filter";

const normalizedLookupField = {
  key: sourceLookupField.key,
  name: sourceLookupField.name,
  type: "Make.Field.Lookup",
  properties: sourceLookupField.properties,
  meta: sourceLookupField.meta,
  lookup: {
    relationKey: resolvedRelation.key,
    targetField: {
      key: resolvedTargetField.key,
      name: resolvedTargetField.name,
      type: resolvedTargetField.type,
      properties: resolvedTargetField.properties,
      meta: resolvedTargetField.meta,
    },
  },
} satisfies AdvancedFilterField;
```

Do not replace the top-level `key` with the target field key. Do not pass another
Lookup as `targetField`; unresolved and nested Lookup fields remain unsupported.

## Default imports

```tsx
import {
  cloneFilterGroup,
  compileAdvancedFilterToCel,
  compileListFilter,
} from "@qfei-design/make-app-filter";
import {
  AdvancedFilterPanel,
  useAdvancedFilterController,
} from "@qfei-design/make-app-filter/react";
import { createAntdFilterComponents } from "@qfei-design/make-app-filter/adapters/antd";
import "@qfei-design/make-app-filter/styles.css";
```

Use `createAntdFilterComponents` only when the host uses Ant Design. For other component libraries, implement `AdvancedFilterComponents` with host controls instead of adding Ant Design.

Phone advanced-filter composition additionally imports `MobileFilterSheet` from `@qfei-design/make-app-mobile/primitives` and `MobileFilterSelect` from `@qfei-design/make-app-mobile/pickers`, plus the mobile package stylesheet once at the UI entry. Create a separate phone `AdvancedFilterComponents` adapter that replaces `Select` with `MobileFilterSelect`; retain the existing desktop/tablet adapter. Forward `className`, `size`, `status`, `disabled`, candidate options, remote `onSearch`, `value` and `onChange` unchanged. Do not infer mobile presentation from `size="middle"`: filter 1.1.0 uses that size in every layout, while its mobile-scoped class indicates the phone panel. For date/date-time/range adapters, use mobile-safe public pickers rather than a viewport-unsafe desktop popup, forwarding the filter-provided `className` to the trigger and converting the filter's string value to/from the picker's public Dayjs contract at the adapter boundary. The filter `DateRangePicker` also receives `showTime`; `MobileDateRangeField` is date-only, so it cannot stand in for a `showTime=true` range. Compose a mobile-safe time-range adapter from public date-time controls while preserving both endpoints and their precision, or report an integration blocker. Keep the filter IR and CEL compiler package-owned.

## Minimal host wrapper

The package does not render the trigger or overlay:

```tsx
import { useLayoutEffect, useRef, useState } from "react";

const components = createAntdFilterComponents();

function PermissionAwareFilterHost({ presetContext, ...props }) {
  if (!presetContext.enabled) return null;

  const resetKey = presetContext.generation;
  return <AdvancedFilterPopover key={resetKey} {...props} />;
}

function AdvancedFilterPopover({
  appliedGroup,
  candidateSources,
  filterableFields,
  onApplyError,
  onCompileError,
  onApplyGroup,
  onPersistError,
  persistFilter,
  renderTrigger,
  searchText,
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const activeRef = useRef(true);
  const saveRequestRef = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      saveRequestRef.current = null;
    };
  }, []);

  const controller = useAdvancedFilterController({
    fields: filterableFields,
    value: appliedGroup,
  });

  function handleOpenChange(nextOpen) {
    if (saveRequestRef.current) return;
    if (nextOpen) {
      controller.beginDraft();
      setOpen(true);
      return;
    }
    controller.resetDraft();
    setOpen(false);
  }

  function finishSaveRequest(requestId) {
    if (!activeRef.current || saveRequestRef.current !== requestId) return;
    saveRequestRef.current = null;
    setSaving(false);
  }

  async function handleConfirm() {
    if (saveRequestRef.current) return;
    const validation = controller.validate();
    if (!validation.valid) return;

    const nextValue = cloneFilterGroup(controller.draftValue);
    let filter;
    try {
      const expression = compileAdvancedFilterToCel(nextValue, filterableFields);
      filter = expression ? { expression } : null;
      compileListFilter({ advancedFilter: nextValue, fields: filterableFields, searchText });
    } catch (error) {
      onCompileError(error);
      return;
    }
    const requestId = Symbol("filter-preset-save");
    saveRequestRef.current = requestId;
    setSaving(true);

    try {
      await persistFilter({ filter }, requestId);
    } catch (error) {
      if (activeRef.current && saveRequestRef.current === requestId) {
        try {
          onPersistError(error);
        } finally {
          finishSaveRequest(requestId);
        }
      }
      return;
    }

    if (!activeRef.current || saveRequestRef.current !== requestId) return;
    try {
      onApplyGroup(nextValue);
      setOpen(false);
    } catch (error) {
      onApplyError(error);
    } finally {
      finishSaveRequest(requestId);
    }
  }

  return (
    <Popover
      open={open}
      trigger="click"
      placement="bottomLeft"
      content={
        <div className="advanced-filter-popover">
          <AdvancedFilterPanel
            candidateSources={candidateSources}
            components={components}
            disabled={saving}
            fields={filterableFields}
            value={controller.draftValue}
            validationErrors={controller.validationErrors}
            onChange={controller.setDraftValue}
            onClear={controller.clearDraft}
            onConfirm={() => void handleConfirm()}
          />
        </div>
      }
      onOpenChange={handleOpenChange}
    >
      {renderTrigger({ disabled: saving })}
    </Popover>
  );
}
```

Host CSS should size only the outer container, for example width, max-height, and overflow. Do not duplicate package panel internals in host CSS.

`persistFilter({ filter }, requestId)` receives the already compiled sparse payload (no search, sort or group) and only PATCHes the Preset through the shared
host Preset coordinator. That coordinator registers every filter/sort request ID,
removes only the request that settled, and owns shared pending/error state. The
panel-local `saveRequestRef` only prevents duplicate filter confirmation.

`onApplyGroup` synchronously replaces applied state after success; records reload
from an effect/query key derived from permission-aware object context plus
`appliedGroup`. Do not request records inside `persistFilter`.
`onCompileError` shows validation/compilation failures before any PATCH or applied-state update. `searchText` is the current session search input, used only for query preflight; it is never persisted. Later search changes must use the same guarded query builder, not a throwing render/useMemo.
`onPersistError` handles only PATCH failures; `onApplyError` separately owns
synchronous applied-state callback failures after persistence has succeeded.

The parent increments `presetContext.generation` whenever entity or
permission-enabled state changes and uses that stable primitive as `resetKey`.
The keyed remount resets package draft state after the context transition has
committed. The layout-effect cleanup marks old async handlers inactive; no
request-generation ref is mutated during render. Old success and failure results
must not mutate the new context.

If `parseCelToAdvancedFilter` returns `unsupported`, keep the raw CEL expression
in backend requests, render the trigger as active, and show a visible compatibility
warning. Replace or clear it only after explicit confirmation saves successfully.

For fixed three-region panels, host CSS must clip the outer wrapper and make the package body the only scroll region:

```css
.advanced-filter-popover {
  max-height: min(560px, calc(100vh - 160px));
  overflow: hidden;
}

.advanced-filter-popover .advanced-filter__body {
  overflow-y: auto;
}
```

## Compatibility shims

When migrating an older project, a small local shim may preserve old function names while delegating to package exports. The shim must not contain copied operator, validation, compiler, parser, or panel logic. Add a test or source check that imports from `@qfei-design/make-app-filter`.

## Out of scope for the package

- Popover, Modal, Drawer, or scroll container rendering
- toolbar layout
- Service route implementation
- CanvasTable header filter UI or menu behavior
- CanvasTable `suffixRender` implementation
- authentication/session handling
- package-manager or deployment policy in host apps
- saved views or saved filter persistence
- local filtering of already loaded Make record rows


## 修复版筛选合同（必读）

详见 [条件组回显与编译异常](roundtrip-and-errors.md)：实际修复产物门槛、保存/查询分离、括号原文保留、后端结构和值范围、编译失败停止请求及真实宿主验收。此合同优先于历史版本基线；包内负责逻辑，不在宿主复制实现。
