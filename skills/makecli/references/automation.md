# 自动化

定时执行、按条件发送或自定义请求用 `makecli automation`。接收标准记录变更通知用 [事件与回调](event-subscriptions.md)。

## 配置

- 核对后端、租户、`--app` 和 `--appRole`。默认 Beta 也会真实发请求或消息。首次简答，只问当前缺的一项，例如“提醒要发给谁？”
- 接收端未就绪时到此暂停，只请用户在就绪后提供实际地址。不猜地址，不主动提议改造或部署，不跨应用克隆或写入。
- HTTP 认证头用自动化 Secret 的完整引用，如 `Authorization: "{{ _context.secrets.API_TOKEN }}"`。缺少就暂停，只问引用名，不索取明文，不用 `app secret` 或部署变量代替。
- 查 `list` 核对已有规则和接收方，按[规则示例](https://github.com/qfeius/makecli/blob/main/docs/automation.md)准备完整定义。先 `validate`，通过后 `create`，默认停用。只预检时不保存。
- 修改先用 `get` 取完整定义，保留未改的步骤和条件，省略 `status` 保持启停状态。用 `validate --action update` 预检，说明变化及影响。
- 启用或修改已启用规则会影响后续执行。`--confirm` 不能代替用户授权。确认目标和影响后才提交，回读核对。保存超时先按原 key 查，不换 key 重建。

## 排查与恢复

- 只查原因时用 `run list --key <key>`、`run get <runId>`，不重试。先看失败步骤、原目标和已经成功的动作。记录未就绪就等待。
- `run retry` 从失败步骤恢复，沿用原输入、原目标和当前密钥。`run replay` 按当前定时任务配置新建执行，可能重复成功的动作。意图不明先问。
- 用户确认恢复方式和影响后才传 `--confirm` 与唯一 `--request-id`。结果不明时先核对接收方，确认可安全重复才用 `--confirm-uncertain-outcome`。
- 超时或 504 只查执行记录，告知结果未知和请求 ID 后停止。即使已授权本次恢复，也须用户再次确认才可复用原 `--request-id` 和参数重发，不切换恢复方式。
