#!/usr/bin/env node
// Read only. The caller gets pull, merge and run independently from GitHub.
// A scope match is not proof of test coverage, provenance or correctness.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  applicabilityFor,
  classify,
  evidenceKind,
  platformEvidenceKind,
  validAccessControl,
  versionedExample,
} from './ci/comparison-rules.mjs';

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s) && !/^0+$/.test(s);
function check(condition, message) {
  if (!condition) throw Error(message);
}

function locate(ref, repo) {
  const url = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(ref);
  const short = /^([^#]*)#([1-9]\d*)$/.exec(ref);
  const repository = url?.[1] || short?.[1] || repo;
  const pr = Number(url?.[2] ?? short?.[2]);
  check(
    /^[\w-]+\/[\w.-]+$/.test(repository) && !/\/\.{1,2}$/.test(repository) && positive(pr),
    '请明确目标仓库和 PR，例如 OWNER/REPO#123。',
  );
  return { repository, pr };
}

// Older plans contain no version evidence and cannot justify unsupported POC rows.
function checkVersions(versions, changes) {
  if (versions === undefined) return;
  check(versions && typeof versions === 'object' && !Array.isArray(versions), '适用版本计划无效');
  for (const { unit, before, after } of changes ?? []) {
    if (Object.hasOwn(versions, unit))
      check(isDeepStrictEqual(versions[unit], { before, after }), '适用版本与分发变更记录不一致');
  }
}

function pocObservation(row, side, applicability, control) {
  const observed = row[side];
  check(
    ['pass', 'fail', 'incomplete'].includes(observed?.status) ||
      (applicability && observed?.status === 'unsupported'),
    'POC 对照状态不明',
  );
  if (row === control && observed.status === 'pass' && row.evidenceKind === 'skill-example')
    check(validAccessControl(observed), 'POC 正常对照缺失或原始观测不一致');
  if (applicability && observed.status !== 'incomplete') {
    const version = applicability[side];
    check(version && observed.actual !== undefined, 'POC 缺少适用版本或原始观测');
    const recomputed = versionedExample(row.id, version, observed.actual, control?.[side]);
    check(isDeepStrictEqual(observed, recomputed), 'POC 原始观测与适用规则不一致');
  }
  return observed.status;
}

function checkPoc({ pocCaseIds: expected, ruleVersions }, rows, changes) {
  check(
    Array.isArray(rows) &&
      rows.length > 0 &&
      rows.every((r) => typeof r.id === 'string') &&
      new Set(rows.map((r) => r.id)).size === rows.length,
    '对照场景缺失或重复',
  );
  checkVersions(ruleVersions, changes);
  const control = rows.find((row) => row.id === 'poc.access.ready');
  const poc = [];
  for (const row of rows) {
    const { id, classification } = row;
    if (!id.startsWith('poc.')) continue;
    const kind = ruleVersions && evidenceKind(id);
    const applicability = ruleVersions && applicabilityFor(id, ruleVersions);
    check((!ruleVersions || kind) && row.evidenceKind === kind, '证据类型与受信规则不一致');
    check(isDeepStrictEqual(row.applicability, applicability), '适用范围与计划不一致');
    const before = pocObservation(row, 'before', applicability, control);
    const after = pocObservation(row, 'after', applicability, control);
    check(classify(row.before, row.after) === classification, 'POC 分类与前后结果不一致');
    poc.push({ id, before, after, classification, evidenceKind: kind, applicability });
  }
  if (expected === undefined) return { poc, pocCoverage: poc.length ? 'no-plan' : 'missing' };
  check(
    Array.isArray(expected) &&
      expected.length &&
      expected.every((id) => /^poc\.[\w.-]+$/.test(id)) &&
      new Set(expected).size === expected.length,
    'POC 计划无效',
  );
  const observed = new Set(poc.map((row) => row.id));
  const missing = expected.filter((id) => !observed.has(id));
  const unplanned = [...observed].filter((id) => !expected.includes(id));
  if (missing.length || unplanned.length) return { poc, pocCoverage: 'mismatch', missing, unplanned };
  return {
    poc,
    pocCoverage: poc.some((row) => row.classification === 'incomplete') ? 'incomplete' : 'matched',
  };
}

// Only attest plan/report consistency here. The approved CI owns the actual probes.
function checkPlatform({ platformCaseIds: expected }, rows) {
  const cases = rows.filter((row) => platformEvidenceKind(row.id));
  if (expected === undefined) return { platformCoverage: cases.length ? 'no-plan' : 'missing' };
  check(
    Array.isArray(expected) &&
      expected.length &&
      expected.every(platformEvidenceKind) &&
      new Set(expected).size === expected.length,
    '平台计划无效',
  );
  const platform = cases.map(({ id, before, after, classification, evidenceKind: kind }) => {
    check(platformEvidenceKind(id) === kind, '平台证据类型与受信规则不一致');
    for (const side of [before, after]) {
      check(['pass', 'fail', 'unsupported', 'incomplete'].includes(side?.status), '平台对照状态不明');
      if (side.status === 'incomplete') continue;
      const { actual, diagnostics } = side;
      check(
        actual && typeof actual === 'object' && !Array.isArray(actual) && Object.keys(actual).length,
        '平台原始观测缺失',
      );
      if (side.status === 'fail')
        check(
          Array.isArray(diagnostics) &&
            diagnostics.length &&
            diagnostics.every((value) => typeof value === 'string' && value.trim()),
          '平台失败诊断缺失',
        );
    }
    check(classify(before, after) === classification, '平台分类与前后结果不一致');
    return { id, evidenceKind: kind, before: before.status, after: after.status, classification };
  });
  const observed = new Set(platform.map(({ id }) => id));
  const platformMissing = expected.filter((id) => !observed.has(id));
  const platformUnplanned = [...observed].filter((id) => !expected.includes(id));
  if (platformMissing.length || platformUnplanned.length)
    return { platform, platformCoverage: 'mismatch', platformMissing, platformUnplanned };
  return {
    platform,
    platformCoverage: platform.some((row) => row.classification === 'incomplete') ? 'incomplete' : 'matched',
  };
}

function inspect({ repository, pr }, dir) {
  const read = (name) => {
    const file = join(dir, name + '.json');
    check(lstatSync(file, { throwIfNoEntry: false })?.isFile(), '缺少普通文件 ' + name + '.json');
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw Error('无法读取 ' + name + '.json');
    }
  };
  const pull = read('pull'),
    merge = read('merge'),
    run = read('run');
  const { head, base, merge_commit_sha: candidateSha } = pull;
  const sameTarget = (r) =>
    positive(r?.id) && r.id === base.repo.id && r.full_name?.toLowerCase() === repository.toLowerCase();
  check(
    pull.number === pr &&
      pull.state === 'open' &&
      sameTarget(base?.repo) &&
      head?.ref &&
      base.ref &&
      positive(head.repo?.id) &&
      [base.sha, head.sha, candidateSha].every(sha),
    '目标仓库、PR 或预合并提交未确定',
  );
  check(
    merge.sha === candidateSha &&
      isDeepStrictEqual(
        merge.parents?.map((p) => p.sha),
        [base.sha, head.sha],
      ),
    '预合并父提交不一致',
  );
  check(
    sameTarget(run.repository) &&
      run.event === 'pull_request' &&
      run.path === '.github/workflows/skill-metadata-lint.yml' &&
      run.status === 'completed' &&
      ['success', 'failure'].includes(run.conclusion) &&
      positive(run.id) &&
      positive(run.run_attempt) &&
      run.head_sha === head.sha &&
      run.head_branch === head.ref &&
      run.head_repository?.id === head.repo.id &&
      Array.isArray(run.pull_requests),
    '工作流未完成或与当前来源不符',
  );
  if (run.pull_requests.length) {
    const [link] = run.pull_requests;
    check(
      run.pull_requests.length === 1 &&
        link.number === pr &&
        (!link.base || (link.base.sha === base.sha && link.base.ref === base.ref)) &&
        (!link.head || link.head.sha === head.sha),
      '运行关联了其他 PR 或提交',
    );
  } else {
    const matches = read('matches');
    const [m] = matches;
    check(
      matches.length === 1 &&
        m.number === pr &&
        m.state === 'open' &&
        sameTarget(m.base.repo) &&
        m.head.repo.id === head.repo.id &&
        m.head.ref === head.ref &&
        m.head.sha === head.sha &&
        m.base.ref === base.ref &&
        m.base.sha === base.sha,
      '无法独立定位唯一 PR',
    );
  }
  const scope = {
    repository: base.repo.full_name,
    pr,
    baseRef: base.ref,
    headRef: head.ref,
    headRepositoryId: head.repo.id,
    baseSha: base.sha,
    headSha: head.sha,
    candidateSha,
    runId: String(run.id),
    runAttempt: run.run_attempt,
  };
  check(lstatSync(join(dir, 'report'), { throwIfNoEntry: false })?.isDirectory(), '缺少报告目录');
  const summary = read('report/summary');
  check(
    Object.keys(scope).every((k) => summary[k] === scope[k]) &&
      ['pass', 'fail', 'incomplete'].includes(summary.status),
    '摘要范围或状态不符',
  );
  const report = (name) => {
    const data = read('report/' + name);
    check(isDeepStrictEqual(data.scope, scope), name + ' 报告属于其他轮次');
    return data;
  };
  for (const name of ['results', 'distribution']) report(name);
  const plan = report('plan');
  const rows = report('comparison').cases;
  const coverage = checkPoc(plan, rows, report('skill-review').versions?.checks);
  return {
    stage: 'scope-matched',
    scope,
    workflow: run.conclusion,
    ci: summary.status,
    ...coverage,
    ...checkPlatform(plan, rows),
  };
}

try {
  console.error('[qfei-review-skills] 定位 PR 自评范围');
  const { values, positionals } = parseArgs({
    options: { repo: { type: 'string' }, input: { type: 'string' } },
    allowPositionals: true,
  });
  check(positionals.length === 1, '仅指定一个 PR');
  const target = locate(positionals[0], values.repo);
  const result = values.input ? inspect(target, values.input) : { stage: 'locate', ...target };
  console.error('[qfei-review-skills] ' + result.stage);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error('[qfei-review-skills] PR 范围未核验', error.message);
  process.exitCode = 2;
}
