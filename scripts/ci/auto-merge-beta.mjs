// Executed from the default branch. Only the read-only planner sees the CI archive.
import { isDeepStrictEqual } from 'node:util';
import { eligible } from './review/github.mjs';
import { changesReviewer, reviewerPaths } from './review/paths.mjs';

export const target = Object.freeze({
  repository: 'qfeius/make-platform-skills',
  repositoryId: 1198309171,
  workflowId: 309790385,
  baseRef: 'beta',
});
const requiredJobs = ['Validate skill metadata', 'coverage', 'compare', 'quality-gate'];
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s) && !/^0+$/.test(s);
const sameRepo = (repo) => repo?.id === target.repositoryId && repo.full_name === target.repository;
const success = (row) => row.status === 'completed' && row.conclusion === 'success';
const sourceMatches = (pr, run) =>
  pr.head?.repo?.id === run.head_repository?.id && pr.head.ref === run.head_branch && pr.head.sha === run.head_sha;
const isCandidate = (pr) =>
  positive(pr?.number) &&
  pr.state === 'open' &&
  pr.draft === false &&
  sameRepo(pr.base?.repo) &&
  pr.base.ref === target.baseRef &&
  sha(pr.base.sha) &&
  positive(pr.head?.repo?.id) &&
  sha(pr.head.sha) &&
  !!pr.head.ref;

class Hold extends Error {}
function requireMatch(condition, message) {
  if (!condition) throw new Hold(message);
}

function protection(rules) {
  const prs = rules.filter((rule) => rule.type === 'pull_request').map((rule) => rule.parameters);
  const checks = rules.filter((rule) => rule.type === 'required_status_checks').map((rule) => rule.parameters);
  requireMatch(
    prs.length &&
      checks.some((rule) => rule.strict_required_status_checks_policy === true) &&
      ['Validate skill metadata', 'quality-gate'].every((name) =>
        checks.some((rule) =>
          rule.required_status_checks?.some((c) => c.context === name && c.integration_id === 15368),
        ),
      ),
    'beta 缺少强制 PR、同步最新分支或两项 GitHub Actions 必过检查',
  );
  return prs;
}

async function checkReview(api, pr, rules) {
  const files = await api.list('/pulls/' + pr.number + '/files');
  requireMatch(
    positive(pr.changed_files) &&
      files.length === pr.changed_files &&
      new Set(files.map((f) => f.filename)).size === files.length &&
      files.every((f) => f.filename && (f.status !== 'renamed' || f.previous_filename)),
    '变更路径不完整',
  );
  if (!files.some((f) => changesReviewer(f.filename) || changesReviewer(f.previous_filename))) return;

  // GitHub enforces team membership on the merge itself. An arbitrary APPROVED
  // review never substitutes for the matching active team rule.
  requireMatch(
    rules.some(
      (rule) =>
        rule.dismiss_stale_reviews_on_push === true &&
        rule.required_reviewers?.some(
          (team) =>
            team.reviewer?.type === 'Team' &&
            positive(team.reviewer.id) &&
            positive(team.minimum_approvals) &&
            isDeepStrictEqual(team.file_patterns, reviewerPaths),
        ),
    ),
    '缺少匹配的维护团队审批规则或未启用新提交撤销审批',
  );
  const reviews = await api.list('/pulls/' + pr.number + '/reviews');
  const latest = new Map();
  // Reviews are returned in chronological order. Comments do not revoke a vote.
  for (const review of reviews) {
    const user = review.user;
    if (user?.type === 'User' && positive(user.id) && user.id !== pr.user?.id && review.state !== 'COMMENTED')
      latest.set(user.id, review);
  }
  requireMatch(
    positive(pr.user?.id) &&
      [...latest.values()].some((review) => review.state === 'APPROVED' && review.commit_id === pr.head.sha),
    '等待最新提交的独立审批',
  );
}

// Filter by source repository as well as SHA: branches and commits can be shared across forks.
async function latestRun(api, pr) {
  const path = '/actions/workflows/' + target.workflowId + '/runs?event=pull_request&head_sha=' + pr.head.sha;
  // An explicit different PR can share the head (e.g. release to main).
  // Keep unknown bindings in contention so a newer failure cannot be hidden.
  const runs = (await api.list(path, 'workflow_runs')).filter(
    (run) =>
      sourceMatches(pr, run) &&
      !(
        run.pull_requests?.length === 1 &&
        positive(run.pull_requests[0]?.number) &&
        run.pull_requests[0].number !== pr.number
      ),
  );
  const newest = runs.sort((a, b) => b.run_number - a.run_number)[0];
  requireMatch(newest && eligible(newest, target) && success(newest), '最新 PR 检查尚未全部成功');
  return newest;
}

function matchesPull(run, pr) {
  const [link] = run.pull_requests;
  return (
    !link ||
    (link.number === pr.number &&
      (!link.base || (link.base.sha === pr.base.sha && link.base.ref === pr.base.ref)) &&
      (!link.head ||
        (link.head.sha === pr.head.sha && (!link.head.repo || link.head.repo.id === pr.head.repo.id))))
  );
}

