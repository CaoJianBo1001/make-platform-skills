import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const source = (path) => readFileSync(resolve(root, path), 'utf8');
const load = () => import('../auto-merge-beta.mjs');
const target = { id: 1198309171, full_name: 'qfeius/make-platform-skills' };
const fork = { id: 22, full_name: 'developer/make-platform-skills' };
const head = '1'.repeat(40),
  base = '2'.repeat(40),
  candidate = '3'.repeat(40);
const checks = ['Validate skill metadata', 'coverage', 'compare', 'quality-gate'];
const approved = { id: 9, state: 'APPROVED', user: { id: 200, type: 'User' }, commit_id: head };
const patternList = [
  '.github/workflows/**',
  '.github/CODEOWNERS',
  'ci/contracts.yml',
  'ci/review-rules/**',
  'ci/platform-evidence.json',
  'ci/poc-evidence.json',
  'skills/qfei-review-skills/**',
  'scripts/lint-skill-metadata.mjs',
  'scripts/check-installed-skill-links.mjs',
  'scripts/ci/**',
  '!scripts/ci/**/*.md',
  '!scripts/ci/**/*.mdx',
  '!scripts/ci/tests/**',
  'scripts/ci/tests/platform-evidence.test.mjs',
  'scripts/ci/tests/poc-evidence.test.mjs',
];
const rules = [
  {
    type: 'required_status_checks',
    parameters: {
      strict_required_status_checks_policy: true,
      required_status_checks: [checks[0], checks[3]].map((context) => ({ context, integration_id: 15368 })),
    },
  },
  {
    type: 'pull_request',
    parameters: {
      dismiss_stale_reviews_on_push: true,
      required_approving_review_count: 0,
      required_reviewers: [
        { reviewer: { type: 'Team', id: 88 }, minimum_approvals: 1, file_patterns: patternList },
      ],
    },
  },
];

function fixture() {
  const pull = {
    number: 23,
    state: 'open',
    draft: false,
    user: { id: 100 },
    changed_files: 1,
    head: { repo: fork, ref: 'topic', sha: head },
    base: { repo: target, ref: 'beta', sha: base },
    mergeable: true,
    mergeable_state: 'clean',
    merge_commit_sha: candidate,
  };
  const run = {
    id: 61,
    workflow_id: 309790385,
    run_number: 4,
    run_attempt: 1,
    event: 'pull_request',
    name: 'Skill Metadata Lint',
    path: '.github/workflows/skill-metadata-lint.yml',
    repository: target,
    head_sha: head,
    head_branch: 'topic',
    head_repository: fork,
    pull_requests: [],
    status: 'completed',
    conclusion: 'success',
  };
  const jobs = checks.map((name) => ({
    name,
    head_sha: head,
    run_id: 61,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  }));
  const summary = {
    repository: target.full_name,
    headRepositoryId: fork.id,
    headRef: 'topic',
    pr: 23,
    baseRef: 'beta',
    baseSha: base,
    headSha: head,
    candidateSha: candidate,
    runId: '61',
    runAttempt: 1,
    status: 'pass',
    required: 7,
    executed: 7,
    failed: [],
    problems: [],
  };
  const f = {
    pull,
    run,
    summary,
    jobs,
    writes: [],
    reads: [],
    logs: [],
    rules: structuredClone(rules),
    runs: [run],
    pulls: [pull],
    files: [{ status: 'modified', filename: 'skills/any/SKILL.md' }],
    reviews: [],
    tip: base,
    parents: [base, head],
    event: { action: 'completed', repository: target, workflow_run: structuredClone(run) },
  };
  const api = {
    async get(path) {
      f.reads.push(path);
      const response = {
        '/actions/runs/61': f.run,
        '/pulls/23': f.pull,
        '/branches/beta': { commit: { sha: f.tip } },
        ['/commits/' + candidate]: { sha: candidate, parents: f.parents.map((sha) => ({ sha })) },
      }[path];
      assert.ok(response, path);
      return structuredClone(response);
    },
    async list(path) {
      f.reads.push(path);
      const result = {
        '/pulls?state=open&base=beta': f.pulls,
        ['/actions/workflows/309790385/runs?event=pull_request&head_sha=' + head]: f.runs,
        '/actions/runs/61/attempts/1/jobs': f.jobs,
        '/rules/branches/beta': f.rules,
        '/pulls/23/files': f.files,
        '/pulls/23/reviews': f.reviews,
      }[path];
      assert.ok(result, path);
      return structuredClone(result);
    },
    async summary() {
      return structuredClone(f.summary);
    },
    async merge(pr, sha) {
      f.writes.push({ pr, sha });
      return { merged: true, sha: '4'.repeat(40) };
    },
    log(message) {
      f.logs.push(message);
    },
  };
  f.api = api;
  f.plan = async (event = f.event) => (await load()).plan(api, event);
  f.merge = async (item) => (await load()).merge(api, item);
  f.execute = async (event) => {
    for (const item of await f.plan(event)) await f.merge(item);
  };
  return f;
}

