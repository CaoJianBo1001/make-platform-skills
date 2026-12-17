# UI 与外围布局

标准入口使用 `MakeAppAssistantEntry`，不由宿主再套竞争 Drawer、抄写聊天窗口、会话栏、上传控件、队列、错误面板或全屏按钮。导入包 styles.css 一次，仅用公开主题和 props 适配外层空间。

`title` 是助手显示名称，可由产品决定；标题下方文字通常是当前 Session 标题或连接状态，与安装包版本无关。不传旧兼容 subtitle/privacyNotice 来展示页面上下文。上下文通过公开 context 传递，不扩大权限。

## 手机外部入口

makeui 负责 App 底部导航，AI 包负责入口是否存在。使用公开 `launcher` render 插槽接入外部入口；只有包确认唯一 Agent 并挂载 launcher 后才把宿主可用性置 true，卸载时复位 false。launcher 返回 null 可用于外部导航，但不能因此让桌面默认入口消失。

打开状态通过 open/onOpenChange 对接，普通关闭保留 client。任务页若需隐藏浮动入口，只使用公开开关/launcher，不能销毁共享会话或用内部 CSS 挡住。验证桌面默认按钮、手机外部导航、0 个/冲突/错误、关闭再开、全屏/停靠与键盘焦点，不因未配置 Agent 留下无效按钮。

包内部容器查询、最宽、会话选择器、输入框、问题日期/时间控件、统一时间线、思考折叠及文件/原生弹窗状态归包所有。makeui 的业务表单日期适配不套入 Agent 题面，不能引入第二套日期 UI 或用宿主时区转换改写答案。宿主不写 `.make-ai-agent__*`、`.make-ai-assistant__*` 覆盖规则；包内视觉或行为问题附复现交给维护者。

## MakeDesign 手机品牌色

明确启用主题时，按[制品验收](package-integration.md#makedesign-手机主题制品验收)核对已安装版本的 `MakeAppAssistantEntry.theme`。新项目默认的 0.4.10 已核验该接口。手机从已导入方案映射 `primary`、可用的 `primaryHover` 和 `onPrimary`。按 [makeui 助手主题接线](../../makeui/assets/public-theme/README.md#排序与助手) 保留已有显式底色和宿主公开背景变量。既有主题只有主色时，保留基于该主色的末级底色。未配置既有底色和主色时使用包公开的 `background: "var(--make-ai-default-bg)"`。无方案时沿用原接线。

在已打开的助手中切换 A／B 方案，检查按钮、入口强调和焦点跟随品牌色。对照无方案和切换前后的实际背景、表面、字号和布局，并确认当前会话继续使用同一个 client。

## 能力边界

本流程覆盖文本、多轮历史、实时预览、队列/取消、追加、停止、等待用户问题、反馈、文件图片与下载。实际显隐取决于获权事实和输入能力。不要把通用 Artifact 模板或测试 transport 当成 Agent 服务端输出协议；新格式须先有公开契约。
