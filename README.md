# make-platform-skills
Make 平台的 Skill 安装与使用指南。历史变更见 [CHANGELOG.md](CHANGELOG.md)。

## 安装、更新与发布通道

| 通道 | 分支 | 用途 |
| --- | --- | --- |
| stable（默认） | `main` | 已验证的正式 Skill |
| beta | `beta` | 候选 Skill，先试用验证，再合入 main |

### 通过 makecli 切换

支持 Skill 通道的 makecli 与 CLI 二进制共用 `[settings] channel`，无需额外的 Skill 通道配置：

```bash
# 切到 beta，安装缺少的 Skill，并覆盖已有同名 Skill
makecli settings set channel beta
makecli skills update

# 切回 stable，用 main 内容覆盖已有同名 Skill
makecli settings set channel stable
makecli skills update
```

`settings set` 只保存选择，运行安装或更新后才替换本地内容。`skills install`、`skills update`、`makecli update` 后的自动同步以及 `skills list` 的远端检查都沿用所选通道；已有的角色选择继续决定安装范围。`skills list` 展示的是目标通道与分支。

`makecli skills read` 读取二进制构建时内嵌的快照；Agent 交付 Make App 时应打开当前安装目录中的 makecli Skill 及其相对引用。若与旧内嵌示例混装，沿用安装版交付指南；Schema 预览所需脚本随完整 Skill 安装。

查询应用等操作返回 `_notice.update` 时，makecli Skill 要求 Agent 在完成任务后简短提示当前版本、可用版本和 `makecli update`。同一对话中，每个目标版本提醒一次。提示本身不会触发安装。

### 安装和更新评审 Skill

目标通道发布后，运行 `makecli skills install qfei-review-skills` 可按名安装或更新，并保留已有角色。全量用户也可以执行 `makecli skills update`。`role=user` 默认只同步 `makecli`，更新评审工具仍需按名安装。已有手工安装或同名软链时，先核对实际加载目录，避免旧版遮蔽新安装。

在 Codex 输入 `$qfei-review-skills 评审 PR #180`，也可以直接提供 PR 链接。安装版用于个人自评。[组织 AI Review](ci/ai-review.md) 由组织服务加载批准版本，作者无需安装。

### 直接使用 npx

下面将全部 Skill 全局安装到 Codex 和 Claude Code；其他工具可替换 `--agent` 后的标识：

```bash
# stable / main
npx -y skills add https://github.com/qfeius/make-platform-skills/tree/main \
  --skill '*' --agent codex claude-code -y --global

# beta
npx -y skills add https://github.com/qfeius/make-platform-skills/tree/beta \
  --skill '*' --agent codex claude-code -y --global
```

分支写在 `/tree/<分支>` 中；`owner/repo@名称` 的 `@名称` 是 Skill 筛选，不是分支。直接运行 npx 不修改 makecli 的通道配置，之后使用 makecli 更新时仍按 `[settings] channel` 选择分支。

`--all` 表示全部 Skill、全部 Agent 并跳过确认。与 `--global` 共用时，Eve 和 PromptScript 因只支持项目级安装而单独报错；其他目标继续安装，以各自的成功回执为准。限定 Agent 时使用上面的 `--skill '*' --agent ...`，不要再加 `--all`。

### 覆盖与清理

同名 Skill 会在原安装位置被目标分支内容覆盖，不保留两份通道副本，也不按 `metadata.version` 的大小阻止切换。目标分支没有的已安装 Skill 会保留，可用 `makecli skills uninstall <name> --yes` 显式清理；其他仓库的 Skill 不受影响。

不切换来源、只升级已安装的 Skill，也可执行：

```bash
npx skills update -g
```

`npx skills update` 只更新已安装的 Skill；安装仓库新增的 Skill 或切换分支时，使用 `makecli skills update` 或上述 `npx skills add`。

### 字段展示合同的配套升级

Date／DateTime 的 format 和 Number／Currency／Percent 的展示交接使用以下配套基线（以目标通道实际发布为准）：

| Skill | 当前源码版本 |
| --- | --- |
| makeui | `0.4.135` |
| makedsl | `0.2.18` |
| canvas-table-integration | `0.1.35` |

先核对当前通道、角色及安装范围。配套三份应来自同一仓库和通道。修复尚未发布到目标通道时，升级命令不能获取该版本。

原先通过 makecli 在默认 Agent 范围全局安装时，按名安装三份，沿用当前通道且不修改角色。

```bash
makecli skills install makeui makedsl canvas-table-integration
```

`makecli skills update` 按角色同步，未设角色时全量同步平台 Skill，`role=user` 时只同步 `makecli`。使用 `role=user` 的用户确实需要前端展示交接时，按实际范围显式安装这三份，保留现有角色。

特定 Agent 或项目级安装时，沿用原 `npx skills add` 命令的仓库／分支和 `--agent` 列表，将筛选设为 `--skill makeui makedsl canvas-table-integration`。全局安装沿用 `--global`，项目级安装省略 `--global`。

安装后核对三份 Skill 的版本及来源，检查 makeui 的 `references/date-format-contract.md`、`references/numeric-display-contract.md` 及两套对应的 `scripts/*-field-acceptance.mjs` 和同名 `.d.mts` 均可读。资源缺失时仅暂停依赖它的前端展示交接，纯 DSL 建模和非 Make 表格工作可以继续。源仓库运行 `node --test scripts/test-field-contract-upgrade-installation.mjs` 验证隔离混装、完整配套及验收工具缺失。

### 维护流程

候选修改进入 `beta`，通过仓库的 metadata lint、契约测试及实际 Agent 任务验证后，再将已验证内容合入 `main`。两个分支遵循相同的 Skill 命名与目录约定，beta 可先加入候选 Skill。

## Skill 路由总览

用户问题先按下面的关键词选择 skill。一个任务可以组合多个 skill，但每个 skill 只负责自己的边界。

Codex 判断优先级：

1. 用户明确点名某个 skill 时，优先使用该 skill。
2. 用户没有点名时，按问题关键词从下表选择最匹配的 skill。
3. 一个需求跨多个领域时，可以组合多个 skill，但只在主责 skill 中写具体规则，其他 skill 只写“转交/配合”提示。
4. 不要把登录、打包发布、DSL 建模、Make CLI 操作、CanvasTable 内部规则或高级筛选包内部规则写进 `makeui`；`makeui` 只负责页面布局、样式和 UI 组件组织。

