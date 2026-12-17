# 公共组件主题参考资产

合同：`makeui-public-theme/v1`。职责和发布门槛见 [接入指导](../../references/public-component-theme.md)。这是可复制的宿主适配资产，不是新的 npm 包；已核验正式 Canvas `1.3.8`／审批 `0.2.17` 的公开语义主题接口。

## 复制闭包

按 `PUBLIC_THEME_COPY_CLOSURE` 复制以下文件和完整子目录。路径相对已加载 makeui 的 `assets/`，复制到宿主的同一主题目录后保持相对位置。

```text
public-theme/                  本目录完整内容
antd-foundation/framework-layouts.mjs
antd-foundation/theme.mjs       纯解析器
antd-foundation/theme.d.mts
antd-foundation/types.ts        基座与快照适配器的宿主类型
design-plan/                   方案合同、快照适配器与声明
mobile-brand-theme.mjs
mobile-brand-theme.d.mts
```

宿主从 `public-theme/index.mjs` 导入；同名 `.d.mts` 提供 TypeScript 声明。归一和映射不依赖 React、DOM、路由或网络，只有显式调用的 `createCanvasColorResolver` 访问宿主 DOM 和原生 Canvas。非 AntD 主库须提供自己的完整语义基线，应用 MakeDesign 时还须显式提供纯 `resolveDesign`，不能用此资产强制引入 AntD。

## 受控接入

