import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

// 验证分发指导及其章节交接，不作为宿主时间线请求行为的证明。
const historyUrl = new URL('../skills/make-app-approval/references/history.md', import.meta.url);
const mobileUrl = new URL('../skills/makeui/references/mobile-detail-components.md', import.meta.url);
const history = readFileSync(historyUrl, 'utf8');
const mobile = readFileSync(mobileUrl, 'utf8');
const workflow = readFileSync(new URL('workflow-api.md', historyUrl), 'utf8');
const initiated = readFileSync(new URL('initiated-instances.md', historyUrl), 'utf8');
const verification = readFileSync(new URL('verification.md', historyUrl), 'utf8');
const versionLink = '[Workflow 版本与存量迁移](#workflow-版本与存量迁移)';
const timelineRow = document => document.split('\n').find(line => line.startsWith('| 历史/流程时间线 |'));

const requestFields = (document, rowStart) => {
  const row = document.split('\n').find(line => line.startsWith(rowStart));
  assert.ok(row, `缺少请求合同：${rowStart}`);
  const request = row.split('；')[0];
  return [...request.matchAll(/`\{([^{}]*)\}`/g)]
    .map(([, fields]) => fields.split(',').map(field => field.trim()));
};

const readSection = (document, title) => {
  const heading = `\n### ${title}\n`;
  const start = document.indexOf(heading);
  assert.notEqual(start, -1, `缺少合同章节：${title}`);
  return document.slice(start + heading.length).split(/^#{1,3} /m)[0];
};

const verifyTrustedAppLocator = document => {
  const section = readSection(document, '实例与业务记录定位');
  const source = section.split('\n').find(line => line.startsWith('- 应用标识来源。'));
  assert.ok(source, '缺少应用标识来源规则');
  assert.match(source, /Service 仅从部署配置 `MAKE_APP_KEY` 注入 `appKey`/);
  assert.match(source, /浏览器[^。]*`appKey`[^。]*拒绝[^。]*零上游请求/, '浏览器携带 appKey 时应拒绝且不转发');
  assert.doesNotMatch(section, /(?:浏览器|客户端)[^。\n]*(?:appKey|应用标识)[^。\n]*优先使用|优先使用[^。\n]*(?:浏览器|客户端)[^。\n]*(?:appKey|应用标识)/,
    '不得优先使用客户端 appKey');

  const locator = section.split('\n').find(line => line.startsWith('- 定位字段。'));
  assert.ok(locator, '缺少请求定位字段规则');
  assert.match(locator, /浏览器[^。]*`\{ processInstanceId \}`[^。]*`\{ entityKey, recordId \}`[^。]*互斥/);
  assert.ok(locator.includes(versionLink), 'Workflow 出站定位正文应按目标版本选择');
  assert.match(locator, /拒绝混传[^。]*零上游请求/, '混合定位应拒绝且不转发');
  assert.doesNotMatch(section, /(?:^|[。；，\n])\s*(?:Service\s+)?(?:也)?(?:允许|接受|支持)[^。\n]*混传/,
    '不得允许混传定位字段');
};

const verifySnapshotGuidance = document => {
  const row = timelineRow(document);
  assert.ok(row, '手机组件指南应交接时间线数据合同');
  assert.doesNotMatch(row, /续载触发|滚动加载|分页加载/, '不能恢复手机时间线的远端续载指导');
  assert.match(row, /完整快照/, '时间线读取完整快照');
  assert.match(row, /滚动不[^，。|]*请求/, '手机滚动不追加请求');
};

const verifyHistoryAnchors = document => {
  const headings = new Set([...history.matchAll(/^#{1,6}\s+(.+)$/gm)].map(match => match[1]));
  const links = [...document.matchAll(/\]\(([^)]+history\.md)#([^)]+)\)/g)];
  assert.ok(links.length > 0, '应保留历史合同章节交接');
  for (const [, file, fragment] of links) {
    assert.equal(new URL(file, mobileUrl).href, historyUrl.href);
    // 这里的目标标题均为无标点中文，GitHub 锚点与标题原文相同。
    assert.ok(headings.has(decodeURIComponent(fragment)), `历史章节不存在：${fragment}`);
  }
};

test('手机时间线只消费完整快照，滚动不能触发续载', () => {
  verifySnapshotGuidance(mobile);
});

test('手机指南指向真实历史章节，不能仅验证目标文件存在', () => {
  verifyHistoryAnchors(mobile);
});

test('历史支持任务和实例插槽，实例定位示例无需 taskId 或任务读取', () => {
  assert.ok(history.includes('ApprovalTaskDetail.history'));
  assert.ok(history.includes('ApprovalInstanceDetail.history'));
  assert.doesNotMatch(history, /只提供\s*`ApprovalTaskDetail\.history`/);
  const instance = history.split('\n').find(line => line.startsWith('- 已发起实例详情'));
  assert.ok(instance, '实例应独立描述 processInstanceId 定位');
  assert.match(instance, /processInstanceId/);
  assert.match(instance, /不要求 taskId/);
  assert.match(instance, /不调用 bpm-task/);
  assert.match(instance, /currentTasks/);
  const requests = [...history.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  assert.ok(requests.length > 0, '应提供实例历史请求体示例');
  for (const request of requests) {
    assert.deepEqual(Object.keys(request).sort(), ['appKey', 'processInstanceId']);
    for (const value of Object.values(request)) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0);
    }
  }
  assert.match(history, /实例正文[^\n]*无审批意见[^\n]*办理动作/);
});

test('实例详情和时间线在 Service 到 Workflow 的两个定位模式均注入部署应用', () => {
  const upstreamLocators = [['appKey', 'processInstanceId'], ['appKey', 'entityKey', 'recordId']];
  for (const rowStart of [
    '| `/workflow/v1/bpm-process` | MakeService.GetResource |',
    '| `/workflow/v1/bpm-timeline` | MakeService.ListResources |',
  ]) {
    assert.deepEqual(requestFields(workflow, rowStart), upstreamLocators, rowStart);
  }
  verifyTrustedAppLocator(workflow);
  for (const reference of [history, initiated]) {
    assert.ok(reference.includes('(workflow-api.md#实例与业务记录定位)'));
  }
  assert.match(initiated, /^- 实例 provider 向宿主 Service 提交 `\{ processInstanceId \}`。[^\n]*`bpm-process \/ MakeService.GetResource` 发送 `\{ appKey, processInstanceId \}`/m);
  assert.match(history, /^任务和实例按流程实例定位时，浏览器都向宿主 Service 提交 `\{ processInstanceId \}`。/m);
  assert.match(history, /^业务记录定位由浏览器提交 `\{ entityKey, recordId \}`，Service 向 Workflow 发送 `\{ appKey, entityKey, recordId \}`。/m);
});

test('流程详情和时间线说明逐实例授权、版本差异和安全迁移', () => {
  const authorization = readSection(workflow, '实例可见性授权');
  assert.match(authorization, /Workflow 当前实现不检查逐实例可见性/);
  assert.match(authorization, /无法确认授权时拒绝返回业务数据/);
  for (const route of ['/process/detail', '/process/form', '/timeline/query']) {
    assert.ok(authorization.includes(route), `实例可见性规则应覆盖 ${route}`);
  }

  const migration = readSection(workflow, 'Workflow 版本与存量迁移');
  assert.match(migration, /以目标环境实际部署版本为准/);
  assert.deepEqual(requestFields(migration, '| 含 `be18bbd` 的新合同'),
    [['appKey', 'processInstanceId'], ['appKey', 'entityKey', 'recordId']]);
  assert.deepEqual(requestFields(migration, '| 旧合同'),
    [['processInstanceId'], ['appKey', 'entityKey', 'recordId']]);
  assert.match(migration, /旧版拒绝实例 ID 与 `appKey` 同传，新版拒绝只传实例 ID/);
  assert.match(migration, /禁止在收到错误后切换定位格式重试/);
});

test('自定义审批进度从业务记录解析实例后也按 Workflow 版本装配上游时间线', () => {
  const handoff = '(workflow-api.md#自定义审批进度接口)';
  const businessDetail = history.split('\n').find(line => line.startsWith('- 业务对象详情'));
  assert.ok(businessDetail?.includes(handoff), '业务详情历史指引应链接自定义审批进度合同');
  const authorization = readSection(workflow, '实例可见性授权');
  assert.match(authorization, /自定义审批进度接口/, '自定义路径同样受实例可见性约束');

  const verifyProgressContract = document => {
    const progress = readSection(document, '自定义审批进度接口');
    assert.match(progress, /浏览器[^。]*既有业务路由/);
    assert.match(progress, /`bpm-process \/ MakeService\.GetResource`[^。]*`\{ appKey, entityKey, recordId \}`/);
    assert.match(progress, /核验[^。]*归属[^。]*`processInstanceId`[^。]*`bpm-timeline \/ MakeService\.ListResources`/);
    assert.ok(progress.includes(versionLink), '自定义时间线请求应链接 Workflow 版本矩阵');
    assert.match(progress, /新合同下[^。]*部署配置 `MAKE_APP_KEY`[^。]*`\{ appKey, processInstanceId \}`/,
      '自定义进度的新版本时间线应发送部署应用标识和实例 ID');
    assert.match(progress, /旧合同下[^。]*只发送 `\{ processInstanceId \}`/);
    return progress;
  };

  const progress = verifyProgressContract(workflow);
  assert.throws(() => verifyProgressContract(workflow.replace(progress,
    progress.replace('`{ appKey, processInstanceId }`', '`{ processInstanceId }`'))), /新版本时间线应发送部署应用标识和实例 ID/);
});

test('从节点元数据表接入实例详情时按目标 Workflow 版本选正文', () => {
  const rowStart = '| 已发起实例 | bpm-process |';
  const verifyMetadataVersionHandoff = document => {
    const row = document.split('\n').find(line => line.startsWith(rowStart));
    assert.ok(row, '元数据表应保留 bpm-process 的实例读取入口');
    const request = row.split('|')[3];
    assert.ok(request.includes(versionLink), '元数据表应直接交接到 Workflow 版本矩阵');
    assert.doesNotMatch(request, /`\{[^{}]+\}`/, '元数据表参数列不得重复固定任一版本的正文');
    readSection(document, 'Workflow 版本与存量迁移');
    return request;
  };

  const request = verifyMetadataVersionHandoff(workflow);
  assert.throws(() => verifyMetadataVersionHandoff(workflow.replace(request, ' `{ appKey, processInstanceId }` ')),
    /直接交接到 Workflow 版本矩阵/);
  assert.throws(() => verifyMetadataVersionHandoff(workflow.replace(request, `${request}；或发送 \`{ appKey, processInstanceId }\` `)),
    /不得重复固定任一版本的正文/);
});

test('实例能力的历史审批包版本不代替当前包基线或 Workflow 版本', () => {
  assert.match(initiated, /新接入基线和存量锁版规则以 \[审批包版本\]\(package-and-list\.md\) 为准/);
  assert.match(initiated, /Workflow 运行版本独立按 \[Workflow 版本与存量迁移\]\(workflow-api\.md#workflow-版本与存量迁移\) 核对/);
});

test('宿主验收矩阵检查两种定位、无效参数和逐实例越权', () => {
  const matrix = readSection(verification, '实例详情与时间线请求验收');
  for (const route of ['/process/detail', '/process/form', '/timeline/query']) {
    assert.ok(matrix.includes(route), `真实请求验收应覆盖 ${route}`);
  }
  const row = scenario => {
    const line = matrix.split('\n').find(line => line.split('|')[1]?.replaceAll('`', '').trim() === scenario);
    assert.ok(line, `缺少验收场景：${scenario}`);
    return line;
  };
  assert.match(row('实例定位'), /浏览器提交 `\{ processInstanceId \}`，Service 发出 `\{ appKey, processInstanceId \}`。/);
  assert.match(row('业务记录定位'), /浏览器提交 `\{ entityKey, recordId \}`，Service 发出 `\{ appKey, entityKey, recordId \}`。/);
  const customProgress = row('自定义审批进度');
  assert.match(customProgress, /实际业务入口/);
  assert.match(customProgress, /`bpm-process`[^。]*`\{ appKey, entityKey, recordId \}`/);
  assert.match(customProgress, /`bpm-timeline`[^。]*`\{ appKey, processInstanceId \}`/);
  assert.match(customProgress, /跨应用[^。]*同应用无权[^。]*不查询时间线[^。]*不返回历史/);
  assert.match(row('客户端 appKey'), /与部署值相同和不同/, '客户端 appKey 即使与部署值相同也必须拒绝');
  for (const scenario of ['客户端 appKey', '混合定位']) {
    assert.match(row(scenario), /(?:拒绝|400).*零上游请求/);
  }
  for (const scenario of ['跨应用实例', '同应用无权用户']) {
    const denied = row(scenario);
    assert.match(denied, /拒绝|403|404/);
    assert.match(denied, /不(?:得|会)?(?:返回|泄露)/);
  }
});

test('故障注入：即使保留部署来源说明，也拒绝客户端 appKey 优先', () => {
  for (const overridden of [
    workflow.replace('- 应用标识来源。', '- 应用标识来源。浏览器传入 `appKey` 时优先使用。'),
    workflow.replace('浏览器只提交宿主路由表中的定位字段。', '浏览器只提交宿主路由表中的定位字段。Service 优先使用客户端提供的应用标识。'),
  ]) {
    assert.throws(() => verifyTrustedAppLocator(overridden), /不得优先使用客户端 appKey/);
  }
});

test('故障注入：即使保留互斥字段说明，也拒绝允许混传的指引', () => {
  for (const mixed of [
    workflow.replace('- 定位字段。', '- 定位字段。Service 允许混传并转发 Workflow。'),
    workflow.replace('浏览器只提交宿主路由表中的定位字段。', '浏览器只提交宿主路由表中的定位字段。Service 允许混传两种定位。'),
  ]) {
    assert.throws(() => verifyTrustedAppLocator(mixed), /不得允许混传定位字段/);
  }
});

test('浏览器定位保持原有请求字段，bpm-task 读取与办理沿用各自 Target', () => {
  const browserLocators = [['processInstanceId'], ['entityKey', 'recordId']];
  for (const route of ['process/form', 'process/detail', 'timeline/query']) {
    const rowStart = `| POST \`/api/bpm/${route}\` |`;
    assert.deepEqual(requestFields(workflow, rowStart), browserLocators, route);
  }
  assert.deepEqual(requestFields(workflow, '| `/workflow/v1/bpm-task` | MakeService.GetResource |'),
    [['processInstanceId', 'taskId']]);
  assert.deepEqual(requestFields(workflow, '| `/workflow/v1/bpm-task` | MakeService.CreateResource |'),
    [['processInstanceId', 'taskId', 'actionType', 'comment', 'recordPatch', 'targetNodeKey?']]);
});

test('已结束实例的历史验收核对浏览器和 Service 发给 Workflow 的真实请求体', () => {
  const scenario = verification.split('\n').find(line => line.startsWith('- 实例已结束、没有 taskId'));
  assert.ok(scenario, '应保留终态实例无任务的历史验收');
  assert.match(scenario, /浏览器[^。]*`\{ processInstanceId \}`/);
  assert.match(scenario, /Service[^。]*Workflow[^。]*`\{ appKey, processInstanceId \}`/);
  assert.match(scenario, /不读取任务补定位/);
});

test('故障注入：能发现重引续载和仅文件有效但章节失效的链接', () => {
  verifySnapshotGuidance(mobile);
  verifyHistoryAnchors(mobile);
  assert.throws(() => verifySnapshotGuidance(mobile.replace('完整快照', '续载触发')), /续载/);
  assert.throws(() => verifyHistoryAnchors(mobile.replace('history.md#共享数据源与滚动展示', 'history.md#已删除的章节')), /历史章节不存在/);
});