| 用户问题 / 关键词 | 使用 skill | 边界 |
| --- | --- | --- |
| Skill 体检、平台 Skill PR 评审、版本与安装兼容性 | [qfei-review-skills](skills/qfei-review-skills/SKILL.md) | 检查改动、调用方和验证证据，评审器变更使用已批准版本复核 |
| 方案确认后新建/迭代项目、BPM、保存并提交、发起/撤回、继续提交、我的审批 npm 包、节点办理、历史与流程状态 | [make-app-approval](skills/make-app-approval/SKILL.md) | 按实际业务能力生成入口，完整接入审批表单、记录生命周期、任务中心与历史；不负责 Console、流程设计器、引擎或未确认的终态重新发起 |
| Make 环境安装、更新 Make 环境、makecli 登录校验、Node/pnpm/git/makecli 版本检查 | `make-env-setup` | 只负责本地开发环境准备、工具链更新、Make skills 更新、环境选择和登录校验；不负责 PRD、DSL、Service、UI、apply、deploy 或 git 提交 |
| 页面、布局、App Shell、侧边栏、顶部栏、列表页、新建/编辑/详情、Drawer、字段类型图标、移动端卡片列表、工作台、底部导航、人员/部门选择抽屉、响应式、UI 状态、`@qfei-design/make-app-mobile` | `makeui` | 新 App 图标默认用 Lucide，用户明确指定其他图标库时遵从其要求；新项目先确认视觉来源与唯一组件基座。桌面／平板字段类型图标默认覆盖表头、字段标签及字段选择列表；手机使用独立卡片 View 和纯文本字段名；不负责认证、打包、Service、业务 API 设计和发布 |
| CanvasTable、表格渲染、字段类型展示、表格编辑、序号列、行头详情图标、`showSN`、`bodyRowHeadSuffixOptions`、`GroupTableComponent` 底层接入 | `canvas-table-integration` | 只负责 `@qfei-design/canvas-table` 消费侧接入，不负责页面 Shell 和业务 API；Make 记录分组完整能力交给 `make-app-group` |
| 操作按钮、行操作、手机卡片单条编辑/删除、复选框选择、批量编辑、暂无可用操作、行级写权限预检、`selectAllMode`、`@qfei-design/make-app-actions` | `make-app-actions` | 手机卡片复用 headless 单条操作；desktop/tablet CanvasTable 使用选择操作栏和批量能力。负责独立操作权限、预检、选择意图和批量写入编排，不负责 CanvasTable 内部、IAM 权限策略或 Service 分层实现 |
| 筛选、高级筛选、表格筛选、表头筛选、筛选条件组、AND/OR、字段类型操作符、CEL/DNF、系统变量、DateRange/File/Lookup 筛选、filter expression、筛选值归一化、表头按字段筛选联动、`@qfei-design/make-app-filter` | `make-app-filter` | `search-only` 仅用包 core 编译关键词为 `filter.expression`，不读写筛选 Preset、不挂载 Controller／面板；`advanced-filter` 才共用 Controller、Preset 与表达式，desktop/tablet 配套 CanvasTable 表头联动，手机使用顶部筛选入口和移动安全面板、不挂载 CanvasTable；不负责页面 Shell、Service 实现、认证或发布 |
| 排序、高级排序、多字段排序、排序优先级、升序/降序、拖拽排序条件、表头排序、`openWithField`、`capabilities.sortable`、Entity Preset sort、records sort、dnd-kit | `make-app-sort` | 负责排序模型、Preset 与 records sort；desktop/tablet 提供工具栏和 CanvasTable 表头联动，手机默认隐藏排序入口并保留已应用的排序结果；不负责页面 Shell、CanvasTable API 细节、Service 实现或分组 |
| 分组、高级分组、多级分组、分组条件、拖拽分组、表头分组、`capabilities.groupable`、Entity Preset group、record-groups、groupFilter、分组叶子明细分页、`@qfei-design/make-app-group` | `make-app-group` | 负责分组模型、Preset、Service group 合同和 CanvasTable 分组渲染；desktop/tablet 显示分组能力，手机使用普通卡片记录查询、不挂载分组表格且不清除已保存的分组 Preset；不负责页面 Shell、CanvasTable 内部或筛选/排序模型 |
| 助手、AI助手、MakeAI AI 助手、Make AI 助手、AI 对话框、SSE、Agent Gateway、`@qfei-design/make-ai-assistant`、make-ai-assistant 包 | `make-ai-assistant` | 负责 Make App AI 助手接入：新项目锁定已发布的正式 SDK（当前公开基线 0.4.10，含 `/server` 的 0.4.11+ 发布后升级），覆盖受限 webchat 发现、官方 `/server` 代理挂载、多会话/队列/停止/问题/流式响应/文件图片与包内 UI；不复制协议清单，也不负责普通 Dialog、业务 Agent 提示词、权限算法、认证实现、发布或 DSL |
| Service 接口、`apps/service` API、UI-Service 合同、`apps/docs/api.md`、schema `fields/createFields`、records/users/departments/lookup/file 代理接口、Make Data API adapter、Service 网关 origin 与服务 scope 配置语义 | `make-app-service` | 只负责 Service API、薄编排、Schema 集合无损传输和按主体隔离缓存，不负责 UI、认证、权限算法、打包发布、端口/构建产物、DSL 建模、Make CLI、CanvasTable |
| Make App 业务报表、分析指标卡、图表、趋势、构成、排名、数据分析 | [make-app-analytics](skills/make-app-analytics/SKILL.md) + `make-app-service` + `makeui` | 仅在 PRD 或迭代已提出分析需求时进入；按业务问题、口径和实际数据选择最小展示，实际制品按接入合同核验 |
| 临时查数、现有列表总数、记录列表折叠分组、打印／导出明细 | 查询用 `makecli`；列表及导出用现有链路，折叠分组用 `make-app-group` | 不因“统计／报表”词语默认接入分析模块；统计实现仍优先复用 Data API 聚合能力 |
| 权限、单应用权限、App 权限、`/principal/permission`、`/api/make/app/principal/permission`、菜单权限、对象导航、路由权限、按钮权限、字段可新建、可见、可编辑、`creatable`、`createFields`、read/create/update/delete、URL 防绕过、刷新权限 | `make-app-permission` | Make 项目默认必须接入；负责单个 App 权限链路、Service 调 Make IAM、App scope、`meta.entity.read` 对象导航、`meta.field.read` 表头和 `data.record.read` 数据行的独立权限，以及 `createFields` 与字段 `creatable/readable/editable` 独立权限、创建提交白名单、路由和按钮权限、刷新重取和测试；不负责平台管理权限、认证机制、通用 Service API、UI 布局、CanvasTable 内部、DSL 或部署 |
| 登录、认证、Token、统一登录、OAuth、Cookie、Session、logout、401/403、current-context 身份、`tenantName`、飞书容器退出可见性、`/api/make/**` 鉴权请求 | `make-app-auth` | 负责认证、身份上下文与宿主环境信号，不负责账户抽屉布局和打包发布 |
| Trace ID、`traceparent`、`X-Log-Id`、请求关联日志、网络/HTTP/业务错误卡片、`@qfei-design/make-app-observability` | `make-app-observability` | 所有新建 Make App 默认接入；负责 UI 到 Gateway 的 Trace ID 链路和公共错误展示，不负责认证、Service 路由、AI 协议或 Trace 后端部署 |
| 打包、发布、镜像入口、K8s、Service 启动失败、`apps/ui/dist`、`apps/service/dist/server.js`、Service 端口 `3000`、workspace/package.json、`X-Forwarded-Host` | `make-app-runtime` | 只负责运行态和打包发布契约，不负责 Service API、认证实现或 Make adapter 配置语义 |
| App/Entity/Relation/Field 建模、DSL YAML、对象、字段、关系、选项 | `makedsl` | 只负责 DSL 设计和生成，不负责远端 apply |
| `makecli` 命令、diff、apply、同步或部署 Make App、查看应用/实体/关系/记录、配置 token/server-url | `makecli` | 只负责 Make CLI 操作，不负责 UI/认证实现 |
| 发票、票据、OCR、验真、识别金额/税号/票据内容 | `make-integration` | 只负责 Make 集成服务能力 |

常见组合：

