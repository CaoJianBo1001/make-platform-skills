# make-platform-skills 工程规范

本仓库维护 Make 平台的 Skill 源文件。makecli 通过 npx 分发 Skill，构建时另行嵌入固定快照。

## 按内容选择文件

- [README.md](README.md) 说明安装、发布通道和 Skill 选择。
- [skills/](skills/) 下每个 Skill 的 `SKILL.md` 定义触发条件、职责和当前操作规则。`references/` 放详细说明，`scripts/` 放随包脚本，`agents/` 放 Agent 元数据。
- [scripts/](scripts/) 维护仓库级检查、契约测试和工具脚本。
- [CHANGELOG.md](CHANGELOG.md) 按日期倒序记录值得追溯的变更。日常实现细节、测试过程和临时任务约束留在提交或 PR 中。

仅当仓库结构或长期工程规范发生变化时更新本文件。禁止在此追加变更日志、版本历史或任务交接记录。

## 验证与发布

1. 修改 Skill 后，运行 `node scripts/lint-skill-metadata.mjs` 和 [CI 工作流](.github/workflows/skill-metadata-lint.yml) 中的 `Run skill contract tests`，确保文档规则与实际行为一致。
2. 候选改动先进入 `beta`，通过静态检查和实际任务验证后再合入 `main`。
3. 安装、更新和远端检查统一读取 makecli 的 `settings.channel`。`stable` 对应 `main`，`beta` 对应 `beta`。角色仅决定安装范围。
4. 切换通道后，安装或更新会覆盖同名 Skill。目标分支缺失的旧条目由用户显式卸载。
