# 普通详情的方案接线与验收

用于生成或修改已选择 MakeDesign 的普通记录详情，补足“解析器支持，但生成 App 没有实际消费选择”的遗漏。这里不改方案协议或组件行为；新建／编辑、审批任务、分析汇总及手机沿各自原合同。

## 接线到生成应用

1. 保存用户复制的完整方案 URL、原始交接和项目固定的完整设计数据。`choices.detailOpening` 与 `layout.structure.widths` 和颜色一起保留；不要用风格 ID、调色板或渲染 props 重新拼一份期望方案。方案更新由项目主动执行，不在运行时自动拉取官网。
2. AntD 宿主把完整当前方案传给根 `MakeDesignProvider`，普通详情复用 [基座示例](antd-foundation.md) 的 `MakeRecordSurface mode="detail"`。创建和编辑使用各自 mode，仍为 Make 默认 60%；不要把创建容器复制为详情，也不在详情外再包固定宽度 Drawer。
3. 其他已选主组件库沿自身公开容器 API 消费同份选择，不为本验收引入 AntD。`page` 由宿主路由承载并提供返回动作；drawer／wide-drawer 由原详情 Controller 开关，不另造请求、选中或草稿状态。
4. 在生成 App 中真实点击记录，等待目标容器挂载及入场动画结束，以原始固定方案和真实 DOM 调用下述门禁。检查对象是应用详情，不是官网预览、图片或只有 props 的替身。

## 独立 PC 详情门禁

从实际使用的 makeui 复制 [record-surface-acceptance.mjs](../scripts/record-surface-acceptance.mjs) 和相邻 [声明](../scripts/record-surface-acceptance.d.mts) 到宿主测试工具目录。脚本没有组件库或网络运行依赖，不必复制原手机门禁才能使用。

```ts
import { assertRecordDetailPresentation } from './test-utils/record-surface-acceptance.mjs';

// originalDesign 是已保存的完整交接；actualSurface 来自已打开的实际记录详情。
const evidence = assertRecordDetailPresentation({
  design: originalDesign,
  mode: 'detail',
  presentation: 'desktop',
  surface: actualSurface,
});
```

`actualSurface` 由当前记录详情的可访问名称、公开容器引用或宿主自有节点定位，不能挑选另一个弹层或创建用于通过测试的空节点。抽屉按自身或最近原生 `<dialog>`／显式 `role="dialog"` 容器的真实矩形与计算样式测量；原生容器无需重复添加 role，传容器本身或其内容节点均可。页面不得仍藏在这两类 dialog 中。普通字段继续使用 [Make 详情骨架](drawer-layout.md)，不为验收改成禁用输入框。

门禁只检查基础可见条件、视口相交及所选容器几何，不证明完整裁剪、遮挡、绘制或键盘交互；这些仍由生成 App 的真实浏览器测试检查。

门禁仅接受桌面／平板的普通 `detail` 和显式 `page`、`drawer`、`wide-drawer`。未知或丢失选择不能按默认通过；`system`／缺省沿既有 Make 默认另验并记录不适用依据，不调用本门禁冒充显式选择已执行。手机也不调用本门禁：仍使用原全屏任务页、移动专用控件、字号和布局，只按既有品牌色投影处理 MakeDesign。

## 需要拒绝的生成遗漏

| 场景 | 应有结果 |
| --- | --- |
| 原方案选择 wide-drawer，项目只传 colors 或漏传设计 | 实际面板与原方案不一致时失败；原方案缺少选择本身也不可通过 |
| 选择大抽屉，但生成代码或宿主 CSS 将宽度固定为 560px | 宽屏下实际矩形／计算宽度与 960px 不符，失败 |
| 将 `mode="create"` 的 60% 容器作为普通详情 | mode 或实际几何校验失败，不能用“都是抽屉”代替方案一致性 |
| 选择 page，实际仍打开 Drawer／Dialog | 容器类型校验失败；真实路由与返回动作还须由宿主交互测试验证 |
| 用未挂载、隐藏、零矩形节点或动画中间态作证据 | 不能视为实际详情已正确展示；先等待真实展示，再检查 |

