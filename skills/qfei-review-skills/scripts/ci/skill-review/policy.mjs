// 受保护版本的评审指令。路径仅选择要问的问题，不能证明某条约定适用或已经被违反。
export const SKILL_POLICY_VERSION = '1.2.5';

export const SKILL_RULES = Object.freeze(
  [
    {
      id: 'skill.metadata',
      title: '入口与元数据兼容',
      instruction:
        '从安装后的 SKILL.md 读取名称、描述、版本及 Agent 配置。核对名称与目录、声明与实际入口，按实际 YAML 字段区分缺省、空值和完整调用名，检查升级时原有版本信息是否仍可读。',
      evidence: '同一安装方式下两版解析结果、变更字段及读取它的发现或升级流程。',
      counterexample:
        '通用检查可识别顶层 version，但本仓要求 metadata.version。合法升级或经批准的迁移不算版本丢失，仍须通过目标仓的元数据校验。',
    },
    {
      id: 'skill.trigger',
      title: '触发与排除条件',
      instruction:
        '仅用加载前可见的描述和路由，比较应触发、不应触发及相邻任务。核对关键前置和排除条件能否在选择 Skill 时生效。',
      evidence: '固定任务、已安装候选集合、预期归属及两版选择依据。仅有模型选择差异时要求复测。',
      counterexample: '改写描述但触发范围不变、用户显式指定或有上层路由消歧时，不以词频或单次选择定责。',
    },
    {
      id: 'skill.handoff',
      title: '职责分工与交接',
      instruction:
        '沿完整任务核对哪个 Skill 负责定义、哪个负责消费、何时交接。查找同一阶段争夺默认职责、互相转交或无人负责的步骤。',
      evidence: '双方入口和对应章节、同一任务的执行顺序、遗漏或重复的必要操作及下游影响。',
      counterexample: '共同描述背景、不同层分工、显式路由或可选委托均可共享术语。',
    },
    {
      id: 'skill.navigation',
      title: '按需加载与必要指引',
      instruction:
        '从入口按用户任务寻找必读章节、脚本和资产。拆分、改名或标题变更后，从未改动的跨单元引用反查安装路径和实际渲染的锚点，核对首次使用前能否加载。',
      evidence: '保留引用处、目标标题及两版渲染结果。区分目标文件缺失、章节无法定位与业务行为变化。',
      counterexample:
        '文档行数、间接索引或重复词句仅是线索。已有可达入口、代码块示意路径及有效跨 Skill 引用不能当作断链。',
    },
    {
      id: 'skill.compatibility',
      title: '既有能力与默认行为',
      instruction:
        '从两版分发入口分别核对版本、通道和每项行为的起始版本。旧版提前实现的能力也要保护。对照旧任务与新任务，检查删除指引、改动默认值或收窄条件后旧调用者是否仍能完成原流程。',
      evidence: '旧约定出处、未改的调用者、相同输入的前后实测和受影响范围。两版均失败时核对原因和影响，另用原本成功的对照证明是否扩大。旧版不支持时另查新增约定。',
      counterexample: '同一历史问题、等价替代、经批准的范围变化或仅针对新项目的规则不能直接归为旧功能退化。',
    },
    {
      id: 'skill.contract',
      title: '跨 Skill 合同一致性',
      instruction:
        '从变更处反查未修改的使用方，逐项核对入口、引用、模板、脚本和测试对同一字段、默认值、单位、错误语义与返回值的约定。',
      evidence: '生产方与使用方的文件位置、适用版本、可达的同一输入，以及冲突在调用链上造成的具体结果。',
      counterexample:
        '分支适用条件不同、读写结构有明确转换、兼容层已处理或旧版示例标清范围时，不能只比较文本。',
    },
    {
      id: 'skill.sdk',
      title: '示例与正式接口',
      instruction:
        '按声明的依赖版本核对示例、公开导出、类型和返回语义。用批准的验证模板复验原样示例，核对参数和关键断言确实执行。',
      evidence: '实际安装版本、公开声明或产物、示例出处、编译诊断和运行结果。区分静态验证与真实调用。',
      counterexample: '伪代码、明确的候选接口、不同锁版或依赖还原失败均不足以认定正式接口失效。',
    },
    {
      id: 'skill.host',
      title: '生成应用与交互结果',
      instruction:
        '区分文档示例、分发模块、静态审计、受控宿主和真实应用。沿指导到宿主实际入口、事件和持久化核对行为。涉及编辑时检查正常保存、取消、失败和重试，确认取消是否产生了业务写请求。',
      evidence:
        '同一任务及宿主版本、生成产物接线、操作前后状态、业务请求次数与回读。用正常提交证明观测有效。',
      counterexample:
        '读取、埋点或已约定的自动保存与业务提交分开核对。只有模板或模拟断言时，不能声称生成应用已复现。',
    },
    {
      id: 'skill.authorization',
      title: '授权范围与拒绝行为',
      instruction:
        '仅涉及受控能力时，核对当前租户、应用、主体、对象和操作。沿宿主与服务调用检查允许、明确拒绝、缺失结论和上下文切换。',
      evidence: '使用脱敏且受控的允许与拒绝样例，记录各层授权结果、可见内容、实际业务读写及迟到响应处理。',
      counterexample:
        '按约定独立授权的辅助信息或允许的部分展示不等于业务放行。模拟合同不能证明真实租户行为。',
    },
    {
      id: 'skill.portability',
      title: '分发与独立运行',
      instruction:
        '在干净安装目录按相同文件范围和精确路径核对新增与既有发布声明、资源、依赖和命令入口。检查是否隐含个人路径、全局安装、固定租户或未随包分发的仓库文件。涉及交付产物时按真实启动命令，在仅有生产依赖的隔离目录加载实际入口和可达的动态分包。',
      evidence: '同一通道的应发与实发内容、安装相对路径、运行依赖和隔离复验结果。外部资源不可用时标明缺项。',
      counterexample: '完整打包或由宿主提供依赖时可正常加载。非默认入口、不可达文件和开发依赖声明本身均不足以证明运行故障。仓库维护命令和占位符不算个人依赖。',
    },
    {
      id: 'skill.validator',
      title: '校验器误拒与漏检',
      instruction:
        '按批准的约定保留正常输入和单一违规反例。涉及配置来源时沿实际消费点核对约束，对合法和违规输入分别复验等价写法，如属性、下标、可选链及同义键名。',
      evidence:
        '记录验证入口、预期出处、前后退出码与具体诊断。配置对照保持来源和业务值一致，另测无关配置。正常对照必须成立，反例必须命中预期原因。',
      counterexample:
        '仅诊断措辞或排版变化不能证明行为回归。支持范围不明、正例无效或其他错误提前退出时保留待核验状态。',
    },
    {
      id: 'skill.execution',
      title: '实跑与证据完整性',
      instruction:
        '按目标分支批准的计划核对执行入口、具名用例、版本组合和关键断言。检查筛选、跳过、空跑或弱化断言是否掩盖回归。区分静态预检、构建和交付验收，仅核对本次涉及的阶段。交付验证先确认正常产物可用，再单独移除必需入口，核对缺失能否被发现。',
      evidence:
        '同轮基线与候选提交、计划和框架实跑记录（含文件、父套件或类名与用例）、安装版本、原始诊断及故障注入结果。缺证据标记未完成。',
      counterexample:
        '允许构建前预检时，无产物不能据此判缺陷，预检通过也不能代替交付验收。同一完整用例在同范围同版本的补测可满足计划内跳过。其他套件的同名测试不能替代。其他版本通过不能补缺，重跑不能抹掉同轮失败，条件未满足不能冒充通过。',
    },
    {
      id: 'skill.versioning',
      title: '版本升级与兼容迁移',
      instruction:
        '按分发单元读取 VER-001 至 VER-007 的确定性检查结果。结合实际兼容性和已公布的版本约定核对升级幅度、存量调用方的迁移路径，以及同源配套 Skill 和正式依赖版本能否协同使用。缺少约定或证据时说明待核验项。',
      evidence:
        '目标与候选的 metadata.version、分发差异和发布记录，配套单元的来源、通道、实装版本及同一任务升级前后的运行结果。说明哪条旧用法受影响、迁移步骤能否恢复。',
      counterexample:
        '候选版本高于目标版本，且内容与该版本已有发布记录一致时，跨通道晋级可沿用该版本。未改动的调用方无需仅因引用关系而升版。合规递增且仅改版本号时按提醒处理，不能由此推断兼容性缺陷。',
    },
  ].map(Object.freeze),
);

