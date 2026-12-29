import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {documentedNodeCommands} from './ci/probes/document-commands.mjs';
import {correctAdapterSource} from '../skills/make-app-permission/scripts/fixtures/correct-permission-adapter.mjs';
import {feedbackFixture} from '../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';

const source = path.resolve(process.argv[2] ?? fileURLToPath(new URL('../skills/make-app-permission/', import.meta.url)));
const runners = new Set(['audit-make-app-permission.mjs', 'permission-conformance-suite.mjs',
  'write-permission-conformance-suite.mjs', 'principal-response-conformance-suite.mjs']);
const read = file => fs.readFileSync(path.join(source, file), 'utf8');
const commands = document => documentedNodeCommands(document)
  .filter(command => runners.has(path.basename(command.args[0])));

const installedWorkspace = check => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'permission installed guide '));
  const skill = path.join(workspace, '.agents', 'skills', 'make-app-permission');
  const host = path.join(workspace, 'host app');
  try {
    fs.cpSync(source, skill, {recursive: true});
    fs.mkdirSync(path.join(host, 'test', 'adapters'), {recursive: true});
    const model = path.join(host, 'test', 'adapters', 'permission model.mjs');
    const empty = path.join(host, 'test', 'adapters', 'empty adapter.mjs');
    fs.writeFileSync(model, correctAdapterSource);
    fs.writeFileSync(empty, 'export {};\n');
    fs.writeFileSync(path.join(host, 'test', 'adapters', 'principal-response.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(host, 'test', 'adapters', 'administrator-feedback.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(host, 'test', 'permission-audit.json'), '{}');
    // 按文档的项目内工具示例复制完整目录，保留审计的相对导入依赖。
    fs.cpSync(path.join(skill, 'scripts'), path.join(host, 'tools', 'make-app-permission'), {recursive: true});
    check({skill, host, model, empty});
  } finally {
    fs.rmSync(workspace, {recursive: true, force: true});
  }
};

const execute = (command, fixture) => {
  const runner = path.basename(command.args[0]);
  const adapter = runner === 'permission-conformance-suite.mjs' ? fixture.model : fixture.empty;
  const replacements = {'<skill-dir>': fixture.skill, '<project-root>': fixture.host,
    '<host-adapter-module>': adapter, '<adapter-module>': adapter,
    '<host-write-adapter-module>': adapter, '<host-loader-adapter-module>': adapter};
  const args = command.args.map(token => Object.entries(replacements)
    .reduce((value, [placeholder, target]) => value.replaceAll(placeholder, target), token));
  const result = spawnSync(process.execPath, args, {cwd: fixture.host, encoding: 'utf8'});
  const output = result.stdout + result.stderr;
  assert.doesNotMatch(output, /MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/, `${command.line} 无法在安装后定位脚本或依赖：${output}`);
  if (runner === 'permission-conformance-suite.mjs') {
    assert.equal(result.status, 0, `${command.line} 未执行成功：${output}`);
    assert.match(output, /permission conformance: PASS/);
  } else {
    // 空项目和空适配器应由真实审计／套件拒绝，不把测试夹具当宿主验收。
    assert.equal(result.status, 1, `${command.line} 应保留验证失败：${output}`);
    const expected = runner === 'audit-make-app-permission.mjs' ? /no_ui_source/
      : runner === 'write-permission-conformance-suite.mjs' ? /adapter must export createWriteHarness/
        : /adapter must delegate to the production UI permission loader/;
    assert.match(output, expected, `${command.line} 未到达真实验证边界`);
  }
};

for (const file of ['SKILL.md', 'references/testing-and-audit.md']) {
  test(`${file} 的文档命令可在仅安装 Skill 的含空格目录执行`, () => {
    const entries = commands(read(file));
    for (const runner of runners) {
      // A project copy is a different entry point and cannot cover an omitted installed command.
      const installed = entries.some(({args, quoted}) => args[0] === '<skill-dir>/scripts/' + runner && quoted[0]);
      assert.ok(installed, '遗漏验证入口 ' + runner);
    }
    installedWorkspace(fixture => entries.forEach(entry => execute(entry, fixture)));
  });
}

