import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWorkflowRun } from '../review/index.mjs';
import { skillPolicy } from '../skill-review/manifest.mjs';
import { organizationRules } from '../skill-review/organization.mjs';
import { checkedRules } from './helpers/rule-checks.mjs';

const config = {
  repository: 'sample/project',
  repositoryId: 10,
  installationId: 11,
  appId: 12,
  workflowId: 13,
  baseRef: 'beta',
  rulesVersion: skillPolicy.version,
  rulesSha256: skillPolicy.digest,
  templates: ['approved-comparison'],
  verificationRepository: 'sample/verify',
  publish: true,
};
const summary = {
  repository: config.repository,
  pr: 5,
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  candidateSha: 'c'.repeat(40),
  runId: '24',
  runAttempt: 1,
  status: 'pass',
};
const scope = { ...summary, rulesVersion: skillPolicy.version, baseRef: 'beta' };
delete scope.status;
const sample = {
  caseId: 'link-check',
  inputId: 'anchor-v1',
  environment: 'node24',
  rule: 'rule1',
  path: 'docs/guide.md',
  line: 14,
  expected: '跳转到标题',
  impact: '读者无法打开指南',
  reproduce: '打开指南中的链接',
  owner: '文档团队',
  template: 'approved-comparison',
  critical: true,
};
const candidate = {
  caseId: sample.caseId,
  inputId: sample.inputId,
  rule: sample.rule,
  path: sample.path,
  line: sample.line,
  reachability: '从目录点击',
  trigger: '旧锚点',
  expected: sample.expected,
  counterexample: '保留旧标题',
};
const record = {
  scope,
  caseId: sample.caseId,
  inputId: sample.inputId,
  environment: sample.environment,
  controlsPass: true,
  causeConfirmed: true,
  before: 'pass',
  after: 'fail',
  baselineActual: '目标存在',
  candidateActual: '找不到标题',
};

const reviewed = (input, candidates = []) => ({ candidates, ruleChecks: checkedRules(input) });
const noCandidates = (input) => reviewed(input);
const previousVersion = 'previous-release';

function previousReview(run) {
  const { caseId, inputId, environment, expected, rule } = sample;
  return {
    number: run.run_number,
    runId: run.id,
    attempt: run.run_attempt,
    scope: { ...scope, rulesVersion: previousVersion },
    open: [{ caseId, inputId, environment, expected, rule, rulesVersion: previousVersion }],
    done: true,
  };
}

function fixture({ evidence = [record], proposals = [candidate], upgraded = false } = {}) {
  const repository = { id: config.repositoryId, full_name: config.repository };
  const pr = {
    number: 5,
    state: 'open',
    draft: false,
    merge_commit_sha: summary.candidateSha,
    head: { sha: summary.headSha, repo: repository },
    base: { sha: summary.baseSha, ref: 'beta', repo: repository },
  };
  const run = {
    repository,
    id: 24,
    run_number: 8,
    run_attempt: 1,
    workflow_id: config.workflowId,
    name: 'Skill Metadata Lint',
    path: '.github/workflows/skill-metadata-lint.yml',
    event: 'pull_request',
    status: 'completed',
    head_sha: summary.headSha,
    conclusion: 'success',
    pull_requests: [{ number: 5 }],
  };
  const event = {
    action: 'completed',
    installation: { id: config.installationId },
    repository,
    workflow_run: run,
  };
  const context = {
    summary: { ...summary },
    changes: [{ path: sample.path }],
    callers: [],
    cases: [sample],
    evidence,
  };
  const writes = [],
    requests = [],
    models = [],
    checks = new Map();
  let state = upgraded ? previousReview(run) : undefined;
  const services = {
    canPublish: true,
    store: {
      async withLock(key, callback) {
        assert.equal(key, 'sample/project#5');
        return callback(structuredClone(state), async (next) => {
          state = structuredClone(next);
        });
      },
    },
    async request(route, params) {
      requests.push(route);
      const [method, path] = route.split(' ');
      assert.ok(path.startsWith('/repos/sample/project/'), route);
      if (path.includes('/actions/runs/')) return { data: structuredClone(run) };
      if (path.endsWith('/pulls/5')) return { data: structuredClone(pr) };
      if (path.includes('/commits/'))
        return { data: { total_count: checks.size, check_runs: [...checks.values()] } };
      const id = +path.split('/').at(-1);
      if (method === 'GET' && path.endsWith('/check-runs/' + id))
        return { data: structuredClone(checks.get(id)) };
      assert.match(route, /^(POST|PATCH) .*\/check-runs(\/\d+)?$/);
      writes.push({ method, params });
      const check = { id: id || checks.size + 1, app: { id: config.appId }, ...checks.get(id), ...params };
      checks.set(check.id, check);
      return { data: structuredClone(check) };
    },
    async loadContext() {
      return context;
    },
    async model(input) {
      models.push(input);
      return reviewed(input, proposals);
    },
  };
  const review = (options = {}) =>
    reviewWorkflowRun(structuredClone(event), { ...config, ...options }, services);
  return { event, pr, run, context, services, writes, models, checks, requests, review };
}

