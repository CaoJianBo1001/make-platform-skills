# MakeDesign 代表页布局浏览器验收

在导入并固定方案之后，先按 [页面设计基线](page-design-quality.md#生成前的设计基线) 选出能覆盖实际主流程的代表页。使用项目实际路由、组件库、已解析方案和业务字段完成桌面／平板页面。验证通过后再复用页面组合，存量项目只复验受影响区域。普通详情的模式、宽度和交互沿用 [详情方案验收](record-detail-acceptance.md)，手机沿用 [移动视觉标准](mobile-visual-standard.md)。

## 给实际页面定义量测关系

- **对齐。** 按视觉层级选确实应共边的元素，在实际宽／窄布局分别记录对齐关系。标题文字与表格内容对齐时量文字内容的承载层，装饰外框保留自身边缘。依项目方案决定窄容器换行或改列后的关系。
- **留白。** 记录页面、分区、字段各自负责间距的容器。将可追溯到固定方案、官方回退或已确认项目基线的期望值独立放在测试配置，量负责布局的容器内缘到目标元素外缘。即使多个元素一起偏移，也要能检出重复的内边距。容差仅处理 CSS 像素舍入。
- **横幅位置。** 对照冻结方案与工作台预览，在宽、窄桌面首屏核对两类 `page-header` 图片均已解码，图片和业务标题各显示一次、左右分开，图片底边不低于首个筛选、摘要或列表的顶边。铺满型允许裁切，普通插图应完整显示。图片落在底部、挤压列表至不可用或遮挡操作均失败。实际点击搜索、输入并选择记录，有溢出时滚动列表。检查无图和手机视口无横幅占位，切换时查询、选中和草稿保留。
- **布局与状态。** 覆盖项目的宽桌面和窄内容容器。在双栏、抽屉或工作台中，定位独立于页面根的实际承载区，按其可见边界验收。数据区按设计在自身区域滚动，并用实际滚动确认入口仍可达。仅在设计明确允许文档横向滚动时启用文档级例外。等待长内容、空结果和加载态稳定后再量测。
- **操作与复核。** 先确认实际命中，再实点并等待本次操作的结果就绪，然后校验目标记录身份或业务状态变化。需要先滚动打开的操作按实际路径验收。嵌入场景从宿主测试驱动点击，使用浏览器驱动换算坐标或定位 iframe 内真实控件。保留截图和计算样式作视觉复核，记录密度、层级、意外留白等判断。

### 同一区域的方案间距对照

在两份固定方案中选择同一区域、相邻且上下排列的区块，如搜索区与概览。分别从 `designPlan.layout.framework.regions` 按区域 ID 读取 `spacing`，按已确认的基座映射独立配置期望间距。先确认两组期望不同，再对每份方案各测两种窗口高度。区域缺失、间距未指定或改为左右排列时另选有效样例，不把两份相同默认值记作对照通过。不要从被测页面的 CSS 反推期望。

```js
export async function checkRegionGap(upper, lower, expected) {
  const [a, b] = await Promise.all([upper.boundingBox(), lower.boundingBox()]);
  if (!a?.height || !b?.height || !a.width || !b.width || !Number.isFinite(expected) || expected < 0) throw new Error('缺少区块或方案间距');
  const actual = b.y - (a.y + a.height);
  if (Math.abs(actual - expected) > 1) throw new Error(`区块间距应为 ${expected}px，实测 ${actual}px`);
}
```

在每次布局稳定、两条测量边都可见后，传入真实区块外框的 Playwright Locator 和该方案的期望 CSS 像素值。故意把紧凑版固定为普通版间距，检查必须失败。

## 接到宿主浏览器测试

按 [配套文件清单](#验收模块配套升级) 将共享 DOM 工具和代表页验收复制到宿主同一个测试目录。让现有测试服务器在测试环境提供模块。模块读取实际 DOM，无组件库或浏览器测试框架依赖。沿用宿主测试入口、真实组件和授权条件。服务尚未接通时，可在隔离测试环境使用既有的服务边界替身。

`root` 使用真实代表页根。嵌入独立壳层时传入同一文档内的实际祖先 `owner`，按可见容器测量页面占用。可换算坐标的同源 iframe 继续核对各层宿主实际裁剪，跨源或带坐标变换的 iframe 按宿主可见范围在浏览器复核布局与点击。默认检查文档横向溢出，明确设计为文档滚动的用例可传 `allowHorizontalPageScroll: true`。内部表格滚动无需文档级例外。

`alignments` 每组传入两个以上不同节点，按首个节点对照同一物理边。至少传一组对齐及一项间距关系。`insets.edges` 使用独立设计基线的 CSS 像素值，容器内缘按排除边框和滚动条、包含 padding 的 client box 测量。对齐与留白只比较当前可见的指定边，留白的容器侧和内容侧均须可见。其他方向允许按设计裁剪。需要滚动才能出现的测量边，先在归属容器滚到对应位置。自动量测读取浏览器计算后的溢出裁剪、定位元素的 `clip: rect(...)` 及边框框内无圆角、以像素或百分比表达的 `clip-path: inset(...)`。带缩放的裁剪按实际 CSS 边框框换算并保留小数像素。任一轴被完全裁掉时，该区域不可见。裁剪后的交集位于浏览器计算样式的序列化误差范围内，无法确认可见性时，门禁要求在真实界面复核。同源 iframe 会继承宿主裁剪边的精度范围。可证实的亚像素可见区域继续量测。区域已完全不可见时无需继续换算祖先变换。零角度旋转可照常量测，其余遮罩、无法可靠换算的变换及排版观感由截图与实际界面复核。

按需传入 `centers`。为反馈指定实际槽位 `container`、独立于该槽位的布局边界 `boundary`，并按方案选择 `box: 'content'` 或 `box: 'padding'`。例如带常驻筛选的结果区，`boundary` 取筛选下方实际预留的工作区。反馈的 `parts` 逐项传图形节点（`kind: 'box'`）和真实文案节点（`kind: 'text'`），即可量测图形和文字行的可见并集。图标或纯文本单独构成反馈时只传相应部分。文字沿用普通详情的字形可见性规则，排除完全透明且无绘制样式的字形。描边、阴影和裁到文字轮廓的背景仍可参与量测，实际绘制效果用截图复核。

`actions` 检查属于代表页的 DOM 控件在当前点是否可命中。默认从 `root` 内定位控件。页面自己通过 Portal 挂到根之外的控件，为该项传入 `portalRoot`，指向同一文档内该页面专用、实际承载控件的容器。共享壳层、`document.body` 和控件自身均不能充当专用容器。对同源嵌入还检查可核实的父层遮挡。跨域或带变换、无法可靠换算坐标的嵌入，用宿主驱动实点并断言动作结果。几何命中后继续执行真实动作。

以下 Playwright 用例使用标题、工具栏和数据区域等真实 DOM 边界，适用于默认 CanvasTable 和普通表格。CanvasTable 的列头和单元格绘制在画布内，使用组件的公开能力或截图复核该区域。通过项目现有的可访问记录入口、表格键盘入口或真实 Canvas 命中打开指定记录。定位器针对宿主已渲染的节点，画布表头无需额外的镜像 DOM。参见 [CanvasTable 行首及键盘接入](../../canvas-table-integration/references/row-head-action-patterns.md)。

在测试配置里提供 `layoutCases`。每项声明 `url`（业务路由）、独立的 `assetBaseURL`（含部署前缀、以 `/` 结尾的测试资源基址）、`viewport`、`title`、`paneEdges`、`tolerance`、`recordNumber` 和按宿主真实入口操作的 `openRecord(page)`。例如业务路由位于 `/console/app/records/42`，测试模块由该前缀的 `public/test-utils` 提供时，资源基址取 `/console/app/` 对应的绝对 URL。嵌入壳层时配置 `ownerTestId`，首屏还有可量测的 DOM 操作时配置 `actionTestId`。

为点击后的身份验收传入 `isDetailReady(detail)`，复用宿主可观测的当前详情状态。下面的示例从活动详情根读取 `data-record-detail-state`。发起新操作时即清除旧就绪标记。当前操作的数据已落入实际详情、入场布局稳定且阻塞性加载或错误反馈已消失后，标记为 `ready`。浮层挂在详情外时，其阻塞状态也要计入宿主的判断。遮罩、占位内容和乐观数据期间保持未就绪。

```js
for (const {
  name, url, assetBaseURL, viewport, title, paneEdges, tolerance,
  ownerTestId, actionTestId, recordNumber, openRecord,
} of layoutCases) {
  test(name, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(url);
    const list = page.getByTestId('record-list-page');
    await expect(list).toHaveCount(1);
    await expect(list.getByTestId('page-heading')).toHaveText(title);
    await expect(list.getByTestId('records-ready')).toBeVisible();

    const moduleURL = new URL('test-utils/representative-page-browser-acceptance.mjs', assetBaseURL).href;
    const ownerLocator = ownerTestId ? page.getByTestId(ownerTestId) : null;
    if (ownerLocator) await expect(ownerLocator).toBeVisible();
    const owner = ownerLocator ? await ownerLocator.elementHandle() : null;
    await list.evaluate(async (root, expected) => {
      const { assertRepresentativePageLayout } = await import(expected.moduleURL);
      const one = id => {
        const matches = root.querySelectorAll('[data-testid="' + id + '"]');
        if (matches.length !== 1) throw new Error('需要唯一的布局节点 ' + id);
        return matches[0];
      };
      await root.ownerDocument.fonts.ready;
      const records = one('records-region');
      assertRepresentativePageLayout({
        root,
        ...(expected.owner ? { owner: expected.owner } : {}),
        tolerance: expected.tolerance,
        alignments: [{ label: '工具栏与数据区', edge: 'left', elements: [one('list-toolbar'), records] }],
        insets: [{ label: '列表区留白', container: root, element: records, edges: expected.paneEdges }],
        actions: expected.actionTestId ? [{
          label: '首屏操作', element: one(expected.actionTestId),
        }] : [],
      });
    }, { moduleURL, owner, paneEdges, tolerance, actionTestId });

    const details = page.getByTestId('active-record-detail');
    const candidates = details.or(details.getByTestId('record-identity'));
    const readIdentity = (requireReady) => candidates.evaluateAll(async (nodes, options) => {
      const { readRepresentativeRecordIdentity } = await import(options.moduleURL);
      return readRepresentativeRecordIdentity({
        details: nodes.filter(node => node.dataset.testid === 'active-record-detail'),
        identities: nodes.filter(node => node.dataset.testid === 'record-identity'),
        isDetailReady: options.requireReady
          ? detail => detail.getAttribute('data-record-detail-state') === 'ready'
          : undefined,
      });
    }, { moduleURL, requireReady });
    expect(await readIdentity(false)).not.toBe(recordNumber);
    await openRecord(page);
    await expect.poll(async () => {
      try {
        return await readIdentity(true);
      } catch (error) {
        return { identityError: String(error) };
      }
    }).toBe(recordNumber);
  });
}
```

状态切换前后复核应常驻的标题、页签与工具栏。将 `active-record-detail` 放在实际详情容器，将 `record-identity` 放在能完整展示当前记录编号的专用节点。标题可能出现省略号时，可选用详情中展示完整编号的字段。就绪判断和编号读取针对同一个活动详情，在每次轮询中一起执行。超时前一直被阻塞或最终展示其他编号时，点击验收失败。目标编号只取自当前详情的专用节点。缓存详情的根节点离屏时，仍按非空白文字片段检查旧编号是否溢出到视口。普通字体可量测的字形边缘也计入裁剪和遮挡判断，包括文字矩形已经离屏而字形仍有露出的情况。浏览器能确认同层叠上下文的较高不透明背景完整遮住文字及其字形边缘时，忽略该片段。半透明或局部覆盖仍会拦截可见旧编号。遮挡顺序、字形边缘或遮罩无法可靠量测时，从真实界面复核。发现旧编号露出时，先恢复宿主的隐藏状态，再执行验收。宿主允许多个可见详情时，沿现有导航或选中状态缩小到当前详情。普通详情还可复用 [活动详情归属与记录身份校验](record-detail-acceptance.md#从列表点击到返回的浏览器示例)。

记录方案修订、应用路由、视口与实际容器宽度、已覆盖状态、几何及点击结果。失败项先在当前宿主修正并重跑。复用仅覆盖已验的组合，其余页面按各自适用的布局与状态继续验证。

## 验收模块配套升级

从同一份 makeui 复制下表中的模块和声明。已有 App 在同一个宿主测试目录中覆盖对应旧文件。只启用一类浏览器验收时，复制共享组及该验收组。两类都启用时，一起覆盖表中六个文件，共享组只保留一份。更新后从宿主原有测试入口复跑已启用的验收。

| 文件组 | 模块 | 类型声明 |
| --- | --- | --- |
| 共享 DOM 工具 | [record-surface-acceptance.mjs](../scripts/record-surface-acceptance.mjs) | [record-surface-acceptance.d.mts](../scripts/record-surface-acceptance.d.mts) |
| 代表页浏览器验收 | [representative-page-browser-acceptance.mjs](../assets/record-page-patterns/representative-page-browser-acceptance.mjs) | [representative-page-browser-acceptance.d.mts](../assets/record-page-patterns/representative-page-browser-acceptance.d.mts) |
| 普通详情浏览器验收 | [record-detail-browser-acceptance.mjs](../assets/record-page-patterns/record-detail-browser-acceptance.mjs) | [record-detail-browser-acceptance.d.mts](../assets/record-page-patterns/record-detail-browser-acceptance.d.mts) |
