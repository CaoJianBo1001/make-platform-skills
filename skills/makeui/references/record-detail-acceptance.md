# 普通详情的方案接线与验收

用于生成或修改已选择 MakeDesign 的普通记录详情，补足“解析器支持，但生成 App 没有实际消费选择”的遗漏。新建／编辑、审批任务、分析汇总及手机沿各自原合同。

## 接线到生成应用

1. 使用项目固定快照或其中的原始 `designPlan` 作为期望，从 `layout.detail.mode` 和 `layout.detail.widths` 取得所选模式和比例。已有项目的旧固定设计数据可直接传入，继续读取 `choices.detailOpening` 和 `layout.structure`。方案更新由项目主动执行。
2. AntD 宿主把基座接线中已解析的 `currentDesign` 传给根 `MakeDesignProvider`，有插图的 Vite 项目沿用 [同源静态路径](antd-foundation.md#vite-插图接线)。普通详情复用 [基座示例](antd-foundation.md) 的 `MakeRecordSurface mode="detail"`。创建和编辑使用各自 mode，仍为 Make 默认 60%；不要把创建容器复制为详情，也不在详情外再包固定宽度 Drawer。
3. 其他已选主组件库沿自身公开容器 API 消费同份选择，不为本验收引入 AntD。`page` 由宿主路由承载并提供返回动作；drawer／wide-drawer 由原详情 Controller 开关，不另造请求、选中或草稿状态。
4. 在生成 App 中真实点击记录，等待目标容器挂载及入场动画结束，以原始固定方案和真实 DOM 调用下述门禁，独立核对实际操作模式及容器。检查对象是应用详情，不是官网预览、图片或只有 props 的替身。

## 独立 PC 详情门禁

从实际使用的 makeui 复制 [record-surface-acceptance.mjs](../scripts/record-surface-acceptance.mjs) 和相邻 [声明](../scripts/record-surface-acceptance.d.mts) 到宿主测试工具目录。脚本没有组件库或网络运行依赖，不必复制原手机门禁才能使用。

```ts
import { assertRecordDetailPresentation } from './test-utils/record-surface-acceptance.mjs';

// originalDesign 是项目的完整固定快照；actualSurface 来自已打开的实际记录详情。
const evidence = assertRecordDetailPresentation({
  design: originalDesign,
  mode: 'detail',
  presentation: 'desktop',
  surface: actualSurface,
});
```

`actualSurface` 由当前记录的可访问名称、公开容器引用或宿主自有节点定位。整页传实际页面根节点，或传由门禁向上定位该根的页内业务节点。抽屉传实际原生 `<dialog>`／`role="dialog"` 容器或其中的业务节点，门禁测量最近的 dialog。普通字段继续使用 [Make 详情骨架](drawer-layout.md)。

门禁独立读取实际页面根或 dialog 的 `makeui-record-mode-detail` 类。当前 AntD 基座由正在运行的 `MakeRecordSurface` 输出此类。其他组件库或采用新版门禁的存量宿主从实际 Controller 操作生成根节点的 `makeui-record-mode-{mode}`，取值为 `create`、`edit` 或 `detail`。测试仍从固定快照读取容器和宽度期望，不能用期望方式给真实节点补类。

门禁检查实际操作模式、基本可见性、视口相交和容器几何。完整裁剪、遮挡、绘制和键盘交互由生成 App 的真实浏览器测试检查。

门禁仅接受桌面／平板的普通 `detail` 和显式 `page`、`drawer`、`wide-drawer`。未知或丢失选择不能按默认通过；`system`／缺省沿既有 Make 默认另验并记录不适用依据，不调用本门禁冒充显式选择已执行。手机也不调用本门禁：仍使用原全屏任务页、移动专用控件、字号和布局，只按既有品牌色投影处理 MakeDesign。

## 需要拒绝的生成遗漏

| 场景 | 应有结果 |
| --- | --- |
| 原方案选择 wide-drawer，项目只传 colors 或漏传设计 | 实际面板与原方案不一致时失败；原方案缺少选择本身也不可通过 |
| 选择大抽屉，生成代码或宿主 CSS 用固定像素代替方案比例 | 在不同宽度下对照实际矩形和计算宽度，尺寸偏离方案时失败 |
| 将 `mode="create"` 的 60% 容器作为普通详情 | 即使与方案同宽，仍按实际操作标记拒绝新建容器 |
| 选择 page，实际仍打开 Drawer／Dialog | 容器类型校验失败；真实路由与返回动作还须由宿主交互测试验证 |
| 列表仍有同名标题，其他容器也有同名关闭或返回按钮 | 只使用当前活动详情的标题和动作；实际详情标题错误时失败 |
| 上一个 Drawer 关闭后仍缓存正文，新详情也使用同一组 test ID | 先确认唯一可见的详情容器，再从其中定位正文 |
| 用嵌套新建、编辑、提示弹窗或其他详情容器的正文冒充当前详情 | 正文归属校验失败 |
| 用嵌套弹窗的同名标题或关闭按钮替代外层详情的控件 | 按实际容器归属拒绝 |
| 入场期间同一详情节点切换了记录标题或编号 | 稳定后核对目标记录，错误时停止关闭验收 |
| 标题或编号的一部分被隐藏，DOM 仍保留原内容 | 核对渲染文字。占据文字布局但有效填充色完全透明的普通文字不能充当身份依据 |
| 入场期间原关闭按钮复用为其他业务动作 | 精确核对稳定后的可访问关闭动作，动作已改变时停止点击 |
| 用 Shadow DOM 的 `slot` 将正文投影到嵌套弹窗 | 按实际渲染容器校验归属并拒绝 |
| 等待时正文移入仍有有限动画的祖先 | 等待当前祖先的有限动画结束，再确认几何稳定 |
| 页头标题可见，但真实字段尚未挂载或完全移出首屏 | 等待正文并核对真实字段的首屏位置 |
| 正文完全落在垂直或水平滚动条的占位区 | 空间不属于可用视口，首屏检查失败 |
| 用未挂载、隐藏、零矩形节点或动画中间态作证据 | 等待实际容器展示并稳定后再检查 |

默认使用应用 DOM 所属文档的可用视口宽高，排除实际滚动条占位，iframe 使用自己的可用视口。抽屉由工作台列等局部容器承载时，独立测量该容器的左右边界（相对当前文档视口的 CSS 像素），将 `expectedBounds: { left, right }` 传给下面任一验收函数。边界来自测量负责布局的容器。

AntD 基座默认沿用宿主已有的弹层挂载策略，未配置时 Drawer 挂到文档 body。框架区域本身不切换承载区。需要局部承载时，按 [局部抽屉的接线与验收](#局部抽屉的接线与验收) 设置独立定位层和列表滚动层。

新版门禁按 `layout.detail.widths` 的实际选择验收，缺少所选比例即失败。旧方案可读 `layout.structure.detailWidths`，只有旧数值宽度或未声明比例时才采用标准 50%／大抽屉 88%。可用宽度窄于 768px 时，两种显式抽屉均为 100%。此门禁针对显式普通 PC／平板详情，新建、编辑、默认详情及手机仍按各自合同验证。

## 从列表点击到返回的浏览器示例

按 [配套文件清单](representative-page-acceptance.md#验收模块配套升级) 将普通详情浏览器验收及其依赖的共享 DOM 工具放到宿主同一个测试目录。已有 App 从同一份 makeui 同时覆盖两组文件及其类型声明。如同时使用代表页浏览器验收，按清单一起更新。由测试服务器提供模块，沿用宿主的测试入口、点击、定位和断言。下面的 Playwright 示例使用项目的实际定位器与记录值。

```js
// originalDesign 是当前测试用例保存的完整项目快照，按 page／drawer／wide-drawer 分别运行。
// 两条记录均在未筛选的首屏，只有合同 A 匹配本次查询。
const query = '合同 A';
const search = page.getByRole('searchbox', { name: '搜索记录' });
const matching = page.getByRole('button', { name: '查看合同 A', exact: true });
const excluded = page.getByRole('button', { name: '查看合同 B', exact: true });
await expect(excluded).toBeVisible();
await search.fill(query);
await search.press('Enter');
await expect(excluded).toBeHidden();
await matching.click();

// record-detail-body 标记实际详情正文包裹层，AntD 宿主将它放在 MakeRecordSurface 的 children 中。
const detail = page.locator('.makeui-record-mode-detail:visible');
await expect(detail).toHaveCount(1);
// 从当前活动容器核对标题和真实合同编号。
const recordNumber = 'HT-001';
const heading = detail.getByRole('heading', { name: query, exact: true });
await expect(heading).toBeVisible();
const body = detail.getByTestId('record-detail-body');
const content = body.getByTestId('record-detail-number');
await expect(content).toHaveText(recordNumber, { useInnerText: true });
const selectedMode = originalDesign.designPlan
  ? originalDesign.designPlan.layout.detail.mode
  : originalDesign.layout?.detail?.mode ?? originalDesign.choices?.detailOpening;
const closeName = selectedMode === 'page' ? '返回' : '关闭';
const closeAction = detail.getByRole('button', { name: closeName, exact: true });
const close = await closeAction.elementHandle();
const surface = await detail.elementHandle();
const contentElement = await content.elementHandle();
const headingElement = await heading.elementHandle();
const moduleURL = new URL('/test-utils/record-detail-browser-acceptance.mjs', page.url()).href;
await page.evaluate(async ({ moduleURL, design, surface, content }) => {
  const { assertOpenedRecordDetail } = await import(moduleURL);
  await assertOpenedRecordDetail({ design, presentation: 'desktop', surface, content });
}, { moduleURL, design: originalDesign, surface, content: contentElement });

await closeAction.evaluateAll(async (matches, { moduleURL, surface, heading, content, close, titleText, recordNumber }) => {
  const { readRecordIdentityText } = await import(moduleURL);
  const { findRecordSurfaceRoot, isRecordElementVisible } = await import(new URL('./record-surface-acceptance.mjs', moduleURL).href);
  if (matches.length !== 1 || matches[0] !== close) {
    throw new Error('布局稳定后必须有唯一匹配的关闭动作，且仍是原按钮');
  }
  if (!surface?.isConnected ||
      [heading, content, close].some(node => !node?.isConnected || findRecordSurfaceRoot(node)?.element !== surface)) {
    throw new Error('标题、正文和关闭动作必须仍属于当前活动详情容器');
  }
  if (!isRecordElementVisible(close)) {
    throw new Error('布局稳定后关闭动作必须仍可见');
  }
  if (readRecordIdentityText(heading) !== titleText || readRecordIdentityText(content) !== recordNumber) {
    throw new Error('关闭前的标题和编号必须仍匹配目标记录');
  }
}, {
  moduleURL,
  surface,
  heading: headingElement,
  content: contentElement,
  close,
  titleText: query,
  recordNumber,
});

await close.click();
await expect(detail).toBeHidden();
// 宿主异步恢复列表时，先等待实际列表更新完成，再检查筛选结果。
await expect(search).toHaveValue(query);
await expect(matching).toBeVisible();
await expect(excluded).toBeHidden();
```

先根据实际模式标记和可见性确认唯一活动详情。关闭后保留挂载的 Drawer 及整页模式预备的 Drawer 都可能复用标记。宿主若允许多个详情同时可见，先用当前记录的公开容器标记缩小范围并验证唯一性。标题、正文和关闭／返回动作都从该容器定位，并沿实际渲染的祖先确认归属，包括可访问的 Shadow DOM 宿主与已分配的 `slot`。门禁确认待验详情和正文归属同一个实际详情容器。布局稳定后读取同一批 HTML 节点的渲染文字，并用精确可访问名称再次核对关闭动作仍对应原按钮。隐藏的备用文本无需参与记录匹配。子级弹层有同名控件时，用宿主公开的页头或动作标记缩小范围。宿主在实际正文容器及首屏字段设置示例 test ID，关联字段值使用测试记录的真实数据。使用自定义标题结构时，仍应保留可访问名称检查，并用宿主实际展示的记录标识复核固定节点。

首次查正文前保持初始滚动位置。示例门禁只读 DOM，等待实际详情容器和正文的当前祖先结束有限动画并连续四帧几何稳定，再复核归属、初始视口相交和可见性，包括 `opacity: 0` 和 `filter: opacity(0)`。等待期间祖先变化时重新计算稳定帧。组件库提供公开完成回调时，可先等待该信号。减少动效时沿用几何等待。封闭 Shadow DOM 的插槽归属若无法通过公开 DOM 观察，由宿主测试验证实际容器。裁切、遮挡和键盘交互也由宿主验收。返回列表后同时检查输入值和匹配／排除结果，确认查询仍然生效。

身份文字保留浏览器的渲染文本和空白语义。占据文字布局的片段或其可观察祖先的 CSS 不透明度为零时，验收停止。对普通字形还检查计算后的 `color` 或覆盖其颜色的 `-webkit-text-fill-color`，拒绝生效填充色的 alpha 为零的片段。颜色直接绘制时，显式 `/ none` 按零 alpha 处理，省略 alpha 则使用默认的不透明值。计算颜色均为零 alpha 的文字阴影同样透明。存在可能着色的文字阴影、描边或裁到文字轮廓的背景时，宿主在实际浏览器核对绘制效果。标题或编号与完全透明的备用文字共用外层节点时，宿主在同一详情内定位独立的可见业务文字节点。

### 整页详情的首屏遮挡

选择 `page` 时，在 1280px 和 1650px 两种桌面宽度运行上面的搜索用例。布局稳定后、执行 `close.click()` 前调用 `await checkPageTitle(heading, approvedTitlePng)`。仅框选完整标题文字，用初始视口截图检查局部遮挡，包含不拦截指针的覆盖层。返回按钮另查首屏截图，保留上面的真实点击和返回后查询断言，不能强制点击。

`approvedTitlePng` 是同一合成记录、浏览器、字体、主题、视口及缩放下独立确认无遮挡的标题截图（Node Buffer）。基准与待测图都用下方相同的取图方式。不得从待验结果自动更新基准。缺少可比基准或图片有差异时人工复核首屏，不能直接判通过，也不能仅凭差异认定产品缺陷。

```js
export async function checkPageTitle(heading, approvedTitlePng) {
  if (!approvedTitlePng?.length) throw new Error('缺少整页标题截图基准');
  await heading.evaluate(node => node.ownerDocument.fonts.ready.then(() => undefined));
  const clip = await heading.boundingBox();
  const page = heading.page();
  const fits = clip && await page.evaluate(({ x, y, width, height }) =>
    width > 0 && height > 0 && x >= 0 && y >= 0 &&
    x + width <= innerWidth && y + height <= innerHeight, clip);
  if (!fits) throw new Error('整页标题隐藏或出屏');
  const actual = await page.screenshot({ clip });
  if (!actual.equals(approvedTitlePng)) throw new Error('请复核整页标题遮挡或其他视觉差异');
}
```

### 列表与联动摘要

仅适用于已有联动摘要的普通列表，不为其他布局新增侧栏。以双栏清单为例，单击第二行普通只读单元格后只切换摘要，不打开详情。分别通过[行首图标与键盘入口](../../canvas-table-integration/references/row-head-action-patterns.md)、摘要内已有的查看按钮打开详情，核对各入口均为同一记录 ID，且每次只打开一次。勾选、链接、编辑等独立操作保留原语义，手机仍按[手机列表](mobile-defaults.md)验收。

打开详情时，宿主用同一条记录的稳定 ID 驱动当前行和摘要。刷新或直接访问时从详情路由取得记录 ID，在关闭详情前交给共享 Controller。不要用名称、行号或批量勾选状态代替。无详情地址的宿主只验实际支持的入口。

1. 准备两条同名记录，编号和金额不同，查询同时匹配两条。选第二条，用测试数据独立记录预期 ID、编号和金额。编号和金额是示例，按实际可见字段选取能区分两条记录的值，不额外展示或请求受限字段。
2. 分三次验证，分别直接关闭、刷新整个页面后关闭、在无列表历史的新标签页打开详情链接后关闭。直达时通过宿主返回当前对象列表，不盲退到站外。
3. 每次先验详情，再等原查询和列表恢复，核对选中行、联动摘要和重新打开的详情均属于第二条，编号和金额逐项一致。有摘要入口时从该入口重开。直达没有原查询时沿用宿主默认查询。
4. 记录已删除、无权查看或被当前筛选排除时，清空选中和过期摘要，按需说明不可用，不能自动改选首行。分页尚未加载完成时保留待恢复 ID，不能据此判定记录不存在。切换记录后，迟到的旧响应不得覆盖新选择。

### 局部抽屉的接线与验收

由工作台为记录区域分配可用高度。承载层建立定位上下文，列表在内部子层滚动。把已挂载且稳定的承载层传给 `drawerContainer`，让 Drawer 与列表滚动层同级。局部抽屉由基座设置公开 `getContainer` 和 `rootStyle.position: "absolute"`，直接使用 AntD 的项目用同样两个 Drawer 属性。下拉、日期等控件沿用宿主的 `ConfigProvider.getPopupContainer` 规则。

```tsx
const [drawerContainer, setDrawerContainer] = useState<HTMLElement | null>(null);

return (
  <section ref={setDrawerContainer} className="record-region">
    <div className="record-list-scroll">{recordList}</div>
    {drawerContainer && (
      <MakeRecordSurface mode="detail" drawerContainer={drawerContainer}
        open={detailOpen} title={recordTitle} onClose={closeDetail}>
        {recordDetail}
      </MakeRecordSurface>
    )}
  </section>
);
```

`.record-region` 使用 `position: relative`，自身保持非滚动，`.record-list-scroll` 占满区域可用高度并使用 `overflow: auto`。沿用宿主原 Controller 管理记录及开关。

在浏览器中先滚动列表，确认 `scrollTop > 0`，再点击当前可见记录。以定位层的内边界测量 `expectedBounds`，并向 `assertOpenedRecordDetail` 传入 `localViewport: { container, closeButton }`，其中 `closeButton` 是当前详情的实际关闭按钮。门禁检查抽屉上下边缘与定位层对齐，并确认关闭按钮的矩形在可见范围内。在不重置列表滚动位置的情况下，点开抽屉内的实际下拉框，核对弹层归属、选择一个可见选项并检查选中值，再点击关闭。详情应消失，列表位置应保持在打开前的滚动偏移。用错误挂载到滚动层的接线复跑，确认门禁会拒绝。

新建与编辑使用各自的实际入口和面板。按 [Drawer 默认容器合同](drawer-layout.md#default-mode) 独立确定承载区相对当前视口的左右坐标 `expectedBounds: { left, right }`。视口承载时用实际视口边界，工作台列承载时测量该列用于布局的边界，不从 Drawer 本身反推。常规宽度为承载区宽度 × 0.6，已有全屏操作或既定窄平板全宽布局按承载区全宽。每次打开或切换后调用 `await assertRecordFormSize({ surface, expectedWidth, expectedBounds })`，核对宽度、承载区右侧对齐和水平不越界。手机全屏任务页仍按手机合同验收。

## 接入默认测试和重新生成

在宿主既有测试框架挂载实际详情及当前主库样式。先用正确场景通过，再注入漏方案、固定像素、同宽的新建容器、取自嵌套弹层的正文、错误容器或 CSS 覆盖，确认门禁会拒绝。实际布局结果在宿主浏览器验证。

把上述场景加入宿主已有的浏览器验收入口。用两个以上宽视口验证标准／大抽屉始终按比例变化，覆盖 768px 与 767px 边界、默认详情、整页的首屏正文与返回，以及新建和编辑的独立宽度。用可见页头搭配正文未挂载、正文偏移到视口外、正文完全落入滚动条占位三种反例，确认示例会拒绝。关闭与重开后检查原记录、筛选、页签及滚动。切换测试方案时复用原业务 Controller。

涉及生成规则修复时，从空目录重新生成 POC 与模板应用，核对其实际使用的 Skill 路径／版本、原始方案与复制资产，再运行上述验收。隔离项目可以替换 Service／权限边界并明确记录，不能冒充真实平台、审批写入或测试人员原项目已修复。官网发布、Skill 分发和已有 App 修改／重新部署分别报告。

[PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
