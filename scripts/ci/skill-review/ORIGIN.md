# qfei-review-skills 检查器来源

[仓库中的 Skill](../../../skills/qfei-review-skills/SKILL.md) 维护唯一实现。此目录、`scripts/ci/check-distribution.mjs` 与 `scripts/check-installed-skill-links.mjs` 保留原有导出。安装后仅依赖包内相对路径。CI 与组织服务无需个人安装或联网下载规则。

- 维护者在 Skill 内修改检查器、规则和路由，更新入口及规则版本，补回归并核对分发清单。运行 `node --test skills/qfei-review-skills/scripts/test_*.mjs scripts/ci/tests/*.test.mjs`。
- 个人使用 `makecli` 安装。需要核对完整分发目录时，从可信副本执行 `node "$REVIEWER/scripts/check_ci_snapshot.mjs" "$REPOSITORY"`，仓库路径应指向同一批准版本。原业务组安装检查不覆盖评审器。
- CI 按目标提交执行。组织从审批过的提交构建独立服务，记录版本与规则摘要。规则摘要涵盖专项规则、通用正文和路由数据，完整的程序由发布提交固定。候选版本只参与自身安装及测试，生效流程见[组织 AI Review](../../../ci/ai-review.md)。

首次提取前的机械检查脚本 SHA-256 为 `5c48cdde6c5dc79217e1542f63cb62995dbef94f8573e5a7d038cf1648c11bee`。

入口为 `reviewSkill(skillDir, { relatedDirs })`。调用方将一版完整分发内容暂存到临时目录，传入其中的单元目录和同级关联目录。基础扫描仅需 Node，版本元数据由随工具分发的 js-yaml 解析。发布记录检查另行读取 Git 对象。无需安装个人 Skill 或执行候选脚本。临时目录不可有并发写入。

## 版本核验

[版本规则](versioning.mjs)对比安装文件的相对路径、内容和可执行位。[通道索引](releases.mjs)仅使用固定提交和本地完整历史。使用方法见[平台 CI](../../../ci/README.md)。

采用仓库已有的 js-yaml 4.3.3 原始模块和 MIT 许可证，副本来自 `skills/makecli/scripts/vendor/`，运行时不从业务单元加载。解析模块的 SHA-256 为 `1b05350b86cc631f5f6329311ea5b1222b0da672dbc769076762782e01e91952`。

## 相对初版的调整

- 保留目录和入口检查、元数据约定、触发与边界提示、资源可发现性、Agent 元数据、脚本及跨 Skill 交接检查。保留 `Critical`、`Major`、`Minor` 和原规则标识，级别用于复核排序。仓库扫描不读取个人工作区。版本信息丢失由 [scan.mjs](scan.mjs) 对照两份快照。
- Markdown 路径及锚点统一交给[完整分发检查](../check-distribution.mjs)。对行内代码明确写出的本单元 `references/…md` 仅比对普通文件清单，不截取跨单元路径的后缀。示例代码块不能代替入口指引。
- 仅在入口存在直接启动命令时提示解释器或执行位缺失。通过解释器调用的脚本无需设置执行位。空脚本限常见代码扩展名，避免对数据文件误报。
- 描述重叠仅在共有词元至少 8 个且覆盖较短描述至少一半、双方均未直接提及对方时提示。相反约束仅在同段落内动作文字一致时提示。阈值、长度和词面检查无法证明职责冲突或语义一致。描述、交接和生成行为仍需结合调用方、实际用例及专项规则判断。
- 入口描述读取针对仓库所用简单标量、引号和多行描述。Agent 的 `interface` 通过随包 YAML 模块解析，区分未配置和显式无效的默认提示。完整语法和仓库字段约束由原有元数据检查独立负责。

更新时核对授权来源与摘要，重新比对以上适配项。运行 `node --test scripts/ci/tests/skill-checker.test.mjs scripts/ci/tests/skill-review.test.mjs`，同时保留正常样例、故障样例和两版分发回放。检查不可用或解析失败时应报告未完成。
