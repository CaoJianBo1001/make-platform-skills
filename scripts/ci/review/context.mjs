import { isDeepStrictEqual } from 'node:util';
import { verifiedSkillInput } from './skills.mjs';
import { classify, evidenceKind } from '../comparison-contract.mjs';
import { verifyResults } from '../verify-results.mjs';

export class StaleReviewScope extends Error {}

function verifiedSummary(scope, { summary, plan, results, comparison }) {
  const { rulesVersion, ...run } = scope;
  if (!['pass', 'fail', 'incomplete'].includes(summary?.status) || !plan || !results || !comparison) {
    throw Error('Missing CI artifacts');
  }
  if (
    !rulesVersion ||
    !run.headRef ||
    !Number.isSafeInteger(run.headRepositoryId) ||
    !Object.keys(run).every((key) => summary[key] === run[key]) ||
    (summary.rulesVersion !== undefined && summary.rulesVersion !== rulesVersion) ||
    ![plan, results, comparison].every((report) => isDeepStrictEqual(report?.scope, run))
  ) {
    throw new StaleReviewScope('Unmatched CI scope');
  }
  if (plan.bootstrap !== false) throw Error('Unapproved bootstrap or missing target policy');
  if (
    !Array.isArray(plan.tasks) ||
    !plan.tasks.length ||
    !Array.isArray(results.events) ||
    !Array.isArray(comparison.cases) ||
    !comparison.cases.length
  )
    throw Error('Incomplete CI artifacts');
  const computed = verifyResults(plan, results);
  if (
    !Object.keys(computed).every((key) => isDeepStrictEqual(computed[key], results[key])) ||
    computed.executed !== summary.executed ||
    !isDeepStrictEqual(computed.failed, summary.failed) ||
    (summary.status === 'pass' && computed.status !== 'pass')
  )
    throw Error('Inconsistent CI execution');
  return { ...run, status: summary.status, executed: computed.executed };
}

function unique(rows, id) {
  const matches = rows.filter((row) => row?.id === id);
  return matches.length === 1 ? matches[0] : null;
}

const beforeContract = (side) => side?.status === 'unsupported' && side.reason === 'before_contract';

// The organization supplies the catalog and independent checks out of band.
// Even a matching CI classification cannot establish causality on its own.
export function buildReviewContext(scope, artifacts, trusted) {
  const summary = verifiedSummary(scope, artifacts);
  const { changes, callers, cases, checks = [] } = trusted;
  const evidence = [];
  const needsVerification = [];
  const applicability = [];
  for (const item of cases) {
    const { caseId, inputId, environment } = item;
    const pair = unique(artifacts.comparison.cases, caseId);
    if (!pair) continue;
    const kind = evidenceKind(caseId);
    const transition = classify(pair.before, pair.after);
    const boundary = {
      ...(kind && transition === 'incomplete' ? { incomplete: true } : {}),
      ...(beforeContract(pair.before) ? { beforeReason: 'before_contract' } : {}),
      ...(beforeContract(pair.after) ? { afterReason: 'before_contract' } : {}),
      ...(Array.isArray(pair.before?.satisfied) ? { beforeSatisfied: pair.before.satisfied } : {}),
      ...(Array.isArray(pair.after?.satisfied) ? { afterSatisfied: pair.after.satisfied } : {}),
    };
    // A later replay must agree about applicability and previously satisfied stages.
    if (Object.keys(boundary).length) applicability.push({ caseId, ...boundary });
    // A matching CI transition can request verification, never establish attribution.
    if (boundary.incomplete || ['regression', 'new-failure'].includes(transition)) {
      needsVerification.push(caseId);
    }
    if (boundary.incomplete) continue;
    const proofs = checks.filter((check) => check.caseId === caseId);
    const proof = proofs[0];
    if (
      pair.expected !== (item.ciExpected ?? item.expected) ||
      proofs.length !== 1 ||
      (pair.evidenceKind !== undefined && pair.evidenceKind !== kind) ||
      (proof.evidenceKind !== undefined && proof.evidenceKind !== kind) ||
      !isDeepStrictEqual(proof.scope, scope) ||
      proof.inputId !== inputId ||
      proof.environment !== environment ||
      !['pass', 'fail', 'unsupported'].includes(pair.before?.status) ||
      !['pass', 'fail', 'unsupported'].includes(pair.after?.status) ||
      !isDeepStrictEqual(pair.before, proof.before) ||
      !isDeepStrictEqual(pair.after, proof.after)
    )
      continue;
    evidence.push({
      scope,
      caseId,
      inputId,
      environment,
      before: pair.before.status,
      after: pair.after.status,
      ...(pair.evidenceKind !== undefined ? { evidenceKind: kind } : {}),
      ...boundary,
      baselineActual: proof.baselineActual,
      candidateActual: proof.candidateActual,
      controlsPass: proof.controlsPass === true,
      causeConfirmed: proof.causeConfirmed === true,
    });
  }
  const context = { summary, changes, callers, cases, evidence, needsVerification };
  if (applicability.length) context.applicability = applicability;
  if (artifacts.plan.skillPolicy || artifacts.skillReview || artifacts.summary.skillReview) {
    try {
      context.skillReview = verifiedSkillInput(scope, artifacts, changes);
    } catch {
      throw new StaleReviewScope('Skill evidence, version or change scope mismatch');
    }
  }
  if (trusted.assessmentComplete === true) context.assessmentComplete = true;
  return structuredClone(context);
}
