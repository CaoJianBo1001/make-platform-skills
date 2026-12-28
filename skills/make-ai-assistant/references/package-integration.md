# Agent SDK 包契约

## 安装与证据

新项目启用助手时，使用项目包管理器在 UI workspace 精确锁定正式 `@qfei-design/make-ai-assistant@0.4.10`（待含 `/server` 的 `0.4.11+` 正式发布后统一升级至该正式版本）。Service 消费 SDK（`/server` 官方代理或旧版 `/agent` 校验器）时，必须与 UI 保持同一精确版本：
- **外部依赖模式（如 `tsc`）**：在 Service `dependencies` 中声明同一精确版本；
- **完整打包模式（如 `esbuild --bundle`）**：允许在 Service `devDependencies` 中声明同一精确版本，但构建命令不得将 `@qfei-design/make-ai-assistant` 设为 external，且打包产物 `dist/server.js` 中不得残留对该包的外部导入。

核对 manifest、lockfile、实际解析结果与发布制品，记录 registry 和 integrity。

存量项目继续按各消费 workspace 的锁文件接入和审计。UI 与 Service 的实际 SDK 版本不一致时先报告差异。用户要求升级时，核对目标 registry 制品与公开合同，并同步更新所有 SDK 消费 workspace 的依赖、锁文件、宿主 API 文档和版本断言。复验实际调用和部署环境。

从安装包 export map 的 types 目标及其传递引用读取声明。公开字段以导出类型为准，内部源码/示例不能增加公开 API。

| 公开入口 | App 接入使用 |
| --- | --- |
| `/agent` | `createAgentClient`、`AgentClient`、`AgentAuthenticatedTransport`、`AgentHttpRequest`、`assertAgentRequest`、`assertAgentResponse`、`AgentApiError`、`AGENT_UPLOAD_LIMIT` |
| `/server` | Node 服务端专用代理入口（`>=0.4.11`）：`createMakeAgentProxyMiddleware`、`handleMakeAgentProxyRequest`、`APP_PROXY_CONTRACT`、`isAllowedAppProxyOperation`；兼容 Express 4/5，无 React/DOM 依赖 |
| `/react` | `MakeAppAssistantEntry`、`MakeAppAssistantEntryProps`；低层面板仅在明确需要时使用 |
| `/make-app` | `createMakeAppAssistantTransport`：已经确认 ID 的低层同步绑定；标准入口无需宿主调用 |
| 根类型 | `MakeAssistantHostContext`、主题及通用公开类型 |
| `/styles.css` | 全 App 导入一次 |

`/client` 虽仍随包导出，但属于旧私有协议；存在旧路由不代表完成新 Agent 接入。新入口不得从旧 SDK 拼接 DTO、错误解析、上传或流恢复。

## MakeDesign 手机主题制品验收

