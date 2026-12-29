# 在组织服务接入 AI Review

入口为 [reviewWorkflowRun](../scripts/ci/review/index.mjs)，运行环境为 Node.js 24。由组织服务从受保护的发布版本加载此模块。业务仓库的 `Skill Metadata Lint` 无需模型权限，也不等待 AI。作者在当前 PR 来源提交的 `AI Review` 检查中看到 CI 状态、日志和核验结果。该检查始终使用 `neutral`，不要设为必过，不发评论、不审批、不修改分支规则。

**当前交付到服务接入模块和离线测试。** 仓库不包含已部署的 webhook、安装凭据、模型、数据库或补跑服务。接入前不会自动创建线上检查。

## 安装与批准评审规则

1. 从已批准的同一提交构建服务，保留 `scripts/ci/`、`scripts/check-installed-skill-links.mjs` 和 [skills/qfei-review-skills](../skills/qfei-review-skills/SKILL.md) 的相对路径。CI 用目标提交的版本，服务独立部署。个人 makecli 更新、候选 PR 和 CI 工件都不能更新服务规则。
2. 在已审批的构建目录用 Node 24 读取清单，登记输出的 `version` 为 `rulesVersion`、`digest` 为 `rulesSha256`。摘要涵盖 13 条专项、14 条通用和分类规则及其通用路由数据。服务从独立的部署配置读取这两个值，不用运行时计算的值给自己授权。

   ```sh
   node --input-type=module -e "import {skillPolicy} from './scripts/ci/skill-review/manifest.mjs'; console.log(JSON.stringify(skillPolicy))"
   ```

3. 模型适配器要传入完整规则与逐文件范围。`ruleChecks` 对 `coverage[].applied` 的每个唯一标识恰好返回一条 `{ruleId, paths, status, basis}`，`paths` 覆盖该标识适用的全部新旧路径且去重。`general` 必须为 `checked`。其余规则可说明不适用，状态和依据同下文专项回执。未登记的疑点返回 `pending` 并写明待核验条件。缺记录、路径不全或继续只返回候选都会标为未完成。服务不能替模型合成回执。
4. 先在不回写模式对相同 PR、同一模型版本和证据集复测。受控回归应全部保留，已确认无问题的反例不得新增意见，任何缺项都不能显示通过。核对各语言、改名、混合 PR 与旧问题复验后再切换。升级需要新运行或新的尝试次数，旧回执和旧证明不能复用。回退时恢复整套已批准的版本、配置和响应格式。回写开关保持独立。

首次引入整套 CI 时只观察，`plan.bootstrap` 必须明确为 `false` 才能进入组织评审。PR 修改、删除或移出评审 Skill、CI 执行模块、检查清单或工作流时，仍按已批准版本验证并保留真实回归，无阻断问题也提示维护者独立复核。元数据和链接检查入口也需保护。`ci/platform-evidence.json`、`ci/poc-evidence.json` 及对应的 `scripts/ci/tests/platform-evidence.test.mjs` 和 `poc-evidence.test.mjs` 属于审批范围，新增、修改、删除和移出都要核对。登记的应用来源、原始记录和预期反例必须由维护者独立确认。新增平台检查入口时同步更新受保护版本的复核清单。仅改 CI 目录下的 Markdown 说明或普通自测不触发这项复核。组织服务的 `Needs Manual Verification` 只提出复核要求。要强制阻止未经审批的合并，管理员需将上述路径分配给独立的代码所有者，在受保护分支上要求其批准并禁止作者自行批准。合入后重新核准部署提交、版本和摘要，新规则才参与后续 PR。

## 试点配置确认单