test('uses the pinned Skill rules and matched evidence, creates a neutral check and reads it back', async () => {
  const f = fixture();
  let dispatched = 0;
  f.services.replay = async () => {
    dispatched++;
    return [];
  };
  const result = await f.review();
  assert.equal(dispatched, 0);
  assert.equal(result.status, 'completed');
  assert.equal(result.published, true);
  assert.deepEqual(f.models[0].rules, {
    id: 'qfei-review-skills',
    version: skillPolicy.version,
    general: organizationRules.general,
    nonCode: organizationRules.nonCode,
  });
  assert.deepEqual(f.models[0].scope, scope);
  assert.equal(f.writes.length, 1);
  const { params } = f.writes[0];
  assert.equal(params.head_sha, summary.headSha);
  assert.equal(params.conclusion, 'neutral');
  assert.equal(params.status, 'completed');
  assert.match(params.output.summary, /^CI .*pass.*\/actions\/runs\/24\/attempts\/1/);
  for (const text of [
    '新增回归',
    sample.impact,
    sample.reproduce,
    sample.expected,
    'docs/guide.md',
    '目标存在',
    '找不到标题',
  ]) {
    assert.ok(params.output.summary.includes(text), text);
  }
  assert.match(f.requests.at(-1), /^GET .*\/check-runs\/1$/);
});

test('a stale version or digest cannot authorize review with a different policy', async () => {
  for (const options of [
    { rulesVersion: previousVersion },
    { rulesSha256: '0'.repeat(64) },
    { rulesSha256: undefined },
  ]) {
    const f = fixture();
    const result = await f.review(options);
    assert.equal(result.status, 'incomplete');
    assert.equal(f.models.length, 0);
  }
});

test('rejects unrelated events without contacting GitHub, model or check writer', async () => {
  for (const override of [
    { event: 'push' },
    { status: 'queued' },
    { name: 'secondary' },
    { workflow_id: 77 },
    { path: 'fork.yml' },
    { head_sha: '0'.repeat(40) },
    { run_attempt: -1 },
    { pull_requests: [] },
    { pull_requests: [{ number: 0 }] },
  ]) {
    const f = fixture();
    Object.assign(f.run, override);
    assert.notEqual((await f.review()).status, 'completed');
    assert.equal(f.requests.length, 0);
    assert.equal(f.models.length, 0);
  }
  const f = fixture();
  f.event.installation.id = 99;
  await f.review();
  assert.equal(f.requests.length, 0);
});

test('failed checks trigger AI, cancelled runs, drafts and forks do not reach the model', async () => {
  const f = fixture();
  f.run.conclusion = 'failure';
  f.context.summary.status = 'fail';
  assert.equal((await f.review()).status, 'completed');
  assert.equal(f.models.length, 1);
  assert.match(f.writes[0].params.output.summary, /^CI .*fail/);
  for (const reason of ['draft', 'fork', 'cancelled', 'closed']) {
    const d = fixture();
    if (reason === 'draft') d.pr.draft = true;
    if (reason === 'fork') d.pr.head.repo = { id: 77, full_name: 'other/project' };
    if (reason === 'cancelled') d.run.conclusion = 'cancelled';
    if (reason === 'closed') d.pr.state = 'closed';
    assert.notEqual((await d.review()).status, 'completed');
    assert.equal(d.models.length, 0);
    assert.equal(d.writes.length, 0);
  }
});

