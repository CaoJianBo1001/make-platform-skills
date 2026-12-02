# 日期字段的格式与秒级验收

本合同用于已有 `Make.Field.Date`／`Make.Field.DateTime` 的前端展示和编辑。建模格式集合由 [makedsl](../../makedsl/references/FieldDesign.md) 定义；本文不新增字段格式、时间精度、传输模式或组件包依赖。

## 必须服从字段 format

字段已经声明 `field.properties.format` 时，前端展示必须使用该格式。控件显示、键盘解析、列表、详情、手机卡片及单元格编辑都消费同一份规范化元数据和宿主日期适配器；不能由业务字段名、组件默认值、主题、桌面／手机分支或局部 `HH:mm` 常量覆盖。

只有字段未提供 `format` 时，才使用项目已有、明确记录的统一默认值。空字符串、非字符串或控件不能支持的配置不能当作“未配置”：保留原值，提供明确的格式／能力反馈，停止依赖该适配的编辑提交，不静默改成默认格式。控件库的 token 不同时，在边界按该库公开格式约定转换，例如把 DSL 的年／日 token 映射为库 token；不能改变分隔符或删去秒。

日期本地值、展示文字和 API 写入值分别处理：

- `Date` 的展示按其 `format`；提交使用后端已约定的日期值。
- `DateTime` 的展示按其 `format`；提交使用后端已约定的完整日期时间值。不能将斜杠展示文本直接当作标准写入值。
- 按字段 `type` 选择日期或日期时间序列化，禁止用“format 是否等于某个默认字符串”判断类型，禁止把其他 DateTime 格式直接 `slice(0, 10)` 成纯日期。
- 项目已有分钟展示兼容时，隐藏的非零秒仍属于原始值。打开后直接确认、取消、只改其他字段或修改可见日期／时分，都不能无故把秒归零。无修改字段按已有保存合同省略或保持原值，不能为了展示再格式化整个记录后保存。
- 不用当前时刻补齐缺失业务值，不因浏览器默认时区改变已有值。继续遵守宿主已核实的值和时区合同，不在格式适配中自行转换时区。

## 各入口交付要求

| 入口 | 必须核对的实际接线 |
| --- | --- |
| PC／平板表单 | 将元数据格式传到实际日期控件及键盘解析端，而不是只保留在字段配置对象里。显示秒的字段必须能展示并选择秒；组件不支持时明确报告。 |
| 列表、详情、手机卡片及审批只读业务字段 | 复用同一展示适配器；不能各自硬编码日期或分钟格式。只读显示不挂编辑器。审批字段仍使用当前节点授权元数据。 |
| CanvasTable 单元格 | renderer 和实际 editor 都使用字段格式；输入解析、确认、取消及保存值按 [单元格合同](../../canvas-table-integration/references/field-editor-patterns.md) 处理。仅给 editorProps 填 format 不算控件已接入。 |
| 手机普通表单和审批编辑 | 沿用统一手机控件及底部 Sheet，按配置精度显示已有时／分／秒能力；不能复制一份固定五列滚轮或通过 `.second(0)` 降低值精度。选择器确定与记录保存分别验证，取消不写回。 |
| 批量编辑 | 复用宿主相同字段适配规则，并沿用已有批量字段权限及提交方式；不为本合同创建另一条请求或授权链。 |

## 接入宿主真实测试

复制 [date-field-acceptance.mjs](../scripts/date-field-acceptance.mjs) 和相邻 [类型声明](../scripts/date-field-acceptance.d.mts) 到宿主已有测试工具目录，两个文件一起维护。工具无运行时依赖、不限定组件库或 DOM 选择器，也不负责实现格式化、日期解析、控件或保存。将这些测试接到宿主默认测试入口，不要求改变测试框架或生产代码结构。

`dateFieldAcceptanceCases` 是独立固定期望矩阵：Date 的横线／斜杠与月份补零／不补零组合、DateTime 的横线／斜杠秒格式，以及宿主已存在的两种分钟展示兼容样例。`source="schema-format"` 的样例验证元数据强制优先；`source="host-minute-compatibility"` 只验证已有分钟展示与隐藏秒保留，不把分钟格式新增到 DSL。所有日期时间原值带非零秒，不用 `00` 秒掩盖错误。

示例适配器由测试调用方提供真实观测：