// 按目录职责选取规则。纯媒体资源仅核对入口、兼容性、交付和版本，代码与指引另查行为。
function role(path) {
  if (typeof path !== 'string') return;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return;
  if (path === 'README.md') return 'guide';
  const [root, unit, section] = parts;
  if (!unit) return;
  if (root === 'ci' || (root === '.github' && unit === 'workflows' && section)) return 'ci';
  if (root === 'scripts') return unit === 'ci' ? 'ci' : 'tool';
  if (root !== 'skills') return;
  if (section === 'SKILL.md') return 'entry';
  if (section === 'agents') return 'agent';
  if (section === 'scripts') return 'tool';
  if (section === 'assets') {
    return /\.(?:avif|gif|ico|jpe?g|png|svg|webp|woff2?|ttf|otf)$/i.test(path) ? 'media' : 'asset';
  }
  return 'guide';
}

const roles = {
  'skill.metadata': ['entry', 'agent'],
  'skill.trigger': ['entry', 'agent', 'guide'],
  'skill.handoff': ['entry', 'agent', 'guide', 'asset', 'tool'],
  'skill.navigation': ['entry', 'guide', 'asset', 'media', 'tool'],
  'skill.compatibility': ['entry', 'agent', 'guide', 'asset', 'media', 'tool', 'ci'],
  'skill.contract': ['entry', 'agent', 'guide', 'asset', 'tool', 'ci'],
  'skill.sdk': ['entry', 'guide', 'asset', 'tool', 'ci'],
  'skill.host': ['entry', 'guide', 'asset', 'tool'],
  'skill.authorization': ['entry', 'guide', 'asset', 'tool'],
  'skill.portability': ['entry', 'agent', 'guide', 'asset', 'media', 'tool', 'ci'],
  'skill.validator': ['entry', 'guide', 'asset', 'tool', 'ci'],
  'skill.execution': ['entry', 'guide', 'asset', 'tool', 'ci'],
};

export function rulesForPath(path) {
  const kind = role(path);
  if (!kind) return [];
  // 入口指南和脚本职责可与仓库文件重合，版本判断只适用于实际分发路径。
  const distributed = /^skills\/[^/]+\//.test(path);
  return SKILL_RULES.filter(({ id }) =>
    id === 'skill.versioning' ? distributed : roles[id].includes(kind),
  ).map(({ id }) => id);
}