- 排查重复调用先看[请求复用与验收](skills/make-app-service/references/request-reuse.md)。分开统计浏览器与下游，业务读取先合并同轮请求，跨次复用须验证授权、时效和写后失效。精简权限点须证明[决策等价](skills/make-app-permission/references/service-principal-permission.md#权限点精简)。
- 优化分析页先按[聚合查询规划](skills/make-app-service/references/aggregate-query-planning.md)验证统计口径和独立基准值，再合并兼容指标。按[大数据验收](skills/make-app-analytics/references/query-performance.md)核对下游次数、并发、分页和首屏表现。

- Make App 已提出分析需求：`make-app-analytics` 指导业务口径、选图和范围，`make-app-service` 实现数据链路，`makeui` 组合宿主界面，权限沿用 `make-app-permission`。单图／单卡不默认生成分析中心，普通项目初始化不触发分析探查；PRD 明确要求分析时纳入初始范围。页面级需求先形成宿主分析方案，多来源对照和逐月比例使用包的分组序列，业务目标、分母与群体仍归宿主。列表联动配合 `make-app-filter`，完整条件无法映射时停止对应统计，不扩大范围或改变原列表筛选。

- 方案确认后新建或迭代 Make App：先用 `make-app-approval` 判定是否生成一个“我的审批”入口；业务新增/录入/编辑保存或明确审批处理触发，纯查询/看板/登录/搜索/筛选不触发，不要求预先绑定流程。审批新建和状态展示组合 `makeui` + `make-app-permission` + `make-app-service`；审批新建使用启动字段授权，任务办理使用当前节点权限；普通 IAM 规则保持不变。完整任务中心按审批 skill 接入包、provider、Service 与历史，不能停在导航占位。

- 做一个对象列表页：`makeui` + `canvas-table-integration` + `make-app-actions`。desktop/tablet 使用 CanvasTable，手机使用独立卡片 View；手机只提供点击记录的单条编辑/删除，不提供记录多选或批量操作
- 做记录编辑、删除、批量编辑或行级写权限预检：`make-app-actions` + `make-app-permission` + `make-app-service` + `makeui`；desktop/tablet 表格选择和批量能力再加 `canvas-table-integration`，手机只接单条操作
- 做字段可新建、`createFields` 或新建页字段权限：`make-app-permission` + `make-app-service` + `makeui`；Permission 消费已配置的权限结果并形成应用提交白名单，Service 独立传输/缓存 Schema 集合，MakeUI 只渲染授权字段和空状态
- 仅关键词搜索且通过 `filter.expression` 查询：`make-app-filter` + `make-app-permission` + `makeui`；只用包编译器，不读取／写入筛选 Preset 或挂载高级筛选面板，手机只显示搜索入口
- 做高级筛选、表格筛选或表头按字段筛选：`make-app-filter` + `make-app-permission` + `makeui`；desktop/tablet 再配合 `canvas-table-integration` 完成表头筛选联动，手机显示顶部搜索／筛选入口与移动面板，不挂载隐藏 CanvasTable
- 做筛选 Service 合同或 filter.expression 透传：`make-app-filter` + `make-app-service`
- 做多字段排序、拖拽排序或表头升降序：`make-app-sort` + `make-app-permission` + `makeui` + `canvas-table-integration` + `make-app-service`，必须同时完成权限感知的 Preset 保存/回显和 records sort
- 同时做高级筛选和排序：`make-app-filter` + `make-app-sort` + `make-app-permission` + `makeui` + `canvas-table-integration` + `make-app-service`，共享一次权限感知的 Entity Preset 加载与并发请求协调器，但按维度独立保存；仅关键词搜索不读取或应用 Preset 的筛选维度
- 做多级分组、拖拽分组或分组表格：`make-app-group` + `make-app-permission` + `makeui` + `canvas-table-integration` + `make-app-service`，必须同时完成权限感知的 Preset 保存/回显、record-groups、groupFilter、CanvasTable 分组和叶子明细分页
- 同时做高级筛选、分组和排序：`make-app-filter` + `make-app-group` + `make-app-sort` + `make-app-permission` + `makeui` + `canvas-table-integration` + `make-app-service`，共享一次权限感知的 Entity Preset 加载与并发请求协调器，但按维度独立保存；仅关键词搜索不读取或应用 Preset 的筛选维度
- 做 Make App AI 助手或 AI 对话框：`make-ai-assistant` + `makeui` + `make-app-service` + `make-app-auth` + `make-app-permission` + `make-app-observability`，需要发布或接口域名注入时加 `make-app-runtime`；`make-ai-assistant` 主责公开包接入、Agent Public API v1 契约、多会话、SSE、文件图片上传与包内 UI，JSON/SSE/二进制请求沿用默认 Trace 链路
- 做 UI 需要的 Service 接口：`make-app-service` + `makeui`
- 做 Make 项目默认权限体系：`make-app-permission` + `make-app-service` + `make-app-auth` + `makeui`，涉及表格编辑时加 `canvas-table-integration`
- 做一个登录后的页面：`makeui` + `make-app-auth`
- 做新 Make App 的桌面/移动双端 UI：`makeui` + `make-app-permission` + `make-app-auth` + `make-app-observability`；移动端不是可选项，除非用户明确退出或指定特殊定制，否则默认接入 `@qfei-design/make-app-mobile@0.1.16` 并遵循冻结的 Make App 手机视觉与交互基线。`0.1.7` 只是最低 API 版本，通用视觉交付至少需要 `0.1.9`，手机高级筛选另需移动包 `0.1.11+` 和筛选包 `1.1.0+`；已安装移动包还必须通过 `skills/makeui/scripts/verify-mobile-package-surface.mjs` 的 iOS 输入与附件视觉校验，失败时报告包依赖阻断。手机对象列表默认卡片化，不显示 CanvasTable、分组、排序、记录多选或批量操作；表格、操作、筛选、AI 助手再按对应 Skill 组合
- 做 Service-fronted 登录后接口：`make-app-service` + `make-app-auth`
- 打包发布失败或 Service 启动失败：`make-app-runtime`
- 新增对象字段并部署：`makedsl` + `makecli`
- 新建完整 Make App：默认包含 `make-app-observability`、`make-app-permission` 和 `make-app-actions`，通常组合 `makedsl` + `makecli` + `make-app-auth` + `make-app-service` + `make-app-permission` + `make-app-observability` + `makeui` + `canvas-table-integration` + `make-app-actions`
- 每个新项目在 PRD／DSL 确认后、搭建 UI 前，都必须询问用户是否使用 MakeDesign 并等待答复。只有 PRD 或用户描述已明确指定 UI 组件库，或已提供有效的 MakeDesign 方案链接时，才直接采用该选择。选择 MakeDesign 后，主动打开选择页面，同时在会话中提供可点击链接及复制回传步骤。视觉来源与唯一组件基座分开，MakeDesign 默认使用 Ant Design 并告知用户；已指定其他库则保留，不增加必答问题或混入另一套库。完整方案驱动 PC／平板所有页面的布局、导航、颜色、字体、间距、控件及细节；手机只跟主题主色／选中强调色，保留原移动专用控件、布局、字号及交互，验收样例不是新项目默认；不能只应用主色或静默忽略未支持的选择。两条视觉路线都遵守统一 Form／Detail、字段图标及 Make 平台合同，默认不复制原型控件。交互细节见 [视觉来源与组件基座](skills/makeui/references/component-usage.md#selection-strategy)、[完整方案应用](skills/makeui/references/component-usage.md#完整方案应用与差异记录) 和 [AntD 基座接入](skills/makeui/references/antd-foundation.md)。已有项目沿用现有组件库。用户只需回传复制的方案链接，Agent 按 [方案导入流程](skills/makeui/references/design-plan.md) 直接导入版本化链接。旧链接请用户在当前 MakeDesign 重新保存并复制。项目使用固定快照，分享链接仅在导入时使用。
- MakeDesign 负责风格、布局选择、预览和方案交接。makeui 统一维护组件行为及 Make 表单／详情标准。见 [维护边界](skills/makeui/references/component-usage.md#设计方案与组件实现的维护边界)。
- 明确纳入公共组件主题同步时，按 [公共组件语义主题](skills/makeui/references/public-component-theme.md) 固定项目方案并主动更新。makeui 按 [正式包能力表](skills/makeui/references/public-component-theme.md#公共包能力与后续顺序) 将同一份语义主题投影到各包已核验的公开 API。更换已有颜色、字号或间距只更新方案数据。存量项目保留锁版与兼容路径，手机仅同步品牌色。交付前核对目标 App 实际安装的制品和真实宿主渲染结果。
- 新项目（含 POC／模板）在确定组件库与视觉来源后，先按 [页面设计基线与视觉验收](skills/makeui/references/page-design-quality.md) 记录区域、视觉尺度、移动适配及差异，再生成代表页面并验证后复用。桌面默认按实际容器适配，所选风格与 Make 稳定合同分别保留；手机继续遵守冻结规范和相关 Skill，不从桌面网格推导。源指导、定向安装及真实项目验收分别记录，本项不要求更新 MakeDesign 或其他 npm 包。
- 列表、手机新建入口与 Lookup 组合使用 [随包宿主示例和验收门禁](skills/makeui/references/record-page-patterns.md)：搜索不遗漏，悬浮按钮实际避让底部导航，Lookup 保留显式确定，手机自绘元素使用正式公开颜色变量，卡片视觉／触控沿冻结标准。宿主原生输入／触发器还须完成自身无框、44px、16px输入及焦点适配，不能只加包的对齐类。示例保持受控，不包含业务授权或请求；门禁进入宿主默认测试并单独做浏览器命中与交互检查。
- 用户明确指定其他图标库时遵从其要求；否则新建 Make App 的图标默认统一使用 [Lucide](https://lucide.dev/icons/)。桌面／平板字段类型图标按 [`makeui` 默认映射](skills/makeui/references/field-type-icons.md) 覆盖 CanvasTable 表头、新建／编辑／详情字段标签及已有字段选择列表，手机字段名保持纯文本，不需用户再次提示。

## 按需业务草稿与字段默认值

仅在用户需要持久化业务草稿时组合 `makedsl` + `make-app-service` + `makeui`，审批、批量和分析入口再读对应 Skill。没有此需求时不要求选择、不添加按钮或字段。核心规则见 [业务草稿合同](skills/make-app-service/references/business-record-drafts.md)：项目保存状态默认正常保存，草稿从正式业务分析和消费者中排除，但授权管理列表/详情仍可展示和修改；不是平台全局自动隔离。

固定默认值独立支持，见 [字段 defaultValue 合同](skills/makedsl/references/FieldDesign.md#字段默认值--default-value) 与 [UI 初始化](skills/makeui/references/record-drafts-and-defaults.md)。它只补创建时缺 key 的值，不回填历史、不覆盖显式空值、不在编辑/统计时补齐；模型和环境需实际读回验证。

## 可用 Skill 列表

### make-app-analytics

在 PRD 或迭代明确提出分析需求后，指导 Agent 选择业务指标、可信统计来源及固定展示，再由宿主接入 `@qfei-design/make-app-analytics`。普通项目初始化不启用分析；npm 包安装与 Skill 安装是两件事。

当前已验证制品与升级规则统一维护在[接入合同](skills/make-app-analytics/references/integration-contract.md#先核对可用制品)，扩展模板按[可执行示例](skills/make-app-analytics/references/release-017.md)接入；DateTime五粒度与自然日范围见[配套合同](skills/make-app-analytics/references/datetime.md)。旧宿主需要同步依赖、注册与页面，更新Skill不自动迁移App。

安装或验证时确认 [SKILL.md](skills/make-app-analytics/SKILL.md)、全部 references 及需要的 Service、UI、筛选、权限 Skill 实际可读。安装后只依赖各 Skill 的分发目录，不要求存在仓库根 README 或仓库维护脚本。

首次添加新增的 `make-app-analytics` 并更新关联 Skill，来源沿用所选 stable／beta 通道。`npx skills update` 只更新已安装技能，新增入口使用 `makecli skills update` 或前述 `npx skills add`；makecli 内嵌快照不等于已安装文件。可发现 Skill 只代表开发引导就绪，是否安装 npm 包及生成分析区域仍按需求触发。

维护者在本仓库执行 `node scripts/check-installed-make-platform-skills-sync.mjs <source-skills-dir> <installed-skills-dir>`，检查完整文件一致和安装布局中本地链接／锚点可达。检查涵盖内联与引用式链接，拒绝不可移植的 file URL、越出技能根目录、缺失目标和错误章节；代码围栏中的示例不参与检查，合法关联 Skill 必须同样存在。此命令属于仓库维护工具，不是安装后 Agent 的接入依赖。

#### 分析 Skill 维护验收（仅仓库内）

维护者按接入合同准备正式npm制品，实际安装须有React及ReactDOM依赖。在本仓库根目录执行：

```bash
MAKE_ANALYTICS_PACKAGE_ROOT="<正式npm包安装目录>" \
  node scripts/test-analytics-release-examples.mjs
```

脚本直接执行Skill中的配置并核对独立答案；它检查实际安装版本，未提供制品时明确跳过运行时验证。CI的隔离安装命令见[工作流](.github/workflows/skill-metadata-lint.yml)，仓库回归同时检查CI制品与接入基线一致。

需要额外验证DateTime候选时，可在同一命令中另设`MAKE_ANALYTICS_DATETIME_PACKAGE_ROOT`为候选目录；该检查不替代正式制品验收。以上脚本及环境变量仅用于仓库维护，不属于分发Skill或其他App的接入依赖，不复制到宿主。

CI 分别运行正式基线 `0.1.10` 和旧版 `0.1.9`（以上命令追加 `--legacy-019` 并指定对应包目录）。两版均核对聚合结果、请求次序、撤权和 DateTime 分桶。新版额外验证最终复核拒绝非布尔值、计数分布、轴标签及周区间提示与明细，旧版验证新接口不可用。CI 的 `--installed` 模式使用同次安装的 TypeScript 5.9.3 与 0.1.10 公开类型，按严格 Bundler 模式编译文档中的展示配置。指定包目录只验证运行时，不能替代类型检查。

独立周展示验收使用 `MAKE_ANALYTICS_WEEK_PACKAGE_ROOT="<包目录>" node scripts/test-analytics-week-example.mjs`，检查 0.1.9 时追加 `--expect-unsupported`。给错版本预期或无效路径必须非零退出，未指定目录时须明确提示跳过。Node 22.13.0 用于复现独立入口兼容问题，正式包仍遵循其 Node 版本要求。合成数据不替代宿主或浏览器验收。

Skill源规范、通道分发、安装文件和宿主验收分别记录；维护验证通过不代表已发布、已覆盖全局安装或已完成浏览器验收。

### make-app-approval

根据已确认需求中的实际写入或审批处理能力生成/复用“我的审批”入口，完整接入审批新建与保存并提交、未提交记录发起/恢复、发起人撤回、我的审批 npm 包列表/节点办理、退回后的继续提交、历史和业务状态/标题 Tag。审批包与 CanvasTable 的接入基线以[包与列表合同](skills/make-app-approval/references/package-and-list.md)为准；无当前流程或任务不删除入口。已撤回、已拒绝、已通过的记录不增加终态重新发起。

新 skill 首次安装：

```bash
npx skills add qfeius/make-platform-skills --skill make-app-approval -g
```

已安装后升级：

```bash
npx skills update make-app-approval
```

生成规则和验证场景见 [make-app-approval](skills/make-app-approval/SKILL.md)。审批新建消费 `bpm-start-config.fields` 的 `readable/editable`，不再与普通 `createFields`/IAM 字段集合求交；UI 与 Service 同步切换，保留应用、对象和新建操作资格。普通已有记录编辑仍沿用原 IAM/更新链路；任务办理从 fieldPermission/actions 取得授权，经 form 聚合任务与节点元数据，Lookup 使用当前任务候选接口。

BPM 字段定义及 Lookup 依赖直接使用 bpm-start-config、bpm-task、bpm-process 对应读取响应的 `data.formMetadata`，不另发元数据请求，请求与定位校验见 [节点元数据合同](skills/make-app-approval/references/workflow-api.md#审批节点字段元数据)。关系及目标 key/type 来自节点响应，依赖校验与权限边界见 [Lookup 依赖合同](skills/make-app-approval/references/lookup-metadata.md)。不回退普通 Entity/Relation 或 Schema 补齐，也不把节点定义并入普通权限缓存。

任务中的 Lookup/File 随 Workflow recordPatch 保存，不能普通 PATCH 补写。历史一次读取完整列表（含实际待办），逐行直接展示 actionResult（如“已退回”），业务当前状态独立；列表图标、列宽及滚动复用包能力。包、列表、任务详情、接口、记录生命周期及历史均有独立参考文件，全部从主入口可达。

自动发现需要当前 Agent 能看到已安装的 `make-app-approval`，并同步本次更新的 `makeui`、权限、Service、actions 和 DSL skill。仅把源码放在此仓库、或只升级已安装的旧技能，不代表新增技能已经进入新项目的可用技能目录。发布后按上方命令首次添加新技能并更新关联技能，使用仓库安装同步检查验证完整文件一致；未安装时也可在任务中明确提供本地 `SKILL.md` 路径要求读取。README 路由表是说明，实际生成入口还通过 `makeui`、`makedsl` 的正文路由到默认生成规则。

#### 审批 Skill 维护验证（仅源仓库）

实体绑定和操作授权边界使用以下检查；第二项在含空格的临时安装副本中实际注入旧指导，确认检查会失败，同时覆盖合法新接口取值和明确禁止说明。检查只覆盖已登记的静态合同，不替代语义复核或宿主行为测试。

```bash
node scripts/test-bpm-entity-bindings-contract.mjs
node scripts/test-bpm-entity-bindings-regressions.mjs
node scripts/test-bpm-binding-session-behavior.mjs
```

绑定时序工具的仓库回归使用合成控制器和 14 种故障注入，另外验证新会话合法更新、初始化迟到清理、超时关闭 I/O、含空格安装及实际文档命令；它证明验证器能检出指定错误，不代表任何真实 App 已通过。宿主按 [薄桥接合同](skills/make-app-approval/references/binding-session-verification.md) 导出真实控制器适配器，保留原请求／状态来源并单独记录 6 项场景的结果；升级工具后重跑，不沿用旧版通过结论覆盖新增检查。

维护者在本仓库根目录执行字段转换及接入指引回归：

```bash
node skills/make-app-approval/scripts/verify-form-metadata.mjs
node scripts/test-bpm-form-metadata-behavior.mjs
node scripts/test-bpm-form-metadata-contract.mjs
node scripts/test-bpm-skill-review-regressions.mjs
node scripts/test-bpm-history-guidance-contract.mjs
node scripts/test-bpm-standalone-pages-contract.mjs
node scripts/test-approval-host-adapters.mjs
```

这些仓库测试覆盖真实转换器、文档样例、故障注入及隔离安装。CI 的 `scripts/test-*.mjs` 循环自动执行上述仓库级脚本；故障注入验证错误类型、配置丢失和定位跳过等退化能够检出。安装回归读取字段转换指南与主验收文档中的代码块、行内命令，在含空格的独立目录执行随包转换器；恢复源仓库相对路径时必须失败，不自动修正命令。需要宿主 SDK 的任务验证器只检查入口及随包依赖可加载，实际 SDK 能力由宿主另验。历史指导回归另外检查真实章节锚点、完整快照说明和无需 taskId 的实例历史请求示例。

仓库级测试不随 Skill 分发。安装后及宿主适配按[字段转换指南](skills/make-app-approval/references/form-metadata.md#行为验证与宿主适配)使用随包验证器和实际安装路径；宿主真实请求、授权、审批写入和浏览器验收分别执行。

### make-env-setup
准备或更新本地 Make 开发环境，覆盖 Node、包管理器、git、makecli、Make platform skills、Make 环境选择和登录校验；新 App 使用固定 Node/Corepack/pnpm 基线，存量 App 保留兼容的既有运行时与锁文件。

#### 升级 skill
```bash
npx skills update make-env-setup
```

**使用场景**
- 配置 Make 开发环境
- 开始 Make 开发前检查和更新本地工具链
- 校验 makecli 版本和登录状态
- 处理前置环境、makecli 登录校验或 Make skills 更新

### makecli
指导如何使用 `makecli` 命令行。取得已有应用、同步队友代码和发布时，使用 [Make App 代码同步与部署指南](skills/makecli/references/app-code-delivery.md)。

#### 升级 skill
```bash
npx skills update makecli
```

**使用场景**
- 你需要指导使用 `makecli` 命令

### makedsl
指导如何生成 dsl 文件

#### 升级 skill
涉及日期或数值的前端展示交接时，按 [配套升级](#字段展示合同的配套升级) 更新并核验资源；纯建模沿用原安装范围。

**使用场景**
- 根据业务的需求生成服务要求的 dsl 文件

### canvas-table-integration
指导如何在消费侧项目中接入 `@qfei-design/canvas-table`

#### 升级 skill
Make 字段展示或编辑按 [配套升级](#字段展示合同的配套升级) 更新并核验资源；非 Make 表格沿用原安装范围。

**使用场景**
- 新接入或明确升级时使用已核验的 `@qfei-design/canvas-table@1.3.8`，按 [安装基线](skills/canvas-table-integration/SKILL.md#pre-flight-check) 核对实际锁版
- 接普通表格；分页表格、虚拟加载、分组表格仅在用户明确要求时添加
- Make 记录列表分组的完整行为、Preset、Service、groupFilter 和叶子分页由 `make-app-group` 主责；此 skill 只提供 `GroupTableComponent` 底层公开 API 接入
- 从 `package.ai.json.readOrder` 动态读取当前 CanvasTable 包文档，不硬编码包内 `docs/`、`examples/` 或 monorepo 路径
- 非 Make 表格使用 Track A 基础；Make schema 表格使用 Track C 展示基础；需要单元格编辑时在对应基础上叠加 Track B
- 把 JSON meta 转成 `IColumn[]`
- Make schema 表格默认按平台字段展示规范渲染附件、lookup、下拉标签、人员和部门，并仅在内容溢出时显示省略号和 tooltip
- desktop/tablet Make 记录列表默认通过 `make-app-actions` 接入复选框选择、底部操作栏和编辑/删除/批量编辑；手机使用卡片单条操作，不使用 CanvasTable。CanvasTable skill 只负责公开选择、清空和行颜色 API
- 切换左侧对象或动态路由时，canvas-table 默认重置滚动位置和对象级临时状态

### make-app-actions
指导生成、接入、重构或审查 Make 记录列表的标准操作能力。手机卡片复用包的 headless core 处理点击记录的单条编辑/删除，不提供记录多选和批量操作；desktop/tablet CanvasTable 覆盖复选框选择、底部操作栏、批量编辑、独立权限点、行级写权限预检和选择态并发安全。

#### 升级 skill
```bash
npx skills update make-app-actions
```

**使用场景**
- 接入 `@qfei-design/make-app-actions@^0.3.1`，按 `package.ai.json.readOrder` 读取公开文档，禁止复制包内 action 模型或批量弹窗
- 手机卡片通过 `resolveRecordSelectionActionState` 和 `validateRecordSelectionAction` 解析单条编辑/删除；目标只来自点击记录，不来自桌面选择快照
- 手机不渲染 CanvasTable、记录复选框、全选、选择操作栏或批量编辑；desktop/tablet 保持标准选择与批量链路
- 一条选择显示编辑/删除，两条及以上显示批量编辑，无可用操作采用带锁提示的方案二
- 独立使用 `data.record.update`、`data.record.delete`、`data.record.bulkUpdate`，不得把单条编辑与批量编辑权限耦合
- 区分明确选择 `include` 与表头全选 `exclude`；手动或 Shift 选满全部数据仍是明确选择
- 显式选择和全选排除列表分别遵循 200 ID 上限，改变搜索、筛选、排序、分组或对象时清空选择
- 全选时将搜索、状态、快捷筛选和高级筛选统一为最后一次成功列表查询的 `effectiveFilter`，预检和批量写入复用同一目标
- 预检前冻结不可变操作快照，Service 对完整目标只调用一次 `/data/v1/permission`，批量更新只调用一次 `/data/v1/field`
- 批量弹窗按字段类型使用宿主控件，不降级复杂字段，不包含自动化流程选项
- 新应用的桌面操作栏使用通用 `RecordSelectionActionBar` 并注入所选组件库的按钮和默认 Lucide 图标；批量编辑使用通用 `RecordBatchEditModal`，注入所选组件库的字段选择器以展示字段类型图标，并转发 `0.3.1` 的 `control.disabled`。存量 Ant Design 适配器接入可保留，不得为使用弹窗而混入 AntD 或复制弹窗
- 弹层按已安装组件库的公开 portal/overlay API 处理裁剪、焦点和关闭顺序，不把 AntD 的 prop 约定写成通用标准
- CanvasTable 1.3.1 分组表格不支持 Shift 区间选择，宿主不得自行模拟
- 只有准确无权限行 ID 才触发行标红；后端仅返回布尔拒绝时只显示 toast
- 页面布局交给 `makeui`，Canvas 选择 API 交给 `canvas-table-integration`，principal 权限交给 `make-app-permission`，Service 实现交给 `make-app-service`

### makeui

Number／Currency／Percent 必须按precision、decimalPlaces、symbol和useGrouping展示，有效0／false不得被默认覆盖，百分比不隐式乘除100。按 [数值展示合同与验收](skills/makeui/references/numeric-display-contract.md) 将固定观测工具接入宿主真实展示、原值、请求和回读测试；显式选择宿主已有排版的profile，不能用样例baseline覆盖已有本地化格式。数值上限与补零策略分开，不改变既有接口类型。源仓库维护执行 `node --test scripts/test-numeric-field-acceptance.mjs scripts/test-numeric-display-guidance-contract.mjs scripts/test-numeric-display-handoffs.mjs`，同样由现有CI根契约循环发现。

Date／DateTime 的展示必须按字段元数据 `field.properties.format`，仅未配置时才使用项目统一默认值。表单、详情、手机和单元格遵守同一份 [日期格式合同与秒级验收](skills/makeui/references/date-format-contract.md)；复制随附语义断言到宿主已有测试并验证真实控件、交互后且外层保存前的表单值、保存载荷及回读，取消不得污染待保存值。Date固定样例兼容规范化及字段格式的DISPLAY回读，DateTime仍检查完整原值。源仓库维护时执行 `node --test scripts/test-date-field-acceptance.mjs scripts/test-date-format-guidance-contract.mjs scripts/test-date-format-handoffs.mjs`，这些脚本已由现有CI的 `scripts/test-*.mjs` 循环发现；不新增时间精度或包依赖。

维护宿主组合示例时，源仓库运行 `node scripts/test-makeui-record-page-patterns.mjs --dependencies=<隔离测试node_modules>`、`node scripts/test-makeui-record-search.mjs --dependencies=<隔离测试node_modules>`、`node scripts/test-makeui-generated-page-acceptance.mjs --dependencies=<隔离测试node_modules>`、`node scripts/test-host-mobile-record-value.mjs --dependencies=<隔离测试node_modules>` 和 `node scripts/test-makeui-field-label-association.mjs --dependencies=<隔离测试node_modules>`；依赖矩阵由 CI 中的 record-page 步骤提供。五者支持 `--skill=<实际makeui目录>` 验证安装版与独立复制，覆盖搜索时序与Lookup键盘草稿等真实交互。默认无外部依赖的契约循环不代替该真实组件／DOM 步骤。生成 App 使用随包 [宿主指引](skills/makeui/references/record-page-patterns.md) 和复制到本项目的验收工具，不依赖仓库根 scripts。
指导生成或修改 Make App 前端 UI，覆盖桌面/移动页面布局、App Shell、列表页、工作台、底部导航、任务页、选择抽屉、抽屉表单、详情页和响应式样式。

#### 升级 skill
日期、数值展示合同按 [配套升级](#字段展示合同的配套升级) 与实际消费者一起更新，保留当前通道和安装范围。

**使用场景**
- 生成或调整 Make App 前端页面
- 新应用的图标默认使用 Lucide，用户明确指定其他图标库时遵从其要求；桌面／平板字段类型图标按 [`field-type-icons.md`](skills/makeui/references/field-type-icons.md) 自动添加到表头、字段标签和字段选项；手机字段名不加类型图标
- 所有新 Make App 默认交付移动端；只有用户明确退出或指定特殊定制时才覆盖该默认。新建或改造移动端时通过兼容门禁后接入已核验正式 `@qfei-design/make-app-mobile@0.1.16`，保留单行更多操作；MakeDesign 在手机仅通过 [公开颜色接入与颜色投影](skills/makeui/references/mobile-theme.md) 同步主题主色／选中强调色，输入、数字、选择、日期、人员／部门及其余视觉继续遵守原手机规范，不传完整 PC 主题，并验证目标 App 实际安装产物通过 `skills/makeui/scripts/verify-mobile-package-surface.mjs`；低于 `0.1.9` 的已安装包或不满足 iOS 输入、附件视觉合同的包，应报告包依赖阻断。遵循冻结的 Make App 手机视觉与交互基线，只切换 View 并复用同一个业务 Controller
- 手机业务记录列表无论只读或可写都使用独立卡片 View，不渲染 CanvasTable；可写卡片复用 `make-app-actions` headless core、单条权限、预检和最终写接口合同
- 手机工具栏默认提供中号搜索；筛选能力已启用或本次明确请求时，才同排显示中号筛选入口。仅搜索若使用 `filter.expression`，复用 `make-app-filter` 编译器，但不读取／回显／写入筛选 Preset，也不挂载高级筛选面板。不展示分组、排序、记录多选或批量操作，也不得直接复用桌面 `listToolbar`/`listContent` 后仅靠 CSS 改样式
- 手机新建／编辑／详情不仅切换为全屏任务页，还必须使用移动字段适配器：桌面 DatePicker／RangePicker／Select 等弹层不能原样复用；日期时间、候选选择、Lookup、附件、详情值和安全区底部保存栏按 `mobile-form-controls.md` 验收
- 移动端默认使用头像账户抽屉、最多五项底部导航、全屏任务页，以及 `/fields` 的标准人员／部门与附件字段组件；已生成“我的审批”时为其保留一个 Tab，有 AI 助手时业务对象达到 4 个显示工作台，无 AI 时达到 5 个显示；无审批入口沿用 5 个对象阈值。顺序与容量见 [移动导航规范](skills/makeui/references/mobile-defaults.md#底部导航与工作台)，工作台直达路由始终保留；底层搜索抽屉只用于特殊定制
- 人员/部门多选中的勾选、删除标签和清除只更新 `MobileIdentityField` 当前打开周期的临时草稿；关闭放弃草稿，只有“确定”提交真实表单值。只有特殊字段直接使用底层 Sheet 时，宿主才自行持有这份草稿
- 手机人员/部门单选默认使用 `MobileIdentityField` 和 `selectionMode="single"`，不显示“确定”；选择、移除和清除由字段组件通过一次 `onChange` 提交并关闭。只有直接使用底层 `MobileSearchPickerSheet` 的特殊组合，宿主才处理 `onConfirm` 快照，不得两层重复写表单。升级移动包后重启 Vite 并传入 `--force`，重新加载真实页面验证单选、多选和桌面回归
- 设计 App Shell、侧边栏、顶部栏、列表页、创建/编辑/详情抽屉
- 基于宿主项目提供的字段元数据生成表单和字段展示
- 详情页/详情抽屉按字段类型和返回结构展示值，日期范围、下拉、人员、部门、附件、lookup 等不能直接展示原始 JSON
- 表单/详情中的人员、部门字段默认使用候选接口源；Make App 默认 UI-Service 候选接口为 `/api/users` 和 `/api/departments`，如宿主已有等价路由则遵循宿主合同
- 需要在 UI 中接入 Make 记录表格时，配合 `canvas-table-integration`
- 分组按钮位置由 `makeui` 决定，但完整分组行为交给 `make-app-group`
- 不负责认证细节；认证、统一登录、logout 和 `/api/make/**` 请求规则交给 `make-app-auth`
- 不负责打包发布、Service runtime、镜像入口和构建产物；这些交给 `make-app-runtime`

### make-app-filter
指导生成、重构或审查 Make App 筛选能力。先区分 `search-only` 与 `advanced-filter`：仅关键词搜索走 `filter.expression` 时只用包 core 编译器，不启用筛选 Preset、Controller 或面板；高级筛选由用户要求或项目已有能力触发，不因手机适配自动新增。`advanced-filter` 在各展示模式共享包 Controller、Preset 与 `filter.expression`；desktop/tablet 同时完成高级筛选和 CanvasTable 表头联动，手机提供顶部筛选入口和移动安全面板，不挂载隐藏 CanvasTable。

#### 升级 skill
```bash
npx skills update make-app-filter
```

**使用场景**
- 设计或修改完整筛选能力：高级筛选弹层、筛选条件组、`且 / 或` 关系和确认提交；desktop/tablet 增加 CanvasTable 表头“按该字段筛选”，手机不展示表头入口
- 接入或升级 `@qfei-design/make-app-filter@^1.0.0`，先读取 `package.ai.json`，再动态按 `package.ai.json.readOrder` 读取实际发布的包文档，不硬编码 `docs/` 或 `examples/` 内部路径
- `search-only` 只用包 core 的 `compileListFilter({ fields, searchText })`；不读取或写入筛选 Preset、不挂载 Controller／面板，也不要求移动面板布局 API
- `advanced-filter` 使用包内 core、React panel、Controller、所需 adapter 和 `styles.css`；手机须确认筛选包 `1.1.0+` 与移动包 `0.1.11+` 的公开 API，使用 `MobileFilterSheet`、`MobileFilterSelect` 和 `layout="mobile"`，否则升级或报告 blocker；禁止复制或手写本地筛选模型、操作符矩阵、校验器、CEL compiler/parser 或高级筛选面板
- 根据 Make 字段类型使用包内筛选操作符和值编辑器
- 两种模式都通过包内 `compileListFilter` 生成 Service 可消费的 `filter.expression`；只有 `advanced-filter` 才合并已应用的高级筛选
- 对齐后端 Record 列表筛选：新请求使用 `filter: { expression }`，无有效表达式时省略 `filter`，不生成 `[]`、`{}`、空表达式或旧对象 DSL
- `1.0.0` 基线支持 DateRange、File 和已解析 Lookup；字段展示、操作符、CEL 与布尔分组全部以 `@qfei-design/make-app-filter` 公开能力为准，宿主不得手写或重排表达式
- `advanced-filter` 的 desktop/tablet 表头更多菜单与高级筛选联动：点击“按该字段筛选”调用同一个包 Controller 追加草稿条件并打开高级筛选
- 两种模式都使用 `make-app-permission` 的列表访问门禁；权限关闭时阻止新的 Schema/records 请求并让旧结果失效。仅 `advanced-filter` 需要 `{ enabled, entityKey, generation }` 筛选 Preset 上下文并阻止相关 GET/PATCH
- 仅 `advanced-filter` 与排序共享父级 Entity Preset 协调器，以请求 ID 管理并发保存；筛选面板本地提交锁不能替代共享 pending 状态
- `advanced-filter` 的 desktop/tablet 不允许只做高级筛选或只做表头筛选；手机按移动合同只做顶部包筛选入口，不视为缺失表头联动
- 约束空筛选、未完成条件、unsupported 字段、人员/部门筛选值和测试
- 不负责页面 Shell 和工具栏整体布局；这些交给 `makeui`
- 不负责 CanvasTable 渲染和 suffixRender API 细节；这些交给 `canvas-table-integration`
- 不负责 Service route 实现；这些交给 `make-app-service`

### make-app-group
指导生成、重构或审查 Make App 完整分组能力，覆盖最多三级的有序
`{ fieldKey, order }[]`、`capabilities.groupable === true` 字段判断、
`@qfei-design/make-app-group` 拖拽草稿、工具栏与可选表头分组入口、Entity Preset
保存/读取/回显、Service record-groups/groupFilter 合同、Make Data 分组模式、DNF
表达式追加和 CanvasTable 分组叶子明细分页。

#### 升级 skill
```bash
npx skills update make-app-group
```

**使用场景**
- 设计或修改多级分组、分组条件、分组优先级、清空分组
- 分组只在 desktop/tablet 展示；手机标准卡片列表隐藏分组入口并使用普通 records，不渲染 `GroupTableComponent`
- 接入 `@qfei-design/make-app-group@^0.1.0` 的 React controller、面板、适配器和样式；dnd-kit 由包内部维护，宿主不直接安装或编排
- 按运行时 Schema `capabilities.groupable === true` 选择字段，不维护字段类型白名单；Lookup 是否可分组以运行时能力为准，不做平台级一律排除
- 分组最多三级，字段唯一，数组顺序就是层级
- 通过 `openWithField(fieldKey, order?)` 将可选 CanvasTable 表头分组入口接入同一个分组面板，确认前不刷新 records 或 record-groups
- 外层分组弹层必须受控并由 click/press 打开，禁止 hover、移出和失焦关闭；下拉、日期等 portal/teleport 子弹层属于同一交互边界，选值不能关闭分组面板
- 先读取 Entity Preset 再查询 records 或 root record-groups；确认时先保存 Preset，成功后才应用和刷新，失败保留旧应用态与当前草稿
- Preset 按维度局部更新：分组只写 `{ group }`，不覆盖 filter 和 sort；Preset 清空使用 `{ group: [] }`
- Data API 叶子明细回到普通 records 模式时必须省略 `group` 或传 `null`，不得传 `group: []`
- `groupFilter` 由宿主按 DNF 表达式规则追加组路径条件，不能把复杂 OR 表达式直接拼成嵌套条件
- 页面位置交给 `makeui`，CanvasTable 分组渲染机制交给 `canvas-table-integration`，Service 路由和 Make adapter 交给 `make-app-service`

### make-app-sort
指导生成、重构或审查 Make App 完整排序能力，覆盖最多五级的有序
`{ fieldKey, order }[]`、`capabilities.sortable === true` 字段判断、dnd-kit
拖拽优先级、工具栏与 CanvasTable 表头共用排序面板、Entity Preset 保存/读取/回显，
以及 records sort 的 UI-Service 合同。

#### 升级 skill
```bash
npx skills update make-app-sort
```

**使用场景**
- 设计或修改多字段排序、升序/降序、排序优先级、清空排序
- 排序控件只在 desktop/tablet 展示；手机标准卡片列表隐藏排序按钮和 CanvasTable 表头排序入口
- 接入 `@qfei-design/make-app-sort@^0.1.0` 的 React controller、面板、适配器和样式；dnd-kit 由包内部维护，宿主不直接安装或编排
- 按运行时 Schema `capabilities.sortable === true` 选择字段，不维护字段类型白名单
- 排序最多五级，字段唯一，数组顺序就是优先级
- 通过 `openWithField(fieldKey, order?)` 将 CanvasTable 表头升降序接入同一个排序面板，确认前不刷新 records
- 先读取 Entity Preset 再查询 records；确认时先保存 Preset，成功后才应用和刷新，失败保留旧应用态与当前草稿
- Preset 按维度局部更新：排序只写 `{ sort }`，不覆盖 filter 和 group
- 使用 `onConfirm` 持久化、同步 `onApplied` 更新应用态、`onApplyError` 上报应用失败，并把权限感知、单调变化且引用稳定的访问上下文 generation token 作为 `resetKey`
- 分组使用独立 `make-app-group` 和 `capabilities.groupable`
- 页面位置交给 `makeui`，CanvasTable 表头菜单机制交给 `canvas-table-integration`，Service 路由和 Make adapter 交给 `make-app-service`

### make-ai-assistant
指导新建 Make App 在 UI 与消费 SDK 的 Service 中精确锁定正式 `@qfei-design/make-ai-assistant@0.4.10`（含 `/server` 入口的 `0.4.11+` 正式发布后统一升级至该版本），存量项目按各自锁文件接入。Service 侧由官方 `@qfei-design/make-ai-assistant/server` 代理中间件统一承接 App 操作投影、校验、multipart、双 SSE 与 OAuth Cookie 路径重写，不在 Skill 或业务 App 中手写协议清单。

```bash
makecli skills update
```

按当前通道同步关联技能，接入时读取同一通道的 auth 与 Service 指引。Skill 更新后，已有项目的 SDK 仍按各自锁文件安装。切换分支与 npx 方式见仓库顶部安装说明。

- 使用 `/agent` 的 createAgentClient 和 `/react` 的 MakeAppAssistantEntry；包负责受限 `view:"webchat"` 发现、冲突/错误与内部 UI，宿主不再分页筛选或补查管理详情。
- 宿主负责真实 app.id、稳定身份生命周期、同源认证字节桥和显式 Service 代理；普通导航与关闭保留会话，身份/App 切换释放旧客户端。
- 对接历史会话、偏好、消息/队列、追加、取消、Task 停止、问题回答、反馈、SSE 恢复和原件 multipart 上传/下载；包缺陷交维护者修复，不复制状态机或内部 CSS。
- 浏览器 `/api/make/app/agent/v1/**`，preview 上游 `/api/make/agent/v1/**`，published 上游 `/make/agent/v1/**`。复用已有 Gateway/登录/Trace，不新增 Agent 专用域名或 Token。
- UI 与 Service 声明同一正式版本；验证数字 code/msg/data 信封、公开请求校验器、method/path/Target 和 App 范围，不开放额外控制面写入/目录操作。
- 先行为测试再实现，执行随技能审计、真实包 verifier、宿主测试和构建；已登录对话/真实模型识图单独验收。Skill 流程大改需隔离的新代理正向接入验证。
- 关联 `makeui`、`make-app-service`、`make-app-auth`、`make-app-permission`、`make-app-observability`、`make-app-runtime`；本 Skill 不处理平台 Agent 配置编辑、模型行为或部署授权。

### make-app-service
指导生成、重构或审查 Make App 的 `apps/service` API，覆盖 UI-Service 合同、Service 路由、Make Meta/Data API adapter、`MAKE_APP_KEY` / Make adapter 环境变量/config 语义、schema/records/users/departments/lookup/file 代理接口和 Service API 测试。

#### 升级 skill
```bash
npx skills update make-app-service
```

**使用场景**
- 设计或修改 `apps/service` 接口
- 更新 `apps/docs/api.md` 中的 UI-Service 合同
- 生成 schema、fields、records、record detail、create、update、delete、cell update 等通用对象接口
- 当分组启用时生成 record-groups、records `groupFilter` 和 Entity Preset `group` 合同；分组语义由 `make-app-group` 主责
- 生成人员、部门、lookup options、文件上传/删除/下载代理接口
- 设计 Make Meta/Data API adapter、错误返回、请求参数校验、日志脱敏和接口测试
- 线上 Service 读取记录必须通过 Make gateway 的 `/make/data/v1/record`，并把请求登录态转发给 gateway；不得通过 `makecli` 获取运行时数据
- 约束 `apps/service/src/config.ts` 中 Make adapter 配置语义：`MAKE_APP_KEY` 由部署注入且 Service 调 Make Meta/Data 时使用，`MAKE_API_BASE_URL` 是严格网关 origin（如 `http://make-gateway.make-dev`），`MAKE_SERVER_URL` 兼容，Make adapter 按服务 scope 显式拼 `/make/**`，缺少必需配置时启动失败
- 不负责页面布局；页面和组件展示交给 `makeui`
- 不负责认证实现；统一登录、cookie、session、401/403 交给 `make-app-auth`
- 不负责打包发布；端口、`dist/server.js`、package scripts 和镜像入口交给 `make-app-runtime`
- 不负责 DSL 建模、Make CLI 操作或 CanvasTable 渲染；这些分别交给 `makedsl`、`makecli` 和 `canvas-table-integration`

### make-app-permission
指导生成、重构或审查 Make App 单应用权限体系。Make 项目默认必须接入此能力，除非用户明确要求跳过权限。

#### 升级 skill
```bash
npx skills update make-app-permission
```

**使用场景**
- 增加或审查 `/api/make/app/principal/permission` Service 接口
- Service 调 Make IAM `/api/make/iam/v1/principal/permission`，使用 App scope，不混用平台权限
- 对象须在当前权限过滤后的 Schema 内，并通过 `meta.entity.read` 才能展示导航和进入对象路由。可见字段取 `fields` 与 `meta.field.read` 字段授权的交集。Schema 对象或字段数组非空不能代替操作授权
- 没有 `data.record.read` 时保留已授权导航，停止记录请求，清空旧行、计数和选中项，以资源拒绝反馈整体替换读记录的业务内容，包含表头、工具栏和弹窗。独立创建入口仍按原有创建资格判断
- 普通新建校验 `data.record.create`，字段取 `createFields` 与可创建字段授权的交集。普通编辑校验 `data.record.update`，字段还必须同时属于可见字段、`editableFields` 和可编辑字段授权。两者均保留宿主能力限制，UI 和 Service 提交时分别核对白名单
- 删除、批量、审批发起及任务操作遵循各自的[权限边界](skills/make-app-permission/references/permission-boundaries.md)
- 防止通过手动修改 URL 进入未授权 App、对象页或固定业务页面
- 首次进入、浏览器重载、身份或应用范围切换、拒绝后显式恢复按当前身份重新校验权限。按[浏览器实际请求](skills/make-app-service/references/request-reuse.md#验收矩阵)区分直接读取普通 Schema 和固定页面调用独立能力接口的计数。停用旧授权后拒绝迟到结果，新快照可用且仍获授权才读取业务数据
- 有效结果已覆盖业务需求时，菜单往返和普通业务刷新新增浏览器 App 权限和普通 Schema 请求各 0 次。未查范围按[业务需要补查](skills/make-app-service/references/request-reuse.md#按需补查)。业务刷新按当前条件重读，Service 保留必要复核
- 使用 [权限审计](skills/make-app-permission/references/testing-and-audit.md#audit) 核对权限合同。`0.4.14` 兼容固定业务页面行为验证、严格警告和 IAM 过滤对照。固定页面、动态对象和混合应用分别按[适用范围](skills/make-app-permission/references/fixed-service-verification.md)验收
- 不负责后台权限策略配置、认证机制、通用 Service API、UI 布局、CanvasTable 内部、DSL 建模或部署

#### 权限 Skill 维护验证（仅源仓库）

先对照[调用次数](skills/make-app-service/references/request-reuse.md#验收矩阵)和[权限验收规则](skills/make-app-permission/references/testing-and-audit.md#平台审计回归)。以下命令从仓库根目录运行，均已纳入默认 CI。

| 验证内容 | 命令 |
| --- | --- |
| 请求复用、失效、调用时机和下游计数 | `node scripts/test-request-reuse-contract.mjs` |
| IAM 最终报文、传输参数和旧版兼容 | `node scripts/test-permission-audit-compatibility.mjs` |
| 25 组独立样例和 2 组跨页面撤权反例 | `node scripts/test-permission-platform-audit.mjs` |
| 57 组最终输入及补充对照，普通与严格模式 | `node scripts/test-permission-final-bindings.mjs` |
| 固定页面、受限枚举和动态路由 | `node --test skills/make-app-permission/scripts/test-fixed-service-conformance.mjs` |
| 独立安装、命令可移植性和移除安装目录后的项目门禁 | `node scripts/test-permission-installed-guidance.mjs` |

工具回归中预期阻断的样例必须命中对应诊断。真实项目仍须取得原始 `PASS` 和退出码 0，`FAIL` 和 `REVIEW_REQUIRED` 均阻断验收。

本地验证按[安装路径说明](skills/make-app-permission/references/testing-and-audit.md#验证命令与安装路径)定位脚本，持续门禁按[项目工具接入](skills/make-app-permission/references/testing-and-audit.md#host-gate-integration)保留完整依赖，避免使用本机路径。

### make-app-runtime
指导 Make App 运行态和打包发布契约，覆盖 `apps/` workspace、`apps/ui/dist`、`apps/service` 构建产物、Service 端口、镜像启动入口和发布前契约检查。

#### 升级 skill
```bash
npx skills update make-app-runtime
```

**使用场景**
- 生成、重构或审查 Make App 的 `apps/` workspace 结构
- 处理打包、发布、镜像启动、K8s 启动入口相关问题
- 排查 `Cannot find module '/app/apps/service/dist/server.js'`
- 约束 `apps/service/src/server.ts` 必须构建出 `apps/service/dist/server.js`
- 约束 `apps/service/package.json` 的 `build/start` 和 `apps/service/tsconfig.json`
- 约束 Service 固定端口 `3000` 在启动配置中的落实，以及发布前构建契约测试；Make adapter 环境变量/config 语义交给 `make-app-service`

### make-app-observability
所有新建 Make App 的默认 Trace ID 规范。覆盖 UI 业务请求的 `traceparent` / `X-Log-Id`、Service 校验与响应、Make Gateway 传递、安全关联日志，以及公共错误卡片的 Trace ID 展示。安装公共包不等于完成 Trace 链路；集中式 Trace 后端导出不在此 Skill 范围内。

#### 首次安装新增 skill
```bash
npx skills add qfeius/make-platform-skills --skill make-app-observability -g
```

#### 后续升级
```bash
npx skills update make-app-observability -g
```

**使用场景**
- 新建 Make App 时默认接入 Trace 链路；存量 App 在业务请求、AI transport、错误出口或发布门禁改造中核对相关链路
- 使用 `@qfei-design/make-app-observability` 统一 HTTP、网络和业务错误展示
- 运行 `scripts/audit-trace-contract.mjs`，并将项目本地 `trace:audit` 纳入发布前检查

### make-app-auth
指导 Make App 前端接入 `@qfeius/make-app-auth`，只保留统一登录模式，覆盖 `/api/make/**` 鉴权请求、401/403、logout、current-context 身份、飞书容器退出可见性和 Cookie/Session/redirect 排障。

#### 升级 skill
```bash
npx skills update make-app-auth
```

**使用场景**
- 生成或审查 Make App 统一登录启动逻辑
- 发布态、vibe App 和本地联调都只走统一登录；缺少域名、`/api/make/**` 路由或 Org callback 白名单时标记 blocker，不降级为 token/no-login
- 验证 OAuth、SSO、Cookie、logout、redirect callback
- 处理权限不足、登录态过期和退出链路
- 为 `makeui` 账户表面保留 `name`、`avatar`、`tenantName`，集中并测试普通浏览器／飞书容器识别；飞书内隐藏移动退出入口但不改写认证退出逻辑
- 约束普通 Make 后端请求通过共享 API adapter 包装 `auth.api`，统一处理 401/403；Make App Agent Public API v1 的 `/agent` 另有严格限定同源路径的 `AgentAuthenticatedTransport` 原始字节流桥接，保留状态、响应头、SSE 和文件字节，不扩展为普通 API 的裸请求惯例
- 使用 `scripts/audit-auth-contract.mjs` 做发布前认证合同检查，拦截 token 模式、裸 `/api/make` fetch 和 Service auth proxy 缺失
- 约束前端不要手写 `Authorization`、不要传 `accessToken`/`tokenProvider`/`unifiedLogin:false`、不要操作 `zs_session`、不要自行拼 Org OAuth/logout URL

### make-integration
Make 集成服务, 扩展 make 平台的能力, 目前集成能力有
- 发票 OCR

#### 升级 skill
```bash
npx skills update make-integration
```

**使用场景**
- 识别发票(打车, 火车票, 宾馆, 餐饮等)的内容(金额等相关信息)

## Make App 业务编辑权限

单条编辑使用 `data.record.update`，批量编辑使用独立的 `data.record.bulkUpdate`，并消费该操作返回的字段状态及权限过滤后的 Schema。`meta.field.read` 控制字段结构可见性，元数据更新权限不能授权业务写入。

前端控件、提交白名单与 App Service 写入校验使用同一份当前授权结果，通过 `write-permission-conformance-suite.mjs` 的生产适配器验证提交和拒写；覆盖正常授权、数据通配授权、只读、显式拒绝和撤权。