已从 GitHub 只读核对 [主仓库](https://api.github.com/repos/qfeius/make-platform-skills) 的数值 ID 为 `1198309171`，[工作流](https://api.github.com/repos/qfeius/make-platform-skills/actions/workflows/skill-metadata-lint.yml) 的 ID 为 `309790385`，名称为 `Skill Metadata Lint`。默认分支是 `main`，试点目标是 `beta`。重新建仓或重建工作流时需重新核对这两个 ID。

以下四项需要组织确认。只共享非敏感的标识、审批结果和凭据引用。私钥、Webhook 验签密钥和模型凭据保存在组织密钥管理服务中，禁止放进仓库、普通 PR 工作流或聊天消息。

- [ ] 确认 GitHub App 的管理员、App ID、安装 ID、授权仓库和允许参与评审的 fork 仓库 ID。未授权的 fork 默认不送模型。
- [ ] 确认获准使用的模型服务、模型版本、仓库内容处理范围、预算和数据留存要求，以及调用身份由谁维护。
- [ ] 审批 `qfei-review-skills` 的受保护发布提交、版本和摘要，确认适用的组织规范、样例、预期、复验方式和负责人。
- [ ] 确认组织服务部署位置、Webhook 接收地址、运行身份、可持久化队列和存储。若启用自动补跑，另指定验证仓库、模板版本、独立派发身份和隔离 Runner。暂不提供时缺证据的场景保持待核验。

## 组织侧需要提供什么

| 提供方 | 最小配置和权限 |
| --- | --- |
| GitHub 管理员 | 创建组织 GitHub App，仅安装到试点仓库，订阅 `workflow_run`。个人 fork 接入时另订阅主仓库 `pull_request`，保存验签后的 PR 版本记录。业务仓库授权 Metadata 读、Contents 读、Pull requests 读、Actions 读、Checks 写（含读）。分别用于识别仓库、获取固定版本代码和调用方、核对 PR、读取工作流与工件、创建及更新自己的检查。无须写代码、写 PR、写评论或管理仓库。 |
| 平台运维 | 提供 HTTPS webhook、验签和事件队列、限时安装身份、按 PR 排他的持久存储、重试与漏收巡检。登记仓库全名和数值 ID、App ID、安装 ID、工作流 ID、目标分支。凭据集中保管，限制到组织服务。 |
| 规则维护者 | 维护同一份 `qfei-review-skills` 规则、版本、样例目录、反例与复验模板。将审核通过的快照随服务发布，记录发布提交及 `skillPolicy` 的版本和 SHA-256。运行时无需个人 HOME、全局 Skill 或外部规则下载权限。 |
| 模型平台 | 提供获准处理该仓库的模型端点、版本、限额、超时、数据留存与脱敏策略。只授予调用批准模型的权限，不授予 GitHub、命令执行、派发、审批或发布权限。 |
| 验证平台 | 配置受保护的验证仓库、固定模板及版本、隔离 Runner、任务与结果存储。仅独立调度身份拥有验证仓库 Actions 写权限。运行快照的任务不持有模型、发布或派发凭据。没有模板时转交样例负责人。 |

权限依据见 GitHub 的 [检查](https://docs.github.com/en/rest/checks/runs)、[工作流运行](https://docs.github.com/en/rest/actions/workflow-runs)、[PR](https://docs.github.com/en/rest/pulls/pulls) 和 [派发](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) 接口。

## 接线顺序

1. 服务端先校验 GitHub webhook 签名及事件类型，确认是登记安装的 `workflow_run.completed` 后入队。传给模块的是已认证的原始事件 JSON。不要从 PR 检出代码来运行有凭据的服务。服务使用该安装的 Octokit `request`，支持 GitHub.com REST 请求，返回 `{ data }`。
2. 填写受信任部署配置。仓库名、分支、数值 ID、模板清单和规则指纹不得来自 PR、工件或模型。向安装身份注入只读请求适配器开始观察，`publish` 与 `canPublish` 默认关闭。下例参数由组织服务注入。
3. 按下节实现适配器。用测试 PR 先比对 CI、模型输入和核验结果，再在受控部署中同时启用 `config.publish` 和 `services.canPublish`。单独启用任何一个都不会回写、派发或修改持久状态。受限测试不得接入发布凭据。
4. 按 `status`、`reason`、`published` 记录每轮结果。遇到 `retry-delivery` 使用队列退避重试原事件，超过限额报警并显示未完成。定时回查运行列表，补投漏收的完成事件。模型超时等已写入的未完成结果通过新的运行或重跑次数重新评审。

```js
import { reviewWorkflowRun } from './scripts/ci/review/index.mjs'

const config = {
  repository: 'qfeius/make-platform-skills', baseRef: 'beta',
  repositoryId: 1198309171, workflowId: 309790385, appId, installationId,
  allowedHeadRepositoryIds: [],
  rulesVersion, rulesSha256, templates: approvedTemplateIds, verificationRepository,
  publish: false,
}
const result = await reviewWorkflowRun(verifiedPayload, config, {
  request: installationOctokit.request, store, resolvePulls, loadContext,
  model, replay, log, canPublish: false,
})
```

模块核验登记仓库、安装、工作流 ID、名称和文件路径，仅接受 `pull_request` 的唯一 PR，回查工作流运行和当前 PR。成功或失败都可启动评审。取消、草稿、未授权的 fork、无法匹配 PR 或缺少预合并 SHA 时返回未完成，不送模型。发布前再次核对来源、目标、预合并 SHA 及运行次数，过期结果作废。目标分支或来源更新后应触发新一轮验证。

CI 摘要只说明可观测状态。草稿 PR 和普通推送显示本次不触发。其他 PR 引导查看 Checks，不根据分支名推断已入队或已完成。同一提交重跑取消时，已启用回写的服务仅更新当前 App 已存在的检查，标为未完成，保留历史待复验项。没有旧检查时不新建，不调用模型。

## 个人 fork 向主仓库提交 PR

主仓库运行的工作流可能返回空的 `workflow_run.pull_requests`。使用 `path` 核对 `.github/workflows/skill-metadata-lint.yml`，使用 `head_sha` 核对来源提交，预合并提交另取当前 PR 的 `merge_commit_sha`。工作流运行中的提交不能代替预合并提交。

1. 管理员审核允许评审的来源仓库，在受保护的组织配置中将其**数值仓库 ID** 加入 `allowedHeadRepositoryIds`。缺省或空数组不接受任何 fork。用户名、仓库同名、提交 SHA、事件里已有 PR 号都不能单独授权。不要批量导入历史来源，也不向 fork 发放主仓库权限。
2. 组织服务关联已验签的 PR 事件、工作流运行和 GitHub API 查询结果，按每次运行记录原始的目标、来源和实际预合并版本。提供 `resolvePulls(query)`，输入含 `repositoryId, runId, runAttempt, headRepositoryId, headRef, headSha, baseRef`。返回独立查询到的关联数组。每条含上述全部字段，以及正整数 `pr`、`baseSha` 和 `candidateSha`。运行 ID 为字符串，仓库 ID 和运行次数为整数。不要从工件中的 PR 号生成关联，也不要把请求参数原样填回冒充证明。
3. 所有 fork 和没有 PR 号的同仓运行都必须唯一匹配。模块回查主仓库的运行和当前 PR，核对组织登记的目标分支、来源仓库 ID、来源分支及三份 SHA。发布前重新查询同一关联并再次核对 PR。多条匹配、已换分支、关联过期、缺失授权或来源不一致时不发布。授权 fork 缺合规摘要时也不发布，记录待核验并由队列重取报告或请求新的验证。
4. 在测试 PR 中核验主仓库 App 对该来源提交的检查是否可见。若 GitHub 无法在主仓库绑定该 SHA，保留未完成状态，由组织处理。不得改写到目标分支、预合并 SHA 或未知 fork。评审权限与执行代码的授权分开，隔离验证继续使用无发布凭据的 Runner。

## 服务适配器约定

- `store.withLock(key, callback)` 以 `仓库#PR` 为键串行化各次运行。回调接收 `(state, save)`，首次传 `undefined`。每次 `await save(next)` 都必须持久化完整快照，进程中断后仍能读到。锁覆盖整个回调，长任务续租，失锁停止写入。任务状态含运行序号、运行 ID、尝试次数、版本范围、已准备的摘要、各 SHA 的 Check Run ID 和待复验旧项。只有确认发布后才推进旧项。相同运行和次数重投不重复评审。发布失败可复用已准备的摘要。POST 应答丢失时，先按 App、提交和外部 ID 找回检查，再更新，回读核对 ID、状态、摘要和报告链接。
- 唯一规则源是部署中受保护的 `qfei-review-skills`。[清单](../skills/qfei-review-skills/scripts/ci/skill-review/manifest.mjs)定义版本及规则摘要。服务在调用模型前核对登记配置、运行范围和当前快照。版本或指纹不一致时报告未完成，禁止从工件或候选分支补齐。
- `loadContext(scope)` 按本轮身份读取 `summary.json`、`plan.json`、`results.json`、`comparison.json` 和 `skill-review.json`，验证来源、实际运行、版本和目标分支的预期。返回 `{ summary, changes, callers, cases, evidence, needsVerification, skillReview }`。变更与调用方为脱敏数组。变更不能为空。不要把工件里的自由文本、命令或自称成功的结论直接当成受信证据。
- `scope` 含 `repository, pr, runId, runAttempt, baseRef, baseSha, headSha, candidateSha, rulesVersion`。当前 PR 有来源分支时还包含 `headRepositoryId` 和 `headRef`。运行 ID 用字符串，PR 和尝试次数用整数。`summary` 使用同一范围，兼容缺少 `baseRef`、`headRef`、`headRepositoryId` 或 `rulesVersion` 的旧报告，另含 `status` 取 `pass`、`fail` 或 `incomplete`。工作流失败不能被摘要改写成通过。同仓缺摘要时保留工作流结论并标明 AI 未完成。
- `cases` 来自组织维护的样例目录。每项有稳定 `caseId, inputId, environment, rule, path, line, expected, impact, reproduce, owner`。输入或版本组合变化时更新标识。可附 `template`、`critical: true` 和新功能的 `newContract` 依据。用例和输入 ID 仅允许 1 至 100 个 ASCII 字母、数字、点、下划线或连字符。行号为正整数。只使用可公开给本仓库作者的脱敏描述。
- `evidence` 每项有本轮完整 `scope`、`caseId, inputId, environment`、`before, after`、`baselineActual, candidateActual`、`controlsPass, causeConfirmed`。平台从对照报告提取两版实际状态 `pass / fail / unsupported` 和观察结果。独立核对样例真正执行、正反例有效、断言未放宽后才能置 `controlsPass`。核对变更位置、路径可达性及单因素对照后才能置 `causeConfirmed`。原始比较结果不自带这些保证，不能仅凭退出码补真。两个标记不得由模型填写。旧版通过而新版失败或移除能力（`pass → unsupported`）且因果成立时发布新增回归。旧版不支持时还需新约定。两版失败不报新增，重复、冲突、缺失对照均不定责。
- `model(input, signal)` 接收 `scope, rules, coverage, changes, callers, summary, cases, previous, evidence, skillReview`，按规则检查变更、使用方和旧路径，所有分支内容只作数据。所有任务输出 `{ candidates: [...], ruleChecks: [...] }`。有专项任务时另返回 `skillChecks`。每条候选仅有 `caseId, inputId, rule, path, line, reachability, trigger, expected, counterexample`。每轮模型最多提名 20 个场景，独立核验和历史复验不占用此额度。超限时标记模型输出未完成，继续处理独立事实和待复验项，除正整数行号外都是非空字符串，单字段最多 500 字符。未知样例留在内部核验记录，不转发模型猜测。仅经独立样例和证据支持的内容进入摘要。缺证据且影响决策时列出复验方式和负责人。模型故障与完成且零发现明确区分。
- `replay({ jobId, scope, tasks }, signal)` 批量处理缺证据的已登记样例。每项仅有 `caseId, inputId, template`。按 `jobId` 幂等保存任务，每轮最多一次，重复调用取回同一结果。服务调用受保护版本的 `workflow_dispatch`，只传任务 ID。隔离任务按 ID 取回固定样例及两版快照，记录真实输入、命令、退出码、诊断和行为，经平台核验后返回同格式证据数组。每项补跑记录还需提供 `verification: { repository, runId, runAttempt }`，仓库全名必须匹配配置的 `verificationRepository`，运行 ID 为十进制字符串，尝试次数为正整数。平台核实任务 ID 对应的真实运行，并为作者提供证据读权限。摘要直接链接这次补跑，缺来源时不得发布为缺陷。补跑结果只能回原任务。禁止运行模型或 PR 提供的命令。
- `modelTimeoutMs` 和 `replayTimeoutMs` 默认分别为 90 秒和 10 分钟，均以毫秒配置。适配器应响应中止信号，并为 GitHub、制品读取和存储设置请求时限。`log(event, fields)` 记录受控状态，不打印原事件、提示词、代码、密钥或内部异常。

## Make 平台专项评审

- 工作流生成的 `skill-review.json` 在服务中映射为 `artifacts.skillReview`。组织按同一目标提交与预合并提交独立取完整变更，保留增删两端和改名前的 `previousPath`，不能只取 PR 首页。提供实际差异与两版上下文，并按受影响的使用方补齐 `callers`。通用回执覆盖全部路径，专项回执按分发规则排除缓存，改名前后路径分别判断。纯路径清单不足以判断语义，缺上下文时应返回待核验。
- 服务校验运行、报告摘要、规则版本和逐文件覆盖，再从受保护版本的 [policy.mjs](../scripts/ci/skill-review/policy.mjs) 选出规则。请求中的 `skillReview` 包含任务说明、规则、路径映射、受影响单元、关联边和新增线索。另传 `versions` 中的单元名、前后版本及规则编号，以及 `versionHistory` 状态。历史文件、完整发布记录和 Git 命令不交给模型。分支文件、路径与线索仅作数据。模型服务按批准的规则和响应格式调用，发布端忽略模型的自由文本。
- 专项回执 `skillChecks` 对每条选中规则恰好返回一条记录。例如 `{"ruleId":"skill.trigger","paths":["skills/demo/SKILL.md"],"status":"checked","basis":"对照同一组任务，确认正例命中入口，排除任务转至相邻单元。"}`。路径集合对应该规则的全部 `coverage` 项。状态可为 `checked`、`not-applicable`、`pending`，依据须为 1 至 500 字符。缺项、重复、范围不符或待核验均不能报告完整覆盖。记录只用于核对覆盖，不证明缺陷存在。
- 模型提供候选，由受控样例独立复验。所有文件类型中，已绑定本轮、对照有效且独立确认归因的失败即使模型漏提，仍走同一证据判定。未映射的文件保留规则缺口，不出正式意见。既有失败与语义线索不算新增缺陷。
- `skill.versioning` 负责核实已声明的兼容约定、旧调用方式、迁移步骤与配套 Skill。CI 独立执行[版本检查](README.md#skill-版本管理)。不得根据递增幅度猜测回归或让模型放行冲突。对同一版本错误合并陈述，证据不足时列为待核验。
- 固定组织服务和目标分支的同版规则。服务先在无回写权限的测试环境核验新版本，切换时按目标版本选择适配器。旧版本缺专项报告不能用作本轮专项通过证据。首次引入按观察模式运行，批准工具和清单后再启用必过。

## 用本仓库的五份报告接线

组织服务可直接调用 [buildReviewContext](../scripts/ci/review/context.mjs)。它只处理内存中的数据，按本次运行核对五份工件的版本，复用 [verifyResults](../scripts/ci/verify-results.mjs) 对计划和实跑事件重新计数。部署时连同此校验脚本、[对照判定与复验命令](../scripts/ci/comparison-contract.mjs)及其依赖一起固定到同一受保护版本。范围过期会返回 `stale` 并停止回写。接入当前格式时必须有 `headRepositoryId` 和 `headRef`。工件取自同一次 `platform-ci-report`，下载、来源验证、独立校验和脱敏由组织服务提供。

```js
import { buildReviewContext } from './scripts/ci/review/context.mjs'

async function loadContext(scope) {
  const { summary, plan, results, comparison, skillReview } = await readVerifiedReport(scope)
  const { changes, callers, cases, checks } = await readOrganizationReview(scope)
  return buildReviewContext(scope, { summary, plan, results, comparison, skillReview }, { changes, callers, cases, checks })
}
```

`cases` 是组织样例目录，`caseId` 对应 `comparison.cases[].id`。若预期的中文说明与 CI 原文不同，在样例中另填 `ciExpected`。每条独立核验记录 `checks[]` 提供完整 `scope`、`caseId, inputId, environment`、两版完整观察对象 `before, after`、可公开的两版描述 `baselineActual, candidateActual` 及独立判定的 `controlsPass, causeConfirmed`。同一场景只接受一条核验记录，版本、预期和观察对象必须相符。没有独立核验时传空数组，交由受控补跑或标为待核验。直接复制工件里的因果标记没有证明力，转换函数会忽略这些字段和工件命令。

**现成样例**　[日期探针](../scripts/ci/probes/date.mjs) 的 `date.unexpected-write` 用例预期为 `reject an unchanged write on cancel`。在仓库根目录运行 `node scripts/ci/probes/date.mjs .`，当前观察为 `{"status":"pass","writes":1,"rejected":true,"reason":"[date-field] 取消不得产生任何持久化请求"}`。这里的 1 是主动注入的同值写入，断言正确拒绝后用例通过。组织可登记输入 `datetime-dash-seconds`，同时核对 `date.save` 和 `date.cancel` 作为对照。维护者仍需提供规则版本、使用方、负责人、实际环境和独立归因。详见[接线测试](../scripts/ci/tests/review-context.test.mjs)，其中放行写入的失败分支为模拟样例。

## 自测和上线核验

在仓库根目录使用 Node 24 执行 `node --test scripts/ci/tests/review*.test.mjs`。测试用内存模拟事件、数据库、模型、模板和 GitHub REST。不会访问真实仓库或发送检查。测试涵盖双版本证据、重复投递、修复后新 SHA、迟到、模型超时、补跑超时、错误回读和发布应答丢失。

组织接入后仍需在隔离测试 PR 验收。分别跑 CI 成功、失败、取消、报告缺失、无模型、授权 fork 且运行不带 PR 号、未授权 fork 和多条 PR 匹配。重复派送事件并重跑同一提交，确认只有一份摘要。推送修复后验证新提交重新取证，旧任务不能覆盖。最后用两台无个人配置的全新 Runner 验证同一批固定样例和证据链接。上线时保留既有确定性门禁，关闭回写即可恢复观察模式。

## 按文件选择组织评审规则

[内置规则](../scripts/ci/skill-review/organization.mjs)含 `general`、`nonCode` 和 12 条 `scoped` 规则。下表中的文件名是稳定标识，服务不按标识读取文件。[选择器](../scripts/ci/skill-review/routing.mjs)逐文件处理新旧路径，将适用正文合并到同一次模型请求。命中平台职责时另附 13 条专项中的适用项。

Make 补充规则适用于 `skills/`、`scripts/` 和 `ci/`。三份维护指南与内置正文由测试逐字核对，规则随同一个版本发布。缺项及未知类型标记未完成。二进制文件仅传元数据与受控观测。

| 文件或可信提示 | 每个文件在通用规则以外还需加载 |
| --- | --- |
| Markdown、文本、普通 XML、JSON、YAML 及工作流等文档和配置 | `nonCode` |
| `.py`、`.java` | 分别使用 `style-python.md` 和 `style-java.md` |
| `.go`、`go.mod`、`go.sum`、`go.work`、`go.work.sum` | `style-go.md` |
| `.js`、`.jsx`、`.ts`、`.tsx`、`.mjs`、`.cjs`、`.mts`、`.cts` | `style-ts-react-node.md` |
| Make Shell 脚本，含 `.sh`、`.bash`、`.zsh` | [make-shell.md](review-rules/make-shell.md) |
| Make CSS | [make-styles.md](review-rules/make-styles.md) |
| Make 图片、图标与字体 | [make-assets.md](review-rules/make-assets.md) |
| SQL、DDL、DML、以 Mapper.xml 结尾或位于 mapper、mappers、mybatis 目录下的 XML，忽略大小写 | `style-sql.md` |
| 组织验证服务给出的 `changes[].embeddedSql === true` | 保留原文件规则并加上 `style-sql.md` |
| 以上每个匹配的代码文件及含 SQL 的文件 | 一并加载 `policy-business-jobs.md`、`policy-sql-queries.md` 和 `prompt-concurrency.md` |
| 组织确认 `changes[].sharedComponent === true` | 加上 `prompt-mr-shared-component-regression.md` |

组织服务在整理 `changes` 时给出仓库相对路径 `path` 和上述布尔提示，不接受模型自选规则。模型输入中的 `coverage` 与 `review.rules.coverage` 日志逐文件记录路径、所需规则、实际加载项和缺项。日志不含规则正文。无法识别的文件类型标为 `unmapped`。缺项的文件单列为规则未覆盖，不能产出正式意见。所有文件都缺通用规则且无专项任务时跳过模型。有专项任务时保留平台核验，通用规则缺项仍报未完成。可单独运行 `node --test scripts/ci/tests/review-rules.test.mjs` 验证映射。

## 跨轮复验

同一 `caseId` 的输入、环境、规则标识和预期保持一致时，规则包升级后继续复验。首次适用的失败修复后，旧版仍未适用时，用相同的新约定、有效对照和本轮独立归因确认已通过。已登记的约定改变须人工核对。每次都要取得新范围下的独立证据，旧记录仅供定位。输入或预期变化、重复登记、缺少对照或证据仍属于旧提交时，不自动认定已修复。已登记的回归和新约定失败通过 `needsVerification` 保留，缺少独立依据时按待复验处理。

复验入口从受保护的模板生成。标准命令保留 `"$BASE"` 和 `"$CANDIDATE"`，作者需指向两份完整快照。只接受已登记的固定用例标识及精确命令，异常参数不给出可复制命令。

## 摘要的评审结论

组织样例可以提供经过核实的 `severity`（Critical、Major、Minor）和同一原因的 `causeId`。摘要按影响排序，合并同一原因但保留各个样例的证据。缺少定级时标记待定级。模型不能替组织填写严重程度、因果确认或评审完成标志。

已证实的 Critical 或 Major 对应 Request Changes。未核实、未定级或 CI 未通过时需 Needs Manual Verification。一般意见使用 Comment。仅当组织独立确认本轮覆盖充分，在可信上下文设置 `assessmentComplete: true`，且 CI 通过、AI 完成、没有发现和历史待复验项时，才显示 Approve。以上结论只写入中性检查，GitHub App 不投票。