test('privileged workflow runs only on trusted main and does not elevate PR CI', () => {
  const yml = source('.github/workflows/auto-merge-beta.yml');
  assert.match(yml, /workflow_run:[\s\S]+Skill Metadata Lint[\s\S]+completed/);
  assert.match(yml, /schedule:\s+- cron:/);
  assert.match(yml, /github\.repository_id == '1198309171'/);
  assert.match(yml, /github\.ref == 'refs\/heads\/main'/);
  assert.equal(yml.match(/contents: write/g)?.length, 1);
  assert.doesNotMatch(yml, /pull_request_target|secrets\.|write-all|pull-requests: write|continue-on-error/);
  assert.match(yml, /needs: plan/);
  assert.equal(yml.match(/ref: \$\{\{ github\.sha \}\}/g)?.length, 2);
  assert.equal(yml.match(/persist-credentials: false/g)?.length, 2);
  assert.ok(
    [...yml.matchAll(/uses: (\S+)/g)].every((m) => /^actions\/(checkout|setup-node)@[a-f0-9]{40}$/.test(m[1])),
  );
  assert.doesNotMatch(source('.github/workflows/skill-metadata-lint.yml'), /: write|auto-merge-beta/);
});

test('fork run without a PR number is bound independently and merges exactly its tested head', async () => {
  const f = fixture();
  const items = await f.plan();
  assert.equal(items.length, 1);
  assert.deepEqual(f.writes, []);
  await f.merge(items[0]);
  assert.deepEqual(f.writes, [{ pr: 23, sha: head }]);
  assert.ok(f.logs.length > 0);
});

test('same-repository PR includes an explicit link, and older runs do not block it', async () => {
  const f = fixture();
  f.run.head_repository = f.pull.head.repo = target;
  f.summary.headRepositoryId = target.id;
  f.run.pull_requests = [{ number: 23, base: f.pull.base, head: f.pull.head }];
  f.event.workflow_run = structuredClone(f.run);
  f.runs.unshift({ ...f.run, id: 60, run_number: 3, conclusion: 'failure' });
  await f.execute();
  assert.equal(f.writes.length, 1);
});

