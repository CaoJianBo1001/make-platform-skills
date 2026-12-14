import assert from 'node:assert/strict';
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
          if (operation === 'app promote') assert.ok(args.includes('--yes'), where);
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

test('成功且适用时展示 Beta 后续操作，浏览器验收独立报告', () => {
  assert.match(guide, /:codex-followup\[发布到 prod 环境上\]/);
  assert.match(guide, /Beta[^。\n]*Ready`?\s*(?:且|并且|并)[^。\n]*提交[^。\n]*(?:展示|给出)[^。\n]*Prod/);
  assert.match(guide, /(?:支持[^。\n]*)?客户端(?:，|应|须|必须|一律)?在代码块外(?:显示|展示|给出|输出)/, '支持后续操作的客户端须给出下一步');
  assert.match(guide, /(?:其他|不支持)[^。\n]*客户端(?:则|应|须|必须|直接)?(?:提示|显示|输出)/, '其他客户端须给出同义提示');
  assert.match(guide, /(?:浏览器验收[^。\n]*(?:单独|独立)|(?:单独|独立)[^。\n]*浏览器验收)/);
  assert.doesNotMatch(guide, /(?:仅在|只有)[^。\n]*浏览器验收(?:通过|成功)[^。\n]*(?:提示|展示|后续操作)/);
});