项目明确启用 MakeDesign 手机助手品牌色时，通过[公开主题入口](ui-and-templates.md#makedesign-手机品牌色)验证背景和品牌切换。主题按项目方案选择，SDK 版本按上面的新项目基线或存量锁版规则决定。需要公开背景接口的存量项目先核对已安装版本的公开能力。

## 客户端

```ts
import { createAgentClient } from "@qfei-design/make-ai-assistant/agent";
const client = createAgentClient({
  scope: { appKey, identityKey },
  basePath: "/api/make/app/agent/v1",
  transport: authenticatedTransport,
});
```

`basePath` 是完整版本前缀，SDK 不再替它追加 `/v1`。SDK 默认 `/api/make/agent/v1` 面向 Gateway；Service-fronted App 使用上面的同源前缀。`identityKey` 来自当前用户/租户稳定标识，只用于客户端状态隔离，不授予服务端权限。

`AgentAuthenticatedTransport.request(request, options)` 返回 `{status, headers, body?: AsyncIterable<Uint8Array>}`。请求方法是 GET/POST，请求体为字节或异步字节流。一次网络尝试对应一次认证 I/O；`retryOwner:"sdk"` 表示桥不重试。保留请求操作头、Content-Type、signal 与响应体，不在桥内拆业务 data。

`MakeAppAssistantEntry` 负责入口解析、同步 transport 的 effect 创建/释放及 UI。不要为它再手工调用发现、管理详情、构造 bootstrap transport 或关闭 StrictMode。公开 `createMakeAppAssistantTransport` 也不再先异步读取旧 capabilities。

## 0.4.10 接入验收

相对 0.4.6，0.4.10 沿用公开入口、Node/React 范围及原件 multipart 协议，随包公开合同按 [Agent Public API v1](make-app-protocol.md) 接入。使用公开 UI 夹具验收日期触发器、日期时间取消与确认、键盘秒编辑、范围边界和草稿隔离。任务恢复和消息引用按 [流与附件](make-app-stream-and-attachments.md) 验证。宿主继续使用包内控件与认证字节桥。

## 既有版本行为

0.4.6 补齐 `/agent` 的终态失败通知。认证传输层按每次 I/O 通过 `options.onAttemptFailure?.(notify)` 登记当前尝试的安全通知，SDK 在重试或恢复最终失败时执行一次；并发请求、下载体与回执请求分别保留各自归属。主动取消按实际 AbortSignal 判断，不能仅因服务端错误码为 `AI_CLIENT_ABORTED` 就静默；流连接与读取超时保留 `AI_REQUEST_TIMEOUT` 并通知。完整接线见[宿主接线](make-app-host-integration.md#同源认证字节桥)，验证见[终态通知夹具](validation-tools.md#sdk-终态失败通知)。

0.4.5 修复回答、停止、取消排队与继续消息的未知结果恢复：再次操作或重建控制器后仅查询原 requestId，保留原目标身份；已发出字节的上传因暂停或断开而未确认时也不得重传。问题回执异步到达后由包收敛本地提交状态，按请求及操作身份确认；题面终态不能独立证明原答案已受理，冷恢复不得以默认值或当前草稿伪造已提交摘要。日期/范围/时间控件、统一时间线、滚动与思考折叠状态、附件原生弹窗定位均由包负责。详细行为和验证见[流与附件](make-app-stream-and-attachments.md)及[验证与交付](testing-and-pitfalls.md)。

从更早版本升级时保留 0.4.3 引入的非敏感问答草稿隔离与本人 owner 范围，保留 0.4.4 引入的 Task/TaskView waitReason 和结构化连接鉴权状态。宿主不手动迁移包内恢复键，不将等待状态当成写入授权。Service App 范围、multipart 与认证字节桥仍须独立验收，包升级不会修复宿主 CEL 拼接或合同校验器误用。

## 包缺陷与验收边界

0.4.6 修复了 0.4.5 的终态通知缺失。存量 App 若仍锁定 0.4.5，验收应记录该缺口。用户确认升级后，按本页安装规则更新实际消费 workspace 并重验。终态通知门禁继续独立执行，不设缺陷豁免，也不以包内错误可见或基础包检查通过代替。夹具只证明公开 SDK 合同，宿主真实 Trace Header、通知队列和浏览器行为仍须单独验证。

旧版高层答案在回执 404 后重复 POST 的问题，以及无入口写成 `entry: null` 的文档冲突，已在 0.4.5 修复；当前受限列表为空使用 `data: []`。不再沿用旧版缺陷豁免、拦截器或 entry:null 兼容。已修复的入口发现竞态也不作为当前未修问题。

宿主仍需在身份变化时释放旧 client、阻止迟到响应，并保持服务端鉴权。包修复不取代这些职责。新发现的包问题必须记录正式版本、最小复现、实际结果、预期与影响，交给包维护者；不修改包源码、node_modules 或复制包状态机。验证通过的范围与未执行的真实后端、模型和浏览器验收分别报告，不把历史问题已修等同于全部能力无缺陷。
