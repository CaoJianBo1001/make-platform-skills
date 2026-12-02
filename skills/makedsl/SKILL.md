---
name: makedsl
description: Use when designing or generating Make platform DSL YAML — defining apps, entities, fields, relations, views, record schemas, fixed field defaults, or opt-in business drafts. Also triggered by requests like "建模", "建表", "加字段", "字段默认值", "保存草稿", "定义关联", or "生成 DSL". Does not deploy resources (use makecli), build frontend UI (makeui), implement Service/API code (make-app-service), handle auth (make-app-auth), runtime packaging (make-app-runtime), OCR integration (make-integration), or canvas-table behavior (use canvas-table-integration).
metadata:
  version: 0.2.18
---

# makedsl usage

字段固定默认值使用 [字段顶层 defaultValue](references/FieldDesign.md#字段默认值--default-value)，与是否使用草稿无关。仅在用户明确需要业务草稿时，按 [按需草稿合同](../make-app-service/references/business-record-drafts.md) 建模项目保存状态字段，默认选择正常保存；无此需求不添加字段、按钮或草稿选项。`isDraft` 的单次校验语义见 [Data API](references/DataAPIDesign.md#record-草稿保存约定)，它不是持久化系统状态。

Date/DateTime 的 `field.properties.format` 是必须保留给 UI 的展示／输入元数据，不决定字段类型或记录写入形状。仅未提供 format 时才沿用宿主／平台已明确记录的统一默认，不发明默认值，不覆盖已配置 format。元数据语义见 [FieldDesign](references/FieldDesign.md#datedatetime-format-元数据交接)，下游控件与秒保留交给 makeui 的 [日期 format 主合同](../makeui/references/date-format-contract.md)；本 Skill 不实现控件，也不扩大已有字段格式能力。

Number／Currency／Percent 的既有属性语义见 [FieldDesign](references/FieldDesign.md#数字类字段小数位契约)，前端交接读取 makeui 的 [数值展示主合同](../makeui/references/numeric-display-contract.md)。最大位数不代表强制补零，`0`／`false` 等已提供的有效配置不能被默认值覆盖；本 Skill 只建模及保留已有元数据，不新增属性、数值接口或计算能力。

相关前端展示交接以 makeui 0.4.104 为配套基线，核对当前安装是否包含日期、数值合同及对应验收工具。需要补齐时，沿用同一通道和安装范围。资源缺失时仅暂停依赖它的交接并指出缺少的 makeui 文件。纯建模不要求为此安装 UI Skill 或更改角色。

Use this skill when you need to  design or generate dsl for make platform or make 开发平台.
make platform 从 kubernetes 和 ansible 中借鉴了设计思路, 业务的模型通过 DSL 建模定义, 
然后通过 DataAPI 来对数据进行 CRUD-LS. 
生成的 DSL(yaml) 文件应该通过 `makecli` 提交到 make platform (make 开发者平台)

Use `canvas-table-integration` for CanvasTable display, columns, renderers, or cell editing. `makedsl` only owns schema modeling semantics.

## Runtime Boundary

确认方案后生成应用的完整前台审批（入口、发起/撤回、我的审批包、节点办理和历史），使用 [make-app-approval](../make-app-approval/SKILL.md)。`bpmDefinitionKey` 按 [实体绑定合同](../make-app-approval/references/entity-bindings.md) 从 Workflow 独立查询，Schema／DSL 不提供绑定；`qfei_process_instance_status` 和 `qfei_is_locked` 为平台系统字段，不在 DSL 新建同名业务字段，不为“已保存”新增审批状态。业务已有生命周期字段继续保留。

- DSL YAML is a design and deployment input, not a required runtime file for a published App Service.
- Do not generate Service startup logic that hard-codes container paths such as `/dsl/00-app.yaml`.
- Published Service should load schema from Make remote schema APIs or environment-provided config. Local DSL files are acceptable for development, fixtures, tests, and `makecli apply`, but must not be the only source required for k8s startup.
- If a Service needs a fallback local schema for offline development, make it explicit and test both the remote-schema path and the fallback path.
- When frontend build or published App runtime needs remote schema, use Meta Service APIs from @references/MetaAPIDesign.md instead of reading local DSL files.

## Reference map

| Topic | Read |
| --- | --- |
| Make Meta API schema access | `references/MetaAPIDesign.md` |
| Make Data API and relation payloads | `references/DataAPIDesign.md` |
| Single-Entity aggregate API, dimensions, metrics, Lookup and NULL | [聚合统计](references/DataAPIDesign.md#聚合统计-record-数据); App integration belongs to `make-app-service` |
| Relation declarations | `references/RelationDesign.md` |
| Base field DSL, fixed defaultValue and lookup fields | `references/FieldDesign.md` |
| User field design | `references/UserFieldDesign.md` |
| Department field design | `references/DepartmentFieldDesign.md` |
| File field design | `references/FileFieldDesign.md` |
| Entity data filter usage | `references/EntityDataFilterUsage.md` |

# DSL定义

## APP

逻辑概念上对应数据库的一个 database

### APP DSL

```yaml
key: <KEY> # 创建后不可更新, 只允许英文字符、数字、下划线, 长度 2-20
name: String # 必填, 用户可见的展示名称, 允许中英文数字下划线, 长度 2-20
type: Make.App
meta:
  version: SemanticVersion
properties:
  timezone: String? # 可选，如 "Asia/Shanghai"、"UTC"；若未指定，使用系统默认"Asia/Shanghai"
  description: String?
```

#### 约束条件

- 所有 App 的 `key` 创建后不可更新, 在一个 org 下面唯一。
- 所有 App 的 `key` 不能以下划线 (`_`) 开头，下划线开头是预留关键字。
- 所有 App 的 `name` 是用户可见的展示名称。

### App 例子

```yaml
key: MatrixProject
name: 烽火项目管理
type: Make.App
meta:
  version: 0.2.13
properties:
  description: 烽火项目管理演示项目
```

## Entity

逻辑概念上对应数据库 table 的一个 Table, 在底层实现是 ${App}.${Entity} 作为一个 TiDB 的 Table

### Entity DSL

```yaml
key: <KEY> # 仅英文字符、数字、下划线, 长度 2-20, 创建后不可更新
name: String # 必填, 用户可见的展示名称, 允许中英文数字下划线, 长度 2-20
type: Make.Entity
appKey: <Make.App>
meta:
  version: SemanticVersion
properties:
  fields:
    - Make.Field
    - Make.Field
    - ...
```

#### 约束条件

- 所有 Entity 的 `key` 创建后不可更新, 在一个 App 下面唯一。
- 所有 Entity 的 `key` 不能以下划线 (`_`) 开头，下划线开头是预留关键字。
- 所有 Entity 的 `name` 是用户可见的展示名称。

### Entity 例子

#### 项目 Entity

```yaml
key: project
name: 项目
type: Make.Entity
appKey: <Make.App>
meta:
  version: 0.2.13
properties:
  fields:
    - key: project_name
      name: 项目名称
      type: Make.Field.Text
      meta:
        version: 1.0.0
      properties: null
    - key: project_description
      name: 项目描述
      type: Make.Field.TextArea
      meta:
        version: 1.0.0
      properties: null
```

#### 任务 Entity

```yaml
key: task
name: 任务
type: Make.Entity
appKey: <Make.App>
meta:
  version: 0.2.13
properties:
  fields:
    - key: task_name
      name: 任务名称
      type: Make.Field.Text
      meta:
        version: 1.0.0
      properties: null
    - key: task_description
      name: 任务描述
      type: Make.Field.TextArea
      meta:
        version: 1.0.0
      properties: null
    - key: task_status
      name: 任务状态
      type: Make.Field.SingleSelect
      meta:
        version: 1.0.0
      properties:
        options:
          - label: "待处理"
            value: "todo"
          - label: "进行中"
            value: "doing"
          - label: "已完成"
            value: "done"
```

## Relation | 关联

- Relation 是描述 Entity 之间关系的纯结构声明——谁和谁有关系、几对几。不涉及任何展示逻辑。（详见 @references/RelationDesign.md）
- 关联数据的展示通过 LookupField 实现（详见 @references/FieldDesign.md）。
- 关联数据写入时，需要在 Data API 的 `data.qfei_relation` 中显式传递关联对象。（详见： @references/DataAPIDesign.md）

## Field | 字段

逻辑概念上对应数据库 table 的一个 column, 一个 Entity 会包含多个 Field
详情请见 @references/FieldDesign.md

## Record | 记录

逻辑概念上对应数据库 table 的一个 row, 一个 Entity 会包含多个 Record

# DataAPI | 数据 CRUD-LS
 对数据的操作可以参考 @references/DataAPIDesign.md

# MetaAPI | 元数据与 Schema
 前端构建、运行时 schema 加载、实体/字段/关联元数据读取可以参考 @references/MetaAPIDesign.md
