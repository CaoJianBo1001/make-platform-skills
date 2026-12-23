# 事件与回调

只读查询用 `makecli event --help`，不写入、不重试。首次配置附[操作手册](https://zhishuqifei.feishu.cn/wiki/KSgmwW8uoiAzcIkGz8bcvCMlnrz)，只问当前缺的一项。简答，不列 ID、命令或清单。已选加密时，将“加密可选”换成“接收方需验签和解密”。

> 未指定地址时，查到已有组就问“沿用「组名」的接收地址，还是换新地址？”否则问“有公网 HTTPS 接收地址吗？”Token 必填，加密可选。勿发明文凭据。

## 1. 确认订阅范围

- 核对后端、租户、主应用 `--app` 和 `--appRole`（默认 beta）。用 `event catalog list` 查对象，`event subscription list/get` 查已有组。一个组可订阅多个对象。
- 通知按应用身份发送，含现有及新增公开字段，不受个人查询权限限制。更换地址时，验证请求可能发送原凭据，先确认地址可信。
- 无公网 HTTPS 地址或接收端未就绪，停止写入并给[开发指南](https://zhishuqifei.feishu.cn/docx/UAWzdsBsToLdyux4DZOcAocgneh)。不主动提议改造或部署。即使同租户，也不默认复用旧地址，不擅自克隆、修改或部署接收端。
- 查看需「查看事件与回调」，配置需「管理事件组」，保存凭据还需「管理环境变量/密钥」。遇到 403 核对权限，不换身份或扩权。不调用 `app secret`、`app variable`、`apply` 或 `app deploy`。

## 2. 配置凭据

- Verification Token 必填，Encrypt Key 可选，双方须一致。加密后，地址验证和正式通知均须验签、解密，再核对 Token。
- 终端掩码输入，加密创建用 `--encrypt`。Agent 用安全管道 `--from-stdin`，不加密时只传 `verificationToken`，加密时另传 `encryptKey`。明文不得进入聊天、参数、日志或订阅配置。
- 无安全保存位置时不生成，直接提醒：“请先准备密钥库，生成后安全备份并交给接收方。”经授权用安全随机源生成，存仓库外、仅本人可读、不覆盖旧值。告知保存位置，提醒备份并安全交给接收方，不附提交命令。确认接收方已配置相同凭据后再提交。
- 已有组先查 `callback.encryptionEnabled`。已开启不轮换，否则用 `--rotate-encrypt-key` 或 `--from-stdin` 只传 Key，保留原 Token。开启成功后提醒：“请妥善保管 Key，接收方须验签并解密。”

## 3. 提交并核验

- 只对来源应用执行 `event subscription create` 或 `event subscription update`。
- 更新时将最新 `configVersion` 传给 `--expected-version`，只传改动项。`eventSubscriptions` 完整替换，保留其余订阅。移除对象先获同意，再用 `--confirm-removed`。
- 验证失败核对地址、凭据及响应（3 秒内 HTTP 200，JSON 原样返回 challenge），不自行关闭加密或换地址。超时重试复用原 `--client-request-id`、环境、参数、凭据和版本。版本冲突先回读。
- 回读环境、组 ID、订阅、脱敏地址及加密状态。地址验证不代表送达，查投递记录。写测试数据须获授权。
- 人工重试核对通知 ID、状态、权限和重复处理风险，获授权后执行。