async function verify(api, pr, run) {
  requireMatch(
    isCandidate(pr) && sourceMatches(pr, run) && matchesPull(run, pr) && sha(pr.merge_commit_sha),
    'PR、目标或预合并提交不匹配',
  );
  const commit = await api.get('/commits/' + pr.merge_commit_sha);
  requireMatch(
    commit.sha === pr.merge_commit_sha &&
      isDeepStrictEqual(
        commit.parents?.map((p) => p.sha),
        [pr.base.sha, pr.head.sha],
      ),
    '预合并父提交不匹配',
  );
  const jobs = await api.list('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs', 'jobs');
  requireMatch(
    jobs.length === requiredJobs.length &&
      requiredJobs.every((name) =>
        jobs.some(
          (job) =>
            job.name === name &&
            job.run_id === run.id &&
            job.run_attempt === run.run_attempt &&
            job.head_sha === pr.head.sha &&
            success(job),
        ),
      ),
    '本轮四项任务未全部通过',
  );
  return {
    pr: pr.number,
    runId: run.id,
    runAttempt: run.run_attempt,
    baseSha: pr.base.sha,
    headSha: pr.head.sha,
    candidateSha: pr.merge_commit_sha,
    headRepositoryId: pr.head.repo.id,
  };
}

async function guard(api, number, operation) {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof Hold)) throw error;
    api.log('PR #' + number + ' 未合并：' + error.message);
    return null;
  }
}

// Jobs triggered by forks may have an empty pull_requests array. Resolve the
// unique open PR via GitHub first. The report may veto a match, never select it.
export async function plan(api, event) {
  api.log('核对 beta 候选和本轮 CI 记录');
  const trigger = event?.workflow_run;
  if (
    event !== null &&
    (event?.action !== 'completed' ||
      !sameRepo(event.repository) ||
      !eligible(trigger, target) ||
      !success(trigger))
  )
    return [];
  const pulls = (await api.list('/pulls?state=open&base=beta')).filter(isCandidate);
  const selected = [];
  for (const item of pulls) {
    if (trigger && !sourceMatches(item, trigger)) continue;
    const scope = await guard(api, item.number, async () => {
      const run = await latestRun(api, item);
      requireMatch(
        !trigger ||
          (trigger.id === run.id && trigger.run_attempt === run.run_attempt && matchesPull(trigger, item)),
        '触发事件已过期或关联了其他 PR',
      );
      requireMatch(pulls.filter((p) => sourceMatches(p, run)).length === 1, '不能唯一定位 PR');
      const pr = await api.get('/pulls/' + item.number);
      requireMatch(pr.number === item.number, 'PR 编号不一致');
      const scope = await verify(api, pr, run);
      let summary;
      try {
        summary = await api.summary(run);
      } catch {
        // A long-open PR with an expired report must not block other approvals.
        throw new Hold('无法校验本轮报告，请检查工件或重新运行完整 CI');
      }
      const expected = {
        ...scope,
        runId: String(run.id),
        repository: target.repository,
        baseRef: target.baseRef,
        headRef: pr.head.ref,
      };
      requireMatch(
        Object.entries(expected).every(([k, v]) => summary?.[k] === v) &&
          summary.status === 'pass' &&
          positive(summary.required) &&
          summary.executed === summary.required &&
          summary.failed?.length === 0 &&
          summary.problems?.length === 0,
        '报告不完整、过期或与当前 PR 不匹配',
      );
      return scope;
    });
    if (scope) selected.push(scope);
  }
  api.log('待复核 ' + selected.length + ' 个 PR');
  return selected;
}

// Re-read all decision inputs in the trusted write job. No artifact is opened here.
export async function merge(api, scope) {
  const number = scope?.pr;
  if (!positive(number)) throw Error('无效的候选编号');
  api.log('复核 PR #' + number);
  return guard(api, number, async () => {
    const path = '/pulls/' + number;
    const pr = await api.get(path);
    requireMatch(isCandidate(pr) && pr.number === number && pr.head.sha === scope.headSha, 'PR 已改变');
    const run = await latestRun(api, pr);
    requireMatch(
      run.id === scope.runId &&
        run.run_attempt === scope.runAttempt &&
        isDeepStrictEqual(await verify(api, pr, run), scope),
      '检查轮次或提交已改变',
    );
    const tip = await api.get('/branches/beta');
    requireMatch(tip.commit?.sha === scope.baseSha, 'beta 已更新');
    const rules = protection(await api.list('/rules/branches/beta'));
    await checkReview(api, pr, rules);

    // File/review pagination can take time. A merge PUT binds only the head SHA.
    // Re-read the run, target and pull after those checks, then let GitHub enforce
    // the protected branch rules at the time of the write.
    const fresh = await latestRun(api, pr);
    requireMatch(fresh.id === scope.runId && fresh.run_attempt === scope.runAttempt, '检查已重跑');
    requireMatch((await api.get('/branches/beta')).commit?.sha === scope.baseSha, 'beta 已更新');
    const current = await api.get(path);
    requireMatch(
      isCandidate(current) &&
        current.number === number &&
        sourceMatches(current, fresh) &&
        current.base.sha === scope.baseSha &&
        current.merge_commit_sha === scope.candidateSha &&
        current.changed_files === pr.changed_files &&
        current.mergeable === true &&
        current.mergeable_state === 'clean',
      'PR 已更新、有冲突或规则未满足',
    );
    const result = await api.merge(number, scope.headSha);
    requireMatch(result?.merged === true && sha(result.sha), 'GitHub 未确认合并');
    api.log('已合并 PR #' + number + '，CI ' + run.id + '，合并提交 ' + result.sha);
    return result.sha;
  });
}
