# Row-head action patterns

Use this file when a table needs a compact row-level action in the body row head, such as an open-detail icon beside the sequence number.

By default, show sequence numbers and a row-head detail action that opens the record in the host app's Drawer, detail pane or detail page. Respect an explicit opt-out. Writable Make record lists also enable multiple selection by default through `make-app-actions`. Selection is opt-in for non-Make and strictly read-only tables.

## 1. Use `bodyRowHeadSuffixOptions`

Prefer `bodyRowHeadSuffixOptions` when the action belongs to the row head rather than a business data column.

Good cases:

- open detail from the sequence-number area
- row expand / collapse affordance
- compact row-level quick action beside selection or drag handles

For default tables, use this pattern for open detail instead of making the entire row the default detail trigger.

Avoid creating a fake fixed-left data column only to hold this icon. The default row-head width calculation reserves space for `bodyRowHeadSuffixOptions`. When the host sets `showSN.width`, that width is final and must fit the sequence number and the enabled row-head controls.

Default visual behavior:

- normal state: show the sequence number as the primary row-head content
- row hover: reveal the open-detail icon in the row-head suffix
- keyboard: provide a focusable DOM action for the same record
- reserve a stable suffix width so the first data column does not shift when the icon appears

## 2. Basic open-detail icon

Use [Lucide Expand](https://lucide.dev/icons/expand) by default for the row-head record detail action. Use `查看详情` for both the tooltip and the accessible name. Apply this default only to the in-app detail action.

Copy the bundled [Expand SVG](../assets/row-detail/expand.svg) to the host's `./icons/expand.svg` with its [license notice](../assets/row-detail/LICENSE). The example uses Vite's raw asset import. With another build tool, read the same trusted local asset as text.

Build one image source per foreground color and reuse it for the canvas and the DOM button. The unthemed default uses neutral `#858585`, including on the package's light blue selected-row surface. When the host themes CanvasTable, use the already resolved semantic foreground, such as `canvasStyle.textColor` from [makeui's Canvas theme adapter](../../makeui/references/public-component-theme.md). Resolve colors through the existing host boundary before passing them to the example. On theme change, update the suffix through the public `updateProps` flow with the new image source. If the host's image policy excludes data URLs, pass the resolved URL of a bundled SVG with an explicit stroke instead. The row's own hover/selection surface and the pointer cursor supply the hover feedback.

