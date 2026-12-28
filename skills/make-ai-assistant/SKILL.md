---
name: make-ai-assistant
description: "Use when integrating, upgrading, debugging, or reviewing @qfei-design/make-ai-assistant in a Make App: restricted Agent discovery, sessions, streaming, queue/stop/questions, file/image input, authenticated Service routes via the official /server proxy, and package-owned UI. Does not own Agent configuration, model behavior, generic dialogs, auth/permission policy, DSL, or deployment."
metadata:
  version: 0.5.0
---

# Make AI Assistant

若宿主业务明确启用 Record 草稿，正式业务分析、检索、RAG 和工具数据按 [Service 草稿消费者合同](../make-app-service/references/business-record-drafts.md#排除草稿的业务范围) 在实际数据源/工具执行端排除草稿，更新已有索引与缓存；提示词不能替代过滤。不要修改 Agent 发现过滤、聊天输入暂存、会话协议或包内状态机来实现业务数据资格。草稿编辑助手只能通过明确授权的草稿管理工具访问，不混入正式分析。

本 Skill 面向 Make App 宿主，只负责选包、宿主接线、安全边界与验收。协议操作清单、DTO 校验、multipart、双 SSE 流和 OAuth Cookie 路径重写归 `@qfei-design/make-ai-assistant` 包统一维护，不在 Skill 或业务 App 中复制。

新项目启用助手时精确锁定最新已发布的正式 npm 包（当前公开基线为 **0.4.10**；当含 `/server` 入口的 `0.4.11+` 正式发布后升级至该版本）。存量项目继续使用锁文件已解析的助手版本。Skill 与 npm 包分别版本化。

## 接入流程

1. 同批安装时优先读取本技能仓库/安装根下的关联技能；若本机旧副本仍指导旧私有协议，先报告版本差异并更新对应技能，不混用。确认当前 App、认证身份、包管理器、UI → Service → Gateway 调用链及平台侧 Agent/应用内渠道配置。保留存量运行时，不因接入助手迁移 Node、包管理器或登录。
2. 读 [包契约](references/package-integration.md)，核对 UI 与 Service 消费的 SDK 精确版本、公开导出与类型。新项目的两个消费 workspace 使用同一精确版本。需要接入 MakeDesign 手机品牌色时，单独按[主题验收](references/package-integration.md#makedesign-手机主题制品验收)验证公开接口。
3. 读 [宿主接线](references/make-app-host-integration.md)，在通过 App 访问检查的稳定 Shell 中挂载一个 `MakeAppAssistantEntry`，各对象页面共用这个对话框。使用 `/agent` 的 `createAgentClient` 与 `AgentAuthenticatedTransport`，由包负责受限发现和内部 UI。宿主不再自行分页挑 Agent 或回退管理接口。
4. 先更新宿主 API 文档，再按 [Service 协议](references/make-app-protocol.md) 接入同源代理：
   - **目标方案（SDK 导出 `/server` 时）**：在 `/api/make/app/agent/v1` 直接挂载 `@qfei-design/make-ai-assistant/server` 的 `createMakeAgentProxyMiddleware`，仅注入可信 `appKey`、宿主认证传输 `request(ctx, req, signal)` 与 `resolveContext`；不在宿主手写操作白名单、DTO 校验、multipart 解析、SSE 压缩或 OAuth Cookie 路径重写。
   - **存量过渡（锁定的 SDK 尚无 `/server` 时）**：保持既有窄范围显式代理，不扩张手写操作表，更不得开 `/make/agent/v1/**` 通配透传。
5. 文件/图片或流式问题读 [流与附件](references/make-app-stream-and-attachments.md)，布局与手机入口读 [UI 边界](references/ui-and-templates.md)。只修负责该问题的一层，包内缺陷交由包修复，不在宿主复制状态机或 CSS。
6. 按 [验证与交付](references/testing-and-pitfalls.md) 做 TDD；[可移植工具](references/validation-tools.md)提供编译器 API 兼容、独立终态通知和公开 UI 夹具。运行审计、宿主 UI/Service 测试、类型检查、构建和经授权的已登录 Dev 验收，分别报告各项结果。
7. 维护本 Skill 的流程或边界时，完成独立 fresh-agent forward test；缺少证据就明确记录，不能称为发布就绪。

从本 Skill 实际安装目录运行（路径可有中文与空格）：

```bash
node scripts/audit-make-ai-assistant-project.mjs "<project-root>" --expected-package-version=0.4.10
```

上例用于当前公开基线；存量或已升级项目将参数替换为锁文件中的实际 SDK 版本。

UI 审计通过具备所需 API 的消费工作区编译器或显式工具工作区分析公开导入绑定，支持命名别名、namespace import 及未重新赋值的默认参数工厂；缺少能力明确失败，不要求降级 TypeScript 7 或安装全局解析器。按[可移植工具](references/validation-tools.md)分别执行基础包合同、终态通知、公开 UI 及文档示例检查；一项通过不能替代其他门禁。

Service 依赖声明同时支持两种合法构建模式：
- **外部依赖模式（如 `tsc`）**：运行时消费必须在当前 workspace 的 `dependencies` 声明 SDK；
- **完整打包模式（如 `esbuild --bundle`）**：允许将 SDK 声明在 `devDependencies`，前提是构建脚本不将 `@qfei-design/make-ai-assistant` 标为 `--external`，且编译产物中无残留外部 SDK 引用。
- 显式纯类型引用（包括 `/react`）可保留原类型依赖方式，不触发 UI 接线检查。

消费声明检查覆盖根入口及包子路径（含 `/agent`、`/react`、`/make-app`、`/server`）及反引号动态导入；只引用根类型或旧 `/client` 不能作为新 Agent 公共合同的接入依据。

## 必须保持的边界

- 浏览器 `/api/make/app/agent/v1/**` → App Service → 已有 Make Gateway。SDK 默认是直接 Gateway 路径，Service-fronted App 必须显式设置 **包含 `/v1`** 的 `basePath`；不能沿用旧版自动追加版本的假设。
- Service 挂载官方代理中间件时必须放在 `express.json()` 之前，保证原始请求体直接进入 SDK 合同校验器；不得开放通配透明代理，不得暴露平台控制面（Agent 增删改、插件管理、Model/Runtime 目录）。
- `MakeAppAssistantEntry` 负责 `agents.list({view:"webchat"})`：0 个不展示，唯一入口打开，多个入口提示冲突；403、部署不可用、依赖失败保留错误，不伪装成无入口。入口不额外调用管理详情，不读 `agentType` 推断。
- App key、资源 ID、显示名各自使用。`context.app.id` 是真实 App ID；不能用 appKey、Agent ID 或显示名代替。Agent key 不等于资源 agentId。
- 宿主共享认证层提供有界的原始字节传输，保持 Cookie 会话、状态、响应头、AbortSignal。只设一个 retryOwner；multipart、SSE、下载不进入普通业务 JSON 解析器。Trace 通过 Header 传递。
- 普通路由切换和关闭助手保留 client；App/租户/用户切换释放旧 client，阻止迟到结果。关闭界面不停止服务端 Task；停止、排队、追加、回执恢复由包负责。
- 只使用公开 props、launcher 插槽、主题与 styles.css。包不支持的能力不要在宿主伪造；发现包问题记录版本、最小复现、影响与责任，不自行补丁或改 node_modules。
- [make-app-auth](../make-app-auth/SKILL.md) 负责登录与窄范围字节桥；[make-app-service](../make-app-service/SKILL.md) 负责路由挂载与安全边界；[make-app-permission](../make-app-permission/SKILL.md) 负责 App 授权；[make-app-observability](../make-app-observability/SKILL.md) 负责 Trace；[makeui](../makeui/SKILL.md) 负责外围 Shell；[make-app-runtime](../make-app-runtime/SKILL.md) 负责发布构建与 origin；[make-env-setup](../make-env-setup/SKILL.md) 负责安装技能；[makecli](../makecli/SKILL.md) 负责获授权的平台检查与发布。