test('does not publish stale scopes, even if they change during model evaluation', async () => {
  for (const change of [
    (f) => {
      f.pr.head.sha = 'd'.repeat(40);
    },
    (f) => {
      f.pr.base.sha = 'd'.repeat(40);
    },
    (f) => {
      f.pr.merge_commit_sha = 'd'.repeat(40);
    },
    (f) => {
      f.pr.base.ref = 'main';
    },
    (f) => {
      f.run.run_attempt++;
    },
    (f) => {
      f.run.status = 'in_progress';
    },
  ]) {
    const f = fixture();
    f.services.model = async (input) => {
      change(f);
      return reviewed(input);
    };
    assert.equal((await f.review()).status, 'stale');
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  f.context.summary.baseSha = 'e'.repeat(40);
  assert.equal((await f.review()).status, 'stale');
  assert.equal(f.models.length + f.writes.length, 0);
});

test('missing or malformed inputs never count as a completed review with zero findings', async () => {
  for (const change of [
    (f) => {
      f.context.summary = null;
    },
    (f) => {
      f.services.model = null;
    },
    (f) => {
      f.services.model = async () => {
        throw Error('private diagnostic');
      };
    },
    (f) => {
      f.services.model = async () => ({});
    },
    (f) => {
      f.services.model = async (input) => reviewed(input, [{ ...candidate, command: 'unexpected' }]);
    },
  ]) {
    const f = fixture({ evidence: [] });
    change(f);
    const result = await f.review();
    assert.equal(result.status, 'incomplete');
    assert.match(result.output.summary, /未完成/);
    assert.doesNotMatch(result.output.summary, /private diagnostic|unexpected|零缺陷|新增回归/);
  }
  const f = fixture({ evidence: [], proposals: [] });
  assert.equal((await f.review()).status, 'completed');
  assert.match(f.writes[0].params.output.summary, /已核实 0 项/);
});

test('reuses one check for retries, deduplicates deliveries, rejects late attempts, revisits old findings', async () => {
  const f = fixture();
  await f.review();
  assert.equal((await f.review()).status, 'duplicate');
  assert.equal(f.models.length, 1);
  f.run.run_attempt = f.context.summary.runAttempt = 2;
  f.context.evidence = [{ ...record, scope: { ...scope, runAttempt: 2 }, before: 'fail', after: 'pass' }];
  f.services.model = noCandidates;
  await f.review();
  assert.deepEqual(
    f.writes.map((w) => w.method),
    ['POST', 'PATCH'],
  );
  assert.match(f.writes[1].params.output.summary, /已修复/);
  f.run.run_attempt = f.context.summary.runAttempt = 1;
  assert.equal((await f.review()).status, 'stale');
  assert.equal(f.writes.length, 2);
});

test('only valid evidence can support attribution, never an assertion from the model', async () => {
  for (const override of [
    { controlsPass: false },
    { causeConfirmed: false },
    { environment: 'node20' },
    { inputId: 'different' },
    { scope: { ...scope, rulesVersion: 'old' } },
    { scope: { ...scope, headSha: 'e'.repeat(40) } },
    { before: 'unsupported' },
    { after: 'timeout' },
  ]) {
    const f = fixture();
    f.context.evidence = [{ ...record, ...override }];
    const result = await f.review();
    assert.equal(result.status, 'incomplete', JSON.stringify(override));
    assert.doesNotMatch(result.output.summary, /新增回归|新功能缺陷|读者无法打开指南/);
    assert.match(result.output.summary, /待核验.*文档团队/);
  }
  const f = fixture();
  f.context.evidence = [{ ...record, before: 'fail' }];
  assert.doesNotMatch((await f.review()).output.summary, /新增回归|读者无法打开指南/);
});

test('batches approved templates once and never dispatches an arbitrary model value', async () => {
  const f = fixture({
    evidence: [],
    proposals: [candidate, { ...candidate, caseId: 'second', trigger: 'internal text' }],
  });
  f.context.cases = [sample, { ...sample, caseId: 'second' }];
  const calls = [];
  f.services.replay = async (job) => {
    calls.push(job);
    return [{ ...record, verification: { repository: 'sample/verify', runId: '670', runAttempt: 2 } }];
  };
  const result = await f.review();
  assert.equal(calls.length, 1);
  assert.ok(result.output.summary.includes('https://github.com/sample/verify/actions/runs/670/attempts/2'));
  assert.deepEqual(
    calls[0].tasks,
    ['link-check', 'second'].map((caseId) => ({
      caseId,
      template: sample.template,
      inputId: sample.inputId,
    })),
  );
  assert.doesNotMatch(JSON.stringify(calls[0]), /internal text/);
  assert.match(result.output.summary, /新增回归/);
  assert.match(result.output.summary, /待核验/);
  await f.review();
  assert.equal(calls.length, 1);
  const other = fixture({ evidence: [] });
  other.services.replay = assert.fail;
  assert.equal((await other.review({ templates: [] })).status, 'incomplete');
});

test('checks remote readback and can recover publication without repeating model or POST', async () => {
  const f = fixture();
  const request = f.services.request;
  f.services.request = async (...args) => {
    const response = await request(...args);
    if (args[0].endsWith('/check-runs/1') && args[0].startsWith('GET'))
      response.data.details_url = 'incorrect';
    return response;
  };
  const first = await f.review();
  assert.equal(first.published, false);
  assert.equal(first.status, 'incomplete');
  f.services.request = request;
  assert.equal((await f.review()).published, true);
  assert.equal(f.models.length, 1);
  assert.equal(f.writes.filter((w) => w.method === 'POST').length, 1);
});

test('default and restricted runs cannot publish or dispatch', async () => {
  for (const restricted of [false, true]) {
    const f = fixture({ evidence: [] });
    f.services.canPublish = !restricted;
    let dispatched = 0;
    f.services.replay = async () => {
      dispatched++;
      return [];
    };
    assert.equal((await f.review({ publish: restricted ? true : undefined })).published, false);
    assert.equal(dispatched, 0);
    assert.equal(f.writes.length, 0);
  }
});

test('an updated SHA rechecks previous findings, and only equivalent executions can resolve them', async () => {
  for (const equivalent of [true, false]) {
    const f = fixture();
    await f.review();
    f.run.run_number++;
    f.run.id = 25;
    f.run.head_sha = f.pr.head.sha = 'd'.repeat(40);
    f.pr.merge_commit_sha = 'e'.repeat(40);
    const updated = { ...scope, headSha: f.pr.head.sha, candidateSha: f.pr.merge_commit_sha, runId: '25' };
    f.context.summary = { ...summary, ...updated };
    const inputId = equivalent ? sample.inputId : 'different-input';
    f.context.cases = [{ ...sample, inputId }];
    f.context.evidence = [{ ...record, scope: updated, inputId, after: 'pass', candidateActual: '目标存在' }];
    f.services.model = noCandidates;
    const result = await f.review();
    assert.equal(result.status, equivalent ? 'completed' : 'incomplete');
    assert.equal(result.output.summary.includes('已修复'), equivalent);
    assert.equal(f.writes[1].method, 'POST');
    assert.equal(f.writes[1].params.head_sha, updated.headSha);
  }
});

test('transient POST response loss reconciles existing app check on redelivery', async () => {
  const f = fixture();
  const request = f.services.request;
  f.services.request = async (...args) => {
    const response = await request(...args);
    if (args[0].startsWith('POST')) throw Error('timeout');
    return response;
  };
  assert.equal((await f.review()).reason, 'retry-delivery');
  assert.equal((await f.review()).published, true);
  assert.equal(f.models.length, 1);
  assert.deepEqual(
    f.writes.map((w) => w.method),
    ['POST', 'PATCH'],
  );
});

test('a former PR target and foreign run head do not match even when the PR number matches', async () => {
  for (const adjust of [
    (f) => {
      f.run.pull_requests[0].base = { ref: 'beta', sha: 'd'.repeat(40) };
    },
    (f) => {
      f.run.head_repository = { id: 88, full_name: 'other/repo' };
    },
    (f) => {
      f.run.pull_requests[0].head = { sha: 'e'.repeat(40) };
    },
  ]) {
    const f = fixture();
    adjust(f);
    const result = await f.review();
    assert.equal(result.published, false);
    assert.equal(f.models.length, 0);
  }
});

test('model receives matched CI evidence, missing template and replay timeout stay incomplete', async () => {
  const f = fixture();
  f.context.evidence = [record, { ...record, scope: { ...scope, runAttempt: 30 } }];
  await f.review();
  assert.deepEqual(f.models[0].evidence, [record]);
  const other = fixture({ evidence: [] });
  other.services.replay = async () => {
    throw Error('private error');
  };
  const result = await other.review();
  assert.equal(result.status, 'incomplete');
  assert.match(result.output.summary, /待核验/);
  assert.doesNotMatch(result.output.summary, /private error/);
});

test('new contract needs explicit source, ambient CI success cannot override a failed workflow', async () => {
  const f = fixture();
  f.context.cases = [{ ...sample, newContract: '指南新增可点击目录' }];
  f.context.evidence = [{ ...record, before: 'unsupported' }];
  assert.match((await f.review()).output.summary, /新功能缺陷.*[\s\S]*指南新增可点击目录/);
  const other = fixture();
  other.run.conclusion = 'failure';
  const result = await other.review();
  assert.match(result.output.summary, /^CI .*failure/);
  assert.doesNotMatch(result.output.summary, /^CI .*pass/);
});

test(
  'a stalled model or isolated verification cannot hold a PR lock indefinitely',
  { timeout: 1000 },
  async () => {
    for (const service of ['model', 'replay']) {
      const f = fixture();
      if (service === 'replay') f.context.evidence = [];
      let aborted = false;
      f.services[service] = async (_, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () => {
            aborted = true;
            resolve(null);
          });
        });
      const result = await f.review({ modelTimeoutMs: 5, replayTimeoutMs: 5 });
      assert.equal(aborted, true);
      assert.equal(result.status, 'incomplete');
      assert.equal(result.published, true);
    }
  },
);

