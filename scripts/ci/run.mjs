import { publicationPlan, fromPublishedChannels, versionNotes } from './publication.mjs';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPlan, discover, loadPolicy } from './plan.mjs';
import { reviewSnapshots } from './skill-review/scan.mjs';
import { skillPolicy, newReviewSignals } from './skill-review/manifest.mjs';
import { platformCaseIds, releaseInventory } from './platform.mjs';
import { compare } from './compare.mjs';
import { comparisonSummary } from './comparison-summary.mjs';
import { readRuleVersions } from './applicability.mjs';
import { offersReuse, reuse } from './probes/reuse.mjs';
import { pocCases } from './probes/poc.mjs';
import { evaluateGate } from './gate.mjs';

const env = process.env;
const root = process.cwd();
const output = env.CI_OUTPUT;
const base = env.CI_BASE_ROOT;
const action = process.argv[2];
const platform = process.argv[3] === '--platform';

function readScope() {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event.pull_request;
  if (
    !['pull_request', 'push'].includes(env.GITHUB_EVENT_NAME) ||
    !!pr !== (env.GITHUB_EVENT_NAME === 'pull_request')
  )
    throw new Error('Unsupported event or missing PR');
  const scope = {
    repository: env.GITHUB_REPOSITORY,
    pr: pr ? event.number : 0,
    ...(pr ? { headRepositoryId: pr.head.repo?.id, headRef: pr.head.ref } : {}),
    baseRef: pr ? pr.base.ref : event.ref,
    runId: env.GITHUB_RUN_ID,
    runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
    baseSha: pr ? pr.base.sha : env.CI_PUSH_BASE || event.before,
    headSha: pr ? pr.head.sha : event.after,
    candidateSha: env.GITHUB_SHA,
  };
  if (
    !scope.repository ||
    !scope.baseRef ||
    !scope.runId ||
    !(scope.runAttempt > 0) ||
    (pr &&
      (!(scope.pr > 0) ||
        !Number.isSafeInteger(scope.pr) ||
        !scope.headRef ||
        !Number.isSafeInteger(scope.headRepositoryId) ||
        scope.headRepositoryId < 1)) ||
    ![scope.baseSha, scope.headSha, scope.candidateSha].every(
      (v) => /^[a-f0-9]{40}$/.test(v) && !/^0+$/.test(v),
    )
  )
    throw new Error('Incomplete event binding');
  return { scope, draft: pr?.draft === true };
}

