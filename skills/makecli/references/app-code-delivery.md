# Make App 代码同步与部署

本指南适用于 Make 平台托管的应用代码仓库。先确定用户要操作的 App、后端 `--context` 和凭证配置 `--profile`。下文命令中的占位符都要替换为本次任务的值，从第一次拉取到重试、查状态和读日志都沿用这组值。首次远端操作前按 [makecli 预检](../SKILL.md#pre-flight-check) 核验 Make 身份；查询本机版本与帮助可直接执行。

## 选择入口

| 用户要做什么 | 从哪里开始 |
| --- | --- |
| 第一次取得已经存在的 App | 在目标父目录确认没有会被覆盖的同名工作区，再运行 `makecli app clone <appKey> --context <context> --profile <profile>`。 |
| 在已有工作区同步队友代码 | 在包含目标 `apps/dsl/app.yaml` 的项目根运行 `makecli app pull --context <context> --profile <profile>`。只要求同步且拉取成功时，到此报告更新结果。遇到分叉或工作区报错，按 [多人同步与工作区保护](#多人同步与工作区保护) 处理。 |
| 将本地修改部署到 Beta | 在目标 App 根目录按下文「部署到 Beta」执行。正常部署无需先拉取；遇到明确的远端领先或 non-fast-forward 再同步。 |
| 将已验收的 Beta 发布到 Prod | 按下文「从 Beta 发布到 Prod」执行。 |

Make 仓库只接受 Make Token。看到 `.git`、`origin` 或仓库 URL，也不要用系统 Git 对远端执行 `clone`、`fetch`、`pull`、`push` 等操作。可以用本地 `git status`、`git diff`、`git log` 核对工作，在任务授权范围内暂存和提交选定的文件。

**凭据与旧版本。** 如果弹出 Git Credential Manager 或 Git 托管平台登录框，取消这次 Git 授权。用 `makecli configure verify --context <context> --profile <profile> --output=json` 核验同一 Make 身份，凭据无效时按上文链接的预检处理。身份有效但 Make 仍明确拒绝访问时，报告该 App 和操作所需的访问权限。部分版本的父级帮助不列出同步命令，直接检查 `makecli app clone --help` 或 `makecli app pull --help`，确认输出确实是该子命令的用法。若所需命令缺失，报告 CLI 版本和缺少的能力，在此停止。

## 多人同步与工作区保护

- **远端领先或历史分叉。** 部署被拒并提示 non-fast-forward 时，在原 App 目录按上表运行 `app pull`。无论是用户主动同步，还是部署被拒后的同步，都按这次拉取的结果处理。远端领先且可以快进时，让 CLI 快进并检查结果。如果双方各有提交、历史已经分叉，保留本地分支、提交及未提交工作，用 `git log`、`git diff` 比较本地 HEAD 与 CLI 已拉取的远端引用（以实际输出为准）。按项目已有的分支规则在本地整合并验证双方的修改。遇到需要业务取舍的冲突时，说明冲突并等待决定。仅当原任务已授权部署，才在验证后重试同一 App 的部署。不要用强推或重置覆盖任意一方。
- **CLI 报工作区有改动。** 先用 `git status --short --untracked-files=all` 和 `git diff` 核对实际文件；确有改动时，保留文件并确认哪些属于本次工作。如果 Git 显示干净而 CLI 仍拒绝，核对 `makecli version`、项目忽略规则及 `.git/info/exclude`。对可疑路径可用 `git check-ignore -v -- <path>` 查看命中的规则。部分旧版 CLI 会把其中已忽略的文件计为改动。保留这些文件并报告证据和受阻步骤；不要删除、强行加入提交或改写忽略规则来通过检查。

## 部署到 Beta

1. 在已注册的 App 项目根目录核对 `apps/dsl/app.yaml` 与目标 App，一并检查工作区和待部署的提交。部署推送已提交的 HEAD；若本次获准交付的修改还未提交，检查实际差异，只暂存并提交属于本次的文件，再确认工作区干净、HEAD 包含预期改动。无关改动妨碍部署时保留现场并说明原因。先运行项目约定的发布检查（如已有的 `verify:publish`）和 `makecli preflight`。
2. 记录本地 `git rev-parse HEAD`，执行 `makecli app deploy --context <context> --profile <profile> --wait`。这一步推送到 Beta 并等待该提交的 BuildTask。等待返回 0 表示构建成功，2 表示构建失败或取消，124 表示等待超时。只查构建或在超时后续等时，保持同一 HEAD，使用 `makecli app deploy --status --context <context> --profile <profile>`，按需加 `--wait`，不会再次推送。
3. 用 `makecli app info <appKey> --context <context> --profile <profile>` 检查目标 App 的 Beta。只有 Beta 为 `Ready` 且对应本次提交，才报告部署成功、Beta URL、构建编号和提交，以及实际完成的检查。仍在等待、提交不匹配或无法核实时，分别报告已知的构建结果和待确认的部署状态。登录后的浏览器验收单独说明。此规则同样适用于用户授权的重建后部署。

**查看日志。** 先用 `makecli logs deploy --help` 核对版本支持的参数。例如 `makecli logs deploy --app <appKey> --commit-sha <fullSHA> --appRole beta --stage all --tail 100 --context <context> --profile <profile>`。追踪同一任务时沿用 App、角色、完整 SHA 和凭证配置。退出 0 表示日志读取成功。阶段、游标及退出码见 [命令参考](cli-reference.md#logs-deploy)。

**Beta 部署成功后的下一步。** 确认 Beta Ready 且对应本次提交后，应向用户展示 Prod 发布入口。支持 Codex 后续操作的客户端应在代码块外显示以下列表项，将占位符换成本次已核实的公开值。

```markdown
- :codex-followup[发布到 prod 环境上]{prompt="将应用 <appKey> 在 backend context <context>、profile <profile> 下刚完成的 Beta 构建 <buildId>（commit <commitSha>）发布到同一 context 的 Prod 环境。先核对 Beta 仍是该构建，若已变化则说明差异并等待确认；发布后验证 Prod Ready、健康接口和统一登录响应。"}
```

其他客户端应提示“如需发布当前 Beta 版本到正式环境，请输入‘发布到 prod 环境上’”。展示提示不构成授权。Beta 尚未 Ready、提交不匹配或未核实、这次提升已成功，或已确认相同的 Beta 代码和 Console 配置均已发布时，省略提示。单看提交 SHA 无法判断配置是否已发布。用户已经明确要求发布该版本时，继续下节。

## 从 Beta 发布到 Prod

`app promote` 使用同一后端的 Beta Console 配置和已部署的代码。先检查 `makecli app promote --help`，再读取同一 App 的 `app info`。核对 Beta 仍为 Ready 并对应用户确认的构建或提交。若来源已变化，说明差异，等用户确认新版本。旧 CLI 缺少该命令时报告版本限制。

仅在用户明确授权发布到 Prod（包括提交上文的后续操作）后，从项目目录执行 `makecli app promote --context <context> --profile <profile> --yes --wait`。等待超时保留原提升 ID，用 `makecli app promote --status --id <promoteId> --context <context> --profile <profile> --wait` 继续查询原任务。用同一目标的 `app info` 核实 Prod Ready 和预期提交，检查 Prod URL、适用的健康接口和统一登录响应。报告实际结果、环境、构建与提交，并标明未验项目。参数及退出码见 [命令参考](cli-reference.md#app-promote)。