test('a stale draft result is not carried over as a published finding', async () => {
  const f = fixture();
  f.services.model = async (input) => {
    f.pr.merge_commit_sha = 'e'.repeat(40);
    return reviewed(input, [candidate]);
  };
  assert.equal((await f.review()).status, 'stale');
  f.run.run_number++;
  f.run.id = 25;
  f.context.summary.runId = '25';
  f.context.summary.candidateSha = f.pr.merge_commit_sha;
  let previous;
  f.services.model = async (input) => {
    previous = input.previous;
    return reviewed(input);
  };
  await f.review();
  assert.deepEqual(previous, []);
});

test('unattributed supplemental records cannot become PR claims', async () => {
  for (const verification of [undefined, { repository: 'unexpected/project', runId: '12', runAttempt: 1 }]) {
    const f = fixture({ evidence: [] });
    f.services.replay = async () => [{ ...record, verification }];
    const result = await f.review();
    assert.equal(result.status, 'incomplete');
    assert.doesNotMatch(result.output.summary, /新增回归|unexpected/);
  }
});

test('non-array template configuration cannot match by substring', async () => {
  const f = fixture({ evidence: [] });
  let calls = 0;
  f.services.replay = async () => {
    calls++;
    return [];
  };
  await f.review({ templates: 'approved-comparison-v2' });
  assert.equal(calls, 0);
});

test('a later cancelled workflow on the same SHA prevents a delayed older write', async () => {
  const f = fixture();
  f.run.run_number = 9;
  f.run.id = 25;
  f.run.conclusion = 'cancelled';
  assert.equal((await f.review()).status, 'incomplete');
  f.run.run_number = 8;
  f.run.id = 24;
  f.run.conclusion = 'success';
  assert.equal((await f.review()).status, 'stale');
  assert.equal(f.models.length + f.writes.length, 0);
});

const forkPolicy = { allowedHeadRepositoryIds: [30] };

function personalFork() {
  const f = fixture();
  f.run.head_repository = { id: 30, full_name: 'developer/project' };
  f.run.head_branch = 'feature/docs';
  f.run.pull_requests = [];
  f.pr.head.repo = structuredClone(f.run.head_repository);
  f.pr.head.ref = f.run.head_branch;
  const filter = {
    repositoryId: config.repositoryId,
    runId: scope.runId,
    runAttempt: scope.runAttempt,
    headRepositoryId: f.run.head_repository.id,
    headRef: f.pr.head.ref,
    headSha: scope.headSha,
    baseRef: config.baseRef,
  };
  const binding = { ...filter, pr: scope.pr, baseSha: scope.baseSha, candidateSha: scope.candidateSha };
  const forkScope = { ...scope, headRepositoryId: filter.headRepositoryId, headRef: filter.headRef };
  f.context.evidence = [{ ...record, scope: forkScope }];
  const resolutions = [];
  f.services.resolvePulls = async (query) => {
    resolutions.push(query);
    return [structuredClone(binding)];
  };
  return { ...f, filter, binding, forkScope, resolutions };
}