const denials = {
  push: (f) => {
    f.event.workflow_run.event = 'push';
  },
  'another workflow': (f) => {
    f.event.workflow_run.workflow_id++;
  },
  'another repository': (f) => {
    f.event.repository = fork;
  },
  'older attempt': (f) => {
    f.event.workflow_run.run_attempt++;
  },
  'fork head repository mismatch': (f) => {
    f.run.head_repository = target;
  },
  'head ref mismatch': (f) => {
    f.run.head_branch = 'other';
  },
  'missing match': (f) => {
    f.pulls = [];
  },
  'ambiguous fork': (f) => {
    f.pulls.push({ ...f.pull, number: 26 });
  },
  'explicit unrelated PR': (f) => {
    f.run.pull_requests = [{ number: 25 }];
  },
  closed: (f) => {
    f.pull.state = 'closed';
  },
  draft: (f) => {
    f.pull.draft = true;
  },
  main: (f) => {
    f.pull.base.ref = 'main';
  },
  'other base repo': (f) => {
    f.pull.base.repo = fork;
  },
  'failed run': (f) => {
    f.run.conclusion = 'failure';
  },
  'newer pending run': (f) => {
    f.runs.push({ ...f.run, id: 62, run_number: 5, status: 'pending' });
  },
  'replaced latest attempt': (f) => {
    f.run.run_attempt++;
  },
  'missing job': (f) => {
    f.jobs.pop();
  },
  'duplicate job': (f) => {
    f.jobs.push(f.jobs[0]);
  },
  skipped: (f) => {
    f.jobs[2].conclusion = 'skipped';
  },
  cancelled: (f) => {
    f.jobs[2].conclusion = 'cancelled';
  },
  'mixed attempts': (f) => {
    f.jobs[0].run_attempt++;
  },
  'wrong job head': (f) => {
    f.jobs[0].head_sha = base;
  },
  'another PR report': (f) => {
    f.summary.pr++;
  },
  'previous run report': (f) => {
    f.summary.runId = '60';
  },
  'stale baseline': (f) => {
    f.summary.baseSha = candidate;
  },
  'stale candidate': (f) => {
    f.summary.candidateSha = base;
  },
  'missing executions': (f) => {
    f.summary.executed--;
  },
  'wrong merge parents': (f) => {
    f.parents.reverse();
  },
  'beta advanced': (f) => {
    f.tip = head;
  },
  conflict: (f) => {
    f.pull.mergeable = false;
  },
  'rule blocked': (f) => {
    f.pull.mergeable_state = 'blocked';
  },
  'missing required PR rule': (f) => {
    f.rules.pop();
  },
  'wrong source app': (f) => {
    f.rules[0].parameters.required_status_checks[0].integration_id = 0;
  },
  'lax branch check': (f) => {
    f.rules[0].parameters.strict_required_status_checks_policy = false;
  },
  'incomplete paths': (f) => {
    f.pull.changed_files++;
  },
  'unknown rename source': (f) => {
    f.files[0].status = 'renamed';
  },
};
for (const [name, mutate] of Object.entries(denials))
  test('no merge: ' + name, async () => {
    const f = fixture();
    mutate(f);
    await f.execute();
    assert.deepEqual(f.writes, []);
  });

test('CI, policy, evidence, deletes and rename sources require a current independent review', async () => {
  for (const filename of [
    '.github/workflows/other.yml',
    '.github/CODEOWNERS',
    'ci/review-rules/new.md',
    'ci/contracts.yml',
    'ci/platform-evidence.json',
    'ci/poc-evidence.json',
    'skills/qfei-review-skills/a.md',
    'scripts/ci/auto-merge-beta.mjs',
    'scripts/ci/tests/poc-evidence.test.mjs',
    'scripts/ci/tests/platform-evidence.test.mjs',
    'scripts/check-installed-skill-links.mjs',
    'scripts/lint-skill-metadata.mjs',
  ]) {
    for (const change of [
      { filename, status: 'removed' },
      { filename: 'a.md', previous_filename: filename, status: 'renamed' },
    ]) {
      const f = fixture();
      f.files = [change];
      await f.execute();
      assert.equal(f.writes.length, 0, filename);
      f.reviews = [approved];
      await f.execute(null);
      assert.equal(f.writes.length, 1, filename);
    }
  }
});

