# Make App 代码同步与部署

本指南适用于 Make 平台托管的应用代码仓库。先确定用户要操作的 App、后端 `--context` 和凭证配置 `--profile`。下文命令中的占位符都要替换为本次任务的值，从第一次拉取到重试、查状态和读日志都沿用这组值。首次远端操作前按 [makecli 预检](../SKILL.md#pre-flight-check) 核验 Make 身份；查询本机版本与帮助可直接执行。

`makecli skills read` 只读二进制构建时的快照。Agent 应从当前已安装的 makecli Skill 目录打开本指南。遇到旧 runtime、内嵌示例或 CLI 输出与本指南不一致时，以本指南判定结果，以本机子命令帮助确认参数；不得沿用旧入口的无锁 Prod 发布命令。

只分析已有快照时，按下文对应的构建、部署、日志或 Prod 发布规则核对证据，跳过提交、推送和在线查询。快照可以证明当时的状态，要确认是本次推送的结果还需核对推送回执。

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
2. **留存推送回执。** 先用 `git rev-parse HEAD` 记录获准交付的完整 SHA（`expected_sha`），用 `makecli whoami --context <context> --profile <profile> --output json` 核对 `tenant.id`。从项目与 App 元数据确认项目键 `app_key`、实际 Beta 键 `beta_app_key`，记录已知配对。执行 `makecli app deploy --context <context> --profile <profile> --wait`。保存本次成功推送的项目键、完整 SHA 和实际 Beta 键（`receipt_app_key`、`pushed_sha`、`receipt_beta_key`）。带完整回执的 CLI 在 `Push completed` 行给出项目和 SHA，下一行的 `app info` 给出 Beta 键。要确认本次推送归属而旧 CLI 回执不全时，在同租户的部署管理中选择实际 Beta，按**能关联到本次推送**的构建或仓库回执核对项目、目标键、完整 SHA 和所需编号。只有本地 HEAD、短 SHA 或「最新构建」时，报告本次推送目标未核实。预期与回执不符时停止。
3. **看构建。** `--wait` 退出 0 表示所返回的 BuildTask 成功，2 表示构建失败或取消，124 表示等待超时。HEAD 仍对应本次推送时，可用 `makecli app deploy --status --context <context> --profile <profile> --output json` 只读查询。单次查询退出 0 表示读到快照。核对 `BuildTask.appKey`、`environment`（Beta 或 `preview`）、`commitSha`、`id` 和 `status`。受测 CLI 不输出 `orgId`。构建归属用 `whoami` 的 `tenant.id` 和按该租户限定的任务查询核实；旧 CLI 的结果需用同一租户的推送或构建回执补证。尚无部署记录也可报告已核实的构建结果。部署验收另核独立记录的 `deployment.tenantID`。证据冲突时报告「该构建未核实」。`--status --wait` 按目标和 SHA 轮询，同一 SHA 重建可能返回新编号；用户指定构建时保留原编号。HEAD 已变时按原回执查日志与部署记录。旧终端的 `Deployed`、BuildTask 的 `SUCCESS / DEPLOY` 和 URL 都不能单独确认 Beta 就绪。
4. **看 Beta 部署。** 只有 Beta 为 `Ready` 且对应本次提交，才报告部署成功。先用 `makecli app info --help` 查能力。支持角色查询时，执行 `makecli app info <betaAppKey> --appRole beta --context <context> --profile <profile> --output json` 读取推送回执上的实际 Beta，CLI 将结果放在 `deployment.preview`。按推送前已确认的项目类型选取下面的输入。只有聚合总览时按下列示例核对。支持角色查询却读到聚合数据时，不能用它填充独立记录。

**版本一致性。** Beta、Prod 和人工核验都适用。仅对 Ready 追加核对。若 `activeRelease`（实际生效版本）和 `desiredRelease`（目标版本）均非空却不一致，或非空字段不是字符串，报告「部署未核实」，重新核对部署记录，停止后续发布。Pending 和 Failed 仍按原状态报告。旧回包缺少版本字段（含 null 或空字符串）时沿用其余验收条件。

**旧版聚合总览（如 CLI 0.5.26）。** `makecli app info <appKey> --context <context> --profile <profile> --output json` 的 `deployment.preview` 对应同源表格的 `beta` 行。表格不显示构建编号，单凭表格无法确认指定构建。

- 例如同一环境、租户 T1 下，`deployment.tenantID` 为 T1，`app.key` 和 `deployment.appKey` 均为 `orderdemo`，`app.meta.appRole` 为 `prod`，`app.meta.pairAppKey` 为目标 Beta 键 `orderdemo_beta_`。核对 `BuildTask.appKey` 为该 Beta 键，环境为 beta 或 preview，`id` 为 6102，`status` 为 SUCCESS。若 `deployment.preview` 为 Ready、`buildTaskID` 为 `"6102"`，两份记录的完整 `commitSha` 均匹配目标提交且无版本冲突，可报告「快照显示该配对 Beta 的 #6102 已就绪」。
- 离线分析不要求项目目录或凭证，结论限于快照时点。角色、租户、配对或目标提交无法核实，指定的构建编号缺失或不符，或证据冲突时，只报告已核实部分，需在同租户部署管理中选择实际 Beta 补证。聚合结果不得作为独立 Beta 输入或 Prod 发布来源。

**独立 Beta 记录。** 示例从标准输入依次读取 Prod、Beta 两个 JSON 值，例如用 `cat prod.json beta.json` 传入。部署租户填入 `tenant_id`。按提交验收时留空 `requested_build_id`，指定某次构建时填原始编号。CLI 的部署记录用十进制字符串表示 `buildTaskID`。缺少 jq 时按相同条件逐项核对。

- **从逻辑 Prod 项目推送，或准备提升到 Prod。** 用 `makecli app info <prodAppKey> --context <context> --profile <profile> --output json` 读取原 Prod，与独立 Beta 记录核对双向配对。两次查询都须成功。失败或改配时不能改称「直接 Beta」。
- **项目键就是本次推送的实际 Beta，只验收这个 Beta。** 第一份输入使用 JSON `null`，无需读取 Prod。将 `prod_app_key` 填为 Beta 元数据的配对键，独立 Beta 的配对键缺省、为 JSON `null` 或为空字符串时留空。仍须匹配推送回执、租户、Beta 角色、完整 SHA 和所需编号。此路径只确认 Beta，发布提示需要另行取得双向配对证据。

```bash
jq -s --arg app "$app_key" --arg prod "$prod_app_key" --arg beta "$beta_app_key" --arg tenant "$tenant_id" \
  --arg receiptApp "$receipt_app_key" --arg receiptBeta "$receipt_beta_key" \
  --arg expected "$expected_sha" --arg pushed "$pushed_sha" --arg build "${requested_build_id:-}" '
  if length != 2 then error("需要 Prod 与 Beta 两份查询结果") else . end |
  .[0] as $p | .[1] as $b |
  ($prod != "" and $prod != $beta and $p.app.key == $prod and ($p.app.meta | .appRole == "prod" or (has("appRole") | not))
    and $p.app.meta.pairAppKey == $beta and $b.app.meta.pairAppKey == $prod
    and ($p.deployment == null or ($p.deployment.tenantID == $tenant and $p.deployment.appKey == $prod))) as $paired |
  ($p == null and $app == $beta and
    (if $prod == "" then ($b.app.meta | .pairAppKey == null or .pairAppKey == "")
     else $prod != $beta and $b.app.meta.pairAppKey == $prod end)) as $directBeta |
  (if $tenant != "" and $beta != "" and ($paired or $directBeta) and ($app == $prod or $app == $beta)
      and $receiptApp == $app and $receiptBeta == $beta and $b.app.key == $beta and $b.app.meta.appRole == "beta"
      and $b.deployment.appKey == $beta and $b.deployment.tenantID == $tenant and $b.deployment.production == null
      and ($expected | length == 40 and (test("[^0-9a-f]") | not)) and $expected == $pushed
   then $b.deployment.preview else null end) as $record |
  ($record.buildTaskID // "") as $id |
  ($id | if type == "string" then test("^[1-9]") and (test("[^0-9]") | not)
    and (length < 19 or (length == 19 and . <= "9223372036854775807")) else false end) as $validID |
  ([$record.activeRelease, $record.desiredRelease] | map(select(. != null and . != ""))) as $releases |
  ($record.status == "Ready" and ($releases | any(type != "string") or (unique | length > 1))) as $releaseConflict |
  ($record.status == "Ready" and ($releaseConflict | not) and $record.commitSha == $pushed
    and ($build == "" or ($validID and $id == $build))) as $ready |
  {update: $b._notice.update, projectUpdate: $p._notice.update, status: $record.status, commitSha: $record.commitSha,
   buildTaskID: $record.buildTaskID, releaseConflict: $releaseConflict, betaReadyForTarget: $ready,
   prodSourceBuildID: (if $ready and $paired and $validID then $id else null end)}'
```

读取 `betaReadyForTarget`。`releaseConflict` 为 true 表示版本冲突或字段类型异常，按上文「版本一致性」处理。报告目标 App、实际 Beta、完整 SHA、可用的 Beta URL 和实际构建编号（`#<buildTaskID>`）。仅在记录的提交和所要求的编号都匹配时，才把 `Pending` 或 `Failed` 归给本次部署，例如「构建成功，Beta 部署中」。旧提交或其他编号即使 Ready，本次部署仍待确认。证据缺失或过滤出错时，报告「部署未核实」。就绪后按验收范围检查入口和健康接口，登录后的浏览器验收单独说明。

**查看日志。** 先用 `makecli logs deploy --help` 核对版本支持的参数。例如 `makecli logs deploy --app <appKey> --commit-sha <fullSHA> --appRole beta --stage all --tail 100 --context <context> --profile <profile>`。追踪同一任务时沿用 App、角色、完整 SHA 和凭证配置。退出 0 仅表示日志读取成功。旧 CLI 的日志 JSON 中 `commitSha` 可能只是请求参数回显，不能证明日志归属。将日志实际任务编号（如 stderr 的 `Build: #6102`）与已核实的 BuildTask 对照。应用、环境、完整提交或任务编号不符时停止归因；无法关联时标明「日志归属未核实」，到部署管理按原任务核对。阶段、游标及退出码见 [命令参考](cli-reference.md#logs-deploy)。

**Beta 部署成功后的下一步。** 只有 `prodSourceBuildID` 有值且本机 `makecli app promote --help` 同时列出 `--build-id` 和 `--commit-sha`，且没有已知的服务端锁定能力缺口时，才提示用户发布这次已确认的 Beta 构建。缺少构建编号时仍可报告已核实的代码 Ready。支持 Codex 后续操作的客户端应在代码块外显示下项，把键、目标、编号和完整 SHA 替换为本次验收值。

```markdown
- :codex-followup[发布到 prod 环境上]{prompt="将 <betaAppKey> 的 Beta 构建 #<buildId>（完整 SHA <commitSha>）发布到配对的 <prodAppKey>，使用 backend context <context>、profile <profile>。发布前复核配对并锁定此编号和提交，来源变化则停止。发布后核实 Prod Ready。"}
```

其他客户端应提示用户可确认发布同一目标、编号和完整 SHA。展示提示不构成授权。这次提升已成功，或已确认该 Beta 代码和 Console 配置都已发布时，省略提示。仅凭 SHA 无法确认配置是否已发布。

## 从 Beta 发布到 Prod

先复核同一租户、原 App 配对和上次已确认的 Beta Ready、构建编号、完整 SHA，确认要一同发布的 Beta Console 配置。来源变化或编号缺失时停止，不能把新构建当成已授权版本。旧 CLI 缺少 `--build-id` 或 `--commit-sha` 时停止自动发布；服务端不支持按来源锁定时也停止，不改用无锁命令。

仅在用户明确授权发布该版本到 Prod 后，从原项目执行 `makecli app promote --build-id <buildId> --commit-sha <fullSHA> --yes --wait --context <context> --profile <profile> --output json`。保存原发布回执和 `promoteId`。

**只查已有发布或超时续查。** 沿用原编号，不重新发起发布。`--wait` 的 JSON 只给出最后一次结果，无法核对中间轮询的任务编号。逐次核验用 `makecli app promote --status --id <promoteId> --context <context> --profile <profile> --output json` 单次查询，退出 0 只表示查询成功。每次查询先确认返回的 `promoteId` 与原回执或请求的编号完全一致。编号缺失或不符时，即使显示 SUCCEEDED 也报告「原发布任务未核实」，不得重新发起发布。编号匹配但仍在进行时，按原编号稍后续查。

**核验 Prod。** 确认任务为 `SUCCEEDED`，`sourceBuildTaskId` 匹配已授权的 Beta 构建编号，保留本次生成的 `productBuildTaskId`。先查 `makecli app info --help`，支持 `--appRole` 时才用 `makecli app info <prodAppKey> --appRole prod --context <context> --profile <profile> --output json` 读取 `deployment.production`。不支持时到同租户的部署管理中选择实际 Prod，不用聚合总览代替独立记录。

两种方式都要核对原租户、实际键和配对，确认 Prod 为 Ready、完整 SHA 与授权一致、`buildTaskID` 与该 `productBuildTaskId` 相同。按完整十进制编号核对字符串与数字表示，避免转换为浮点数后丢失精度，不能把 Beta 编号当成 Prod 编号。版本冲突或无法核实上述证据时报告「Prod 部署未核实」。再检查 Prod URL、适用的健康接口和统一登录响应，标明未验项目。参数及退出码见 [命令参考](cli-reference.md#app-promote)。

## 交付排障

| 现象 | 怎么核对和报告 |
| --- | --- |
| ④ 构建失败，或镜像已出却没有部署 | 从该 BuildTask 的构建日志找第一条错误。若 INSTALL 提示 `neverBuiltDependencies` 与 `onlyBuiltDependencies` 互斥，先对照仓库和构建环境提供的 pnpm 配置。若镜像已生成，核对项目约定交付的 UI 或 Service 产物是否被平台识别，再查对应的部署事件。明确停在哪一步。 |
| ⑤ 配置已保存，Service 启动仍缺变量 | 仅在本次实际执行了「应用配置」后，才单独核验配置生效。在 Console 选中同一 App 和目标环境，对照本批条目的「已生效／未生效」、应用结果及页面显示的最近应用时间。区分本批与应用后新保存的修改。只做了保存就报告「已保存、未应用」；应用中、失败或无法确认本批结果时，如实报告。单纯交付代码无需应用配置。Service 反复重启时读第一条启动错误，区分变量缺失和已注入但格式无效；重试可能复用旧快照，只记录变量名和错误类别。 |
| ⑥ 页面阶段与实际故障不符 | 用同一 App、环境、提交和任务编号，对照构建日志、部署事件、对应 Service 实例的启动日志。前两项可从上文的 `logs deploy` 查看，启动日志从有权限的运行日志入口查。页面停在 UI 更新但 Service 已退出时，以启动首错定位；若 BuildTask 长期 RUNNING、对应 Job 却已消失，保留时间和任务编号交平台核查。缺少日志或证据冲突时标明待确认的阶段。 |
| ⑦ Beta 已就绪，发布 Prod 返回 403 | 记录 Prod 发布被拒，分别核对当前 Make 账号、租户、目标 App 和该账号的正式发布权限。用户同意发布和账号具备权限是两个条件。授权看似正确仍被拒时，把脱敏错误、时间和可用的请求或任务编号交给权限维护者核查。 |