test('a registered fork with empty workflow_run.pull_requests uses a trusted association twice', async () => {
  const f = personalFork();
  const result = await f.review(forkPolicy);
  assert.equal(result.published, true);
  assert.deepEqual(f.resolutions, [f.filter, f.filter]);
  assert.deepEqual(f.models[0].scope, f.forkScope);
  assert.equal(f.writes[0].params.head_sha, scope.headSha);
  assert.match(result.output.summary, /新增回归/);
  assert.equal((await f.review(forkPolicy)).status, 'duplicate');
  assert.equal(f.writes.length, 1);
});

test('authorization is explicit and independent of the event hint, artifact and model', async () => {
  for (const options of [{}, { allowedHeadRepositoryIds: ['30'] }, { allowedHeadRepositoryIds: [31] }]) {
    const f = personalFork();
    f.run.pull_requests = [{ number: scope.pr }];
    const result = await f.review(options);
    assert.equal(result.status, 'incomplete');
    assert.equal(f.models.length + f.writes.length + f.resolutions.length, 0);
  }
  for (const modify of [
    (f) => {
      delete f.services.resolvePulls;
    },
    (f) => {
      f.services.resolvePulls = async () => [];
    },
    (f) => {
      f.services.resolvePulls = async () => [f.binding, { ...f.binding, pr: 7 }];
    },
    (f) => {
      f.binding.headRepositoryId = 32;
    },
    (f) => {
      f.binding.headRef = 'different';
    },
    (f) => {
      f.binding.runId = '91';
    },
    (f) => {
      f.binding.headSha = 'd'.repeat(40);
    },
    (f) => {
      f.binding.baseSha = 'd'.repeat(40);
    },
    (f) => {
      f.binding.candidateSha = 'e'.repeat(40);
    },
    (f) => {
      f.binding.baseRef = 'other';
    },
    (f) => {
      f.run.pull_requests = [{ number: 7 }];
    },
    (f) => {
      f.pr.head.repo.id = 77;
    },
    (f) => {
      f.pr.head.ref = 'changed';
    },
    (f) => {
      f.context.summary = null;
    },
    (f) => {
      f.context.summary.headRepositoryId = 77;
    },
    (f) => {
      f.context.summary.headRef = 'unrelated';
    },
    (f) => {
      f.context.summary.rulesVersion = 'old';
    },
  ]) {
    const f = personalFork();
    modify(f);
    const result = await f.review(forkPolicy);
    assert.equal(result.published, false);
    assert.equal(f.models.length + f.writes.length, 0);
  }
});

test('a fork association, branch or source repository changed in flight suppresses publication', async () => {
  for (const change of [
    (f) => {
      f.binding.headRef = 'changed';
    },
    (f) => {
      f.run.head_branch = 'changed';
    },
    (f) => {
      f.pr.head.repo.id = 31;
    },
    (f) => {
      f.pr.head.ref = 'changed';
    },
    (f) => {
      f.run.head_repository.id = 31;
    },
    (f) => {
      f.services.resolvePulls = async () => [];
    },
  ]) {
    const f = personalFork();
    f.services.model = async (input) => {
      change(f);
      return reviewed(input);
    };
    assert.equal((await f.review(forkPolicy)).status, 'stale');
    assert.equal(f.writes.length, 0);
  }
});

test('source metadata is checked against the API for same-repository PRs as well', async () => {
  const f = fixture();
  f.run.head_repository = f.event.repository;
  f.run.head_branch = f.pr.head.ref = 'feature/docs';
  const source = { headRepositoryId: config.repositoryId, headRef: f.pr.head.ref };
  Object.assign(f.context.summary, source);
  f.context.evidence = [{ ...record, scope: { ...scope, ...source } }];
  const result = await f.review();
  assert.equal(result.status, 'completed');
  assert.match(result.output.summary, /新增回归/);
});

test('a failed summary fetch cannot authorize a fallback check on a fork', async () => {
  const f = personalFork();
  f.services.loadContext = async () => {
    throw Error('artifact not available');
  };
  const result = await f.review(forkPolicy);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.published, false);
  assert.equal(f.models.length + f.writes.length, 0);
});

test('a stale artifact rejected by the context adapter cannot produce a fallback check', async () => {
  const { buildReviewContext } = await import('../review/context.mjs');
  const f = fixture();
  f.run.head_repository = f.event.repository;
  f.run.head_branch = f.pr.head.ref = 'feature/docs';
  f.services.loadContext = async (input) =>
    buildReviewContext(
      input,
      {
        summary: { ...input, runAttempt: 9, status: 'pass' },
        plan: {},
        results: {},
        comparison: {},
      },
      {},
    );
  const result = await f.review();
  assert.equal(result.status, 'stale');
  assert.equal(f.models.length + f.writes.length, 0);
});

