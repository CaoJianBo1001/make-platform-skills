# MakeDesign 方案导入与快照

使用 MakeDesign 路线时，按 [选择流程](component-usage.md#makedesign-branch) 取得用户保存并复制的方案。用户只需回传链接。Agent 保留原来源和完整参数，直接导入当前 MakeDesign 保存的版本化链接。收到旧链接、入口链接或无法读取的方案时，请用户在当前 MakeDesign 重新保存并复制，等到有效方案后继续。

### 按通道选择入口

用户选择 MakeDesign 后，从已加载的 Skill 目录运行入口解析器。用输出的同一个 URL 打开浏览器并发给用户。

```sh
node "<已加载 makeui>/scripts/resolve-makedesign-entry.mjs"
```

此次会话已明确指定 Skill 通道时，用 `--channel beta` 或 `--channel stable` 显式传入。其余情况按当前加载的 Skill 安装来源判断。解析器从脚本的实际路径读取对应的项目级或全局安装锁，官方仓库的 `beta` 分支打开 [MakeDesign Test](https://test-make.qtech.cn/design/)，`main` 分支或未指定分支的官方默认来源打开 [MakeDesign 正式站](https://make.qfei.cn/design/)。

项目级安装会比对锁中的内容摘要，确保锁与实际加载的副本对应。安装来源无法识别时，才用只读命令 `makecli settings get channel`。配置为 `beta` 时打开 Test，配置为 `stable`、无法读取或结果未知时打开正式站。Make 后端的 `context` 和登录 profile 与此无关。

用户已提供有效方案链接时，直接按原链接导入。入口通道只用于打开选择器，两站的有效 V2 方案使用同一个导入器。

### 版本化链接

`?mdv=2#plan=<base64url>` 自带完整方案。导入器直接解码并校验 `makedesign-plan/v1`。需要在页面对照时打开原链接，读取 `#makedesign-plan`。

```sh
node "<已加载 makeui>/scripts/import-design-plan.mjs" \
  "<用户复制的方案链接>" --output "<项目内快照路径>"
```

同一版官网生成的版本化链接可以重复打开和导入。已导入的项目继续读取本地快照和资源，运行时无需访问官网。

### 核验并固定方案

导入命令可追加 `--host-capabilities "<宿主能力清单 JSON>"`。清单是 JSON 对象，可填写项目实际采用的 `navigationModes`、具备真实绑定的 `controlRoles` 和支持的 `capabilities`，各字段为合同标识的字符串数组。宿主能力清单格式错误或含未知字段时拒绝导入，并保留原快照。首次查看可以省略清单。复验按已核对的接线填写适用维度，空数组表示该维度没有可用项。完整链接只用于此次导入，不写入项目。项目快照记录方案、风格标识、可用的来源版本、修订摘要及本地资源。方案合同损坏、必需能力未知或资源校验失败时保留项目原文件。

导入器、`assets/design-plan/contract.mjs` 及其引用的 [框架布局映射](../assets/antd-foundation/framework-layouts.mjs) 随 Skill 分发。通用导入和类型消费无需 AntD 或 React。将通用导入器复制到独立工具时，保留这三个文件的相对路径。如需 TypeScript 声明，一并复制导入器和方案合同对应的 `.d.mts` 文件。

有插图时，导入器从方案指定的同部署静态地址读取资源，检查图片结构与扩展名，有发布摘要时同时核对摘要，再在快照旁的 `design-assets/` 固定图片。PNG 在固定和重用前另行校验块 CRC、主图压缩流、行长度及滤波类型，解压后的主图行数据上限为 64 MiB。HTTP 200 返回 HTML 回退页、资源读取失败、图片校验失败或摘要不匹配时均拒绝导入，并保留原有快照。

`localAssets.illustration.path` 相对快照定位文件。宿主把它接入自身静态资源机制，测试从嵌套路由刷新且官网断开时仍能显示插图。运行端从本地交付图片和方案里的调色参数取值。

PC／平板（含非 AntD 宿主）按 `designPlan.illustration.placement` 确定位置。`page-header` 表示应用导航之后、筛选和业务分区之前的页面标题区，左侧业务标题只展示一次，右侧装饰图限制在页头内。`variant` 只决定适配方式，`banner` 铺满裁切（cover），`illustration` 完整展示（contain）。禁止按图片 ID、文件名、尺寸或主题猜位置。未声明位置时沿用宿主已有装饰位，无图不预留横幅。手机只同步品牌色。

PC／平板实现读取 `snapshot.designPlan` 的 `appearance`、`layout`、`illustration`。同一方案下，显式选项优先于视觉默认，具体区域距离和圆角依区域配置落地。区域项按 `layout.framework.regions[].items` 的顺序绑定，`view` 使用项目已有的摘要、记录列表和详情，`control` 由所选库和现有业务赋予实际用途。项目缺少某个选定项目的能力时报告区域和具体角色，等待解决。表格优先复用对应业务列表和 Canvas 规则。预览示例不新增真实字段、统计、授权或动作。

对已选基座使用其公开 API。AntD 将完整 `snapshot` 传给 [基座参考](antd-foundation.md) 的 `toFoundationDesign`，有插图的 Vite 客户端按 [Vite 插图接线](antd-foundation.md#vite-插图接线)选择适用版本的接法并传入项目静态资源路径。其他宿主按自身静态资源机制传项目内路径。其他库直接消费同一份视觉、区域和容器语义。公共包按已启用的 [公开主题接口](public-component-theme.md) 适配。手机仅投影品牌色，继续使用 [移动专用控件和平台规范](mobile-theme.md)。

项目主动更新时，先在现用快照同目录写入候选 JSON，比较版本、区域、布局与视觉差异后再替换正式快照。如果使用独立临时目录，先将候选引用的 `design-assets/` 校验并复制到目标目录，再替换 JSON。保留旧快照及其插图供回退。业务 Controller、路由和草稿留在布局之外。要求在线跨无框架／有框架保留同一业务视图时，按基座参考用 `unframedViews` 和有框架时相同的 `renderItem` 接线。独立的旧 `children` 页面需要先迁入共享视图接线，或在无未保存操作时切换。能力和绑定验证通过后，用原始快照运行 [普通详情实际浏览器验收](record-detail-acceptance.md)，再运行 [编辑与跨端回归](record-page-patterns.md#编辑与跨端组合回归) 和手机品牌回归。
