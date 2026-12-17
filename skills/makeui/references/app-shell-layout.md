# App shell layout

## Presentation priority

This reference defines the desktop/tablet shell unless a section explicitly says otherwise. On phones, `mobile-defaults.md` takes precedence: use the package-backed header, account drawer, bottom navigation, workbench, task pages, and local scrolling model instead of the desktop sidebar/header shell.

采用 MakeDesign 时，Shell、导航、页面背景、表面、字体、密度与细节都读取同一份完整方案；方案显式导航选择优先于下述默认侧栏，`system` 继承当前方案 recipe，不能统一回退成某个验收样例的侧栏。权限、审批入口和路由语义继续保持原合同，导航位置调整不能漏掉已授权入口、引入额外权限或改写业务路由。按 [完整方案应用与差异记录](component-usage.md#完整方案应用与差异记录) 核对选择适用性及实际效果；不支持的导航或样式能力先说明差异，不通过私有结构覆盖或伪造 API 隐藏缺口。

下述未被方案明确覆盖的尺寸、留白和普通布局使用对应公开组件或 Make 展示合同作为回退来源，并在项目中记录；页面、表单、详情及 portaled 控件必须共用方案。不能把浅色背景、固定宽度或参考截图中的颜色写成所有新项目的产品默认。

新项目的区域划分、密度、页面组合及截图验收按 [页面设计基线与视觉验收](page-design-quality.md) 先记录再实施。下文的侧栏宽度、选中项填色和默认侧栏／顶栏结构仅在当前有效方案没有对应选择时使用；高度链、所属区域滚动、可达导航和业务 Controller 保持原合同。手机仍以移动合同为准，不从桌面 Shell 推导手机版式。

AntD 基座使用 [当前方案与展示解析](antd-foundation.md#当前方案与展示解析)：PC／平板 `MakeDesignProvider` 提供当前完整方案，`MakeAppShell` 和记录 Surface 默认继承；展示解析读取 `resolveAppPresentation` 的有效导航、表面、组件语言、适用性及回退。共享 Controller 放在两端 View 的共同父层，切换方案不按方案 ID 重建；手机沿用手机包的独立结构合同，仅按 [手机颜色接入](mobile-theme.md) 同步主题主色／选中强调色，PC Provider 的字体、密度、导航和控件样式不能级联到手机 View。引用包自有 UI 的正式版本外观与局部主题接入按 [完整方案应用与差异记录](component-usage.md#完整方案应用与差异记录) 执行。只有用户明确提出手机专属定制时才另行记录超出颜色范围的例外，不把包能力自动当作默认。维护入口遵循 [设计方案与组件实现的维护边界](component-usage.md#设计方案与组件实现的维护边界)。

`MakeAppShell` 的品牌与导航内容由宿主提供，宿主须按当前 `resolveAppPresentation` 或公开 `data-makeui-navigation` 结果适配这些插槽。窄图标栏 rail 中使用图标品牌并保留完整可访问名称，应用名称可在已有顶栏或提示中完整展示；菜单使用适合当前宽度的图标／紧凑标签，避免品牌截断或汉字逐字换行。不通过扩大方案导航宽度补救固定横排内容，也不让基座猜测并裁剪宿主 ReactNode 的内部结构；其他导航模式和长名称继续按各自可用槽位展示。

## Contents

- [动态应用名称](#动态应用名称)
- [Structure](#structure)
- [区域加载态](#区域加载态)
- [Global error outlet](#global-error-outlet)
- [Header](#header)
- [Current user menu](#current-user-menu)
- [Sidebar](#sidebar)
- [Content height chain](#content-height-chain)
- [Page content](#page-content)

## 动态应用名称

凡展示“当前 Make 应用名称”的位置，必须使用运行时接口名称经共享适配器提供的 `appName`，禁止硬编码业务名称、生成时名称或用本地 DSL/config 覆盖成功响应。应用名可在后台修改；`appKey` 仍作为稳定标识用于路由、请求和缓存隔离，不随显示名称变化。应用名称不等同登录用户姓名、租户名称、业务页面标题或固定平台品牌。

- 检查所有实际存在的入口：桌面／平板品牌区、手机中展示应用名的菜单／账户面板、欢迎页、面包屑、关于页、浏览器标题，以及以应用名命名的导出／打印内容。只有表达应用名称的部分动态绑定，不把对象／模块标题替换为应用名，也不为覆盖清单新建无需求的入口。
- 所有入口消费同一共享名称状态；后台改名在刷新页面或既有元数据刷新成功后统一更新，浏览器标题的副作用随共享名称更新。不新增轮询或声称支持后端改名推送。异步旧响应不得覆盖新应用／身份的名称。
- 首次加载可用中性占位，读取失败保留既有错误态，不伪装成功；已有名称是否保留沿用同一应用的刷新策略，切换应用不得展示上一应用名称。接口缺失名称时使用统一适配器约定的中性或 appKey 兜底，不能退回项目固定业务名。
- 长名称必须限制在可用槽位内，文字容器允许收缩，采用省略或合适换行；保留完整名称的可访问文本和提示方式，图标不被挤压，不造成页面横向滚动。
- 宿主验收：初次加载使用接口名称；后台改名后刷新／重读同步所有已有入口及浏览器标题；切换应用／身份不串名；缺失、失败和长名称有合理展示。覆盖桌面与手机实际存在的入口，检索硬编码并区分当前应用名与合法固定平台品牌。文档合同测试不能替代实际接口链路和浏览器验收。

## Structure

Use a fixed-height application shell. This is a hard layout rule for generated Make App shells and object-list pages:

- root shell: full viewport height
- top header: fixed height
- left sidebar: optional, collapsible, independently scrollable
- content region: fills the remaining width and height

The shell must prevent body-level and whole-page scrolling. Scrolling happens only inside the owning region: sidebar, table, drawer body, or route content area. Do not make `body`, the app root, the shell, or the object-list page the scroll container for normal list browsing.

For generated Make App UI, the application shell is mandatory. Start layout work from the shell, not from an isolated list page. Only skip shell generation when an existing project already provides a reusable shell and the task is explicitly to plug a page into that shell.

Default Make App shell when the effective plan does not specify another supported navigation composition:

- left full-height sidebar for app branding, section labels, modules, and Make object navigation
- right-side vertical workspace using the active theme’s background color (light neutral in the default light theme)
- fixed flat top header inside the workspace
- content region below the header
- no body-level or whole-page scroll

When no project-specific shell already exists and the effective plan does not supply the corresponding values, use the platform dense object-management shell as the fallback:

- sidebar width around 220px
- compact brand block at the top
- brand block may show app logo, app name, and app-level metadata such as object count
- navigation is grouped by module/category section labels
- object navigation items are single-line labels with an icon when available
- active object item uses a clear filled highlight
- workspace header is flat, compact, and only shows the current title plus global right-side current-user menu/actions
- MakeDesign typography uses `recordTitle` for this fixed workspace header, following [business typography](business-typography.md); `pageTitle` belongs to an existing content-page heading and must not inflate the global bar or create an extra heading region.
- content area starts with the local toolbar, then the table region
- sidebar background color follows the existing project theme or design system; do not default to a dark sidebar unless the project or user asks for it

## 区域加载态

本节适用于桌面、平板和手机。刷新、权限校验、Schema、路由或局部数据加载的阻塞提示，必须在**所属区域内水平和垂直居中**，不能把“正在核验访问权限…”或 Loading 文本直接渲染在左上角、边缘或工具栏旁。

- Shell 已挂载：权限与页面加载占据扣除侧栏、顶栏后的主内容区，不覆盖已授权的导航或头部。Shell 尚未挂载：启动 fallback 占据应用可用视口；不能让 Provider 的短文本撑出一个只有一行高的容器。
- 表格、Drawer、Tab、卡片或弹窗的局部加载：使用该区域实际可见的内容槽位，扣除仍保留的标题、工具栏和操作栏；不能使用整个浏览器视口居中，也不能漂移到其他面板。滚动后仍以可见槽位为准，不以长内容总高度的中点定位。
- 容器必须具有明确的可用高度：沿用 Shell 的高度链，flex/grid 子区使用可伸缩布局及 `min-height: 0`、`min-width: 0`；不能在高度未建立的父级下仅写 `height: 100%`，不能用任意固定像素高度或 `100vh` 替代局部剩余空间。替换内容时使用填满槽位的 grid/flex 居中；覆盖加载时，在可见槽位的 `position: relative` 容器内使用 `position: absolute; inset: 0; display: grid; place-items: center`。不强制所有实现都使用 absolute。
- 复用宿主组件库的 Spinner/Spin，加载图标和简短说明作为一组居中，使用主题字号、颜色和间距；不引入新的 UI 库，不使用 Toast 代替区域加载态。状态使用 `role="status"`，所属区域按状态设置 `aria-busy`；不要反复播报。加载期间继续遵守权限门禁，不为了保留布局提前挂载未授权业务内容。
- 按钮内的提交指示、输入框候选搜索和增量加载保留控件自身的局部反馈，不升级为整页遮罩。已有骨架屏可保留其内容结构；区域加载状态结束后移除占位或遮罩，失败与拒绝状态继续走原有错误/权限反馈合同，不能一直显示加载动画。

宿主验收：在真实浏览器延迟权限、Schema 和局部请求，覆盖首次刷新、Shell 前后、Drawer/Tab、滚动及窗口尺寸变化，至少验证桌面和手机。用 `getBoundingClientRect` 比较加载组中心与所属可见区域中心，两个方向误差均不超过 2 CSS px；同时确认不遮挡区域外导航/操作、不新增页面滚动，成功/失败后加载态消失。文档回归检查只证明规范与交接存在，不能替代上述布局验收。

## Global error outlet

When the App uses `make-app-observability`, mount its one global error outlet in the persistent app root, outside branches gated by permission, Schema, or router success; those branches may fail before the page Shell appears. At the `0.1.9+` visual baseline, desktop and phone `MakeAppErrorNoticeViewport` portal the queue to `document.body` after mount, so a fixed `100vh + overflow: hidden` Shell does not clip it. The package places the desktop queue as a top-center Toast at least `24px` from the top, and the phone queue above the viewport center. Let the package own viewport `position`, `inset`, `padding`, safe-area spacing, and long queue scrolling; remove old host positioning overrides and full-screen wrappers. The outlet state and mounted React tree remain reachable before route content appears. Page-local errors may use `MakeAppErrorNotice` without the global viewport.

Resource denial uses inline `MakeAppPermissionNotice` to replace the entire denied business content slot, not the Shell or only its table rows. See the scoped route states below.

The viewport defaults to `z-index: 2000`; if a host overlay can cover it, use the public `zIndex` prop to align layers. In a browser test of the real App Shell on desktop and phone, trigger a request error and check that the full title, description, Trace ID when present, close action, and copy action are visible and operable. Cover the fixed-height overflow Shell, an overlay, long content and a long queue that must scroll to its final card. Test initial permission loading failure before route content mounts as well as a page request failure; the global card must still appear in the first case. Error classification, safe text, and Trace ID propagation remain owned by `make-app-observability`; permission loading behavior remains owned by `make-app-permission`.

When a request error also blocks page content, put the retry action in the content region as a design-system button. Keep the retry button at the horizontal and vertical center of the content region, independent of the top Toast's size or position. Center the button itself, not just a surrounding error block that may shift it off-center. Use the existing component library's appropriate button; if the project has no component library, use its established styled button component. Do not add a new UI library only for retry. The global portal card carries the safe error and Trace ID; it has no retry slot. When that card already explains the failure, the page error state may contain only the centered retry button. Do not append a loose or browser-default button below the card or inside its viewport wrapper. Match the host's button size, spacing, focus, disabled, and pending states; the action must retry the failed operation and avoid duplicate requests while pending. Verify the page error state and top Toast together at desktop and phone widths.

Before the Shell mounts, place an available retry button in a persistent app root fallback and center it within that layer's usable area. This covers initial permission or Schema loading failure without waiting for a route content region. Keep the fallback outside the success branches, use the same project button component, and preserve the top Trace card as a separate global outlet.

## Header

Use the top header for global context and actions:

- left side: current object/module name, breadcrumb, or current module context
- right side: global actions such as settings, notifications, help, and the current-user menu

Keep the header visually stable and do not place page-specific bulk actions there unless the page has no local toolbar.

For object list pages, the header should show the selected object name on the left and current user avatar/name on the right. Do not replace this stable header with a large app-title band above the whole page.

Header titles are primary labels only by default:

- show the current object/module name
- do not render a subtitle, description, helper line, schema summary, or "overview" copy under the title unless the user explicitly asks
- keep page-specific actions such as refresh, create, filter, import, export, or batch actions out of the header when a local toolbar exists
- do not insert an additional object-summary title card below the header just to repeat the current title

## Current user menu

Generated Make App shells must expose the current logged-in user in the top header right when the host auth context provides user identity.

Default pattern:

- show only a 32px circular avatar followed by the current user's plain display name
- normalize the host auth/current-context response before rendering; a current-context response such as `{ userId, avatar, name }` must display `name` outside the avatar and use `avatar` as the avatar image
- for display text, prefer `name`, then `userName`, then `displayName`, then `label`; use `userId` only as identity and a last-resort fallback after no human-readable name exists
- for avatar image, prefer `avatar`, then `avatarUrl`, then `avatarURL`, then `photoURL`
- use the current user's real avatar image when the auth/user context provides one
- if no avatar image exists, render a fixed 32px circular fallback avatar with a deterministic random background color selected from a small, readable color palette by user id or display name, centered white text, and the last two characters of the display name; if the display name is shorter than two characters, use the whole display name
- the fallback background color must differ by user when possible, but remain stable for the same user across renders and reloads; do not use one fixed global fallback color for all users or a per-render `Math.random()` color that changes on refresh
- keep the display name outside the avatar; do not put the full name inside the avatar
- keep avatar dimensions fixed at `width: 32px`, `height: 32px`, `border-radius: 50%`, and do not let the name, menu state, or loading state resize it
- do not wrap the avatar/name in a Tag, Badge, pill, tinted capsule, card, or other chip-like background
- do not show a dropdown arrow, dropdown panel, or extra account actions before the user clicks
- clicking the avatar/name trigger opens a dropdown or popover below the header, aligned to the right edge of the trigger
- the dropdown must contain a visible `退出` action
- additional items such as clear cache, change password, language, or settings are optional only when the host project already has those actions or the user asks for them

Do not fabricate a fake user. If the host auth context has not loaded the current user's name yet, show a small loading/skeleton state or a neutral account placeholder until the real identity is available. Do not eagerly render `userId` as both avatar text and display name while `name`, `userName`, `displayName`, or avatar fields are still available in the same context payload.

`makeui` only owns the visual slot, menu item, and interaction surface. The `退出` action handler must come from the host auth integration defined by `make-app-auth`; do not construct logout URLs, clear cookies, or implement auth/session behavior in UI layout code.

The rules above are the desktop default. On phones, use the avatar-only top-left trigger and left account drawer defined in `mobile-defaults.md`; do not show the desktop avatar-plus-name trigger or restore the old object-navigation hamburger in that slot.

## Sidebar

Use the sidebar for app modules or object navigation.

- Support collapse / expand when the app has enough navigation items to benefit from it. The independent “我的审批” entry defined below must remain accessible when object/module groups collapse or the sidebar narrows.
- Keep navigation labels concise.
- Default sidebar navigation items are single-line primary labels only. Do not add per-object subtitles, descriptions, helper text, or second-line summaries by default.
- Object navigation items should link to a dynamic object route, for example `/objects/:objectKey`, instead of separate hard-coded pages per object.
- If navigation is long, scroll inside the sidebar only.
- Do not let sidebar overflow force page-level scrolling.
- Do not move long navigation scrolling to `body`, app root, shell, workspace, or list-page containers.

For a metadata-driven Make App, build navigation from modules or object groups when available. If no grouping exists, list objects directly. Object entries still use a dynamic route such as `/objects/:objectKey`.

When [make-app-approval](../../make-app-approval/SKILL.md) requires “我的审批”, render it as a top-level menu item immediately after all visible business objects/module groups in the same navigation list:

- Keep it outside all object/module groups, submenus, and collapsible or “more” containers. Grouping metadata must not turn it into a group child, and expanded-group state must not hide it.
- Use the same row spacing, navigation container, and sidebar scroll area as the preceding menu items. Do not add an approval-only divider, card, footer region, or large blank gap. “After the objects” describes menu order, not the bottom edge of the sidebar or viewport; do not use fixed/sticky positioning, `margin-top: auto`, or a flex spacer to push the item there.
- Collapsing object/module groups must not hide this sibling item. It moves naturally with the preceding menu content and remains after the business entries when objects are reordered or changed. A long navigation list scrolls together, including approval, which may leave the visible area; do not pin it in view. If the existing sidebar narrows to an icon rail, keep its clickable icon with an accessible name and label tooltip.
- Reuse the existing approval route and navigation identity. If it was nested under an object or placed in a fixed bottom region, move that entry after the business entries and remove its old placement, approval-only separator, and spacer instead of creating a duplicate.

This menu-order and shared-scroll rule applies to desktop/tablet sidebars, including the tablet navigation overlay when open. Phone navigation follows [mobile-defaults.md](mobile-defaults.md#底部导航与工作台): reserve one bottom Tab for the generated approval entry and use the remaining capacity for business objects, the optional AI assistant, and the workbench. Keep at most five items and reuse the same approval route and navigation key.

If object descriptions exist in host-provided metadata, do not show them under each sidebar item by default. Use them only when the user asks for richer navigation, and prefer a tooltip or detail surface over making every item two lines.

Sidebar active-item alignment is a layout requirement:

- put nav items inside a padded sidebar content area, then let the item fill that content width
- keep active highlight left and right inset consistent; do not let the highlight touch one sidebar edge while leaving extra space on the other side
- avoid negative margins, absolute positioning, or hard-coded left offsets for active backgrounds
- use `box-sizing: border-box`, `width: 100%`, and `align-items: center` for clickable nav rows
- keep icon/text, active background, and hit area vertically centered in the same row height

## Content height chain

Every container between the shell and the working area should preserve height:

- `height: 100%` or viewport-height equivalent at the shell boundary
- `flex: 1`
- `min-height: 0`
- `min-width: 0`
- `overflow: hidden` on layout containers that should not scroll

Use this rule especially for list pages with table regions.

Missing any of these height-chain properties is a layout bug when it causes `body`, the app root, the shell, or the list page to scroll.

## Page content

The content region owns page-local layout:

- list pages: no page-level scroll; table scrolls
- sidebar navigation: no page-level scroll; sidebar nav area scrolls
- drawer forms/details: drawer body scrolls
- route forms/details: route content may scroll inside the content region

## Scoped route states

With an authorized App entry, retain the shell for direct URL object/fixed-page denial and replace only its content slot. Read `make-app-permission/references/scoped-route-feedback.md`. Do not use a full-viewport feedback overlay that hides navigation; keep the existing mobile navigation and independent global error outlet contract. No authorized object or fixed page permits full-page App denial.