test('independent regressions survive empty or incomplete model replies on documentation-only PRs', async () => {
  for (const mode of ['empty', 'missing-checks', 'over-limit', 'conflicting', 'unavailable']) {
    const f = fixture();
    f.context.assessmentComplete = true;
    f.context.cases = [{ ...sample, severity: 'Major' }];
    f.services.model = async (input) => {
      if (mode === 'unavailable') throw Error('model unavailable');
      if (mode === 'missing-checks') return { candidates: [] };
      if (mode === 'over-limit') return reviewed(input, Array(21).fill(candidate));
      if (mode === 'conflicting') return reviewed(input, [{ ...candidate, inputId: 'unrelated' }]);
      return reviewed(input);
    };
    const result = await f.review();
    assert.match(result.output.summary, /新增回归.*Major/, mode);
    assert.match(result.output.summary, /Request Changes/, mode);
    assert.doesNotMatch(result.output.summary, /Approve/, mode);
    assert.equal(result.status, ['empty', 'conflicting'].includes(mode) ? 'completed' : 'incomplete', mode);
  }
});

test('a registered CI transition requires independent replay without a Skill-specific checklist', async () => {
  const f = fixture({ evidence: [], proposals: [] });
  f.context.needsVerification = [sample.caseId];
  f.context.assessmentComplete = true;
  const calls = [];
  f.services.replay = async ({ tasks }) => {
    calls.push(tasks);
    return [];
  };
  const result = await f.review();
  assert.deepEqual(calls, [[{ template: sample.template, caseId: sample.caseId, inputId: sample.inputId }]]);
  assert.equal(result.status, 'incomplete');
  assert.match(result.output.summary, /待核验.*文档团队/);
  assert.doesNotMatch(result.output.summary, /新增回归|Approve/);
});

test('missing or inconsistent rule checks cannot approve an otherwise clean documentation PR', async () => {
  for (const mutate of [
    (reply) => delete reply.ruleChecks,
    (reply) => reply.ruleChecks.pop(),
    (reply) => (reply.ruleChecks[0].paths = ['other.md']),
  ]) {
    const f = fixture({ evidence: [] });
    f.context.assessmentComplete = true;
    f.services.model = async (input) => {
      const reply = reviewed(input);
      mutate(reply);
      return reply;
    };
    const result = await f.review();
    assert.equal(result.status, 'incomplete', String(mutate));
    assert.equal(result.published, true);
    assert.equal(f.writes[0].params.conclusion, 'neutral');
    assert.match(f.writes[0].params.output.summary, /通用规则待核验/);
    assert.doesNotMatch(result.output.summary, /新增回归|Approve/);
  }
});

test('app check separates advice from voting and cannot treat a silent model as an approval', async () => {
  for (const [mode, decision] of [
    ['unconfirmed', 'Needs Manual Verification'],
    ['none', 'Comment'],
    ['verified', 'Approve'],
    ['major', 'Request Changes'],
    ['minor', 'Comment'],
  ]) {
    const f = fixture({ evidence: ['major', 'minor'].includes(mode) ? [record] : [] });
    f.context.cases = [{ ...sample, severity: mode === 'minor' ? 'Minor' : 'Major' }];
    if (['none', 'verified'].includes(mode)) f.services.model = noCandidates;
    if (mode === 'verified') f.context.assessmentComplete = true;
    const result = await f.review();
    assert.ok(result.output.summary.includes(decision), mode);
    assert.equal(f.writes[0].params.conclusion, 'neutral');
  }
});

test('independent severity and common cause group evidence without hiding another reproduction', async () => {
  const f = fixture();
  const secondary = {
    ...sample,
    caseId: 'second',
    inputId: 'second-v1',
    severity: 'Critical',
    causeId: 'same',
  };
  f.context.cases = [{ ...sample, severity: 'Minor', causeId: 'same' }, secondary];
  f.context.evidence.push({ ...record, caseId: secondary.caseId, inputId: secondary.inputId });
  f.services.model = async (input) =>
    reviewed(input, [candidate, { ...candidate, caseId: secondary.caseId, inputId: secondary.inputId }]);
  const { output } = await f.review();
  assert.equal(output.summary.match(/新增回归/g)?.length, 1);
  assert.match(output.summary, /Critical/);
  assert.match(output.summary, /已核实 1 项/);
  assert.match(output.summary, /证据 second/);
  assert.match(output.summary, /证据 link-check/);
});

test('a previous policy cannot authorize the same delivery after an upgrade', async () => {
  const f = fixture({ upgraded: true });
  const result = await f.review();
  assert.equal(result.status, 'stale');
  assert.equal(result.reason, 'changed-scope');
  assert.equal(f.models.length + f.writes.length, 0);
});

test('a version upgrade rechecks equivalent samples with fresh proof and cannot reuse stale evidence', async () => {
  for (const mode of ['fresh', 'stale', 'rule', 'inputId', 'environment', 'expected']) {
    const f = fixture({ upgraded: true, proposals: [] });
    if (!['fresh', 'stale'].includes(mode)) f.context.cases = [{ ...sample, [mode]: 'other' }];
    for (const attempt of [2, 3, 4]) {
      f.run.run_attempt = f.context.summary.runAttempt = attempt;
      const current = { ...scope, runAttempt: attempt };
      if (mode === 'stale') current.rulesVersion = previousVersion;
      f.context.evidence = [
        {
          ...record,
          scope: current,
          inputId: f.context.cases[0].inputId,
          environment: f.context.cases[0].environment,
          ...(attempt > 2 ? { after: 'pass', candidateActual: '目标存在' } : {}),
        },
      ];
      const { status, output } = await f.review();
      if (attempt === 2) assert.deepEqual(f.models[0].previous, previousReview(f.run).open);
      assert.equal(status, mode === 'fresh' ? 'completed' : 'incomplete', mode);
      assert.equal(output.summary.includes('新增回归'), mode === 'fresh' && attempt === 2);
      assert.equal(output.summary.includes('已修复'), mode === 'fresh' && attempt === 3);
    }
  }
});