```js
import {
  dateFieldAcceptanceCases,
  assertDateFieldDisplay,
  assertDateFieldPreservation,
} from './tooling/date-field-acceptance.mjs';

const schemaCases = dateFieldAcceptanceCases.filter(sample => sample.source === 'schema-format');

export async function checkDateDisplays(readActualText, cases = schemaCases) {
  for (const sample of cases) {
    // readActualText 在宿主真实控件／详情／renderer 测试中按 sample 元数据读取结果。
    const actualText = await readActualText(sample);
    assertDateFieldDisplay({ caseId: sample.id, actualText });
  }
}

export async function checkDatePreservation(runActualOperation, cases = schemaCases) {
  for (const sample of cases) {
    for (const operation of ['confirm-unchanged', 'cancel', 'save-other-field']) {
      // 三项均由真实宿主观测提供；formValue 不能从 sample.value 或回读值补齐。
      // readBackValue 保留真实 Service 字段，不用展示串或固定期望替代。
      const { formValue, writes, readBackValue } = await runActualOperation(sample, operation);
      assertDateFieldPreservation({ caseId: sample.id, operation, formValue, writes, readBackValue });
    }
  }
}
```

`readActualText` 必须读取宿主实际控件输入、只读文字或 Canvas renderer 的绘制文字，不能直接返回样例的 `expectedText`；将样例 format 传入当前真实字段适配链，不能用另一个只在测试中存在的 formatter 代替。适用入口逐一测试，不能只验证公共函数后就认定页面已接线。

示例默认执行六种 Schema 格式。宿主已有分钟展示兼容时，另将对应 `host-minute-compatibility` 样例传入两函数；未使用该兼容路径的宿主不为验收新增格式。宿主同时补元数据缺省和非法／不支持格式的反例，验证只有真正未配置时才走统一默认值。

`runActualOperation` 每轮使用独立已保存记录，操作真实选择器／字段入口，在外层记录保存前读取受控表单 store，再按对应操作捕获序列化请求并读取同一记录：

- `formValue` 是选择器确认、取消或其他字段修改完成后，外层记录保存前的真实受控表单字段值，三种操作均必填并保持完整原值。宿主使用已核实的现有值适配，将实际 store 值转换成样例对应的完整日期／日期时间字符串；不为验收修改生产写接口或时区合同。不得拿样例、请求值、Service 回读或默认值替代，缺失观测必须失败。
- `writes` 每项代表一次真实持久化请求，本字段被省略记为 `{ fieldPresent: false }`，包含本字段记为 `{ fieldPresent: true, value }`；保留所有请求，不能过滤掉空载荷或重复请求。
- `readBackValue` 是操作后通过宿主已有 Service 读取的真实字段值，直接交给断言；不能拿表单草稿、请求值或样例期望替代。固定 `Date` 样例兼容已规范化的 `sample.value` 和公共 `DISPLAY` 按字段格式输出的 `sample.expectedText`，例如斜杠 Date 的 `2026-02-27` 与 `2026/02/27` 都表示同一天；若要求月份不补零，则另按样例检验 `2026-2-27` 或 `2026/2/27`；不要为通过验收改变 Service 接口或请求模式。这里只接受对应样例的已知等价表示，错日、错格式、额外空白、附加时间、空值或缺失观测仍失败。
- `DateTime` 回读仍须保留完整 `sample.value`；不能照搬 Date 规则使用展示文本比较，尤其不能用分钟展示掩盖非零秒丢失。回读兼容不放宽 `formValue`、`writes`、取消零请求或其他值保留规则，也不提供通用日期解析、时区转换或生产格式化器。
- `confirm-unchanged`：打开后不改选择，点击选择器确定，先读取 `formValue`，再走外层普通保存；按既有无变更保存合同允许零次或一次请求，本字段省略或保持原值。
- `cancel`：打开后操作但取消，读取取消后的真实 `formValue`，不触发记录保存；受控表单值保持原值、零次持久化请求、Service 回读不变。宿主同时验证取消不触发表单 `onChange`；仅未发请求不足以证明没有污染待保存值。
- `save-other-field`：只修改另一个授权字段，先读取该日期字段的 `formValue`，再实际保存一次；该日期字段省略或保持原值，回读非零秒不变。宿主另外检查真正修改的字段和当前授权。

另在宿主测试中验证真实修改秒的请求值、输入解析、主动清空、字段必填及当前权限。显示格式不能决定空值约定或授权。模型字段缺失、格式不受支持和编辑非法文本要有明确反馈，不以悄悄改值通过测试。

首次接入要故意恢复固定分钟显示、秒归零或自定义格式截成纯日期中的至少一种错误，并注入“取消错误触发 onChange、表单秒已归零，但请求为零且 Service 回读仍是旧值”的反例，确认测试失败，再恢复正确实现。固定样例、断言工具或 Skill 自测通过不等于宿主、线上回读或真实手机验收已经完成；DOM 行为和浏览器交互／布局分别记录。
