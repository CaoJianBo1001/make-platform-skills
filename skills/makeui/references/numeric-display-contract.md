# 数字、金额和百分比展示合同

本合同补强已有 `Number`、`Currency`、`Percent` 字段的元数据展示及验收，不改变现有存储能力、读写类型或计算路径。字段定义仍由 [makedsl](../../makedsl/references/FieldDesign.md) 负责，输入原文与提交前精度校验沿用 [组件合同](component-usage.md#number-currency-and-percent-decimal-place-validation)。

## 元数据必须生效

| 字段类型 | 必须消费的属性 | 展示约束 |
| --- | --- | --- |
| `Make.Field.Number` | `field.properties.precision` | 最大小数位上限，`0` 表示整数精度；不能把普通数字一律固定为两位。 |
| `Make.Field.Currency` | `decimalPlaces`、`symbol`、`useGrouping` | 按小数位合同、实际符号和分组开关展示；`decimalPlaces: 0`、`useGrouping: false` 均必须生效。 |
| `Make.Field.Percent` | `decimalPlaces` | 按小数位合同展示并添加 `%`；采用直接百分数尺度，`85` 表示 `85%`，`0.85` 表示 `0.85%`，不得隐式乘除100。 |

字段显式声明的有效元数据优先于组件、主题和宿主默认值。仅属性未提供时才沿用项目／平台已经明确记录的统一默认，不能发明缺省小数位、符号或分组方式；不能用 `value || default` 吞掉 `0`、`false`。先区分属性是否提供，再验证合法性；不能把空串、非法小数位、非布尔分组开关等配置错误当成未配置。

`useGrouping: true` 必须按既有展示合同分组，`false` 必须关闭分组。控件不支持时复用宿主字段格式适配能力；仍无法支持则明确报告缺口，不得以“当前formatter不支持”为由忽略配置。配置了不同符号时不能一律显示人民币。空 `symbol` 若平台／业务合同允许则无符号；若不允许则反馈非法配置，不能静默换成默认符号。货币负号位置和本地化排版沿用已有明确约定，不由本合同另行统一。

`precision`／`decimalPlaces` 在现有字段合同中是最大小数位数，不能仅凭这个上限推导为必须补足尾零。保留项目已确认的固定补零或保留自然位数策略；尚无明确策略时，不因本次补强新增固定补零规则。若交付必须确定补零／展示舍入结果而现有合同没有定义，先确认该展示约定。纯展示格式化不能使超精度输入变成合法提交。默认拒写策略按原校验显示超限错误，已有明确舍入合同的宿主按[下方精度对照](#精度变化对照)独立验收。

标准 Make 百分比不得直接使用会隐式乘100的百分比格式模式处理直接百分数，也不能凭值小于1就猜测它是比例。保持原字段的数值尺度，百分号只添加在展示层。

## 同一字段、同一语义

PC／平板表单、详情、列表、手机卡片／表单／详情、Canvas renderer／editor和批量编辑复用宿主已有的字段注册表及展示适配。不能在各页面按字段名另写小数位、货币符号或百分比换算；审批字段继续使用当前节点授权元数据。只读显示不挂编辑器。

手机继续使用现有专用输入呈现，桌面保持所选组件库；不为数值格式引入第二套组件或覆盖手机布局。编辑期间保留受控原始输入与光标，不在每次输入时强行补零或加分组吞掉小数点；读值／失焦后的格式化遵守原交互合同。

展示文本与原值分别保存：符号、千分位和 `%` 不进入 form store 的数值部分、API 字段值或回读值；也不能把带符号的展示字符串当作后端纯数值再清洗。表单表示、序列化写入类型和读取表示分别遵守已有接口合同，允许它们不同；读取是字符串不能证明写入也支持字符串。格式化不扩大数据权限、字段可编辑性或保存范围，也不把合法零值当空值或非法布尔值当数字。

## 真实展示及值保留验收

复制 [numeric-field-acceptance.mjs](../scripts/numeric-field-acceptance.mjs) 与相邻 [类型声明](../scripts/numeric-field-acceptance.d.mts) 到宿主已有测试工具目录，两个文件一起维护并接入默认测试入口。工具无运行时依赖，只核对固定期望与宿主观测，不实现生产formatter、通用数值解析、计算或请求。

`numericFieldAcceptanceCases` 的13个固定样例覆盖整数／零小数位、数值0、负值、两位小数、货币符号、分组开关及直接百分数。每个原值都符合其小数位上限，还须跑下文的精度变化对照才能区分是否读取了上限。空符号、负货币排版、缺省配置和其他精度按宿主已有合同另外验收。

展示验收必须显式选择 `displayProfile`，没有全平台默认排版。随附 `baselineNumericDisplayProfile` 仅适用于宿主已有的点小数、逗号分组、货币符号前缀及无空格百分号合同；样例中的 `expectedText` 也仅属于这个 baseline，不能当作其他宿主的期望。已有本地化排版与之不同时，使用 `createNumericDisplayProfile({ id, expectedTexts })`，按宿主已确认合同手写完整13项期望；不能从待测formatter、实际观测或本次请求结果生成期望，也不能为通过工具改变生产formatter。

工厂校验非空 `id`、完整已知样例键及非空字符串，复制并冻结 profile 和期望 map。`id` 只是验收方案标识，不会触发 locale 转换；断言也验证完整结构，缺少或无效 profile、缺项及未知样例均失败。不同独立复制的工具可以消费同一份完整 profile，无需共享模块实例。原值保留断言继续独立检查三层数值，不受展示 profile 影响。

示例由宿主真实测试提供驱动，并由调用方显式传入展示约定：

```js
import {
  numericFieldAcceptanceCases,
  baselineNumericDisplayProfile,
  createNumericDisplayProfile,
  assertNumericFieldDisplay,
  assertNumericFieldPreservation,
} from './tooling/numeric-field-acceptance.mjs';

export async function checkNumericFields(runActualCase, displayProfile) {
  for (const sample of numericFieldAcceptanceCases) {
    const observed = await runActualCase(sample);
    assertNumericFieldDisplay({ caseId: sample.id, actualText: observed.actualText, profile: displayProfile });
    assertNumericFieldPreservation({
      caseId: sample.id,
      formValue: observed.formValue,
      serializedValue: observed.serializedValue,
      readBackValue: observed.readBackValue,
    });
  }
}
```

仅在宿主已确认符合上述 baseline 排版时，调用 `checkNumericFields(runActualCase, baselineNumericDisplayProfile)`。例如宿主已有法语排版时，在同一测试文件手写以下完整期望，再调用 `checkNumericFields(runActualCase, frenchDisplayProfile)`；这不是为宿主新增排版规则。`\u00a0` 是不换行空格，`\u202f` 是窄不换行空格，均保留为实际文字的一部分：

```js
const frenchDisplayProfile = createNumericDisplayProfile({
  id: 'host-confirmed-fr-FR',
  expectedTexts: {
    'number-zero': '0',
    'number-integer': '12',
    'number-decimal': '12,34',
    'number-negative': '-12,34',
    'currency-zero': '0\u00a0¥',
    'currency-integer-grouped': '1\u202f234\u00a0¥',
    'currency-decimal-plain': '1234,56\u00a0¥',
    'currency-decimal-grouped': '1\u202f234,56\u00a0¥',
    'currency-dollar': '1234,56\u00a0$',
    'percent-integer': '85\u00a0%',
    'percent-fraction': '0,85\u00a0%',
    'percent-zero': '0\u00a0%',
    'percent-negative': '-85\u00a0%',
  },
});
```

`runActualCase` 必须把样例的 `fieldType` 和 `properties` 交给真实字段适配链，读取实际控件／只读DOM文字或Canvas绘制文字，操作原有保存入口，再通过同一记录的Service查询取得回读。不能只检查 props，也不能直接返回 `expectedText`、请求值或假设的保存结果。

三个值观测各为 `{ representation: 'number' | 'numeric-string', value }`。每层表示由宿主当前合同明确选择：可以表单用数字、写入用数字而读取是纯数字字符串，也可在原API已允许时使用字符串写入；本工具不授权或推断类型转换。`serializedValue.value` 必须从真正序列化后的请求字段提取，`readBackValue.value` 来自实际Service回读，不能用草稿替代。工具中的两种固定常量只服务于可控验收样例，不是新的平台读写协议；宿主表示的其他合法形式另按现有合同独立设定期望，不为通过工具改变生产接口。

## 精度变化对照

`numericFieldPrecisionCases` 为 Number、Currency 和 Percent 各提供一组对照。两次使用同一原值或输入原文，只把 `precision` 或 `decimalPlaces` 从 0 改为 2，货币符号和分组配置保持一致。显式 0 要按整数精度处理，不能用 `||` 回退到两位小数。

- 展示用 `assertNumericPrecisionDisplay` 比较两个真实值区。按宿主已确认的展示策略及排版手写两项不同的期望。示例中，已有展示四舍五入策略的宿主可对照 Number 的 `12`／`12.34`、Currency 的 `¥1235`／`¥1234.56` 以及 Percent 的 `1%`／`0.85%`。宿主采用截断或明确的超限提示时，按其既有规则写期望。遇到未确定的展示策略，先明确按什么规则验收。需要构造低上限却含两位小数的记录时，在宿主组件测试的读数据边界注入同一记录，调用实际展示链。
- 采用默认拒写策略的宿主用 `assertNumericPrecisionEdit`，在两个独立编辑场景输入同一 `sample.rawText` 并触发实际保存。记录真实控件或其原文输入边界接收到的完整输入。低上限须观察到对应字段的超限错误及零次持久化请求；高上限须观察到无字段错误（记为 `null`）、恰好一次保存及表单、请求、回读三层原值。按宿主语言手写低上限的已知错误文字，例如 `最多保留 0 位小数`。从每次真正序列化的请求中提取数值观察，未包含该字段的请求仍保留一项 `undefined`。元数据加载等只读请求不计为保存。
- 宿主已有明确的产品或后端舍入合同且允许归一后保存时，按该合同独立验收。先验证提交前已向用户显示拟保存的归一值，再核对表单实际值、实际保存请求与同一记录的 Service 回读。故意省略归一值的显示，确认测试会发现静默改值。此场景由宿主测试验收，保持既有生产路径。

以下示例分别接收真实的展示驱动和默认拒写策略的编辑驱动。展示期望按样例 ID 提供各自预先写定的低、高精度文字。编辑驱动的 `formValue`、`writes` 请求项和 `readBackValue` 沿用上文的三层类型约定。

```js
import {
  numericFieldPrecisionCases,
  assertNumericPrecisionDisplay,
  assertNumericPrecisionEdit,
} from './tooling/numeric-field-acceptance.mjs';

export async function checkNumericPrecisionDisplay(readActualText, expectedTextsByCase) {
  for (const sample of numericFieldPrecisionCases) {
    const lowerText = await readActualText(sample, sample.lowerProperties);
    const higherText = await readActualText(sample, sample.higherProperties);
    assertNumericPrecisionDisplay({
      caseId: sample.id,
      actualTexts: { lower: lowerText, higher: higherText },
      expectedTexts: expectedTextsByCase[sample.id],
    });
  }
}

export async function checkDefaultNumericPrecisionEdit(attemptSave, expectedLowerFieldError) {
  for (const sample of numericFieldPrecisionCases) {
    const lower = await attemptSave(sample, sample.lowerProperties);
    const higher = await attemptSave(sample, sample.higherProperties);
    assertNumericPrecisionEdit({ caseId: sample.id, lower, higher, expectedLowerFieldError });
  }
}
```

同一组元数据变化分别检查表单显示、列表／详情、手机以及单元格。另验空值与0区分、合法清空和当前授权。验证缺省或非法配置时，按已知默认与错误反馈编写期望。

首次接入时故意忽略小数位配置或让显式 0 回退到两位，确认精度对照失败。采用默认拒写策略时，再让编辑器静默舍入超限原文并保存，确认拒写场景失败。原有的分组、币种、百分数缩放和展示文字写回等反例仍需覆盖。分别记录 Skill 自测、宿主实际控件和浏览器／真机验收结果。