test('more than 20 model proposals remain invalid and do not dispatch replay jobs', async () => {
  const f = fixture({ evidence: [], proposals: Array(21).fill(candidate) });
  const jobs = [];
  f.services.replay = async (job) => jobs.push(job);
  assert.equal((await f.review()).status, 'incomplete');
  assert.deepEqual(jobs, []);
});

test('cancellation replaces a previous approval only on the matching SHA and never runs the model', async () => {
  for (const sameHead of [true, false]) {
    const f = fixture({ evidence: [], proposals: [] });
    f.context.assessmentComplete = true;
    assert.match((await f.review()).output.summary, /Approve/);
    if (!sameHead) f.run.head_sha = f.pr.head.sha = 'e'.repeat(40);
    f.run.run_attempt = 2;
    f.run.conclusion = 'cancelled';
    const cancelled = await f.review();
    assert.equal(cancelled.status, 'incomplete');
    assert.equal(cancelled.published, sameHead);
    assert.equal(f.writes.length, sameHead ? 2 : 1);
    assert.equal(f.checks.size, 1);
    const check = f.checks.get(1);
    assert.equal(check.conclusion, 'neutral');
    if (sameHead) {
      assert.equal(f.writes[1].method, 'PATCH');
      assert.doesNotMatch(check.output.summary, /Approve/);
      assert.match(check.output.summary, /cancelled.*attempts\/2/);
      assert.match(check.output.summary, /未完成/);
    } else assert.match(check.output.summary, /Approve/);
    assert.equal((await f.review()).status, 'duplicate');
    assert.equal(f.models.length, 1);
  }
});

test('a cancelled retry preserves open findings until a later verified resolution', async () => {
  const f = fixture();
  await f.review();
  f.run.run_attempt = 2;
  f.run.conclusion = 'cancelled';
  await f.review();
  f.run.run_attempt = f.context.summary.runAttempt = 3;
  f.run.conclusion = 'success';
  f.context.evidence = [{ ...record, scope: { ...scope, runAttempt: 3 }, after: 'pass' }];
  f.services.model = noCandidates;
  assert.match((await f.review()).output.summary, /已修复/);
});

test('the registered replay template survives rendering, without accepting arbitrary command text', async () => {
  const command = 'node scripts/ci/replay.mjs "$BASE" "$CANDIDATE" ' + sample.caseId;
  for (const mode of ['verified', 'pending', 'other', 'extra']) {
    const f = fixture();
    if (mode === 'pending') f.context.evidence = [];
    const reproduce =
      mode === 'other' ? command + '.other' : mode === 'extra' ? command + ' $(ignored)' : command;
    f.context.cases = [{ ...sample, reproduce }];
    const { output } = await f.review();
    if (mode === 'verified' || mode === 'pending') {
      assert.ok(output.summary.includes('`' + command + '`'));
      assert.doesNotMatch(output.summary, /mjs +BASE +CANDIDATE/);
    } else assert.doesNotMatch(output.summary, /\$|[\x60]/);
  }
});

test('an over-limit model reply cannot displace the fresh proof of a historical finding', async () => {
  const f = fixture();
  await f.review();
  f.run.run_attempt = f.context.summary.runAttempt = 2;
  f.context.evidence = [{ ...record, scope: { ...scope, runAttempt: 2 }, after: 'pass' }];
  f.services.model = async (input) => reviewed(input, Array(21).fill(candidate));
  const result = await f.review();
  assert.equal(result.status, 'incomplete');
  assert.match(result.output.summary, /已修复.*link-check/);
  assert.doesNotMatch(result.output.summary, /Approve/);
});

test('upgrading the policy cannot resolve a reused ID with conflicting catalog or independent records', async () => {
  for (const duplicate of ['cases', 'evidence']) {
    const f = fixture({ upgraded: true, proposals: [] });
    f.run.run_attempt = f.context.summary.runAttempt = 2;
    const current = { ...scope, runAttempt: 2 };
    f.context.evidence = [{ ...record, scope: current, after: 'pass' }];
    if (duplicate === 'cases') f.context.cases.push({ ...sample, rule: 'other-rule' });
    else f.context.evidence.push({ ...record, scope: current });
    const result = await f.review();
    assert.equal(result.status, 'incomplete');
    assert.doesNotMatch(result.output.summary, /已修复|新增回归|Approve/);
    f.context.cases = [sample];
    f.run.run_attempt = f.context.summary.runAttempt = 3;
    f.context.evidence = [{ ...record, scope: { ...current, runAttempt: 3 }, after: 'pass' }];
    assert.match((await f.review()).output.summary, /已修复/);
  }
});