宽度基于该应用 DOM 所属文档的视口计算，不能拿官网工具栏之外的预览宽度代替应用视口。现有 v1 合同在宽屏使用标准 560px／大抽屉 960px，并受 88vw 上限约束；方案提供有效对应宽度时使用该值。验收不重写运行时布局解析，也不将这些值套到新建、编辑或手机。

## 从列表点击到返回的浏览器示例

把 [浏览器验收示例](../assets/record-page-patterns/record-detail-browser-acceptance.mjs) 及其 [声明](../assets/record-page-patterns/record-detail-browser-acceptance.d.mts) 与上述普通详情门禁放到宿主同一个测试目录。由测试服务器提供模块，接入宿主已有的浏览器测试。下面示例用 Playwright 操作实际 UI，替换定位器和记录值以匹配生成项目。若已有测试框架，沿用其点击、定位、断言和测试入口。

```js
// originalDesign 是当前测试用例保存的完整方案，按 page／drawer／wide-drawer 分别运行。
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

// 定位宿主实际详情根及第一处业务标题或字段，等待记录值就绪。
const detail = page.getByTestId('record-detail');
const heading = detail.getByRole('heading', { name: query, exact: true });
await expect(heading).toBeVisible();
const moduleURL = new URL('/test-utils/record-detail-browser-acceptance.mjs', page.url()).href;
await page.evaluate(async ({ moduleURL, design, surface, content }) => {
  const { assertOpenedRecordDetail } = await import(moduleURL);
  await assertOpenedRecordDetail({ design, presentation: 'desktop', surface, content });
}, {
  moduleURL,
  design: originalDesign,
  surface: await detail.elementHandle(),
  content: await heading.elementHandle(),
});

if (originalDesign.choices.detailOpening === 'page') {
  await page.getByRole('button', { name: '返回', exact: true }).click();
} else {
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
}
await expect(detail).toBeHidden();
// 宿主异步恢复列表时，先等待实际列表更新完成，再检查筛选结果。
await expect(search).toHaveValue(query);
await expect(matching).toBeVisible();
await expect(excluded).toBeHidden();
```

使用真实承载区和正文节点。首次查正文前不要滚动容器或调用 `scrollIntoView`。示例只读 DOM，等待目标与祖先的有限动画结束、连续四帧几何稳定，再检查正文与初始视口相交，检查正文自身及其 DOM 祖先是否会隐藏内容，包括 `opacity: 0` 和 `filter: opacity(0)`。组件库提供公开完成回调时，可先等待该信号。减少动效时沿用几何等待。实际裁切、遮挡和键盘交互仍由宿主验收。返回列表后同时检查输入值和匹配／排除结果，确认查询仍然生效。

新建与编辑使用各自的实际入口和面板。按 [Drawer 默认容器合同](drawer-layout.md#default-mode) 独立确定承载区相对当前视口的左右坐标 `expectedBounds: { left, right }`。视口承载时用实际视口边界，工作台列承载时测量该列用于布局的边界，不从 Drawer 本身反推。常规宽度为承载区宽度 × 0.6，已有全屏操作或既定窄平板全宽布局按承载区全宽。每次打开或切换后调用 `await assertRecordFormSize({ surface, expectedWidth, expectedBounds })`，核对宽度、承载区右侧对齐和水平不越界。手机全屏任务页仍按手机合同验收。

## 接入默认测试和重新生成

在宿主既有测试框架挂载实际详情及当前主库样式；先用正确场景通过，再注入漏方案、固定 560px、错误容器或 CSS 覆盖，确认门禁会拒绝。DOM 替身可验证检查逻辑，但不算浏览器尺寸通过。

把上述场景加入宿主已有的浏览器验收入口。覆盖所选普通详情、宽屏 560／960px、窄 PC／平板上限、整页的首屏正文与返回、适用的新建及编辑宽度。同一用例用“可见外壳、正文偏移到视口外”的反例确认首屏检查会失败。关闭与重开后检查原记录、筛选、页签及滚动。切换测试方案不重建业务 Controller。

涉及生成规则修复时，从空目录重新生成 POC 与模板应用，核对其实际使用的 Skill 路径／版本、原始方案与复制资产，再运行上述验收。隔离项目可以替换 Service／权限边界并明确记录，不能冒充真实平台、审批写入或测试人员原项目已修复。官网发布、Skill 分发和已有 App 修改／重新部署分别报告。

[PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
