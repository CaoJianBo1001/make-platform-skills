import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const cli = read('skills/makecli/SKILL.md');
const verification = read('skills/makecli/references/schema-change-verification.md');
const data = read('skills/makedsl/references/DataAPIDesign.md');
const preview = verification.match(/<!-- schema-preview -->\s*```bash\n([\s\S]*?)```/);
assert.ok(preview, '需要可单独执行的只读差异示例');
assert.doesNotMatch(cli, /makecli diff[^\n]*&&[^\n]*makecli apply/, '差异预览不能串联写入');
assert.doesNotMatch(cli, /diff exit code: 0 = no differences, 1 = differences found/,
  '入口不能保留将原始 CLI 退出码 1 直接当作差异成功的旧规则');
const sandbox = mkdtempSync(path.join(tmpdir(), 'make-schema-guidance-'));
const unchanged = {
  appKey: 'review_beta',
  entities: [{ key: 'document', status: 'unchanged' }],
  relations: null,
  summary: { added: 0, removed: 0, changed: 0, unchanged: 1 },
};
const changed = {
  ...unchanged,
  entities: [{ key: 'document', status: 'changed', fields: [{ key: 'title', status: 'changed' }] }],
  summary: { added: 0, removed: 0, changed: 1, unchanged: 0 },
};
const cases = [
  { name: '配置错误也返回 1', status: 1, stderr: 'error: profile is not configured', expected: 2 },
  { name: '已验证无差异', status: 0, result: unchanged, expected: 0 },
  { name: '已验证有差异', status: 1, result: changed, expected: 1 },
  { name: '字段和唯一约束明细保留', status: 1, result: {
    ...changed, entities: [{ ...changed.entities[0], constraints: [{ name: 'document_unique', status: 'changed', detail: 'fields changed' }] }],
  }, expected: 1 },
  { name: '空切片输出 null', status: 0, result: {
    ...unchanged, entities: null, summary: { added: 0, removed: 0, changed: 0, unchanged: 0 },
  }, expected: 0 },
  { name: '通用执行错误', status: 2, stderr: 'error: request failed', expected: 2 },
  { name: '部分差异输出后仍报错', status: 1, result: changed, stderr: 'error: output interrupted', expected: 2 },
  { name: '其他错误码即使有差异 JSON 也不通过', status: 2, result: changed, expected: 2 },
  { name: '错误信封不是差异结果', status: 1, result: { code: 400, message: 'invalid profile' }, expected: 2 },
  { name: '退出 0 但没有输出', status: 0, expected: 2 },
  { name: '退出 1 但只有普通错误文本', status: 1, stdout: 'error: configuration invalid', expected: 2 },
  { name: '损坏 JSON', status: 1, stdout: '{"appKey":', expected: 2 },
  { name: '退出 0 但有差异', status: 0, result: changed, expected: 2 },
  { name: '退出 1 但无差异', status: 1, result: unchanged, expected: 2 },
  { name: '汇总遗漏字段', status: 0, result: { ...unchanged, summary: { changed: 0 } }, expected: 2 },
  { name: '汇总使用负数', status: 0, result: { ...unchanged, summary: { ...unchanged.summary, changed: -1 } }, expected: 2 },
  { name: '汇总与实际项目不一致', status: 1, result: { ...changed, entities: [] }, expected: 2 },
  { name: '项目状态未知', status: 1, result: { ...changed, entities: [{ key: 'document', status: 'unknown' }] }, expected: 2 },
  { name: '字段明细结构损坏', status: 1, result: { ...changed, entities: [{ ...changed.entities[0], fields: 'incomplete' }] }, expected: 2 },
  { name: '约束明细缺失名称', status: 1, result: { ...changed, entities: [{ ...changed.entities[0], constraints: [{ status: 'changed' }] }] }, expected: 2 },
  { name: '关系明细结构损坏', status: 1, result: {
    ...changed, entities: [], relations: [{ key: 'document_owner', status: 'changed', detail: {} }],
  }, expected: 2 },
  { name: '应用键缺失', status: 1, result: { ...changed, appKey: '' }, expected: 2 },
  { name: '进程被信号中断', signal: 'SIGTERM', expected: 2 },
];
try {
  const bin = path.join(sandbox, 'bin'); mkdirSync(bin);
  const log = path.join(sandbox, 'calls.jsonl');
  const installedSkill = path.join(sandbox, 'skill installation', 'makecli');
  cpSync(new URL('skills/makecli/', root), installedSkill, { recursive: true });
  const originalInput = path.join(sandbox, 'schema with spaces');
  mkdirSync(originalInput);
  writeFileSync(path.join(originalInput, 'app.yaml'), 'type: Make.App\nkey: review_beta\n');
  writeFileSync(path.join(bin, 'makecli'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.SCHEMA_TEST_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'app' && args[1] === 'info') {
  if (process.env.SCHEMA_EDIT_FILE) fs.writeFileSync(process.env.SCHEMA_EDIT_FILE, 'type: Make.Entity\\nkey: other\\nappKey: second_app\\n');
  process.stderr.write(process.env.SCHEMA_INFO_DIAGNOSTIC || '');
  process.stdout.write(process.env.SCHEMA_TEST_INFO || '');
  process.exit(Number(process.env.SCHEMA_INFO_EXIT || 0));
}
if (args[0] === 'entity' || args[0] === 'relation') {
  const key = args[2], appKey = args[args.indexOf('--app') + 1];
  process.stdout.write(JSON.stringify({data:{key, name:key, appKey, type:args[0] === 'entity' ? 'Make.Entity' : 'Make.Relation'}}));
  process.exit(0);
}
if (args[0] !== 'diff') process.exit(99);
if (process.env.SCHEMA_EXPECT_EOF) {
  const timer = setTimeout(() => process.exit(97), 1000);
  process.stdin.resume();
  process.stdin.once('end', () => {
    clearTimeout(timer);
    process.stdout.write(process.env.SCHEMA_TEST_STDOUT);
  });
  return;
}
if (process.env.SCHEMA_CANCEL_MARK) {
  fs.writeFileSync(process.env.SCHEMA_CANCEL_MARK, args[args.indexOf('-f') + 1]);
  // Keep the CLI alive until the test cancels the preview.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
  process.exit(98);
}
if (process.env.SCHEMA_TEMPORARY_EDIT) {
  const source = process.env.SCHEMA_TEMPORARY_EDIT;
  const original = fs.readFileSync(source, 'utf8');
  fs.writeFileSync(source, original.replace('expense', 'unreviewed'));
  const input = require('node:path').join(args[args.indexOf('-f') + 1], 'a.yml');
  const actual = fs.readFileSync(input,'utf8').includes('unreviewed') ? 'unreviewed' : 'expense';
  fs.writeFileSync(source, original);
  const diff = JSON.parse(process.env.SCHEMA_TEST_STDOUT);
  diff.entities[0].key = actual;
  process.stdout.write(JSON.stringify(diff));
  process.exit(0);
}
process.stdout.write(process.env.SCHEMA_TEST_STDOUT || '');
process.stderr.write(process.env.SCHEMA_TEST_STDERR || '');
if (process.env.SCHEMA_TEST_SIGNAL) process.kill(process.pid, process.env.SCHEMA_TEST_SIGNAL);
else process.exit(Number(process.env.SCHEMA_TEST_EXIT));
`, { mode: 0o755 });
  for (const scenario of cases) {
    writeFileSync(log, '');
    const result = spawnSync('bash', ['-c', preview[1]], {cwd:sandbox,encoding:'utf8',env:{...process.env,
      PATH:`${bin}${path.delimiter}${process.env.PATH}`, SCHEMA_TEST_LOG:log,
      SCHEMA_TEST_EXIT:String(scenario.status ?? 0), SCHEMA_TEST_SIGNAL:scenario.signal ?? '',
      SCHEMA_TEST_STDOUT:scenario.stdout ?? (scenario.result ? JSON.stringify(scenario.result) : ''),
      SCHEMA_TEST_STDERR:scenario.stderr ?? '', MAKECLI_SKILL_DIR:installedSkill,
      MAKE_SCHEMA_APP_KEY:'review_beta',MAKE_SCHEMA_DIR:'schema with spaces',MAKE_SCHEMA_CONTEXT:'dev',MAKE_SCHEMA_PROFILE:'existing-profile'}});
    assert.equal(result.status,scenario.expected,`${scenario.name}：错误必须与已验证差异区分；${result.stderr}`);
    if (scenario.expected === 2) assert.equal(result.stdout, '', `${scenario.name}：不能输出未经确认的差异`);
    else assert.deepEqual(JSON.parse(result.stdout), scenario.result, `${scenario.name}：保留完整差异结果`);
    const calls=readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    const copied = calls[0][2];
    assert.deepEqual(calls,[['diff','-f',copied,'--max-depth','2','--context','dev','--profile','existing-profile','--output','json']],
      `${scenario.name}：仅运行只读 diff，保留身份与 JSON 参数`);
    assert.ok(path.isAbsolute(copied) && copied !== originalInput && !existsSync(copied),
      `${scenario.name}：CLI 读取审查过的私有副本，结束后清理`);
  }
  const missing = spawnSync(process.execPath, [path.join(installedSkill, 'scripts/preview-schema-change.mjs'), '-f', 'schema'], {
    cwd: sandbox, encoding: 'utf8', env: { ...process.env, PATH: path.join(sandbox, 'missing-cli') },
  });
  assert.equal(missing.status, 2, '缺少 CLI 必须停止');
  assert.equal(missing.stdout, '');

  const entity = app => `{type: Make.Entity, key: expense, appKey: ${app}, properties: {fields: []}}\n`;
  const relation = app => `type: Make.Relation\nkey: linked\nappKey: ${app}\n`;
  const bound = ['--expected-app', 'review_beta'];
  function scoped(files, { options = bound, role = 'beta', actual = 'review_beta', diffApp = 'review_beta',
    local = {entities:['expense'], relations:[]}, infoExit = 0, diagnostic = '', editFile = '', temporaryEdit = false, expectEOF = false, update } = {}) {
    const dir = mkdtempSync(path.join(sandbox, 'manifest '));
    for (const [file, yaml] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), yaml);
    }
    writeFileSync(log, '');
    const listed = keys => keys.map(key => ({key,status:'unchanged'}));
    const nativeDiff = {appKey:diffApp, entities:listed(local.entities), relations:listed(local.relations),
      summary:{added:0, removed:0, changed:0, unchanged:local.entities.length + local.relations.length}};
    const params = ['--file=' + dir, '--context=test', '--profile', 'fixture', ...options];
    const run = spawnSync(process.execPath, [path.join(installedSkill, 'scripts/preview-schema-change.mjs'), ...params], {
      cwd: sandbox, encoding: 'utf8', env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH,
        SCHEMA_TEST_LOG: log, SCHEMA_TEST_INFO: JSON.stringify({app:{key:actual,meta:{appRole:role}}, _notice:{update}}),
        SCHEMA_INFO_DIAGNOSTIC: diagnostic, SCHEMA_EDIT_FILE: editFile ? path.join(dir,editFile) : '',
        SCHEMA_TEMPORARY_EDIT: temporaryEdit ? path.join(dir,'a.yml') : '',
        SCHEMA_EXPECT_EOF: expectEOF ? '1' : '',
        SCHEMA_INFO_EXIT: String(infoExit), SCHEMA_TEST_EXIT:'0', SCHEMA_TEST_STDOUT: JSON.stringify(nativeDiff) },
    });
    const calls = readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    if (run.status === 2) assert.equal(run.stdout, '', '拒绝时不能输出已验证差异');
    return { run, calls, commands: calls.map(args => args[0]) };
  }
  for (const files of [
    {'a.yaml':entity('review_beta'), 'team/b.yml':relation('other_beta')},
    {'all.yml':entity('review_beta') + '---\n' + relation('other_beta')},
    {'app.yaml':'type: Make.App\nkey: proj\n', 'schema.yaml':entity('review_beta')},
    {'single.yaml':entity('other_beta')},
    {'all.yaml':'type: Make.App\nkey: review_beta\n---\ntype: Make.App\nkey: other_beta\n'},
    {'bad.yaml':'type: Make.Entity\nkey: expense\nappKey: [\n'},
  ]) {
    const {run,commands} = scoped(files);
    assert.equal(run.status,2,'混合／错误／无法解析的目标不能通过预览：'+JSON.stringify(Object.keys(files)));
    assert.deepEqual(commands,[], '目标不符应在远端查询前发现');
  }
  const same = {'a.yaml': entity('review_beta') + '---\n' + relation('review_beta'),
    'team/b.yml':'type: Make.Entity\nkey: team\nbase: &owner {appKey: review_beta}\n<<: *owner\n',
    '.cache/wrong.yaml':entity('hidden'), 'team/deep/wrong.yml':entity('too_deep')};
  for (const options of [bound, []]) {
    const ok = scoped(same,{options,local:{entities:['expense','team'],relations:['linked']}});
    assert.equal(ok.run.status,0,ok.run.stderr);
    assert.deepEqual(ok.commands,['app','diff','entity','entity','relation']);
    assert.ok(ok.calls[0].includes('review_beta') && ok.calls[0].includes('fixture'));
  }
  for (const opts of [{role:'prod'}, {role:null}, {actual:'other_beta'}, {infoExit:1}]) {
    const { run, commands } = scoped({'a.yml':entity('review_beta')}, opts);
    assert.equal(run.status,2,'实际键、物理角色或读取失败，不能将该预览用于写入');
    assert.deepEqual(commands,opts.infoExit ? ['app','configure'] : ['app']);
  }
  assert.equal(scoped({'a.yml':entity('review_beta')},{diffApp:'other_beta'}).run.status,2);
  assert.equal(scoped(same,{options:[...bound,'--max-depth=0']}).run.status,2);
  assert.equal(scoped({'a.yml':entity('review_beta'),'sub/wrong.yml':relation('other_beta')},
    {options:[...bound,'--max-depth','1']}).run.status,0);
  const appOnly = scoped({'app.yaml':'type: Make.App\nkey: review_beta\n'},{role:'prod'});
  assert.equal(appOnly.run.status,0,appOnly.run.stderr);
  assert.deepEqual(appOnly.commands,['diff'],'只含 App 元数据的预览不加实体写入角色限制');
  const nonInteractive = scoped({'a.yml':entity('review_beta')}, {expectEOF:true});
  assert.equal(nonInteractive.run.status,0,'只读 CLI 不能等待交互输入');
  const wide = Buffer.from('\uFEFF' + entity('0017'), 'utf16le');
  const encoded = scoped({'numeric.yml':wide},{options:['--expected-app','0017'],actual:'0017',diffApp:'0017'});
  assert.equal(encoded.run.status,0,'Go YAML 支持的 UTF-16 清单和带前导零的 App 键应保留');
  const edited = scoped({'a.yml':entity('review_beta')},{ editFile:'b.yml' });
  assert.equal(edited.run.status,2,'元数据查询期间另一个 App 的清单进入批次，不能确认原范围');
  const undone = scoped({'a.yml':entity('review_beta')},{temporaryEdit:true});
  assert.equal(undone.run.status,0,undone.run.stderr);
  assert.equal(JSON.parse(undone.run.stdout).entities[0].key,'expense','编辑后撤销也必须按审定的同一份内容查询');
  const warned = scoped({'a.yml':entity('review_beta')},{diagnostic:'fixture diagnostic with PRIVATE_HEADER'});
  assert.equal(warned.run.status,2,'有未确认诊断的角色读回不能放行');
  assert.doesNotMatch(warned.run.stderr,/PRIVATE_HEADER/);
  const notice = scoped({'a.yml':entity('review_beta')},{update:{current:'0.5.25',latest:'0.5.26',command:'makecli update'}});
  assert.equal(notice.run.status,0);
  assert.match(notice.run.stderr,/0\.5\.25[^\n]*0\.5\.26[^\n]*makecli update/,'角色读回独有的升级提示须保留');
  if (process.platform !== 'win32') {
    for (const signal of ['SIGINT', 'SIGTERM']) {
      const marker = path.join(sandbox, signal);
      const child = spawn(process.execPath, [path.join(installedSkill,'scripts/preview-schema-change.mjs'), '-f',originalInput], {
        detached: true, stdio: ['ignore','pipe','ignore'],
        env: { ...process.env, TMPDIR:sandbox, PATH:bin + path.delimiter + process.env.PATH,
          SCHEMA_TEST_LOG:log, SCHEMA_CANCEL_MARK:marker },
      });
      let stdout = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      const done = once(child, 'close');
      const deadline = Date.now() + 8000;
      while (!existsSync(marker) && Date.now() < deadline) await delay(15);
      assert.ok(existsSync(marker), 'CLI 应先进入已审定副本的差异查询');
      const copy = readFileSync(marker, 'utf8');
      assert.ok(existsSync(copy));
      process.kill(-child.pid, signal); // Cancel only this dedicated fixture process group.
      const [code] = await done;
      assert.equal(stdout, '', '取消后不能输出已验证的差异');
      assert.equal(existsSync(path.dirname(copy)), false, signal + ' 应清理私有清单及其目录');
      assert.equal(code, 2, signal + ' 应停止本次预览');
    }
  }
} finally { rmSync(sandbox,{recursive:true,force:true}); }
// 文档守卫只验证交接没有被删，不将其当作 CLI/API 实际支持的证明。
for (const phrase of ['defaultValue', '实际应用键', '载荷', '读回', '缺 key', '未知']) assert.ok(verification.includes(phrase),phrase);
assert.match(verification, /skills read[^\n]*(?:脚本|scripts)/);
assert.match(verification, /(?:原|同一)通道[^\n]*安装范围/);
assert.match(preview[1], /--expected-app "\$MAKE_SCHEMA_APP_KEY"/);
assert.match(verification, /(?:顶层|整项)[^\n]*removed[^\n]*本批[^\n]*不会删除/, '局部批次不应把清单外的整张实体或关系报成待删除');
const batch=data.slice(data.indexOf('### 批量更新一列数据'),data.indexOf('### 获取单条 Record 数据'));
for (const phrase of ['部分成功','结果未知','读回','不能','待核实']) assert.ok(batch.includes(phrase),phrase);
console.log(`schema guidance: ${cases.length} CLI output cases passed, plus installed preview, manifest scope, role, diagnostics and concurrent file changes; no writes`);