test('cancelled reruns reconcile a previously lost POST response without a second creation', async () => {
  const f = fixture();
  const request = f.services.request;
  f.services.request = async (...args) => {
    const result = await request(...args);
    if (args[0].startsWith('POST')) throw Error('lost');
    return result;
  };
  assert.equal((await f.review()).reason, 'retry-delivery');
  f.run.run_attempt = 2;
  f.run.conclusion = 'cancelled';
  assert.equal((await f.review()).published, true);
  assert.deepEqual(
    f.writes.map((write) => write.method),
    ['POST', 'PATCH'],
  );
  assert.match(f.checks.get(1).output.summary, /未完成/);
});

test('an unavailable model does not suppress an approved independent replay of an open case', async () => {
  for (const mode of ['null', 'error']) {
    const f = fixture();
    await f.review();
    f.run.run_attempt = f.context.summary.runAttempt = 2;
    f.context.evidence = [];
    f.services.model = async () => {
      if (mode === 'error') throw Error('private service error');
      return null;
    };
    const calls = [];
    f.services.replay = async ({ scope, tasks }) => {
      calls.push(tasks);
      return [
        {
          ...record,
          scope,
          after: 'pass',
          candidateActual: '目标存在',
          verification: { repository: 'sample/verify', runId: '670', runAttempt: 2 },
        },
      ];
    };
    const result = await f.review();
    assert.equal(result.status, 'incomplete');
    assert.deepEqual(calls, [
      [{ template: sample.template, caseId: sample.caseId, inputId: sample.inputId }],
    ]);
    assert.match(result.output.summary, /已修复.*link-check/);
    assert.doesNotMatch(result.output.summary, /Approve|private service/);
  }
});

test('malformed path entries cannot suppress an independent finding', async () => {
  const f = fixture();
  f.context.changes.push({ path: 'docs/b.md' });
  f.services.model = async (input) => {
    const reply = reviewed(input);
    reply.ruleChecks[0].paths[0] = { toString: null };
    return reply;
  };
  const result = await f.review();
  assert.equal(result.status, 'incomplete');
  assert.match(result.output.summary, /通用规则待核验/);
  assert.match(result.output.summary, /新增回归/);
});

test('首次适用失败在新提交按相同约定复验，已通过才能销项', async () => {
  for (const mode of [
    'resolved',
    'unattributed',
    'no-controls',
    'no-contract',
    'different-contract',
    'stale',
    'missing-stage',
    'lost-stage',
  ]) {
    const f = fixture({ proposals: [] });
    f.context.assessmentComplete = true;
    f.context.cases = [{ ...sample, newContract: '新增可点击目录', severity: 'Major' }];
    const original = {
      ...record,
      before: 'unsupported',
      beforeReason: 'before_contract',
      baselineActual: '未要求目录',
    };
    f.context.evidence = [original];
    f.run.conclusion = 'failure';
    f.context.summary.status = 'fail';
    assert.match((await f.review()).output.summary, /Request Changes/);
    f.run.run_number++;
    f.run.id = 25;
    f.run.head_sha = f.pr.head.sha = 'd'.repeat(40);
    f.pr.merge_commit_sha = 'e'.repeat(40);
    const current = { ...scope, headSha: f.pr.head.sha, candidateSha: f.pr.merge_commit_sha, runId: '25' };
    f.context.summary = { ...summary, ...current };
    f.run.conclusion = 'success';
    const proof = { ...original, scope: current, after: 'pass', candidateActual: '链接跳转成功' };
    if (mode === 'no-controls') proof.controlsPass = false;
    if (mode === 'unattributed') proof.causeConfirmed = false;
    if (mode === 'no-contract') delete f.context.cases[0].newContract;
    if (mode === 'different-contract') f.context.cases[0].newContract = '提供纯文字目录';
    if (mode === 'stale') proof.scope = scope;
    if (mode === 'missing-stage') proof.beforeSatisfied = ['1.0.0'];
    if (mode === 'lost-stage') Object.assign(proof, { beforeSatisfied: ['1.0.0'], afterSatisfied: [] });
    f.context.evidence = [proof];
    const { output } = await f.review();
    if (mode === 'resolved') {
      assert.match(output.summary, /已修复.*link-check/);
      assert.match(output.summary, /Approve/);
    } else {
      assert.doesNotMatch(output.summary, /已修复|Approve/, mode);
      assert.match(
        output.summary,
        mode === 'lost-stage' ? /Request Changes/ : /Needs Manual Verification/,
        mode,
      );
    }
  }
});

test('旧版未持久化新约定的待核验记录在升级后仍需同一用例和本轮独立证据', async () => {
  for (const mode of ['fresh', 'rule', 'stale', 'unknown-baseline']) {
    const f = fixture({ upgraded: true, proposals: [] });
    f.context.cases = [{ ...sample, newContract: '指南新增可点击目录' }];
    if (mode === 'rule') f.context.cases[0].rule = 'other';
    f.run.run_attempt = f.context.summary.runAttempt = 2;
    f.context.evidence = [
      {
        ...record,
        scope: mode === 'stale' ? scope : { ...scope, runAttempt: 2 },
        before: mode === 'unknown-baseline' ? 'pending' : 'unsupported',
        after: 'pass',
        baselineActual: '原约定尚未适用',
        candidateActual: '链接跳转成功',
      },
    ];
    const result = await f.review();
    assert.equal(result.output.summary.includes('已修复'), mode === 'fresh', mode);
  }
});