test('a review alone cannot replace the native team rule, and stale/self/dismissed approvals never count', async () => {
  for (const invalidate of [
    (f) => {
      f.rules[1].parameters.required_reviewers = [];
    },
    (f) => {
      f.rules[1].parameters.dismiss_stale_reviews_on_push = false;
    },
    (f) => {
      f.rules[1].parameters.required_reviewers[0].minimum_approvals = 0;
    },
    (f) => {
      f.rules[1].parameters.required_reviewers[0].file_patterns = ['docs/**'];
    },
    (f) => {
      f.reviews[0].commit_id = base;
    },
    (f) => {
      f.reviews[0].user.id = f.pull.user.id;
    },
    (f) => {
      f.reviews[0].user.type = 'Bot';
    },
    (f) => {
      f.reviews.push({ ...approved, id: 10, state: 'DISMISSED' });
    },
    (f) => {
      f.reviews.push({ ...approved, id: 10, state: 'CHANGES_REQUESTED' });
    },
  ]) {
    const f = fixture();
    f.files[0].filename = 'ci/contracts.yml';
    f.reviews = [structuredClone(approved)];
    invalidate(f);
    await f.execute(null);
    assert.equal(f.writes.length, 0);
  }
});

test('write side rechecks current CI, PR and base independently after read-only planning', async () => {
  for (const mutate of [
    (f) => {
      f.run.run_attempt++;
    },
    (f) => {
      f.pull.base.ref = 'main';
    },
    (f) => {
      f.pull.head.sha = candidate;
    },
    (f) => {
      f.tip = head;
    },
    (f) => {
      f.jobs.pop();
    },
    (f) => {
      f.rules.pop();
    },
    (f) => {
      f.files[0].filename = 'ci/contracts.yml';
    },
  ]) {
    const f = fixture();
    const [item] = await f.plan();
    assert.ok(item);
    mutate(f);
    await f.merge(item);
    assert.deepEqual(f.writes, []);
  }
});

const adapter = () => import('../auto-merge-runner.mjs');
const token = 'local-test-only';
const prefix = 'https://api.github.com/repos/' + target.full_name;
const json = (value) => Response.json(value);
const env = {
  GITHUB_TOKEN: token,
  GITHUB_REPOSITORY: target.full_name,
  GITHUB_REPOSITORY_ID: String(target.id),
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_ACTIONS: 'true',
};

test('adapter uses only paginated GitHub data, selects an exact head and never forces a blocked merge', async () => {
  const { client } = await adapter();
  const calls = [];
  const api = client(token, async (url, options) => {
    calls.push([url, options]);
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'manual');
    if (url.includes('/merge')) return new Response('', { status: 409 });
    const page = Number(new URL(url).searchParams.get('page'));
    return json({ total_count: 101, jobs: page === 1 ? Array(100).fill({}) : [{ last: true }] });
  });
  const data = await api.list('/actions/runs/61/attempts/1/jobs', 'jobs');
  assert.equal(data.length, 101);
  assert.ok(data.at(-1).last);
  await assert.rejects(api.merge(23, head), /409/);
  assert.equal(calls.length, 3);
  const [url, options] = calls[2];
  assert.equal(url, prefix + '/pulls/23/merge');
  assert.equal(options.method, 'PUT');
  assert.deepEqual(JSON.parse(options.body), { sha: head });
});

test('activation is restricted to the upstream main workflow and known events', async () => {
  const { runWorkflow } = await adapter();
  for (const change of [
    { GITHUB_REPOSITORY: fork.full_name },
    { GITHUB_REPOSITORY_ID: '22' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REF: 'refs/heads/beta' },
    { GITHUB_TOKEN: '' },
  ]) {
    let calls = 0;
    await assert.rejects(runWorkflow('plan', { ...env, ...change }, async () => calls++));
    assert.equal(calls, 0);
  }
});

