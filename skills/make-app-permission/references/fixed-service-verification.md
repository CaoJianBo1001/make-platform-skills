# 固定业务页面的行为验证

## 何时适用

先按[原始审计](testing-and-audit.md#audit)检查生产代码。固定页面可能通过 Service 返回独立的操作资格，或由另一个模块完成首存。只有页面路径固定、全部受保护入口可列举、可在本地隔离挂载真实 UI 和 Service、且只有一个可定位创建调用时，才用本验证补充静态证据。页面固定也必须按当前 App、对象、操作、字段和记录分别鉴权。

- 保留普通动态实体页面的审计。混合路由、动态实体选择、无法核实的计算路径、遗漏页面、嵌套路由、多个创建调用、未证明的分支均不能使用该证明。不能删掉真实入口、缩小扫描目录、添加空白适配器或改业务授权来满足验证器。
- 随包验证器支持 Express 4 的直接挂载路由、可识别的固定页面和具备明细、受控引用的首存链路。记录详情的 `:id` 只标识记录，不能借此选择对象。UI 中受限的固定枚举须先展开为具体页面。依赖真实身份标题、导航链接、资源反馈和实际表单控件。其他结构保留原始未通过结果，结合生产测试复核。
- 验证只可补齐本次覆盖的网关目标头、独立创建字段、路由、读撤权、Schema 恢复和唯一创建调用的局部证据。删除能力缺失另验源码、挂载方法和真实 DELETE 拒绝。存在删除能力必须保留删除授权检查。明确违规、待复核项、未过滤菜单、错误字段回退及其他调用不受覆盖。
- 源码中的固定路径与样本清单双向核对。每个具体路由都要有样本，每个非根样本都要能在路由中找到。`location.pathname === settings.pathname` 等比较也要核实目标，无法确定时保留原始诊断。服务端另核对真实挂载的 GET 权限、GET 能力、POST 查询及 POST 创建，按 SDK 路径或其 `/api/make` 前缀匹配。执行脚本之前还须人工核实未被静态提取的入口。
- React Router 离开确认中直接比较前后位置不声明新页面。局部常量在两个固定地址中选择时，两条路径都要覆盖。
- 记录地址替换按调用处的作用域核对地址构造和 `useNavigate` 绑定。直接跳转与保存状态后跳转均须使用同一不可变地址。`search`、`hash` 的简写、显式值、尾逗号和无关函数同名参数不影响结论。普通函数、实际遮蔽、地址覆盖或遗漏路径仍阻断。
- 出现 `fixed route coverage unproven` 时，固定页行为验证尚未执行。`Dependent static diagnostics` 单列缺少行为证据的静态项，仍阻断验收。先核对路径和样本，再复跑完整验证。不得把连带诊断直接计为独立业务缺陷。
- 外壳挂载不代表菜单渲染。集合直通时核对每个调用点，内部构造菜单时定位到实际消费处。对照隐藏、授权、拒绝和恢复状态，静态权限门禁和双端行为检查都要保留。

## 从 0.4.12 迁移

- 逐一登记生产路由对象、JSX 路由、`matchPath` 和实际 `pathname` 分支。附件函数局部的 `path`、独立图标数据不产生业务页面。同名位置一旦进入路由树或页面匹配，仍须核验。覆盖每条具体路径，列举遗漏页面、计算路径和真实动态实体路由的拒绝对照。
- 原先的 `:type` 单样本不能代表所有类型。只对确实封闭的 UI 枚举核对每个值。例如 `const m = matchPath('/forms/:type', pathname);` 后立即用 `if (!m || !['a','b'].includes(m.params.type)) return null;` 拒绝未匹配和未知类型。两个实际页面均须挂载验证，另测非法值。变量错配、动态集合、只记录错误后继续、借用别处校验均不能证明枚举封闭。服务端路由仍需单独核实。不得为适配工具改写动态对象路由。
- 从旧适配器迁移时保留所有真实请求与原有断言。403 后先清除失效内容，普通刷新和菜单切换不得重试授权。由用户显式恢复时重新检查权限和 Schema，当前授权确认前不发业务读取。拒绝后自动恢复、旧请求回填、重复首存或跨阶段借用证据应失败。

## 命令和信任边界

按[安装路径说明](testing-and-audit.md#验证命令与安装路径)替换带引号的绝对路径。按需提供实际入口配置。启用源映射以核实 SDK 调用的生产文件和行号。

```bash
node --enable-source-maps "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>" \
  --config "<project-root>/test/permission-audit.json" \
  --fixed-service-adapter "<project-root>/test/adapters/fixed-service.mjs" \
  --strict-warnings
```

`--strict-warnings` 要求零警告。`--feedback-adapter` 仍独立验证管理员反馈。只有真实使用固定权限过滤时才接入 `--filter-adapter` 和[全量对照](principal-filter-verification.md)。选项可组合且顺序不限。组合时，固定页面实际 IAM 请求与过滤对照必须使用同一租户、同一 App 范围和同一表达式。分别核对目标环境、接口与策略版本。失败和待复核均阻断验收。默认项目门禁按[完整工具交接](testing-and-audit.md#host-gate-integration)使用同版目录。

所有适配器均有 Node 执行权限。只传显式审查过的测试模块，只使用合成身份、隔离存储、回环 HTTP 与受控模拟网关。禁止连接真实网关、读取生产凭据或向真实业务写入。适配器负责绑定生产代码、构造样本和释放环境，不能返回预设结论、重算权限、替换组件或吞掉断言。合成回归只验证工具，适配器真实性和路径清单完整性需要单独复核。

## 模块导出

参见[随包验证器](../scripts/fixed-service-conformance.mjs)。以下值来自宿主真实接口和测试数据，不能用于放宽业务范围。

| 导出 | 内容 |
| --- | --- |
| `contract` | `context` 给出测试身份的 `tenantId`、`userId` 和应用键 `appKey`，旧适配器可用值为实际应用键的 `appId`。`entity` 和 `otherEntity` 是两个独立对象。`requiredField` 是该表单业务必需的创建字段，最初同时在 `fields` 和 `createFields`。这是验证特定字段撤销的样本，不给普通创建按钮增加字段数量门槛。 |
| 页面与请求 | `list`、`details[]`、`other`、`form` 为可直达地址。`editor`、`filter`、`recheck` 定位编辑控件、触发第二次查询的按钮和拒绝反馈中的重新检查按钮。未提供 `recheck` 时仅查找反馈内文字为“重新检查”的按钮。`capabilities`、`query`、`create` 为实际 SDK 路径。 |
| 创建样本 | `envelope` 列出请求顶层字段，`property` 指向载荷。`sample` 为合法主从表输入。`text`、`children` 和 `links[]` 指明文本、明细数组和受控引用。越权输入须逐个独立测试，保留其他字段合法。 |
| `openService(intercept)` | 用 `intercept(fakeGatewayFetch)` 接管真实 Service 的网关出口。返回生产 Express 4 实例 `app`、经本机 HTTP 调用并返回 Response 的 `request(method,path,body,headers)`、`close()`。能力响应至少包括 `read` 和 `create`。 |
| `openUi()` | 返回 `close()` 和 `mount(path,api,context)`。挂载生产根权限组件和路由，返回 `root`、`click(element)`、`navigate(path)`、`flush()`、`unmount()`。页面探测只接受约定的 `api.get`、`api.post`，其他调用（含未识别的通用 `request`）保留未通过结果。 |
| `submit(input,sdk,rights,principal)` | 调用真实首存链路，返回是否保存。`rights` 包含 `create` 和 `editLines`，失去任一必要授权均须在 SDK 发包前拒绝。 |
| `rowPage(marker)` | 用宿主实际响应结构构造一页记录，使唯一标记显示在业务行中。 |

## 0.4.21 的可选合同

默认保留一个 SDK 创建入口、一次下游创建、原页显式重新检查。适配器只绑定实际路径和数据，验证器独立发起挑战并核对结果。

### 多对象首存

`createPlan` 按实际写入顺序列出主对象及直接子对象。每项使用独立的 `entity`，子项通过 `parent` 关联主单回执。唯一的 `each: true` 项按输入明细逐条验证，可在 `ordinal` 指定从 1 开始的序号字段。其余项恰好各写一条。

```js
{
  entity: 'claim', requiredField: 'draftKey',
  createPlan: [
    {entity:'claim', fromEnvelope:{draftKey:'draftKey'}, fields:{kind:'type'}},
    {entity:'line', parent:'claimId', each:true, ordinal:'lineNo',
      requiredField:'amount', fields:{amount:'amount'}},
    {entity:'body', parent:'claimId', requiredField:'reason', fields:{reason:'reason'}}
  ]
}
```

`fields` 从表单或明细取值，`fromEnvelope` 从顶层请求取值，均以写入字段为键。常量使用 `fixed`。只有确实由 Service 生成的非空字符串才可列入 `generated`。每个对象的 `requiredField` 必须绑定实际输入。分别撤销创建字段，用合法请求直调 Service，要求 403 且零写入。授权成功时核对首写前授权、回执、租户、主从关系、明细数和字段。额外写入、重复回执、未声明字段和缺少步骤均失败。

### 恢复和请求复用

- `recovery: 'reload'` 表示由用户整页刷新恢复。先触发 403，验证旧行及控件消失，页面停留和同址导航均不自动重查。随后卸载旧根，在原地址重新挂载。分别验证失去读取权限和只失去创建字段。原页按钮恢复模式仍须实际点击。
- 只在已有按页交接机制的宿主配置 `pageHandoff: {header: 'X-Page-Access'}`，填入真实的 `X-…-Access` 请求头。仅权限与能力两个交接端点检查页标识（32 位小写十六进制、同页一致、重挂换新）。普通查询与独立审批沿用各自协议和授权顺序，不为验收增加页标识。
- 首屏与恢复均转交真实 UI 请求的页标识、`X-Log-Id` 和 `traceparent`。日志 ID 必须匹配该请求的 trace-id。即使宿主允许首个 trace-id 与页标识同值，验证器也不得用页标识补造缺失的链路头。不要复制浏览器凭据。另验主体隔离和过期拒绝。
- 仅当固定入口依赖记录读权时声明 `listRequiresRead: true`。两种恢复方式均要求有权时入口可见，读拒绝后及确认仍无权时隐藏，保留其他有权入口。只撤创建字段时列表仍可读。仅多对象首存确实依赖读取时声明 `createRequiresRead: true`，核对 UI 与 Service 均拒绝并且零写入，保留独立创建资格。

### 路由与展示

- 用 `forms` 补全 `form` 外的封闭枚举地址，核对目录取值、未知类型拒绝及每个表单的允许和拒绝。匹配和打开页面须使用同一路径形参。对照一致改名、参数错绑和未校验就使用匹配结果三种情况，后两种不得通过。
- 菜单按渲染点和调用点独立审计，地址一致不能抵消静态诊断。同一授权下比较手机与桌面、各直达页和恢复前后的链接集合，允许换序，拒绝空值、重复和漏项。
- 对照授权时的菜单，逐个撤销 `otherEntity` 和 `resources: [{path,entity}]` 中独立对象的元数据读权。其他有权对象的原有入口（含新建）应保留，单端遗漏或两端同时遗漏均失败。无需新增菜单。读拒绝后及恢复确认仍无读权时，隐藏依赖读取的新建入口，保留独立新建入口。仅撤必需创建字段时，恢复后的列表上就应隐藏对应新建入口。
- `workflow: [{path,query}]` 绑定实际挂载的[审批只读操作](../../make-app-approval/references/workflow-api.md)。列表地址可自定，SDK 查询使用 `/app/bpm/tasks/query` 或 `/app/bpm/process/query`，任务与实例分别使用 `/app/bpm/tasks/form`、`/app/bpm/process/form`。兼容原审批只读别名。空业务授权时只验到请求发出，须在 IAM 完成后向对应地址发起一次 POST。提前、错用 GET、重复、错配、业务查询或写入即使被页面捕获也不通过。审批响应、节点授权及拒绝后的页面行为独立验收，不能用普通 Schema 授权。
- `rowTable: {id,component,instance}` 标明桌面表格。默认挂载和第四参 `{desktop:true}` 桌面挂载均须执行下方第 3、4 步及已声明的审批只读用例。桌面通过 `instance(canvas)` 核验真实数据的随机标记，拒绝后逐次验证容器卸载、实例销毁及数据清空。无需重复 DOM 文本。即使 `setData(rows)` 对应实例已销毁，也要独立核对调用方读权、当前字段和行源。独立缓存、可变中转或合并历史字段不能凭实例清理通过审计。
- `permissionProjection: {keys}` 按独立清单核对真实请求的完整通配展开。另按[全量对照](principal-filter-verification.md)验证目标版本、允许与拒绝、字段状态和异常路径，缺少证据保留待复核。

## 验收顺序

1. 核对实际 IAM 和 Schema 请求的目标头、应用范围、测试身份和响应。三参数传输必须核实端点及真正序列化的请求体，不能固定猜第二或第三参。标准 `post(url, body, options)` 与 `makeWirePost(context, url, body)` 分别验证，检查后续选项有无覆盖请求体。自定义封装要沿参数追到实际发送点。未知签名或动态改写保留复核，明确来自浏览器的范围、权限点或过滤条件必须拒绝。固定筛选另验全量授权等价。
2. 保持身份、权限和可读字段不变，只撤回必需创建字段。表单及 Service 直接写入都应被拦截，无下游写入。单独验证合法载荷被拒时的授权查询，不能借用非法载荷的请求记录。恢复后的合法首存只触发一次 SDK 创建，网关按单对象或多对象合同验收。观察实际 SDK 文件、行号、路径、载荷字段，并分别注入越权主表字段、明细字段和引用。
3. 分开验证空授权、两个对象各自拒绝、无记录读权、无创建权及缺必需创建字段。撤销对象元数据读权后，逐个直达列表、详情和各新建页，隐藏该对象的全部相关入口，保留其他授权入口和[拒绝反馈](scoped-route-feedback.md)。直达、重新导航和恢复后的拒绝页均不得残留已声明的编辑器、表格容器或请求被拒业务数据。
   - 仅撤记录读权时移除读业务区域，按实际读依赖核对固定入口。对每个新建页分别测试 IAM 单独拒读以及同时收到 Service 的 `read: false`。后一组独立创建保留 `create: true`，依赖读取的创建返回 `create: false`。两组均须按创建资格展示或拒绝。
4. 第二次业务查询遇到已分类的读取 403 后，立即移除旧行及受保护控件。显式恢复前 IAM、Schema 和受保护重试各新增零次。按钮重试和整页刷新均按[访问恢复顺序](ui-permission-runtime.md#refresh-generation)分两轮验证。
   - 在隔离 IAM 响应中撤销当前对象的 `data.record.read`。权限代理须原样保留该拒绝，Service 能力须返回 `read: false`，UI 不读记录。只在 UI 修改授权、仅核对调用次数、误用其他对象或上一页的授权均不能证明撤权生效。
   - 恢复读权，只撤必需创建字段。Service 返回 `read: true` 和 `create: false`，确认仍可读后才允许新读取。再次导航不能恢复旧行或重取访问快照。生产测试另验旧响应迟到、恢复失败、换主体和写入不重放。
5. 首次进入和显式恢复分别记录顺序、次数和身份。以下计数仅适用于[本验证器支持的宿主](#何时适用)。其他架构按[实际请求](../../make-app-service/references/request-reuse.md#验收矩阵)验收，不得为了满足样例新增接口或重复读取。
   - 浏览器请求权限 1 次，校验通过且授权非空后再请求能力 1 次。Service 的权限代理调用 IAM 1 次，默认能力计算独立调用 IAM 和 Schema 各 1 次。启用且证明按页交接时按两个端点合计各 1 次核对。下游 Schema 不计入浏览器请求，不同请求不能相互提供授权证据。
   - 首页权限请求成功返回空授权（`permissions: []`）时，浏览器请求权限 1 次，能力和受保护业务请求各 0 次，显示应用级拒绝。单独断言响应和页面状态，不能记作 `permission-failed` 或零请求的 `blocked`。
