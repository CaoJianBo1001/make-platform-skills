---
name: makecli
description: "Use when the user asks to manage Make platform resources with makecli — manage automation rules and runs (自动化、定时任务、失败恢复), event subscriptions and Webhooks (事件与回调、投递记录), clone or sync Make App code, resolve a rejected push, create/deploy apps, promote beta to production, check build/deploy progress or app URLs, read build/deployment logs, entities, relations, records, query server-side statistics (统计、汇总、分组统计), inspect resources, switch backend context, log in to Make, or run makecli CLI commands. Also triggered by requests like \"拉取已有应用\", \"同步队友代码\", \"部署\", \"发布到 production\", \"promote\", \"部署进度\", \"构建状态\", \"构建日志\", \"部署日志\", \"apply\", \"查看应用\", \"创建记录\", \"登录 Make\", \"切换环境\", or \"/makecli\". Does not own DSL schema design (use makedsl), frontend UI (makeui), auth (make-app-auth), Service/API code (make-app-service), runtime packaging (make-app-runtime), OCR integration (make-integration), or canvas-table behavior."
metadata:
  version: 0.7.16
---

# makecli — Make Platform CLI

涉及字段固定默认值时，按 [字段合同](../makedsl/references/FieldDesign.md#字段默认值--default-value) 生成 DSL，先按 [Schema 变更验证](references/schema-change-verification.md) 核实目标实际应用键及工具待发送载荷保留默认值，再展示差异、确认和应用；应用后读回字段顶层 `defaultValue`，并在获授权的测试范围验证缺 key 创建。仅在用户需要业务草稿时组合 [Service 草稿合同](../make-app-service/references/business-record-drafts.md)，正式统计沿用该项目资格；无草稿需求不添加状态字段。使用前检查已安装 CLI 的 `--help`，不编造 `--is-draft` 等未公开选项，缺少支持时走已确认 API 或说明限制。

makecli is the CLI for the Make agentic development platform.
It manages Apps, Entities, Relations, Records, code deployment, and build/deployment logs.

## Installation

```bash
brew tap qfeius/makecli
brew install makecli
makecli update          # self-update + sync Make platform skills
```

For code delivery and Schema changes, open this installed Skill’s references and scripts from the same directory. `makecli skills read` prints the embedded build snapshot and can be older than the installed Skill. If you only have that snapshot, install the complete makecli Skill in the original channel and scope. In a makecli-managed global installation use `makecli skills install makecli`; for an Agent or project installation repeat its original `npx skills add` with `--skill makecli`. Reopen the installed files and check their version. Keep the original installation scope and channel.

## CLI update notices

Before filtering or truncating any makecli JSON output, check the top-level `_notice.update`. This includes `configure verify` and `app list`. Keep the notice when selecting business fields. For example, to summarize the login check without exposing credentials, use `jq '{valid, source, update: ._notice.update}'`.

When the notice contains `current` and `latest`, finish the user's task first. Then add one short line in the user's language with both versions and the command `makecli update`. Mention each target version only once per conversation. Skip the reminder if already upgraded or if the user requires exact machine-readable output. If the notice is absent, continue silently. Never run an upgrade just because a notice appeared.

## Pre-flight Check

Check that `makecli` is installed; if missing, use the installation above.

Local help, version and local configuration inspection (for example `makecli --help` and `makecli settings get channel`) do not require a valid login. Login and manual token setup must also remain usable when credentials are missing or expired; do not put an authentication check in front of them.

For commands that call an authenticated remote Make API:

1. Resolve this task's backend context and credentials profile from its explicit options, environment and existing configuration. Keep the same selection for verification, login and the actual operation; do not change global defaults merely to run a check.
2. Run `makecli configure verify --context <context> --profile <profile> --output=json`, using the task’s resolved selection, including any token override already supplied for this operation. Read `valid`, `source` and the diagnostic `message` before summarizing. Keep token values out of reports.
3. `configure verify` probes the App list. An explicit 403 on that list or a list-specific service error can produce `valid:false` and “token invalid” for a usable identity. For that case run `makecli whoami --context <context> --profile <profile> --output json` with the same effective credentials. Require `valid:true`, the intended identity and `tenant.id`; if identity verification fails or starts interactive login, stop the probe and handle the effective credential source below. For a known App, use the relevant authorized target read (an already requested pull can verify repository access). A 403 from the target means stop that operation. Continue only the operation already requested for that target. Each write is subject to its own authorization. For a new App, check creation permission through the requested creation workflow. Report transport or service failures without rotating credentials.
4. For a missing, expired or explicitly rejected credential (401), use the reported source. If an older CLI omits `source`, check whether a flag or environment override was supplied without displaying its value. Token precedence is flag, then environment, then profile credentials.

| Source | Recovery |
| --- | --- |
| `flag` | Replace the expired `--access-token` or omit that flag to use the next source. |
| `env` | Replace or unset `MAKE_ACCESS_TOKEN` for this task. |
| `credentials` | Have the user run `makecli login --context <context> --profile <profile>` in their terminal, or use manual token setup for that profile if selected. |

After correcting a credential, verify again with the same target and effective credentials. Keep a list-permission failure distinct from failed authentication when reporting the result.

For configuration errors mentioning stale keys, use `makecli doctor` for a read-only report. `makecli doctor --fix` modifies configuration; review its migration scope and keep it within the authorized task.

Backend context defaults to `production`. Switch the global default with `makecli context use dev|test`, a profile default with `makecli configure set context <ctx>`, or per-call `--context`. Resolution order: `--context` > `$MAKE_CLI_CONTEXT` > profile `context` > `[settings] context` > `production`.

## Vocabulary: context vs environment

Keep backend context separate from the app's role and deployment environment:

| Word | Meaning | Values | Where |
|------|---------|--------|-------|
| **context** | which Make backend the CLI talks to | `dev` / `test` / `production` | global `--context`, profile `context`, `makecli context use` (`[settings] context`) |
| **appRole** | which half of an app pair a command targets | `beta` / `prod` (`all` for deletion) | `logs deploy --appRole` defaults to `beta`; `app delete --appRole` is required |
| **environment** | an app's deployment target | `beta` / `production` | `app deploy` is beta-only; `app promote` is beta → production |

Use the actual App role and pairing in the selected backend context. Production promotion requires a verified prod/beta pair. `app deploy` only ever pushes to beta (no `--env`). Production is reached **only** by `app promote` (beta → production) — there is no direct production push. Preserve the current profile and backend context through deploy, promote, and verification; check local command help before relying on flags from an older CLI.

## Decision Tree

```
User request arrives
    |
    +- makecli not installed / not logged in? --> Pre-flight Check above
    |
    +- New app project? --> app init (local scaffold) / app create (scaffold + register)
    |
    +- Create/update schema (entity, relation)?
    |   --> Declarative Workflow (preferred)
    |
    +- Clone or sync Make App code / teammate changes / Git credentials popup?
    |   --> App code delivery guide below
    |
    +- Deploy to Beta / publish to Prod / check progress or logs?
    |   --> App code delivery guide below
    |
    +- App overview + environment URLs? --> app info <appKey>
    |
    +- Counts / sums / averages / grouped statistics? --> record aggregate
    |
    +- Automation rules / scheduled tasks / failed runs? --> Read the automation guide below.
    |
    +- Event subscriptions / Webhooks / delivery logs?
    |   --> Read-only: makecli event --help. Before setup, changes or retries, read the event guide below.
    |
    +- Data CRUD? --> record commands
    |
    +- Delete resource / one-off operation? --> Imperative Workflow
    |
    +- Query / inspect? --> list/get/schema commands
```

[自动化操作规范](references/automation.md)｜配置、启用和恢复分别授权。

[事件与回调操作规范](references/event-subscriptions.md)｜配置订阅不授权改造接收端。跨应用操作需单独授权，不自行克隆、修改密钥或部署。

## Workflow: Statistics

For statistics over matching Make records, push supported calculations into `record aggregate`. Read [the aggregate command reference and query choices](references/cli-reference.md#server-side-aggregate), inspect the current Schema for dimensions and metric inputs, and choose a precise, simple plan with reasonable read cost. Omit `--group-json` for a global total; use `pagination.total` to distinguish all groups from a Top N result.

For a DateTime trend, choose a time grain and pass `granularity` in `--group-json`.

When building a Vibe App, use `make-app-service` to call the Data API from the App Service; the CLI is for development and verification.

## Workflow: Declarative Schema (Primary)

**When:** Creating or updating schema resources (App, Entity, Relation).
**Why preferred:** Keep schema declarations reproducible and review the intended writes before apply.

先按 [Schema 变更验证](references/schema-change-verification.md) 确认后端、租户、实际应用键及条件性工具能力；不从 deploy 的 Beta 默认行为推断 Meta 写入目标。

1. **Write** DSL YAML under `apps/dsl/` — invoke the `makedsl` skill for schema reference
2. **Diff:** use the [Schema preview verifier](references/schema-change-verification.md#目标与差异), which runs read-only `makecli diff` with JSON output and verifies the result
3. **Confirm** the Entity/Relation diff and separately inspect any App declaration and Beta runtime variables against the authorized scope.
4. **Apply** the reviewed batch using the [write command in the same guide](references/schema-change-verification.md#写入已审批的批次).
5. **Verify:** rerun the verified preview and read back the affected metadata with `makecli schema --app <appKey> --context <context> --profile <profile>`; follow the linked capability checks for defaults

Key rules:
- Follow the [apply write scope](references/cli-reference.md#apply) for existing App metadata, Beta runtime variables, and recovery after partial writes.
- A raw CLI exit `1` can also be an execution error. The verified preview tool returns `0` for verified no differences, `1` for verified differences, and `2` to stop; follow the linked workflow before confirmation or apply.
- Directory scan recurses into immediate subdirs by default (`--max-depth 2`, shared by diff/apply)

## App code delivery

首次取得已有 App、同步队友代码、处理 Git 登录弹窗或推送被拒、部署到 Beta、核验结果及发布到 Prod，统一按 [Make App 代码同步与部署指南](references/app-code-delivery.md) 执行。

## Workflow: Imperative Operations

**When:** Single deletions, data CRUD, or operations not covered by apply.

Read `@references/cli-reference.md` for exact flag syntax and JSON file formats.

```bash
# App
makecli app create <appKey> [--name <display>] [--description <desc>] [--dry-run]
makecli app delete <key> --appRole beta|prod|all  # required; confirmation prompt unless --yes
makecli app list [--filter "name=待办,key=todo"] [--output json]

# Entity / Relation (require --app)
makecli entity create <key> --app <app> [--name <display>] [--json props.json] [--dry-run]
makecli entity list [<key>] --app <app>
makecli relation create <key> --app <app> --json rel.json [--dry-run]

# Record (require --app + --entity; JSON = flat field map)
makecli record create --app <app> --entity <entity> --json data.json [--dry-run]
makecli record list --app <app> --entity <entity> --filter "status in ['todo'] && owner == _currentUser" [--sort-json '[{"fieldKey":"createdAt","order":"desc"}]']
makecli record aggregate --app <app> --entity <entity> --group-json '[{"fieldKey":"status"}]' --aggregates-json '[{"aggregate":"count","alias":"n"}]'   # server-side GROUP BY
makecli record update <id> [id...] --app <app> --entity <entity> --json data.json
makecli record delete <id> [id...] --app <app> --entity <entity>
```

All create commands accept `--dry-run` — server validates without persisting.

`app delete` waits for the final deletion result (default `--timeout 30m`). With `--appRole all`, it waits for Beta to succeed before deleting Prod. If waiting times out, the remote task may still be running; retry in the same context/profile. A retry joins a running deletion, and `all` skips Beta if its deletion already succeeded. See [app delete reference](references/cli-reference.md#app-delete) for failure and retry behavior.

## Configuration

```bash
# Step 1: Authenticate (INTERACTIVE -- user must run via !)
! makecli login                                  # browser OAuth; manual fallback: configure token

# Step 2: Global settings ([settings] section, shared by every profile)
makecli context use test                         # global default backend context (= settings set context test)
makecli settings set channel beta                # release channel stable|beta for `makecli update`
makecli settings list                            # every global key with value + source

# Step 3: Per-profile overrides (only if non-default)
makecli configure set context test               # backend default for the current profile (beats [settings] context)
makecli configure set meta-server-url <host>     # host only, /api/make auto-added
makecli configure set X-Tenant-ID <tenant>
makecli configure set X-Operator-ID <operator>
makecli configure --sample                       # print full config reference

# Verify
makecli doctor                                   # local config health check (exit 1 on problems; --fix for safe repairs)
makecli configure verify --output=json
makecli configure resolve --target local-preview --output=json
```

`configure` manages **profile** keys (`context`, `meta-server-url`, `repo-server-url`, `auth-server-url`, `X-Tenant-ID`, `X-Operator-ID`); `settings` manages **global** keys (`context`, `channel`, `role`, `check-for-updates`). `context` exists at both levels — the profile value wins over the global one. Other keys sent to the wrong command are refused with a pointer to the right one. The `--context` flag overrides both for one command; it selects the backend only, never the App's Beta/Prod environment.

For local preview, use `configure resolve --target local-preview --output=json` as the primary source of the effective public Make origin. Consume `make_api_origin` as a bare origin and let the local-preview Service add the browser-facing `/api/make` scope. Profile-specific host overrides such as `meta-server-url` and `repo-server-url` should be origins; path-scoped legacy values must be normalized before adapter URL construction.

`--context` belongs on the specific `makecli` command being executed; do not route it through project-local package scripts such as `corepack pnpm run verify:publish -- --context dev`. New Make Apps and explicit runtime migrations use the `make-app-runtime` runtime baseline (Node.js `22.20.0`, Corepack `0.34.0`, and `pnpm@10.20.0` through Corepack); ordinary deployment work must not rewrite an existing App's runtime declaration. For remote delivery after the project gate, follow the [App code delivery guide](references/app-code-delivery.md).

**Profiles:** All commands accept `--profile <name>` (default: "default").
**Config files:** `~/.make/credentials` and `~/.make/config` (INI format).

## Account Self Inspect

```
makecli whoami
```

## Common Patterns

**Create and deliver an App:** Create the project with `makecli app create <appKey> --context <context> --profile <profile>`, develop in that directory, and use the Declarative Schema workflow above for any model changes. When the user requests deployment, follow the [App code delivery guide](references/app-code-delivery.md).

**Inspect remote state:**
```bash
makecli app list --filter "key=shop" --context <context> --profile <profile>
makecli app info <appKey> --context <context> --profile <profile>                 # app meta + beta/production deploy status & URLs
makecli entity list --app <app> --context <context> --profile <profile>
makecli entity list <key> --app <app> --context <context> --profile <profile>     # detail view: fields + unique constraints
makecli schema --app <app> --context <context> --profile <profile>                # aggregated app + entities + relations
```

## Anti-Patterns

- **Don't skip diff before apply.** Always preview changes first.
- **Don't use imperative commands for bulk schema setup.** Use YAML + apply instead.
- **Don't guess CLI flags.** Read `@references/cli-reference.md` if unsure.
- **Don't run interactive commands via Bash tool.** `login`, `configure token`, `configure config` block on user input — tell user to run via `!`.
- **Don't pass `--yes` to `app delete` without explicit user consent.** This bypasses the deletion prompt.
- **Don't write DSL YAML from memory.** Invoke the `makedsl` skill for schema reference.