function save(name, value) {
  writeFileSync(join(output, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}
function read(name) {
  try {
    return JSON.parse(readFileSync(join(output, name + '.json'), 'utf8'));
  } catch {
    console.error('[ci] missing or invalid report: ' + name);
    return null;
  }
}

// CI does not know the organization service configuration or delivery status.
function scopeForAI(summary, draft) {
  if (!summary.pr) return '本次为分支推送，不触发 PR 的 AI Review。';
  if (draft) return '草稿 PR 本轮不触发 AI Review。';
  return '组织 AI Review 为可选服务。仅在 PR Checks 中有本轮结果时核对其结论。';
}

function stepSummary(summary, plan, comparison, skillReview, draft) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  const checked =
    summary.status === 'pass' ? comparison.cases.filter((row) => plan.pocCaseIds.includes(row.id)) : null;
  const pocNote = checked
    ? '候选通过 ' +
      checked.filter((row) => row.after.status === 'pass').length +
      ' / ' +
      plan.pocCaseIds.length +
      '，未到适用版本 ' +
      checked.filter((row) => row.after.reason === 'before_contract').length +
      '，既有差异 ' +
      checked.filter((row) => row.classification === 'existing').length +
      '，已修复 ' +
      checked.filter((row) => row.classification === 'fixed').length
    : '请核对本轮证据';
  const lines = [
    '## Platform CI · ' + summary.status,
    '基线 ' + summary.baseSha + ' → 候选 ' + summary.candidateSha,
    '通过 ' +
      summary.executed +
      ' / ' +
      summary.required +
      ' 项（脚本与指定用例分别计数）。前后对照 ' +
      JSON.stringify(summary.counts),
    '受控 POC · ' +
      pocNote +
      '。见 `comparison.json` 的 `poc.*`。运行分发模块、宿主验收器与权限刷新示例。使用受控输入，未验证真实租户或 AI 生成应用。示例差异只说明该版 Skill 文档的行为，真实应用需要单独复现。',
    '共享读取示例 · ' +
      (comparison?.cases?.find((row) => row.id === reuse.id)?.classification ?? 'incomplete') +
      '。unsupported 表示两版都没有提供示例，未执行。',
    scopeForAI(summary, draft),
    ...(summary.pr && !draft
      ? [
          '提交人可在个人 Codex 中执行 `$qfei-review-skills 评审 PR #' +
            summary.pr +
            '`。请确认目标仓库，读取本轮报告。自评不代替维护人审批。',
        ]
      : []),
    ...(plan.bootstrap
      ? ['首轮引入，目标分支没有已批准清单。本次使用候选清单观察，启用必过前需独立核准。']
      : []),
  ];
  if (plan.platformCaseIds) {
    const rows = comparison?.cases?.filter((c) => platformCaseIds.includes(c.id)) ?? [];
    const count = (state) => rows.filter((row) => row.classification === state).length;
    lines.push(
      '构建产物、配置来源和发布命令 · 已记录 ' +
        rows.length +
        ' / ' +
        platformCaseIds.length +
        '，回归 ' +
        count('regression') +
        '，新增失败 ' +
        count('new-failure') +
        '，既有 ' +
        count('existing') +
        '，不适用 ' +
        count('unsupported') +
        '，未完成 ' +
        count('incomplete') +
        '。受控宿主使用固定版本依赖，详见 comparison.json。',
    );
  }
  const notes = [...summary.problems, ...summary.failed];
  if (summary.skillReview) {
    const { version, before, after, affected, added, existing, fixed } = summary.skillReview;
    lines.push(
      'qfei-review-skills · 规则 ' +
        version +
        ' · 扫描 ' +
        before +
        ' → ' +
        after +
        ' 个入口，影响 ' +
        affected +
        ' 个 Skill。' +
        '新增线索 ' +
        added +
        '，延续 ' +
        existing +
        '，消失 ' +
        fixed +
        '。线索不单独定责。',
    );
    const v = summary.skillReview.versions;
    lines.push(
      'Skill 版本 · ' +
        (plan.versionEnforced ? '必检' : '开发分支推送，仅提示') +
        ' · ' +
        v.status +
        ' · 变更 ' +
        v.checked +
        ' 个，错误 ' +
        v.errors +
        ' 项，提醒 ' +
        v.warnings +
        ' 项。发布记录 ' +
        v.history +
        '。',
    );
    notes.push(...versionNotes(skillReview.versions));
    for (const { code, file, unit } of newReviewSignals(skillReview))
      notes.push('待复核 ' + unit + ' · ' + file + ' · ' + code);
  } else lines.push('qfei-review-skills 未完成或证据不一致，不能视为已覆盖。');
  for (const c of summary.unverified)
    notes.push('条件用例未验 ' + c.file + ' ' + c.reason + '（' + c.owner + '）');
  for (const w of summary.waivers)
    notes.push('豁免 ' + w.file + ' ' + w.owner + ' ' + w.until + ' ' + w.reason);
  const details = comparisonSummary(comparison?.cases ?? [], notes);
  if (details) lines.push('<pre>' + details + '</pre>');
  lines.push('完整计划、各版本结果与诊断见本次运行的 platform-ci-report 工件。');
  appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n');
}

async function run() {
  const { scope, draft } = readScope();
  mkdirSync(output, { recursive: true });
  console.log('[ci] ' + action + ' ' + scope.candidateSha);
  if (action === 'collect') {
    const path = join(output, 'events.jsonl');
    const events = existsSync(path)
      ? readFileSync(path, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((s) => JSON.parse(s))
      : [];
    save('execution', { scope, events });
    console.log('[ci] collected ' + events.length + ' execution records');
    return;
  }
  const { policy, bootstrap } = loadPolicy(base, root);
  if (action === 'compare') {
    const comparison = await compare({
      baseRoot: base,
      candidateRoot: root,
      policy,
      platformModules: platform ? (env.CI_PLATFORM_MODULES ?? null) : undefined,
    });
    save('comparison', { scope, ...comparison });
    console.log('[ci] compared ' + comparison.cases.length + ' scenarios');
    return;
  }
  const expected = {
    ...createPlan({
      scope,
      policy,
      baseline: discover(base, policy),
      candidate: discover(root, policy),
      today: new Date().toISOString().slice(0, 10),
    }),
    bootstrap,
    ruleVersions: readRuleVersions(base, root),
    reuseAvailable: { before: offersReuse(base), after: offersReuse(root) },
    ...(platform ? { platformCaseIds, releaseExamples: releaseInventory(base, root) } : {}),
    pocCaseIds: pocCases.map(({ id }) => id),
    skillPolicy,
    ...publicationPlan(scope, policy.releaseChannels),
  };
  if (!['coverage', 'gate'].includes(action)) throw new Error('Unknown command');
  // Both jobs use independent checkouts. The gate reproduces the observations
  // using the target checker rather than accepting counts supplied by a PR.
  const skillReview = action === 'gate' ? read('skill-review') : null;
  const { review, distribution } = reviewSnapshots(
    base,
    root,
    policy.distribution,
    fromPublishedChannels(root, scope, expected.releaseChannels, skillReview?.versions?.history?.refs),
  );
  const expectedReview = { scope, ...review };
  if (action === 'coverage') {
    save('plan', expected);
    save('distribution', { scope, ...distribution });
    save('skill-review', expectedReview);
    console.log(
      '[ci] Skill versions ' +
        review.versions.status +
        ' · ' +
        review.versions.checks.length +
        ' units · history ' +
        review.versions.history.status,
    );
    console.log(
      '[ci] qfei-review-skills ' +
        review.before.length +
        ' → ' +
        review.after.length +
        ' units, ' +
        newReviewSignals(review).length +
        ' new signals',
    );
    console.log(
      '[ci] planned ' +
        expected.tasks.length +
        ' invocations, ' +
        distribution.after.documents +
        ' documents',
    );
    return;
  }
  const jobs = {
    'skill-metadata': env.CI_METADATA_STATUS,
    coverage: env.CI_COVERAGE_STATUS,
    compare: env.CI_COMPARE_STATUS,
  };
  const comparison = read('comparison');
  const execution = read('execution');
  const { results, summary } = evaluateGate({
    scope,
    expected,
    plan: read('plan'),
    distribution: read('distribution'),
    expectedReview,
    skillReview,
    comparison,
    execution,
    jobs,
    confirmed: policy.comparison?.confirmedReadOnlyVariants,
  });
  save('results', { scope, ...results, events: execution?.events ?? [] });
  save('summary', summary);
  stepSummary(summary, expected, comparison, expectedReview, draft);
  console.log('[ci] ' + summary.status + ' ' + JSON.stringify(summary.counts));
  if (summary.status !== 'pass') process.exitCode = 1;
}

try {
  await run();
} catch (error) {
  console.error('[ci] ' + action + ' failed: ' + error.message);
  process.exitCode = 1;
}
