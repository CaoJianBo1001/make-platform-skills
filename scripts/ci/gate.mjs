import { isDeepStrictEqual } from 'node:util';
import { COMPARISON_CASE_IDS, validateObservations, classify } from './compare.mjs';
import { applicabilityFor, evidenceKind, replayCommand } from './comparison-contract.mjs';
import { reviewSummary } from './skill-review/manifest.mjs';
import { validatePlatform, platformCaseIds, platformCases } from './platform.mjs';
import { verifyResults } from './verify-results.mjs';

// Rebuild the list of expected comparisons from the independent inventory.
// A truncated report or a changed label must not turn a red run green.
function verifyComparisons(
  distribution,
  comparison,
  problems,
  confirmed,
  { reuseAvailable, ruleVersions, platformCaseIds: planned, releaseExamples },
) {
  const required = new Set(COMPARISON_CASE_IDS);
  const counts = {};
  const scans = [distribution?.before, distribution?.after];
  if (
    !scans.every((s) => s?.units?.length && s.documents > 0 && Array.isArray(s.issues)) ||
    !Array.isArray(comparison?.cases)
  ) {
    problems.push('missing scan or comparison');
    return counts;
  }
  if (planned) {
    if (!isDeepStrictEqual(planned, platformCaseIds)) problems.push('invalid platform inventory');
    for (const id of platformCaseIds) required.add(id);
    for (const key of ['before', 'after']) {
      const index = new Map(comparison.cases.map((row) => [row.id, row[key]]));
      if (!releaseExamples?.[key]) problems.push('missing release inventory: ' + key);
      for (const id of validatePlatform(index, releaseExamples?.[key]))
        problems.push('inconsistent platform result: ' + id + ' ' + key);
    }
  }
  problems.push(...validateObservations(comparison.cases, confirmed, reuseAvailable, ruleVersions));
  const issues = scans.map((s) => new Map(s.issues.map((item) => ['distribution.issue.' + item.id, item])));
  for (const index of issues) for (const key of index.keys()) required.add(key);
  for (const entry of comparison.cases) {
    const { id, before, after, command, expected, classification } = entry;
    if (!required.delete(id) || !command || !expected || classify(before, after) !== classification) {
      problems.push('invalid comparison: ' + id);
      continue;
    }
    if (
      entry.evidenceKind !== evidenceKind(id) ||
      !isDeepStrictEqual(entry.applicability, applicabilityFor(id, ruleVersions))
    ) {
      problems.push('inconsistent evidence scope or version: ' + id);
    }
    const contract = platformCases.find((probe) => probe.id === id);
    if (
      contract &&
      (entry.source !== contract.source ||
        command !== contract.command ||
        expected !== contract.expected ||
        entry.reproduce !== replayCommand(id))
    ) {
      problems.push('invalid platform contract: ' + id);
    }
    if (id === 'distribution.scan') {
      for (const [index, side] of [before, after].entries()) {
        const { units, documents, issues } = scans[index];
        if (
          !isDeepStrictEqual(side, { status: 'pass', units: units.length, documents, issues: issues.length })
        ) {
          problems.push('inconsistent distribution scan');
        }
      }
    }
    if (id.startsWith('distribution.issue.')) {
      for (const [index, side] of [before, after].entries()) {
        const problem = issues[index].get(id);
        const expectedSide = problem ? { status: 'fail', ...problem } : { status: 'pass' };
        if (!isDeepStrictEqual(expectedSide, side)) problems.push('mismatched distribution issue: ' + id);
      }
    }
    counts[classification] = (counts[classification] ?? 0) + 1;
    if (classification === 'incomplete') problems.push('unverified: ' + id);
  }
  for (const id of required) problems.push('missing comparison: ' + id);
  return counts;
}

export function evaluateGate({
  scope,
  expected,
  plan,
  distribution,
  comparison,
  execution,
  jobs,
  confirmed = [],
  expectedReview,
  skillReview,
}) {
  const results = verifyResults(expected, execution);
  const problems = [...results.problems];
  for (const name of ['skill-metadata', 'coverage', 'compare']) {
    if (jobs[name] !== 'success') problems.push(name + ': ' + (jobs[name] ?? 'missing'));
  }
  if (!isDeepStrictEqual(expected, plan)) problems.push('plan differs from baseline requirements');
  for (const report of [distribution, comparison]) {
    if (!isDeepStrictEqual(scope, report?.scope)) problems.push('stale or missing report');
  }
  let reviewed;
  if (expected.skillPolicy) {
    if (
      !expectedReview ||
      !skillReview?.versions ||
      !['pass', 'fail', 'incomplete'].includes(skillReview.versions.status) ||
      !isDeepStrictEqual(scope, skillReview?.scope) ||
      !isDeepStrictEqual(expectedReview, skillReview) ||
      !isDeepStrictEqual(skillReview.before, distribution?.before?.units) ||
      !isDeepStrictEqual(skillReview.after, distribution?.after?.units)
    ) {
      problems.push('missing, stale or inconsistent qfei-review-skills report');
      if (
        skillReview?.versions?.history?.refs &&
        !isDeepStrictEqual(expectedReview?.versions?.history?.refs, skillReview.versions.history.refs)
      ) {
        problems.push('发布通道记录与本轮报告不一致，请核对最新版本并重新运行。');
      }
    } else {
      reviewed = reviewSummary(skillReview);
    }
  }
  const enforced = expected.versionEnforced !== false;
  if (enforced && reviewed?.versions.status === 'incomplete') {
    if (skillReview.versions.unresolved?.length)
      problems.push('无法核对 Skill 发布单元，请检查入口、目录名或文件类型。');
    if (reviewed.versions.history === 'unavailable')
      problems.push('VER-007 发布历史未核验，请检查通道引用、完整提交和 Git 历史。');
    else if (!skillReview.versions.unresolved?.length) problems.push('Skill 版本未核验。');
  }
  const counts = verifyComparisons(distribution, comparison, problems, confirmed, expected);
  const failed =
    (enforced && reviewed?.versions.status === 'fail') ||
    counts.regression ||
    counts['new-failure'] ||
    results.failed.length ||
    jobs['skill-metadata'] === 'failure';
  const status = failed ? 'fail' : problems.length ? 'incomplete' : 'pass';
  const required = expected.tasks.reduce((n, t) => n + 1 + (t.tests?.length ?? 0), 0);
  return {
    results,
    summary: {
      ...scope,
      status,
      counts,
      ...(reviewed ? { skillReview: reviewed } : {}),
      problems,
      failed: results.failed,
      executed: results.executed,
      required,
      unverified: expected.conditional ?? [],
      waivers: expected.waivers ?? [],
      jobs,
    },
  };
}
