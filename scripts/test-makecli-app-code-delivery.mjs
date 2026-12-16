import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../skills/', import.meta.url);
const guidePath = new URL('makecli/references/app-code-delivery.md', root);
const read = (file) => readFileSync(file, 'utf8');
const guide = existsSync(guidePath) ? read(guidePath) : '';
const entryPaths = ['makecli/SKILL.md', 'makecli/references/cli-reference.md', 'make-app-runtime/SKILL.md'];

test('三个安装入口均交接到同一份随 Skill 分发的指南', () => {
  for (const entry of entryPaths) {
    const file = new URL(entry, root);
    const links = [...read(file).matchAll(/\]\(([^\s)#]+)(?:#[^\s)]*)?\)/g)];
    assert.ok(links.some(([, href]) => new URL(href, file).href === guidePath.href),
      `${entry} 缺少指向交付指南的相对链接`);
  }
  assert.ok(existsSync(guidePath), '交付指南必须随 makecli 一起安装');
});

// 检查可照抄的命令。参考手册里的可选参数签名和正文里的命令名称只描述接口。
test('各入口均禁止远端 Git，实际交付示例沿用任务目标且只保留一份流程', () => {
  const guideEntry = 'makecli/references/app-code-delivery.md';
  const examples = new Set();
  const remoteGit = /^\s*(?:\$\s+)?git\s+(?:clone|pull|push|fetch|ls-remote)\b/m;
  for (const entry of [...entryPaths, guideEntry]) {
    const markdown = read(new URL(entry, root));
    assert.doesNotMatch(markdown, remoteGit, entry);
    const snippets = markdown.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$|`([^`\n]+)`/gm);
    for (const [, block, inline] of snippets) {
      for (const line of (block ?? inline).replace(/\\\r?\n\s*/g, ' ').split(/\n|&&|\|\||;/)) {
        const command = line.trim().replace(/^\$\s+/, '');
        const where = `${entry}: ${command}`;
        assert.doesNotMatch(command, remoteGit, where);
        const match = command.match(/^makecli (app (?:create|clone|pull|deploy|promote|info)|logs deploy)\b(.*)$/);
        if (!match) continue;
        const [, operation, rest] = match;
        const args = rest.trim().split(/\s+/);
        if (args.includes('--help') || /\[--/.test(rest) || (inline && !rest.trim())) continue;
        assert.match(rest, /(?:^|\s)--context <context>(?:\s|$)/, where);
        assert.match(rest, /(?:^|\s)--profile <profile>(?:\s|$)/, where);
        if (['app clone', 'app pull', 'app deploy', 'app promote'].includes(operation)) {
          assert.equal(entry, guideEntry, where);
          assert.doesNotMatch(rest, /(?:^|\s)--(?:env|force)\b/, where);
          if (args.includes('--status')) continue;
          if (operation === 'app clone') assert.ok(args.includes('<appKey>'), where);
          if (operation === 'app deploy' || operation === 'app promote') assert.ok(args.includes('--wait'), where);
          if (operation === 'app promote') {
            for (const flag of ['--yes', '--build-id', '--commit-sha']) assert.ok(args.includes(flag), where);
          }
          examples.add(operation);
        }
      }
    }
  }
  assert.deepEqual([...examples].sort(), ['app clone', 'app deploy', 'app promote', 'app pull']);
});

test('Git 凭据提示和旧版能力缺失都能回到 Make 身份和正确的命令发现入口', () => {
  for (const command of ['pull', 'clone']) assert.ok(guide.includes(`makecli app ${command} --help`));
  assert.match(guide, /Git Credential Manager[^。\n]*(?:取消|关闭|停止)/, 'Git 登录弹窗应取消');
  assert.match(guide, /makecli configure verify/);
  assert.match(guide, /(?:不要|禁止|不得)[^。；\n]*(?:系统|原生).*?push/, '禁止直接向 Make 远端推送');
  assert.doesNotMatch(guide, /(?<!不)(?:可以|允许)[^。；，\n]*(?:直接|原生|系统)[^。；，\n]*`git (?:push|pull|fetch|clone)`/);
  assert.match(guide, /(?:可以|允许)[^。；\n]*本地[^。；\n]*`git (?:status|diff|log)`/, '允许本地 Git 检查');
});

test('按需同步，常规部署不强制先拉取', () => {
  assert.match(guide, /(?:无需|不必|不用|不需要)先?(?:执行[^。\n]*)?(?:拉取|同步)|(?:no need to|do not routinely|does not require a) (?:run .*?)?pull/i);
  assert.match(guide, /(?:只|仅)(?:要求)?同步[^。\n]*(?:到此|停止|结束)|sync.only[^.\n]*(?:stop|finish)/i);
});

test('并行开发和脏树误报需保留本地工作', () => {
  assert.match(guide, /non-fast-forward/i);
  assert.match(guide, /(?:分叉|双方各有提交)[^。；\n]*[，。；](?:先|应|须)?(?:保留|保护)本地(?:工作|分支|提交)/, '分叉时保留本地工作');
  assert.match(guide, /(?:仅当|只有)[^。；\n]*原任务已授权部署[^。；\n]*重试/, '只重试用户原已授权的部署');
  assert.match(guide, /\.git\/info\/exclude/);
  assert.match(guide, /(?:误报|已忽略的文件)[^\n]*?[，。；](?:先|应|须)?(?:保留|保护)(?:这些|原有|本地|被忽略的)?文件/, 'CLI 将忽略文件计为改动时需保留文件');
  assert.doesNotMatch(guide, /^\s*(?:\$\s+)?(?:git (?:reset --hard|clean -[\w]*f)|makecli app deploy\b[^\n]*--force)\b/m,
    '同步诊断不能执行破坏性清理或强推');
});

test('主动同步与部署被拒都能到达同一处分叉处理', () => {
  const syncEntry = guide.split('\n').find(line => line.includes('makecli app pull --context')) ?? '';
  assert.match(syncEntry, /\]\(#[^)]*(?:同步|分叉|sync|diverg)[^)]*\)|(?:见|按)[^。\n]*(?:多人同步|分叉处理)/, '主动 pull 遇到分叉须交接同步恢复指引');
  const recovery = guide.split('\n').find(line => /(?:推送|部署)被[^；。\n]*拒/.test(line) &&
    /(?:主动|直接)同步/.test(line) && /(?:分叉|双方各有提交)/.test(line));
  assert.ok(recovery, '部署被拒的恢复路径须涵盖历史分叉');
});

test('Beta 成功须就绪且匹配提交，Prod 发布须独立授权', () => {
  assert.match(guide, /(?:只有|仅当)[^。\n]*Beta[^。\n]*Ready`?\s*(?:且|并且|并)[^。\n]*(?:本次|目标|预期)提交[^。\n]*才[^。\n]*部署成功/);
  assert.match(guide, /(?:仅在|仅当|只有)(?:用户)?明确授权[^。\n]*Prod[^。\n]*`makecli app promote [^`]*--yes/,
    '执行跳过确认的 Prod 发布命令必须有明确的用户授权');
});