for (const format of ['inline', 'bash']) {
  test(`故障注入：${format} 中恢复源仓库相对路径必须失败`, () => {
    const command = 'node skills/make-app-permission/scripts/audit-make-app-permission.mjs "<project-root>"';
    const document = format === 'inline' ? `运行 \`${command}\`。` : `\`\`\`bash\n${command}\n\`\`\``;
    installedWorkspace(fixture => assert.throws(() => execute(commands(document)[0], fixture), /无法在安装后定位/));
  });
}

test('审计帮助文案提供安装后可定位的脚本路径', () => {
  installedWorkspace(fixture => {
    const result = spawnSync(process.execPath, [path.join(fixture.skill, 'scripts/audit-make-app-permission.mjs'), '--help'], {cwd: fixture.host, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const line = result.stdout.split('\n').find(value => value.trim().startsWith('node ')).trim();
    const script = line.match(/"[^"]*"|'[^']*'|\S+/g)[1].replace(/^(["'])(.*)\1$/, '$2').replaceAll('<skill-dir>', fixture.skill);
    const invoked = spawnSync(process.execPath, [script, '--help'], {cwd: fixture.host, encoding: 'utf8'});
    assert.equal(invoked.status, 0, invoked.stderr);
    assert.match(invoked.stdout, /Usage:/);
  });
});

test('项目内的权限门禁命令不依赖本机 Skill 安装目录', () => {
  const entries = commands(read('references/testing-and-audit.md')).filter(entry => entry.args[0].startsWith('tools/make-app-permission/'));
  assert.ok(entries.length > 0, '需要明确的项目内门禁示例');
  installedWorkspace(fixture => {
    fs.rmSync(fixture.skill, {recursive: true});
    entries.forEach(entry => execute(entry, fixture));
  });
});

test('补扫共享权限模块仍须检出默认目录中的无条件放行，保留只读项目的写入诊断', () => {
  const guide = read('references/testing-and-audit.md');
  const gate = guide.split('## Host gate integration')[1].split('\n## ')[0];
  const entries = commands(guide).filter(({args}) => args[0].startsWith('tools/') && args.includes('--feedback-adapter'));
  const basic = entries.find(({args}) => !args.includes('--config'));
  const combined = entries.find(({args}) => args.includes('--config'));
  assert.ok(basic && combined, '项目门禁需要反馈适配器及其与配置文件的组合示例');
  const config = JSON.parse(gate.match(/```json\n([\s\S]*?)\n```/)[1]);
  assert.match(gate, /只读.*写入.*下游.*0.*FAIL/);
  installedWorkspace(({host, skill}) => {
    fs.rmSync(skill, {recursive: true});
    const write = (file, content) => {
      const target = path.join(host, file);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, content);
    };
    write('test/adapters/administrator-feedback.mjs', feedbackFixture);
    write('test/permission-audit.json', JSON.stringify(config));
    write('apps/ui/src/main.js', `
      export {canReadEntityField} from '../../packages/permission-runtime/src/model.js';
      export {read} from '../../../packages/access-core/src/keys.js';`);
    write('apps/packages/permission-runtime/src/model.js', 'export function canReadEntityField() { return true; }');
    write('packages/access-core/src/keys.js', "export const read = 'data.record.read';");
    for (const command of [basic, combined]) {
      const result = spawnSync(process.execPath, command.args, {cwd: host, encoding: 'utf8'});
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /administrator feedback conformance: .*passed/);
      assert.match(result.stdout, /status: FAIL/);
      assert.match(result.stdout, /permission_helper_unconditional_allow/);
      assert.match(result.stdout, /create_call_not_recognized/);
      assert.equal(result.stdout.includes('operation_key_missing_read'), command === basic);
    }
  });
});