function archive(summary) {
  const bytes = execFileSync(
    'python3',
    [
      '-I',
      '-c',
      [
        'import sys, zipfile, io',
        'out=io.BytesIO()',
        'with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED) as z:',
        '  z.writestr("summary.json",sys.stdin.read())',
        '  z.writestr("../ignore","not extracted")',
        'sys.stdout.buffer.write(out.getvalue())',
      ].join('\n'),
    ],
    { input: JSON.stringify(summary) },
  );
  const artifact = {
    id: 70,
    expired: false,
    name: 'platform-ci-report-1',
    size_in_bytes: bytes.length,
    digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    workflow_run: { id: 61 },
  };
  return { bytes, artifact };
}

test('only the read job reads a bounded, digest-checked summary, without forwarding repository credentials', async () => {
  const { client } = await adapter();
  const f = fixture();
  const { bytes, artifact } = archive(f.summary);
  const cloud = 'https://storage.example.com/download';
  let downloads = 0;
  const api = client(token, async (url, options) => {
    if (url === cloud) {
      downloads++;
      assert.ok(!new Headers(options.headers).has('authorization'));
      return new Response(bytes);
    }
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    if (url.startsWith(prefix + '/actions/runs/61/artifacts?'))
      return json({ total_count: 1, artifacts: [artifact] });
    assert.equal(url, prefix + '/actions/artifacts/70/zip');
    return Response.redirect(cloud);
  });
  assert.deepEqual(await api.summary(f.run), f.summary);
  artifact.digest = 'sha256:' + base;
  await assert.rejects(api.summary(f.run));
  artifact.expired = true;
  await assert.rejects(api.summary(f.run));
  assert.equal(downloads, 2);
});

test('a fork with the same head on a different branch is not the source, and a new run during approval stops the write', async () => {
  const f = fixture();
  f.pulls.push({ ...f.pull, number: 25, head: { ...f.pull.head, ref: 'unrelated' } });
  const [item] = await f.plan();
  assert.ok(item);
  const original = f.api.get;
  f.api.get = async (path) => {
    if (path === '/branches/beta') f.runs.push({ ...f.run, id: 99, run_number: 99, conclusion: 'failure' });
    return original(path);
  };
  await f.merge(item);
  assert.deepEqual(f.writes, []);
});

// Exercise both Actions entry points without a GitHub account or network.
// The contributor has no write permission. Only the second job can request a merge.
function github(f) {
  const { bytes, artifact } = archive(f.summary);
  return async (url, options) => {
    const { pathname } = new URL(url);
    const path = pathname.slice(('/repos/' + target.full_name).length);
    if (url === 'https://storage.example.com/zip') return new Response(bytes);
    if (path === '/pulls/23/merge') {
      assert.equal(options.method, 'PUT');
      assert.equal(options.headers.Authorization, 'Bearer write-job');
      return json(await f.api.merge(23, JSON.parse(options.body).sha));
    }
    assert.equal(options.method, 'GET');
    if (path.includes('/artifacts')) {
      assert.equal(options.headers.Authorization, 'Bearer read-job');
      if (path.endsWith('/zip')) return Response.redirect('https://storage.example.com/zip');
      return json({ artifacts: [artifact], total_count: 1 });
    }
    if (path.endsWith('/runs')) return json({ total_count: f.runs.length, workflow_runs: f.runs });
    if (path.endsWith('/jobs')) return json({ total_count: f.jobs.length, jobs: f.jobs });
    if (path === '/pulls') return json(f.pulls);
    if (path === '/rules/branches/beta') return json(f.rules);
    if (path === '/pulls/23/files') return json(f.files);
    if (path === '/pulls/23/reviews') return json(f.reviews);
    return json(await f.api.get(path));
  };
}