```js
import { globalEventBus, ImgShape, RectShape } from '@qfei-design/canvas-table'
import { createElement, useState } from 'react'
import expandSvg from './icons/expand.svg?raw'

const viewDetailLabel = '查看详情'

/** @param {string} [stroke] A resolved, drawable host foreground color. */
export function createExpandIconSrc(stroke = '#858585') {
  const attribute = stroke.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
  const svg = expandSvg.replace('stroke="currentColor"', () => `stroke="${attribute}"`)
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** @param {(hint: { label: string, x: number, y: number } | null) => void} renderHint */
export function createHostRowDetailTooltip(renderHint) {
  /** @type {object | undefined} */
  let owner
  let disposed = false
  function clear() {
    if (owner === undefined) return
    owner = undefined
    renderHint(null)
  }
  return {
    /** @param {object} shape @param {MouseEvent | undefined} event */
    show(shape, event) {
      if (disposed || !event) return
      owner = shape
      renderHint({ label: viewDetailLabel, x: event.clientX, y: event.clientY })
    },
    /** @param {object} shape */
    hide(shape) {
      if (shape === owner) clear()
    },
    clear,
    dispose() {
      disposed = true
      clear()
    },
  }
}

/**
 * @param {Pick<import('@qfei-design/canvas-table').CanvasTableComponent, 'canvas' | 'tableId'>} table
 * @param {ReturnType<typeof createHostRowDetailTooltip>} tooltip
 */
export function attachHostRowDetailTooltip(table, tooltip) {
  const stopScroll = globalEventBus.onWithNamespace('scroll:change', table.tableId, tooltip.clear)
  const stopResize = globalEventBus.onWithNamespace('canvas:resize', table.tableId, tooltip.clear)
  const stopGroup = globalEventBus.onWithNamespace('group:expand', table.tableId, tooltip.clear)
  const canvas = table.canvas
  const Observer = canvas.ownerDocument.defaultView?.MutationObserver
  const sizeObserver = Observer ? new Observer(tooltip.clear) : undefined
  sizeObserver?.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] })
  canvas.addEventListener('mouseleave', tooltip.clear)
  return () => {
    stopScroll()
    stopResize()
    stopGroup()
    sizeObserver?.disconnect()
    canvas.removeEventListener('mouseleave', tooltip.clear)
    tooltip.dispose()
  }
}

/**
 * @template Row
 * @param {{ openDetail: (row: Row) => void, iconSrc: string, tooltip: ReturnType<typeof createHostRowDetailTooltip> }} options
 * @returns {import('@qfei-design/canvas-table').IBodyRowHeadSuffixOptions}
 */
export function createOpenDetailRowHeadSuffix({ openDetail, iconSrc, tooltip }) {
  return {
    enabled: true,
    width: 18,
    render: ({ group, x, height, rowData }) => {
      const hitArea = new RectShape({
        name: 'open-detail',
        x,
        y: height / 2 - 9,
        cursor: 'pointer',
        attrs: {
          width: 18,
          height: 18,
          stroke: 'transparent',
          fill: 'transparent',
        },
      })

      hitArea.addChild(
        new ImgShape({
          name: 'open-detail-icon',
          x: 3,
          y: 3,
          pointerEventsNone: true,
          attrs: {
            width: 12,
            height: 12,
            img: iconSrc,
          },
        }),
      )

      hitArea.on('mousedown', (event) => {
        event.stopPropagation?.()
      })

      hitArea.on('click', (event) => {
        event.stopPropagation?.()
        tooltip.hide(hitArea)
        openDetail(rowData)
      })

      hitArea.on('mouseenter', ({ event }) => tooltip.show(hitArea, event))
      hitArea.on('mouseleave', () => tooltip.hide(hitArea))

      group.addChild(hitArea)
    },
  }
}

/**
 * @template {{ id: string, label: string }} Row
 * @param {{ records: readonly Row[], recordScopeKey: string, iconSrc: string, openDetail: (row: Row) => void }} props
 */
export function ScopedRecordDetailAccess({ records, recordScopeKey, iconSrc, openDetail }) {
  const [selection, setSelection] = useState({ scope: recordScopeKey, id: '' })
  const currentScope = selection.scope === recordScopeKey
  if (!currentScope) {
    setSelection({ scope: recordScopeKey, id: '' })
  }

  const row = currentScope ? records.find(record => record.id === selection.id) : undefined
  /** @param {import('react').ChangeEvent<HTMLSelectElement>} event */
  const changeRecord = (event) => setSelection({ scope: recordScopeKey, id: event.currentTarget.value })

  return createElement(
    'div',
    { role: 'group', 'aria-label': '记录详情' },
    createElement('label', null, '选择记录',
      createElement('select', {
        value: row?.id ?? '',
        onChange: changeRecord,
      },
      createElement('option', { value: '' }, '请选择'),
      records.map(record => createElement('option', { key: record.id, value: record.id }, record.label))),
    ),
    createElement('button', {
      type: 'button',
      'aria-label': viewDetailLabel,
      title: viewDetailLabel,
      'aria-disabled': !row,
      tabIndex: row ? undefined : -1,
      style: { backgroundColor: 'transparent', opacity: row ? undefined : 0.55 },
      onClick: () => { if (row) openDetail(row) },
    }, createElement('img', { src: iconSrc, alt: '', width: 12, height: 12 })),
  )
}

```

### Keyboard entry

Keep the keyboard entry reachable in the host toolbar before the Canvas in tab order. CanvasTable handles Tab and Shift+Tab inside an active cell. Reuse an existing accessible record chooser when available. The example demonstrates a native chooser for a bounded, already loaded set of records. For a large virtual/grouped list, use the host's existing accessible record search or picker for that scope. Keep the foreground readable on the toolbar surface as well as the table row.