test('固定过滤示例从安装目录调用。帮助说明对照适配器会执行宿主代码', () => {
  const entries = commands(read('references/principal-filter-verification.md'));
  assert.equal(entries.length, 1);
  assert.ok(entries[0].args.includes('--filter-adapter'));
  installedWorkspace(fixture => {
    execute(entries[0], fixture);
    const help = spawnSync(process.execPath, [path.join(fixture.skill, 'scripts/audit-make-app-permission.mjs'), '--help'], {encoding:'utf8'});
    assert.match(help.stdout, /trusted host modules/);
    assert.match(help.stdout, /--filter-adapter.*projection.*REVIEW_REQUIRED/);
  });
});

test('原始审计、行为补测与发布分别验收，不能吞掉失败或以计数集合替代菜单', () => {
  const guide = read('references/testing-and-audit.md');
  const completion = guide.split('## Completion rule')[1].split('\n## ')[0];
  assert.doesNotMatch(guide, /passes or every warning|Copy `administrator-feedback-audit/i);
  for (const term of ['原始审计', 'REVIEW_REQUIRED', '补测', '未修改', '安装副本', '警告']) {
    assert.ok(completion.includes(term), term);
  }
  for (const term of ['delete_surface_unverified', 'entity_navigation_flow_unverified', 'methodArgument',
    'GET/HEAD', '共享列表', '普通业务刷新', 'data.appAdministrators', 'data-permission-scope']) {
    assert.ok(guide.includes(term), term);
  }
  const audit = guide.split('## Audit\n')[1].split('\n## ')[0];
  assert.match(audit, /#completion-rule/);
  assert.match(completion, /PASS.*0.*FAIL.*1.*REVIEW_REQUIRED.*2/);
  assert.match(completion, /参数错误.*2.*用法/);
  assert.ok(read('SKILL.md').includes('#completion-rule'));
});

test('只能交接完整目录。复制后删除任一反馈、过滤或运行时依赖必须失败', () => {
  const guide = read('references/testing-and-audit.md');
  assert.doesNotMatch(guide, /copy its sibling|copy these files/i);
  assert.match(guide, /完整 `scripts\/` 目录/);
  assert.match(guide.split('## Audit\n')[1].split('\n## ')[0], /#host-gate-integration/);
  installedWorkspace(({skill, host}) => {
    fs.rmSync(skill, { recursive: true });
    const tools = path.join(host, 'tools/make-app-permission');
    const run = () => spawnSync(process.execPath, [path.join(tools, 'audit-make-app-permission.mjs'), '--help'], {cwd:host, encoding:'utf8'});
    assert.equal(run().status, 0);
    for (const name of ['administrator-feedback-audit.mjs', 'administrator-feedback-conformance-suite.mjs',
      'permission-audit-config.mjs', 'readonly-write-surface-audit.mjs',
      'permission-source-bindings.mjs', 'permission-guard-signals.mjs', 'permission-list-signals.mjs', 'permission-row-surfaces.mjs',
      'principal-filter-signals.mjs', 'principal-filter-conformance.mjs', 'fixed-service-conformance.mjs',
      'principal-projection.mjs', 'principal-projection-binding.mjs',
      'fixed-service-create.mjs','fixed-route-bindings.mjs','fixed-service-rows.mjs']) {
      const file = path.join(tools, name);
      fs.renameSync(file, file + '.bak');
      const failed = run();
      assert.notEqual(failed.status, 0);
      assert.ok(failed.stderr.includes(name));
      fs.renameSync(file + '.bak', file);
    }
  });
});

test('仓库入口与权限验收保持相同的拒绝反馈、刷新和静态证据要求', () => {
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url),'utf8');
  assert.doesNotMatch(readme,/仍展示左侧对象与表头|刷新时重新获取权限/);
  assert.match(readme,/没有 `data\.record\.read`[^\n]*导航[^\n]*表头[^\n]*独立创建/);
  assert.match(readme,/普通新建[^\n]*`data\.record\.create`[^\n]*`createFields`/);
  assert.match(readme,/普通编辑[^\n]*`data\.record\.update`[^\n]*可见字段[^\n]*`editableFields`/);
  assert.match(readme,/已覆盖[^\n]*普通业务刷新[^\n]*权限[^\n]*Schema[^\n]*0 次/);
  assert.match(readme,/node scripts\/test-permission-platform-audit\.mjs/);
  const audit = read('scripts/audit-make-app-permission.mjs');
  assert.doesNotMatch(audit,/for refresh-time reload|runs before data refresh/);
  assert.match(audit,/refresh_permissions_missing: [^\n]*explicit access recovery/);
  const rules = read('references/testing-and-audit.md');
  for (const concept of ['实际读取参数','最终行源','所有菜单集合','Object.assign','解构顺序','刷新别名','25 组']) {
    assert.ok(rules.includes(concept), concept);
  }
});

test('权限 0.4.21 同包交接多对象首存、整页刷新、过滤与严格警告，CI 执行专项测试', () => {
  const entry = read('SKILL.md');
  assert.match(entry, /version: 0\.4\.22\b/);
  const guide = read('references/testing-and-audit.md');
  const fixed = read('references/fixed-service-verification.md');
  const workflow = fs.readFileSync(new URL('../.github/workflows/skill-metadata-lint.yml',import.meta.url),'utf8');
  assert.match(workflow,/^\s*node --test --test-reporter=\.\/scripts\/ci\/case-reporter\.mjs skills\/make-app-permission\/scripts\/test-fixed-service-conformance\.mjs\s*$/m);
  assert.match(workflow,/^\s*node --test-reporter=\.\/scripts\/ci\/case-reporter\.mjs skills\/make-app-permission\/scripts\/test-readonly-write-surface-audit\.mjs\s*$/m);
  checkGuide('references/principal-filter-verification.md', ['0.4.21', 'actorId', 'permissionProjection', 'routeTarget', 'REVIEW_REQUIRED']);
  for(const term of ['0.4.21','createPlan','pageHandoff','整页刷新','permissionProjection','rowTable','createRequiresRead','listRequiresRead','X-Log-Id','traceparent','/app/bpm/tasks/query','setData']){
    assert.ok(fixed.includes(term),term);
  }
  assert.doesNotMatch(guide, /--filter\s+@app\/service\s+test\s+--\s+readonly-write-reject/);
  assert.match(guide, /--dir apps\/service exec node --test test\/readonly-write-reject\.test\.mjs/);
  for (const text of [entry,guide]) assert.match(text,/fixed-service-verification\.md/);
  for (const text of [entry,guide]) {
    assert.match(text, /service-principal-permission\.md#跨请求主体一致性/);
    assert.match(text, /scoped-route-feedback\.md#字段拒读/);
  }
  for (const term of ['显式','重新检查','动态','唯一','三参数','--fixed-service-adapter','--strict-warnings','--filter-adapter','--feedback-adapter']) {
    assert.ok(fixed.includes(term),term);
  }
  assert.match(guide,/--strict-warnings/);
  installedWorkspace(({skill,host}) => {
    const cli = path.join(skill,'scripts/audit-make-app-permission.mjs');
    const help = spawnSync(process.execPath,[cli,'--help'],{cwd:host,encoding:'utf8'});
    for (const opt of ['--feedback-adapter','--fixed-service-adapter','--filter-adapter','--strict-warnings']) assert.ok(help.stdout.includes(opt));
    const result = spawnSync(process.execPath,[cli,host,'--strict-warnings','--fixed-service-adapter','missing.mjs'],{cwd:host,encoding:'utf8'});
    assert.equal(result.status,1);
    assert.match(result.stdout,/fixed_service_conformance_failed/);
  });
});

function checkGuide(file, terms) {
  const text = read(file);
  for (const term of terms) assert.ok(text.includes(term), file + ' / ' + term);
  return text;
}

test('安装版交接覆盖出站变更、逐表撤权和固定枚举迁移', () => {
  checkGuide('references/principal-filter-verification.md', ['??=', '||=', '&&=', '响应断言', '行号', '四参数', '浏览器']);
  checkGuide('references/fixed-service-verification.md', ['0.4.12', ':type', 'matchPath', '附件', '图标', '显式恢复']);
  checkGuide('references/testing-and-audit.md', ['逐表', '未挂载', '旧响应迟到', '权限上下文', '审批历史', '导航网格', '四参数']);
});

test('安装后的逐表验收区分审批、菜单和共享列表，覆盖字段单独收窄', () => {
  checkGuide('SKILL.md', ['逐表', '授权依据']);
  checkGuide('references/ui-permission-runtime.md', ['字段单独收窄', '虚拟分页源', '授权代次', '关联记录', '迟到响应']);
  const rules = checkGuide('references/testing-and-audit.md', ['MobileTimeline', 'MobileWorkbenchGrid', 'timeline_access_requires_review',
    'record_row_owner_requires_review', 'entity_navigation_flow_unverified', '字段单独收窄', '迟到响应', 'REVIEW_REQUIRED']);
  const menu = rules.split('\n').find(line => line.startsWith('| 路由和菜单 |'));
  assert.match(menu, /对象入口.*meta\.entity\.read.*data\.record\.read/);
  assert.match(menu, /分析.*资源.*权限/);
});

test('0.4.14 安装版按最终输入验收，仓库运行完整独立回归', () => {
  checkGuide('references/principal-filter-verification.md', ['0.4.12', 'x-tenant-id', '网关', 'verifiedIdentity', 'untrusted_permission_filter']);
  checkGuide('references/testing-and-audit.md', ['57 组', '共享引用', '同一返回', '具名默认导入', '同 ID', 'onDataLoad', '解构', '最终 JSON']);
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /node scripts\/test-permission-final-bindings\.mjs/);
  const workflow = fs.readFileSync(new URL('../.github/workflows/skill-metadata-lint.yml', import.meta.url), 'utf8');
  assert.match(workflow, /for file in scripts\/test-\*\.mjs; do\s+node "\$file"/);
});

test('IAM 以可信访问上下文为准，拒读只清理已确认的范围', () => {
  const rules = read('references/permission-boundaries.md');
  assert.doesNotMatch(rules, /derive the current App from .scope. first/);
  assert.match(rules, /service-principal-permission\.md#核对授权范围/);
  const runtime = read('references/ui-permission-runtime.md');
  const recovery = runtime.split('## Refresh generation')[1].split('## ')[0];
  assert.match(recovery, /refreshPermissions\(\)[\s\S]*assertKnownScope\(attempt, nextAccess\)[\s\S]*refreshSchema\(\)[\s\S]*assertTrustedBinding\(attempt, nextAccess, nextSchema\)\s+advanceAccessGeneration/);
  assert.match(runtime, /首次渲染.*旧.*Effect/);
  const tests = read('references/testing-and-audit.md');
  assert.match(tests, /另一租户.*另一应用.*授权行/);
  assert.match(tests, /单条拒读.*在途分页.*批量/);
  assert.match(tests, /Schema 缺对象.*404/);
});

test('新项目从认证贯通到撤权，复用模板也需验证真实请求链', () => {
  const entry = read('SKILL.md');
  assert.match(entry, /testing-and-audit\.md#新项目首次验收/);
  const guide = read('references/testing-and-audit.md');
  assert.match(guide, /新项目首次验收[\s\S]*旧模板.*认证.*权限/);
  assert.match(guide, /SDK.*共享请求层.*权限加载器/);
  assert.match(guide, /导航.*字段.*列表.*静态/);
  assert.match(guide, /只读项目.*写入口.*负向测试.*禁止.*补.*写.*原始失败/);
});
