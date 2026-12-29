const positive = (value) => Number.isSafeInteger(value) && value > 0;
const sha = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
const sameRepo = (repo, config) => repo?.id === config.repositoryId && repo.full_name === config.repository;
const runPath = '.github/workflows/skill-metadata-lint.yml';
const checkName = 'AI Review';

export function eligible(run, config) {
  return (
    run?.name === 'Skill Metadata Lint' &&
    run.path === runPath &&
    run.workflow_id === config.workflowId &&
    run.event === 'pull_request' &&
    run.status === 'completed' &&
    sameRepo(run.repository, config) &&
    positive(run.id) &&
    positive(run.run_number) &&
    positive(run.run_attempt) &&
    sha(run.head_sha) &&
    Array.isArray(run.pull_requests) &&
    run.pull_requests.length <= 1 &&
    (!run.pull_requests.length || positive(run.pull_requests[0]?.number))
  );
}

// An Actions run on a fork often has no PR number. Never recover it from an artifact.
export async function resolveBinding(run, config, resolvePulls) {
  const headRepositoryId = run.head_repository?.id;
  const authorized =
    headRepositoryId === config.repositoryId ||
    (Array.isArray(config.allowedHeadRepositoryIds) &&
      config.allowedHeadRepositoryIds.includes(headRepositoryId));
  if (
    !authorized ||
    !positive(headRepositoryId) ||
    !resolvePulls ||
    typeof run.head_branch !== 'string' ||
    !run.head_branch.trim()
  )
    return null;
  const query = {
    repositoryId: config.repositoryId,
    runId: String(run.id),
    runAttempt: run.run_attempt,
    headRepositoryId,
    headRef: run.head_branch,
    headSha: run.head_sha,
    baseRef: config.baseRef,
  };
  const matches = await resolvePulls({ ...query });
  if (!Array.isArray(matches) || matches.length !== 1) return null;
  const match = matches[0];
  if (
    !positive(match?.pr) ||
    !sha(match.baseSha) ||
    !sha(match.candidateSha) ||
    Object.keys(query).some((key) => match[key] !== query[key]) ||
    (run.pull_requests.length && run.pull_requests[0].number !== match.pr)
  )
    return null;
  return { ...query, pr: match.pr, baseSha: match.baseSha, candidateSha: match.candidateSha };
}

export async function validateEvent(event, config, resolvePulls) {
  if (
    ![config.installationId, config.appId, config.repositoryId, config.workflowId].every(positive) ||
    !/^[\w.-]+\/[\w.-]+$/.test(config.repository) ||
    !config.baseRef ||
    !config.rulesVersion ||
    event?.action !== 'completed' ||
    event.installation?.id !== config.installationId ||
    !sameRepo(event.repository, config) ||
    !eligible(event.workflow_run, config)
  )
    return null;
  const run = event.workflow_run;
  const needsBinding =
    !run.pull_requests.length || (run.head_repository && !sameRepo(run.head_repository, config));
  const binding = needsBinding ? await resolveBinding(run, config, resolvePulls) : null;
  if (needsBinding && !binding) return null;
  return { run, binding, pr: binding?.pr ?? run.pull_requests[0].number, prefix: '/repos/' + config.repository };
}

export async function currentScope(job, config, request) {
  const { run, pr, prefix, binding } = job;
  const { data: current } = await request(`GET ${prefix}/actions/runs/${run.id}`);
  if (
    !eligible(current, config) ||
    (current.pull_requests.length ? current.pull_requests[0].number !== pr : !binding) ||
    current.head_repository?.id !== run.head_repository?.id ||
    current.head_branch !== run.head_branch ||
    ['id', 'run_attempt', 'run_number', 'head_sha', 'conclusion'].some((key) => run[key] !== current[key])
  )
    return null;
  const { data: pull } = await request(`GET ${prefix}/pulls/${pr}`);
  if (
    pull?.number !== pr ||
    pull.state !== 'open' ||
    pull.draft !== false ||
    !sameRepo(pull.base?.repo, config) ||
    pull.head?.repo?.id !== (binding?.headRepositoryId ?? config.repositoryId) ||
    (run.head_branch && pull.head.ref !== run.head_branch) ||
    pull.base.ref !== config.baseRef ||
    pull.head.sha !== run.head_sha ||
    !sha(pull.base.sha) ||
    !sha(pull.merge_commit_sha)
  )
    return null;
  if (binding && (binding.baseSha !== pull.base.sha || binding.candidateSha !== pull.merge_commit_sha))
    return null;
  for (const ref of [...run.pull_requests, ...current.pull_requests]) {
    if (
      (ref.head &&
        (ref.head.sha !== pull.head.sha ||
          (ref.head.ref && ref.head.ref !== pull.head.ref) ||
          (ref.head.repo && ref.head.repo.id !== pull.head.repo.id))) ||
      (ref.base && (ref.base.sha !== pull.base.sha || ref.base.ref !== pull.base.ref))
    )
      return null;
  }
  return {
    repository: config.repository,
    pr,
    runId: String(run.id),
    runAttempt: run.run_attempt,
    baseRef: pull.base.ref,
    ...(pull.head.ref && { headRepositoryId: pull.head.repo.id, headRef: pull.head.ref }),
    headSha: pull.head.sha,
    baseSha: pull.base.sha,
    candidateSha: pull.merge_commit_sha,
    rulesVersion: config.rulesVersion,
  };
}

export async function publish(job, config, request, state, save, isCurrent) {
  const { prefix } = job;
  const { review, scope } = state;
  const head = scope.headSha;
  const external = [config.repository, scope.pr, head].join(':');
  const belongs = (check) =>
    positive(check?.id) &&
    check.app?.id === config.appId &&
    check.name === checkName &&
    check.head_sha === head &&
    check.external_id === external;
  const read = async (id) => (await request(`GET ${prefix}/check-runs/${id}`)).data;
  let id = state.checks[head];
  if (id) {
    if (!positive(id) || !belongs(await read(id))) throw Error('check ownership');
  } else {
    // Reconcile a lost POST response before creating anything on a retry.
    const { data } = await request(`GET ${prefix}/commits/${head}/check-runs`, {
      check_name: checkName,
      app_id: config.appId,
      filter: 'all',
      per_page: 100,
    });
    const matches = data.check_runs.filter(belongs);
    if (data.total_count !== data.check_runs.length || matches.length > 1) throw Error('ambiguous check');
    id = matches[0]?.id;
  }
  // This also covers a cancelled retry following a lost POST response.
  if (!id && state.updateOnly) return null;
  if (!(await isCurrent())) return false;
  const fields = {
    name: checkName,
    external_id: external,
    status: 'completed',
    conclusion: 'neutral',
    details_url: review.url,
    output: review.output,
  };
  const { data: written } = id
    ? await request(`PATCH ${prefix}/check-runs/${id}`, fields)
    : await request(`POST ${prefix}/check-runs`, { ...fields, head_sha: head });
  if (!belongs(written) || (id && written.id !== id)) throw Error('unexpected check identity');
  state.checks[head] = written.id;
  await save(state);
  const check = await read(written.id);
  if (
    !belongs(check) ||
    check.id !== written.id ||
    check.status !== fields.status ||
    check.conclusion !== fields.conclusion ||
    check.details_url !== fields.details_url ||
    check.output?.summary !== fields.output.summary ||
    check.output?.title !== fields.output.title
  )
    throw Error('unconfirmed check');
  return true;
}