test('end-to-end: an ordinary fork needs no author write privilege or human merge click', async (t) => {
  t.mock.method(console, 'info', () => {});
  const { runWorkflow } = await adapter();
  const dir = mkdtempSync(resolve(tmpdir(), 'beta-actions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const f = fixture();
  f.pull.author_association = 'NONE';
  const config = {
    ...env,
    GITHUB_TOKEN: 'read-job',
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_EVENT_PATH: resolve(dir, 'event.json'),
    GITHUB_OUTPUT: resolve(dir, 'output'),
  };
  writeFileSync(config.GITHUB_EVENT_PATH, JSON.stringify(f.event));
  const send = github(f);
  await runWorkflow('plan', config, send);
  const [item] = JSON.parse(readFileSync(config.GITHUB_OUTPUT, 'utf8').split('=')[1]);
  assert.deepEqual(f.writes, []);
  assert.ok(item);
  assert.ok(Object.values(item).every((v) => Number.isInteger(v) || /^[0-9a-f]{40}$/.test(v)));
  await runWorkflow('merge', { ...config, GITHUB_TOKEN: 'write-job', BETA_CANDIDATE: JSON.stringify(item) }, send);
  assert.deepEqual(f.writes, [{ pr: 23, sha: head }]);
});

test('unrelated expired artifact does not suppress scheduled rechecks of approvals on another PR', async () => {
  const f = fixture();
  const otherHead = '7'.repeat(40);
  const earlier = {
    ...f.pull,
    number: 11,
    merge_commit_sha: '5'.repeat(40),
    head: { ...f.pull.head, sha: otherHead },
  };
  f.pulls.unshift(earlier);
  const other = { ...f.run, head_sha: otherHead, id: 50 };
  const list = f.api.list,
    get = f.api.get,
    report = f.api.summary;
  f.api.list = async (path) => {
    if (path.endsWith(otherHead)) return [other];
    if (path.startsWith('/actions/runs/50/'))
      return f.jobs.map((j) => ({ ...j, run_id: 50, head_sha: otherHead }));
    return list(path);
  };
  f.api.get = async (path) => {
    if (path === '/pulls/11') return earlier;
    if (path === '/commits/' + earlier.merge_commit_sha)
      return { sha: earlier.merge_commit_sha, parents: [{ sha: base }, { sha: otherHead }] };
    return get(path);
  };
  f.api.summary = async (run) => {
    if (run.id === 50) throw Error('expired');
    return report();
  };
  const items = await f.plan(null);
  assert.deepEqual(
    items.map((x) => x.pr),
    [23],
  );
});

test('write side requires live approval and current protections even if either changes during verification', async () => {
  for (const field of ['reviews', 'rules']) {
    const f = fixture();
    f.files[0].filename = 'ci/contracts.yml';
    f.reviews = [approved];
    const get = f.api.get;
    f.api.get = async (path) => {
      const result = await get(path);
      if (path === '/branches/beta') f[field] = [];
      return result;
    };
    await f.execute();
    assert.deepEqual(f.writes, []);
  }
});

test('a different target PR explicitly linked to the same source is not the latest beta run', async () => {
  const f = fixture();
  f.runs.push({ ...f.run, id: 89, run_number: 8, pull_requests: [{ number: 24, base: { ref: 'main' } }] });
  await f.execute();
  assert.equal(f.writes.length, 1);
});

test('a retarget, new beta tip or newer run during file and review checks cancels the merge', async () => {
  for (const change of [
    (f) => {
      f.pull.base.ref = 'main';
    },
    (f) => {
      f.pull.head.sha = candidate;
    },
    (f) => {
      f.tip = head;
    },
    (f) => {
      f.run.run_attempt++;
    },
    (f) => {
      f.pull.mergeable_state = 'blocked';
    },
  ]) {
    const f = fixture();
    f.files[0].filename = 'ci/platform-evidence.json';
    f.reviews = [approved];
    const list = f.api.list;
    f.api.list = async (path) => {
      const result = await list(path);
      if (path === '/pulls/23/reviews') change(f);
      return result;
    };
    await f.execute();
    assert.deepEqual(f.writes, []);
  }
});