Supply only records the user can open in the current view, with unique, nonempty string IDs and distinguishable, authorized labels. Read-only records can still have a detail action. The chooser is independent of the table's bulk selection. Keep it mounted across view/filter/page changes, and reset its selection whenever the host's scope identity changes. A missing ID marks the action unavailable and removes it from the tab sequence. The click guard also covers activation when the action already has focus. Preserve the same select and button nodes, their native focus indicators and standard Enter/Space activation. Both input paths open by the same stable record ID through the host's existing detail authorization.

Pass the host's view/filter/page identity as `recordScopeKey`. `records` is the authorized set for that identity, and `foreground` is the resolved host color or undefined for the unthemed default. Here, `hostTooltip` is the controller created and attached in the table's lifecycle as described below.

```tsx
const iconSrc = useMemo(() => createExpandIconSrc(foreground), [foreground])
const openRecordDetail = useCallback((row: RecordRow) => openDetailDrawer(row.id), [openDetailDrawer])
const suffix = useMemo(() => createOpenDetailRowHeadSuffix({
  openDetail: openRecordDetail,
  iconSrc,
  tooltip: hostTooltip,
}), [openRecordDetail, iconSrc, hostTooltip])

return (
  <>
    <ScopedRecordDetailAccess
      recordScopeKey={recordScopeKey}
      records={records}
      iconSrc={iconSrc}
      openDetail={openRecordDetail}
    />
    <CanvasTable
      {...tableProps}
      showSN={{ enabled: true }}
      bodyRowHeadSuffixOptions={suffix}
    />
  </>
)
```

### Tooltip lifetime

The host owns this action tooltip across package versions. An open shape tooltip can outlive the row when the table shrinks or a group collapses, including on 1.3.5 and 1.3.8. Preserve field-value tooltip behavior and use the project's resolved CanvasTable version.

Create one `createHostRowDetailTooltip(renderHint)` per mounted table, inside its existing setup. Create the suffix with that controller before mounting. `renderHint` updates one non-interactive DOM tooltip at the provided viewport coordinates, or hides it for `null`. Reuse the host's tooltip placement and styling and keep the tooltip out of the pointer hit path. The controller closes its open hint on pointer leave and activation, and a stale leave can only close its own hint.

Call `attachHostRowDetailTooltip(table, hostTooltip)` with the mounted table or the grouped root. It clears on scoped scroll/resize and group changes, on actual canvas width/height updates, and on canvas mouse exit. Observing canvas size attributes covers older grouped builds that omit the resize event. Call `hostTooltip.clear()` before replacing rows, columns, suffix options, or the visible record scope, and on host-only layout movement that changes the overlay's anchor. Keep one controller per table instance across normal renders. Run the returned detach callback before `table.destroy()` to disconnect the observer, remove listeners and clear the hint.

Keep hover handlers free of `setOptions` on the hit shape. Reinitializing tooltip options adds listeners.

Keep the canvas icon hidden or visually quiet until row hover where the installed package or host supports it. If the available hover state is limited to the icon, keep the suffix structure and reserve its width.

## 3. Layout notes

- `x` is relative to the row-head tool group, not the whole table canvas.
- `height` is the row-head tool height, commonly `14`, not the full row height.
- `width` reserves layout space; keep it close to the hit-area width.
- The table adds spacing after the suffix width. Do not manually add a hidden column or offset data columns.
- Keep the hit area at least `18x18` even if the visible icon is smaller.
- Reserve the suffix width even when the icon is hidden.

## 4. Event guidance

- Stop propagation on `mousedown` and `click` so the icon does not accidentally trigger row selection, drag, or cell editing.
- Use a stable backend id from `rowData` when opening persisted record detail.
- Open the detail Drawer or the host project's established detail surface from the icon click.
- Keep hover styling subtle and cheap; every row may create this shape.

For a linked summary, a plain read-only cell can update the host's current record ID without opening detail or changing batch selection. See [makeui's linked-summary example](../../makeui/references/record-detail-acceptance.md#列表与联动摘要) for the interaction test.

## 5. Pitfalls

Avoid:

- rendering a React component directly inside the canvas render callback
- adding a normal table column for a row-head-only action
- hard-coding extra fixed-left offsets in the host app
- using internal table geometry to compensate for the icon width
- adding complex menus or heavy React overlays from every row-head icon