`createFixedProjectThemeHost` 是可执行组合示例。传入已经挂载的表格、受控主题 setter 及宿主自有颜色作用域，不传业务 Controller。下例用于上述正式版本，仍须核验宿主实际安装的公开 API；旧版保留显式兼容路径。有插图的 Vite 项目按 [插图接线](../../references/antd-foundation.md#vite-插图接线) 准备同源静态路径后复用。

```js
import * as canvasRuntime from '@qfei-design/canvas-table';
import * as approvalRuntime from '@qfei-design/make-app-approval';
import {createFixedProjectThemeHost} from './public-theme/index.mjs';
import {toFoundationDesign} from './design-plan/antd.mjs';

const visualHost = createFixedProjectThemeHost({
  owner: projectRegion,
  canvas: {
    contract: canvasRuntime.CANVAS_TABLE_THEME_CONTRACT,
    instance: existingTable,
  },
  approval: {
    contract: approvalRuntime.MAKE_APPROVAL_THEME_CONTRACT,
    setTheme: setApprovalTheme,
  },
  mobile: {setTheme: setPhoneBrandTheme},
  logger: themeLogger,
});

// snapshot 是导入结果，无图时可省略 illustrationUrl。
// 在初始化及更新快照时生成一次。根 Provider 和公共主题入口复用此结果。
const currentDesign = toFoundationDesign(snapshot, illustrationUrl);
visualHost.updateProjectTheme({
  design: currentDesign,
  foundation: {library: 'antd'},
});
```

示意中的宿主变量须接到现有项目：`setApprovalTheme` 更新包公开 `/react` 的 `MakeApprovalThemeProvider` 的 `theme`；手机 setter 更新独立的移动颜色 Provider。Provider、Form、Controller 和路由不按主题设置 `key`。普通表单／详情继续使用 makeui 原骨架与所选主组件库，布局 recipe 仍由宿主解析，不交给公共包。

PC 直接使用 `normalizePublicTheme` 和 `toApprovalTheme(..., {capability, presentation: 'desktop', resolveColor})`；手机分支调用 `toApprovalTheme(..., {capability, presentation: 'mobile'})` 与 `toMobileBrandTheme`。手机绝不复用完整 PC 主题或 PC 的组件库 Provider 配置；只跟品牌色，原字体、布局、控件及交互保持。受控绑定使用 `normalizePublicTheme` 的语义主题结果调用 `apply(themeSnapshot, {presentation: 'mobile'})`，只做手机投影并跳过 Canvas。

不要把合同字符串写死来绕过缺失导出。旧正式包只能显式选择 `compatibility.canvas: 'legacy-style'` 或 `compatibility.approval: 'host-slots'`，保留原公开接入并记录内部未同步区域；兼容结果不代表完整主题已覆盖。

## 排序与助手

桌面／平板排序使用正式 0.1.2 的 `RecordSortPanel.theme`。助手按[制品验收范围](../../../make-ai-assistant/references/package-integration.md#makedesign-手机主题制品验收)使用正式 0.4.10 的 `MakeAppAssistantEntry.theme`。已明确纳入公共包主题并核验实际安装制品的公开接口后，从宿主取得所选组件库的 `projectFoundation` 和该库适配后的 `currentDesign`。非 AntD 基座提供自己的完整语义基线和 `resolveDesign`。宿主已归一当前方案时，直接复用现有 `semanticTheme`。

```js
import {normalizePublicTheme, toSortTheme, toAssistantTheme} from './public-theme/index.mjs';

// 以下归一供同一宿主的公共包共用。没有方案时省略方案投影。
const semanticTheme = currentDesign
  ? normalizePublicTheme({design: currentDesign, foundation: projectFoundation})
  : undefined;
const sortTheme = isPhone ? undefined : (toSortTheme(semanticTheme) ?? existingSortTheme);
// existingAssistantTheme 是宿主在当前端原有的助手主题，可为 undefined。
const projectedAssistantTheme = toAssistantTheme(semanticTheme, {
  presentation: isPhone ? 'mobile' : 'desktop',
  primaryHover: currentDesign?.colors?.['accent-hover'],
  existingMobileTheme: existingAssistantTheme,
});
const assistantTheme = projectedAssistantTheme && isPhone
  ? {
      ...existingAssistantTheme,
      ...projectedAssistantTheme,
      primaryHover: projectedAssistantTheme.primaryHover,
    }
  : projectedAssistantTheme ?? existingAssistantTheme;
```

在既有桌面／平板排序面板传 `theme={sortTheme}`，面板和拖拽预览消费同一主题。`existingSortTheme` 是接入方案前宿主已有的显式排序主题，原本未配置时为 `undefined`，由包应用默认值。排序预设沿用现有接线。

已确认启用主题的助手入口传 `theme={assistantTheme}`。手机将接入方案前的主题传给 `existingMobileTheme`。适配器保留显式底色。只有既有主色时，沿用包的宿主背景变量优先级 `--make-ai-bg` → `--make-color-bg`，末级按既有主色混合。既有底色和主色均缺省时，使用公开的 `var(--make-ai-default-bg)`。示例将投影合并到手机原有的表面、文字等配置。所选方案没有 hover 值时使用包自身的推导。无方案时沿用宿主原有主题。助手会话接线继续复用，SDK 和 Service 版本按助手 Skill 的制品验收要求核对。包合同和验证依据见 [接入指导](../../references/public-component-theme.md#公共包能力与后续顺序)。

如果宿主曾直接在 CSS 中设置 `--make-ai-theme-bg` 或 `--make-ai-theme-primary`，保留原值于宿主自己的 CSS 变量，再分别通过 `existingMobileTheme.background` 或 `existingMobileTheme.primary` 引用。`theme` 会在助手组件上写入这两个包变量，宿主别名应在助手实际挂载位置可用。

## 分组与批量操作

已纳入 PC／平板公共包主题的项目，核验安装的 `@qfei-design/make-app-group@0.1.2` 或 `@qfei-design/make-app-actions@0.3.1` 的公开颜色变量，保留各功能自己的包样式入口，再导入同目录 `record-tools.css`。两个适配器复用宿主按所选组件库归一的同一份 `semanticTheme`。无方案时该值为 `undefined`，已有的包和宿主主题设置继续生效。下例针对两个包均已通过公开能力核验的项目。只启用或只支持其中一个时，只接对应适配器。

```ts
import type {CSSProperties} from 'react';
import {toGroupTheme, toActionsTheme, type GroupPublicTheme, type ActionsPublicTheme} from './public-theme/index.mjs';
import './public-theme/record-tools.css';

const groupTheme = isPhone ? undefined : toGroupTheme(semanticTheme);
const actionsTheme = isPhone ? undefined : toActionsTheme(semanticTheme);
const groupStyle: (CSSProperties & GroupPublicTheme['style']) | undefined = groupTheme?.style;
const actionsStyle: (CSSProperties & ActionsPublicTheme['style']) | undefined = actionsTheme?.style;
```

- **分组**。在已有 Popover 的实际内容容器与宿主拖拽 Portal 容器上合并同一个 `groupStyle`。分组面板首次显示前挂载拖拽容器。将 `groupTheme?.className` 合并到公开的 `RecordGroupPanel.className`，同时合并到 `dragOverlayClassName`。`getDragOverlayContainer` 返回上述由宿主稳定挂载的实际 Portal 容器。通过引用更新样式，切换主题时复用原容器、分组面板和 Controller。
- **批量操作**。操作栏周围的宿主容器合并 `actionsStyle`，通过 `RecordSelectionActionBar.className` 将 `actionsTheme?.className` 合并到栏根。现有注入 Modal 通过 React context 或稳定组件读取同一投影，在实际弹窗根合并宿主样式、包传入的 `className` 和主题类名。注入的弹窗表面、字段组件及其弹层仍通过所选组件库的公开主题接线。保留原有焦点、确认和取消处理。
- **无方案及手机**。适配返回 `undefined` 时只省略本次新增的类名和样式。手机继续使用自身品牌色接线与单条操作入口。桌面分组和批量操作的 Portal 仅在其宿主使用对应功能时挂载。

两个包会在公开组件根重新声明默认 CSS 变量。随附 CSS 只在公开根和主题类同时存在时映射变量，每个宿主弹层和拖拽浮层从自己的容器继承值。只在外层页面设置包变量会被组件根的默认值覆盖。方案颜色引用宿主 CSS 变量或 `currentColor` 时，让实际弹层与独立拖拽容器都能解析所需值。已核验的公开变量覆盖配色，不包括部分拖拽或焦点细节及组件几何。参见 [公共组件验收](../../references/public-component-theme.md#交付验证)。

## 方案与能力边界

- 项目保存校验后的快照和本地插图，记录来源版本、修订摘要、组件库和适配版本。版本化链接只用于导入。用非 AntD 基座的宿主通过自身的 `resolveDesign` 消费相同快照。
- `PUBLIC_THEME_TARGETS` 列出需读取运行时能力描述的目标及差异；Canvas／审批的 `availability: 'released'` 表示本指导已核验的正式接口，实际安装包仍须通过公开能力常量门禁。Canvas 的布局 recipe、任意自定义 renderer、字距、面板阴影等不因传入 style 自动支持；宿主 renderer 读取同一当前主题，不能缓存初始颜色。空态插画仍是原资源。
- 颜色 resolver 的 owner 必须是已连接的宿主自有主题作用域。未定义 CSS 变量无回退时明确失败；有合法回退、`currentColor` 和 `color-mix()` 则在真实浏览器求值，再验证可绘制。不要用固定黑色或 mock 颜色冒充解析结果。
- 审批列表内部也使用 Canvas。PC 组合应给 `toApprovalTheme` 传同一个 `resolveColor`，统一将颜色与边框转换为可绘制值；受控 Host 已自动转发这一边界。仅 DOM 展示可不传，保留合法 CSS 值；手机不执行 Canvas 颜色解析，仍只投影品牌色。
- 映射／门禁先全部准备，再调用可视 setter。setter 的业务状态、生命周期与持久化仍由宿主负责；该例不提供跨多个 UI 库的事务回滚。

## 验证

源仓库维护者运行 `node scripts/test-makeui-public-theme.mjs`；脚本默认执行纯合同与完整复制测试，类型检查因未提供依赖而明确跳过。用 `--skill=<实际 makeui 目录>` 可完整核对安装副本，追加 `--dependencies=<node_modules>` 检查分发声明；实际包声明分别通过 `--canvas-types=<index.d.ts>` 和 `--approval-types=<index.d.ts>` 显式提供，正式接入使用上述 registry 版本的声明，不自动寻找本机兄弟仓库。

真实浏览器可由本地验收页按钮调用 `browser-check.mjs` 的 `runPublicThemeColorBrowserCheck({document})`。它只创建并清理自有测试节点，使用真实 CSSOM／Canvas；仍须验证真实公共组件、表格交互、意见草稿、Portal、手机布局及请求次数，不能把纯对象或类型检查当作视觉通过。
