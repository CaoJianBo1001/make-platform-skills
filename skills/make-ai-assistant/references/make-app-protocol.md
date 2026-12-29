# Agent Public API v1 与 Service 边界

协议权威源在平台合同与 `@qfei-design/make-ai-assistant` 对应版本的生成产物中，不在本 Skill 中重复维护完整 OpenAPI 快照或逐条路由清单。

## 路径与传输边界

Service-fronted 链路：浏览器 `/api/make/app/agent/v1/**` → App `apps/service` → 既有可信 Make Gateway：
- local preview：`make_api_origin + /api/make/agent/v1/**`；
- published：运行时 Gateway origin + `/make/agent/v1/**`。

`origin` 只来自可信部署配置（既有 `MAKE_API_BASE_URL` / `MAKE_SERVER_URL`），必须是纯 HTTP(S) origin，禁止用户信息、path、query、fragment。不新增 Agent 专用域名或 Token，不接受浏览器指定上游；认证上下文、Trace、转发 Host/Proto 与 `AbortSignal` 全部复用项目既有 helper。

## 官方代理中间件接线（推荐，SDK 导出 `/server` 时）

业务 App 不再手写 300+ 行路由白名单、DTO 校验、multipart 解析、SSE 压缩或 OAuth Cookie 重写。直接在 `/api/make/app/agent/v1` 挂载 `@qfei-design/make-ai-assistant/server` 导出的 `createMakeAgentProxyMiddleware`（兼容 Express 4/5 与标准 Node HTTP，无 React/DOM 依赖）：

```ts
import { Router, type Request } from "express";
import { createMakeAgentProxyMiddleware } from "@qfei-design/make-ai-assistant/server";
import { logger } from "../logger.js";
import type { MakeAppAssistantRepository } from "../make-client/assistant.js";
import { requestContextFromExpress } from "../utils/request-context.js";

export const createAssistantRouter = (
  assistant: Pick<MakeAppAssistantRepository, "request">,
  appKey: string,
): Router => {
  const router = Router();
  router.use(
    createMakeAgentProxyMiddleware({
      appKey,
      resolveContext: (req) => requestContextFromExpress(req as Request),
      request: (ctx, upstreamReq, signal) =>
        assistant.request(ctx, upstreamReq, signal),
      logger,
    }),
  );
  return router;
};
```

**关键挂载要求**：
- 必须挂载在全局 `express.json()` **之前**，保证原始 JSON / multipart 字节流直接进入代理做公开合同校验（若前置了 `express.json()`，代理会显式报 `500 AGENT_PROXY_MISCONFIGURED` 拒绝运行）。
- 宿主的 `assistant.request(ctx, upstreamReq, signal)` 只需把 `upstreamReq.{method, path, body, headers}` 经既有 `MakeGatewayClient`（含 Cookie/Authorization、可信 `X-Forwarded-Host`/`Proto`、`traceparent`/`X-Log-Id`）转发至 `/agent/v1${upstreamReq.path}` 并传回原始 `Response`，禁止设置 `redirect: "follow"`（须 `redirect: "manual"`）。注意：当 `upstreamReq.headers.cookie` 非空（如 `oauth/complete` 透传 `make_oauth_ctx`）时，适配器必须将其与宿主会话 Cookie（如 `make_app_session`）**合并**转发，不得直接覆盖丢弃。

## 职责切分：宿主 vs SDK `/server`

| 职责 | 归属 |
| --- | --- |
| 可信部署 `appKey`、`MAKE_API_BASE_URL`、同源 Origin 校验、认证与 Trace 传输 | **宿主 `apps/service`** |
| 权威 App 操作投影（仅放行 `x-make-app-proxy: true`，自动拒绝平台控制面） | **SDK `/server`** |
| 原始请求 `assertAgentRequest` 合同校验、`appKey`/WebChat 严格范围约束（无 CEL 字符串拼接） | **SDK `/server`** |
| `POST /content` multipart 单文件与元数据校验、`GET /content` 字节流下载 | **SDK `/server`** |
| 双 SSE 流（`/session/stream`、`/session/run-stream`）、`Last-Event-ID`、`X-Make-Agent-Capabilities`、gzip `Z_SYNC_FLUSH` 与断连取消 | **SDK `/server`** |
| OAuth `/oauth/launch` 与 `/oauth/complete` 的 `make_oauth_ctx` Cookie 路径重写（重写到挂载前缀 `/oauth` 并剥离 Domain）及条件认证 Cookie 转发 | **SDK `/server`** |
| 平台级入口签名证明、业务权限、资源归属与网关超时配置 | **Make Gateway / Agent Context** |

## 存量过渡约束（锁定的 SDK 尚无 `/server` 时）

若存量项目锁定了尚未包含 `/server` 的旧版 SDK（如 `0.4.10`）：
- 保留其既有窄范围显式代理与同版 `assertAgentRequest` 校验，**严禁**改成 `/make/agent/v1/**` 通配透明代理，也**严禁**开放 Agent 增删改、插件管理、Model/Runtime 目录等平台控制面操作。
- `appKey` 必须来自可信部署配置，不接受客户端覆盖或未解析的 CEL 字符串拼接；所有 POST 校验同源 Origin；multipart、SSE、下载不进入普通业务 JSON 解析器。
- 如需接入新版控制卡、OAuth 闭环或运行流能力，统一升级到含 `/server` 入口的 SDK 并替换为官方代理中间件，不在宿主继续手工扩张路由表。

## 响应与错误边界

- Agent Public API v1 响应为数字 `code/msg/data` 信封（SSE 为 `text/event-stream`，下载为原始字节），不要套用普通业务 Service 的封装或旧私有 API 兼容层。
- 未知 `reason` 保留原 HTTP 状态与安全公开字段，不自动改写为 502，也不泄露内部栈或凭据。
- 本协议不要求旧私有 API 的版本响应头、分片上传或 `/responses` 路由。