const pushedSha = '1'.repeat(40);
const oldSha = pushedSha.slice(0, 7) + '2'.repeat(33);
const url = 'https://beta.example.invalid/';
const update = { current: '0.5.23', latest: '0.5.25', command: 'makecli update' };
const successfulBuild = { id: 915, status: 'SUCCESS', commitSha: pushedSha, url };

const project = { app: { key: 'project', meta: { appRole: 'prod', pairAppKey: 'trial' } }, deployment: null };
function betaInfo(status = 'Ready', commitSha = pushedSha) {
  return {
    app: { key: 'trial', meta: { appRole: 'beta', pairAppKey: 'project' } },
    deployment: { appKey: 'trial', tenantID: '17', preview: { status, commitSha, url, buildTaskID: '915' } },
    _notice: { update },
  };
}

// 标准输入来自配对 App 与实际 Beta 的两次独立查询。预期目标与推送回执单独传入。
function betaVerdict(beta, env = {}, product = project) {
  const example = guide.match(/^```bash\n(jq\b[\s\S]*?)\n```$/m)?.[1];
  assert.ok(example, '交付指南缺少可执行的 Beta 判定示例');
  const result = spawnSync('bash', ['-c', example], {
    env: {
      PATH: process.env.PATH, app_key: 'project', prod_app_key: 'project', beta_app_key: 'trial',
      receipt_app_key: 'project', receipt_beta_key: 'trial', tenant_id: '17',
      expected_sha: pushedSha, pushed_sha: pushedSha, requested_build_id: '', ...env,
    },
    input: [product, beta].map(value => JSON.stringify(value)).join('\n'), encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

for (const [name, beta, env, ready] of [
  ['同提交 Pending', betaInfo('Pending'), {}, false],
  ['旧提交 Ready', betaInfo('Ready', oldSha), {}, false],
  ['本次提交 Ready', betaInfo(), {}, true],
  ['推送时 HEAD 已移动', betaInfo('Ready', oldSha), { pushed_sha: oldSha }, false],
  ['只有本地 SHA，回执缺失', betaInfo(), { pushed_sha: '' }, false],
  ['短 SHA 即使处处相同', betaInfo('Ready', '1111111'), { expected_sha: '1111111', pushed_sha: '1111111' }, false],
  ['推送到了另一项目', betaInfo(), { receipt_app_key: 'other' }, false],
  ['推送到了另一个 Beta', betaInfo(), { receipt_beta_key: 'other' }, false],
  ['同 SHA 重建返回 #915，目标是 #916', betaInfo(), { requested_build_id: '916' }, false],
  ['本次指定的 #915', betaInfo(), { requested_build_id: '915' }, true],
  ['BuildTask 成功和 URL', successfulBuild, {}, false],
  ['无部署记录', { deployment: null }, {}, false],
]) {
  test(name, () => {
    const verdict = betaVerdict(beta, env);
    assert.equal(verdict.betaReadyForTarget, ready);
    assert.equal(verdict.prodSourceBuildID, ready ? '915' : null);
    if (beta._notice) assert.deepEqual(verdict.update, update);
  });
}

test('活动版本冲突时，即使 SHA 和指定构建都匹配也不能交付', () => {
  const beta = betaInfo();
  Object.assign(beta.deployment.preview, { activeRelease: 'r1', desiredRelease: 'r2' });
  for (const requested_build_id of ['915', '']) {
    const result = betaVerdict(beta, { requested_build_id });
    assert.equal(result.betaReadyForTarget, false);
    assert.equal(result.prodSourceBuildID, null);
    assert.equal(result.releaseConflict, true);
  }
  const direct = betaVerdict(beta, { app_key: 'trial', receipt_app_key: 'trial' }, null);
  assert.equal(direct.betaReadyForTarget, false);
  assert.match(guide.split('## 从 Beta 发布到 Prod')[1], /(?:版本冲突|releaseConflict|活动版本)[^。]*未核实/);
});

test('部署中或失败时版本尚未切换，保留原状态', () => {
  for (const status of ['Pending', 'Failed']) {
    const beta = betaInfo(status);
    Object.assign(beta.deployment.preview, { activeRelease: 'r1', desiredRelease: 'r2' });
    const result = betaVerdict(beta);
    assert.equal(result.status, status);
    assert.equal(result.releaseConflict, false);
    assert.equal(result.betaReadyForTarget, false);
    assert.equal(result.prodSourceBuildID, null);
  }
});

test('版本相同或旧回包缺少版本字段时保留原验收条件', () => {
  for (const fields of [
    { activeRelease: 'r2', desiredRelease: 'r2' },
    { activeRelease: 'r2' }, { desiredRelease: 'r2' },
    { activeRelease: '', desiredRelease: '' }, { activeRelease: null, desiredRelease: null },
  ]) {
    const beta = betaInfo();
    Object.assign(beta.deployment.preview, fields);
    const result = betaVerdict(beta, { requested_build_id: '915' });
    assert.equal(result.betaReadyForTarget, true);
    assert.equal(result.prodSourceBuildID, '915');
    assert.equal(result.releaseConflict, false);
  }
});

test('旧 CLI 的配对总览和表格只能证明同一份 Beta 快照', () => {
  const reference = read(new URL(entryPaths[1], root));
  assert.match(reference, /deployment\.preview[^.\n]*beta[^.\n]*row/i);
  assert.match(reference, /table[^.\n]*(?:omits|does not show|does not include)[^.\n]*buildTaskID/i);
  const legacy = guide.split('**旧版聚合总览')[1]?.split('**独立 Beta 记录。**')[0] ?? '';
  assert.match(legacy, /`deployment\.preview` 对应同源表格的 `beta` 行/);
  assert.match(legacy, /完整 `commitSha` 均匹配目标提交且无版本冲突，可报告/);
  for (const term of ['app.meta.appRole', 'pairAppKey', 'BuildTask.appKey', 'SUCCESS', 'deployment.preview', 'commitSha', 'buildTaskID', '部署管理']) {
    assert.ok(legacy.includes(term), term);
  }
  assert.match(legacy, /(?:离线|快照)[^。]*(?:目录|凭证)[^。]*(?:快照|在线|实时)/);
  assert.match(legacy, /(?:不能|不得|禁止)[^。]*(?:发布来源|prodSourceBuildID)/);
  const aggregate = structuredClone(project);
  aggregate.deployment = { ...betaInfo().deployment, appKey: 'project' };
  const verdict = betaVerdict(aggregate, {}, aggregate);
  assert.deepEqual([verdict.betaReadyForTarget, verdict.prodSourceBuildID], [false, null]);
});

test('旧 CLI 回显请求的 SHA 时不得把错配日志归给目标任务', () => {
  const logs = guide.split('**查看日志。**')[1].split('**Beta 部署成功')[0];
  assert.match(logs, /commitSha[^。]*回显[^。]*(?:不能|不足)/);
  assert.match(logs, /(?:冲突|不符|错配)[^。]*(?:停止|不得|不能)[^。]*归因/);
});

const prodGuide = guide.split('## 从 Beta 发布到 Prod')[1].split('## 交付排障')[0];

test('每次查询发布都核对原 promoteId，错号或缺号不能依据成功状态放行', () => {
  assert.match(prodGuide, /每次查询先确认返回的 `promoteId` 与原回执或请求的编号完全一致/);
  assert.match(prodGuide, /(?:缺失|缺少)[^。]*(?:不符|不一致|错配)[^。]*未核实/);
  assert.match(prodGuide, /(?:不可|不得|不再|不要)[^。]*(?:重新|再次|重复)发起/);
});

test('逐次核验使用单次查询，等待模式无法核对中间编号', () => {
  assert.match(prodGuide, /--wait[^。]*无法[^。]*中间[^。]*编号/);
  const query = prodGuide.split('`').find(s => s.startsWith('makecli app promote --status --id'));
  assert.ok(query?.includes('--output json'));
  assert.doesNotMatch(query, /--wait|--build-id|--commit-sha/);
  assert.match(read(new URL(entryPaths[1], root)), /without `--wait`[^.]*each (?:poll|response)/i);
});

test('Prod 独立查询先查能力，旧 CLI 走同租户部署管理', () => {
  assert.match(prodGuide, /`makecli app info --help`，支持 `--appRole` 时才用 `makecli app info <prodAppKey> --appRole prod/);
  assert.match(prodGuide, /不支持时到同租户的部署管理中选择实际 Prod/);
  assert.match(prodGuide, /无法核实[^。]*Prod 部署未核实/);
});

for (const [name, mutate] of [
  ['Prod 改配', p => { p.app.meta.pairAppKey = 'replacement'; }],
  ['Prod 脱配', p => { delete p.app.meta.pairAppKey; }],
  ['Prod 身份错误', p => { p.app.key = 'other'; }],
  ['Prod 角色错误', p => { p.app.meta.appRole = 'beta'; }],
  ['Prod 角色为布尔值', p => { p.app.meta.appRole = false; }],
  ['Beta 反向配对错误', (_, b) => { b.app.meta.pairAppKey = 'other'; }],
  ['Beta 角色错误', (_, b) => { b.app.meta.appRole = 'prod'; }],
  ['Beta 元数据错配', (_, b) => { b.app.key = 'other'; }],
  ['部署记录的 App 错配', (_, b) => { b.deployment.appKey = 'other'; }],
  ['部署记录来自其他租户', (_, b) => { b.deployment.tenantID = '18'; }],
  ['混入 Prod 部署', (_, b) => { b.deployment.production = b.deployment.preview; }],
]) {
  test(name, () => {
    const prod = structuredClone(project);
    const beta = betaInfo();
    mutate(prod, beta);
    const result = betaVerdict(beta, {}, prod);
    assert.deepEqual([result.betaReadyForTarget, result.status, result.commitSha, result.prodSourceBuildID],
      [false, null, null, null], '其他目标的状态不能写进本次交付结果');
  });
}

test('直接部署独立 Beta 可以验收代码，只有已核实的配对允许后续发布', () => {
  assert.doesNotMatch(read(new URL(entryPaths[0], root)), /Every app is a \*\*prod\/beta pair/);
  const beta = betaInfo();
  delete beta.app.meta.pairAppKey;
  const result = betaVerdict(beta, { app_key: 'trial', receipt_app_key: 'trial', prod_app_key: '' }, null);
  assert.equal(result.betaReadyForTarget, true);
  assert.equal(result.prodSourceBuildID, null);
  assert.equal(betaVerdict(beta, {}, null).betaReadyForTarget, false);
});

test('独立 Beta 的空配对可验收本次提交，但不能提供 Prod 构建编号', () => {
  const beta = betaInfo();
  beta.app.meta.pairAppKey = null;
  const direct = { app_key: 'trial', receipt_app_key: 'trial', prod_app_key: '' };
  const result = betaVerdict(beta, direct, null);
  assert.deepEqual([result.betaReadyForTarget, result.prodSourceBuildID], [true, null]);
  assert.equal(betaVerdict(beta, {}, project).betaReadyForTarget, false);
  beta.deployment.preview.commitSha = oldSha;
  assert.equal(betaVerdict(beta, direct, null).betaReadyForTarget, false);
});

test('独立 Beta 的配对键类型异常不能判为无配对', () => {
  const beta = betaInfo();
  beta.app.meta.pairAppKey = false;
  const result = betaVerdict(beta, { app_key: 'trial', receipt_app_key: 'trial', prod_app_key: '' }, null);
  assert.equal(result.betaReadyForTarget, false);
});

test('直接交付到已配对的实际 Beta，仅读 Beta 的用户也能验收代码', () => {
  const env = { app_key: 'trial', receipt_app_key: 'trial', prod_app_key: 'project' };
  const result = betaVerdict(betaInfo(), env, null);
  assert.equal(result.betaReadyForTarget, true);
  assert.equal(result.prodSourceBuildID, null);
  assert.deepEqual(result.update, update);
  for (const [info, overrides] of [
    [betaInfo('Pending'), {}], [betaInfo('Ready', oldSha), {}],
    [betaInfo(), { requested_build_id: '916' }], [betaInfo(), { tenant_id: '18' }],
    [betaInfo(), { receipt_beta_key: 'elsewhere' }], [betaInfo(), { receipt_app_key: 'project' }],
  ]) assert.equal(betaVerdict(info, { ...env, ...overrides }, null).betaReadyForTarget, false);
  assert.equal(betaVerdict(betaInfo(), {}, null).betaReadyForTarget, false, '逻辑项目仍须核对 Prod');
  const wrongPair = structuredClone(project);
  wrongPair.app.meta.pairAppKey = 'other';
  assert.equal(betaVerdict(betaInfo(), env, wrongPair).prodSourceBuildID, null);
});

test('构建验收使用实际输出的字段，旧版回执允许按同次推送的 Console 记录补证', () => {
  const step = guide.split('**看构建。**')[1].split('\n')[0];
  assert.doesNotMatch(step, /核对返回的 `orgId`/);
  assert.match(step, /whoami|tenant\.id/);
  assert.match(step, /deployment\.tenantID|独立部署记录的租户/);
  assert.match(step, /(?:无部署记录|没有部署记录)[^。\n]*(?:构建结果|构建失败)/);
  assert.match(guide, /Deployed[^。\n]*URL|URL[^。\n]*Deployed/);
  assert.match(guide, /部署管理[^\n]*(?:本次推送|同次推送)[^\n]*(?:完整 SHA|完整提交)/);
});

test('同一安装里的交付指南优先于二进制旧快照，旧说明不能恢复无锁发布', () => {
  const entry = read(new URL('makecli/SKILL.md', root));
  assert.match(entry, /skills read[^\n]*(?:快照|embedded)/i);
  assert.match(guide, /skills read[^\n]*(?:磁盘|安装目录|已安装)/);
  assert.match(guide, /旧[^\n]*(?:无锁|未锁定)[^\n]*(?:禁止|不得|不能|停止)|(?:禁止|不得|不能)[^\n]*旧[^\n]*无锁/);
});

test('保留两次查询的更新提示，历史 Prod 缺角色时仍须相互配对', () => {
  const prod = structuredClone(project);
  delete prod.app.meta.appRole;
  prod._notice = { update: { latest: '0.5.26' } };
  const result = betaVerdict(betaInfo(), {}, prod);
  assert.equal(result.betaReadyForTarget, true);
  assert.deepEqual(result.update, update);
  assert.deepEqual(result.projectUpdate, prod._notice.update);
});

test('缺少可用于发布的构建编号，只能验收代码', () => {
  for (const id of [undefined, '', '0', '-1', 'unknown', 915, '915\n', '9223372036854775808']) {
    const beta = betaInfo();
    beta.deployment.preview.buildTaskID = id;
    const result = betaVerdict(beta);
    assert.equal(result.betaReadyForTarget, true);
    assert.equal(result.prodSourceBuildID, null);
  }
});

test('重建和旧 CLI 不能改用新的任务或可变来源', () => {
  assert.doesNotMatch(guide + read(new URL(entryPaths[1], root)), /继续等同一构建|re-attach idempotently|Wait for that BuildTask to finish/i);
  for (const term of ['BuildTask.appKey', 'orgId', 'environment', 'sourceBuildTaskId', 'productBuildTaskId', '--appRole beta', '--appRole prod']) {
    assert.ok(guide.includes(term), term);
  }
  assert.match(guide, /旧(?:版)? CLI[^。\n]*(?:回执|完整 SHA)/);
  assert.match(guide, /(?:不支持|缺少)[^。\n]*--build-id[^。\n]*(?:停止|不发起|不执行)/);
});

test('apply 写入与 diff 预览的范围在三个 Schema 入口一致', () => {
  const ref = read(new URL(entryPaths[1], root));
  const apply = ref.split('## apply\n')[1].split('## diff\n')[0];
  for (const term of ['Entity', 'Relation', 'name', 'properties.vars', 'requiredSecrets', 'Beta', 'runtime']) {
    assert.ok(apply.includes(term), term);
  }
  for (const path of [entryPaths[0], entryPaths[1], 'makecli/references/schema-change-verification.md']) {
    const doc = read(new URL(path, root));
    assert.doesNotMatch(doc, /App is create-only|never updates an existing App|create-if-missing \(never updated\)/i);
    if (path !== entryPaths[1]) assert.match(doc, /\]\((?:references\/)?cli-reference\.md#apply\)/);
  }
  assert.match(apply, /逐项/);
  assert.match(apply, /只含变量[^。\n]*仍会[^。\n]*App 元数据/);
  for (const command of ['app variable put', 'app variable add']) assert.ok(apply.includes(command), command);
  assert.match(apply, /未声明[^。\n]*保留|保留[^。\n]*未声明/);
  assert.match(apply, /部分[^。\n]*(?:成功|写入|保存)|已成功[^。\n]*(?:保留|回滚)/);
  assert.match(ref.split('## diff\n')[1], /(?:只|仅)[^。\n]*Entity[^。\n]*Relation/);
});

test('交付指南只在实际应用配置后核对生效，并能区分保存和生效状态', () => {
  const row = guide.split('\n').find(line => line.includes('⑤')) ?? '';
  const condition = row.match(/(?:仅在|只有|仅当|只在)([^，。\n]*应用配置[^，。\n]*)，才(?:单独)?(?:核对|核验|检查|确认)配置生效/)?.[1];
  assert.match(condition ?? '', /执行|完成|点击/);
  assert.doesNotMatch(condition, /未|没|不|无需|无须/);
  for (const state of ['保存', '未生效', '已生效']) assert.ok(row.includes(state), state);
});

test('交付排障覆盖构建配置和产物、阶段与日志、Prod 权限三个入口', () => {
  for (const [number, evidence] of [
    ['④', ['onlyBuiltDependencies', 'neverBuiltDependencies', '产物']],
    ['⑥', ['构建日志', '部署事件', '启动日志']],
    ['⑦', ['403', '租户', '发布权限']],
  ]) {
    const row = guide.split('\n').find(line => line.includes(number)) ?? '';
    for (const term of evidence) assert.ok(row.includes(term), `${number} 缺少 ${term}`);
  }
});

test('成功且适用时展示 Beta 后续操作，浏览器验收独立报告', () => {
  assert.match(guide, /:codex-followup\[发布到 prod 环境上\]/);
  const followup = guide.split('\n').find(line => line.startsWith('**Beta 部署成功后的下一步。**')) ?? '';
  assert.match(followup, /prodSourceBuildID/);
  assert.match(followup, /--build-id[^。]*--commit-sha/);
  assert.match(guide, /(?:支持[^。\n]*)?客户端(?:，|应|须|必须|一律)?在代码块外(?:显示|展示|给出|输出)/, '支持后续操作的客户端须给出下一步');
  assert.match(guide, /(?:其他|不支持)[^。\n]*客户端(?:则|应|须|必须|直接)?(?:提示|显示|输出)/, '其他客户端须给出同义提示');
  assert.match(guide, /(?:浏览器验收[^。\n]*(?:单独|独立)|(?:单独|独立)[^。\n]*浏览器验收)/);
  assert.doesNotMatch(guide, /(?:仅在|只有)[^。\n]*浏览器验收(?:通过|成功)[^。\n]*(?:提示|展示|后续操作)/);
});
