import { isDeepStrictEqual } from 'node:util';
import { StaleReviewScope } from './context.mjs';
import { investigate, report } from './evidence.mjs';
import { currentScope, publish, resolveBinding, validateEvent } from './github.mjs';

const outcome = (status, reason) => ({ status, reason, published: false });

function validSummary(summary, scope) {
  return (
    ['repository', 'pr', 'runId', 'runAttempt', 'baseSha', 'headSha', 'candidateSha'].every(
      (field) => scope[field] === summary[field],
    ) &&
    ['baseRef', 'headRef', 'headRepositoryId', 'rulesVersion'].every(
      (key) => summary[key] === undefined || summary[key] === scope[key],
    )
  );
}

async function prepare(scope, config, services, previous, live, conclusion) {
  let ci = 'incomplete';
  const fork = scope.headRepositoryId !== undefined && scope.headRepositoryId !== config.repositoryId;
  let context;
  const summarize = (rows) => report(scope, ci, rows, previous, conclusion, context?.assessmentComplete === true);
  try {
    context = await services.loadContext(structuredClone(scope));
  } catch (error) {
    if (error instanceof StaleReviewScope) return outcome('stale', 'mismatched-summary');
    services.log?.('review.context.incomplete', { runId: scope.runId });
  }
  if (!['pass', 'fail', 'incomplete'].includes(context?.summary?.status)) {
    return fork ? outcome('incomplete', 'missing-summary') : summarize(null);
  }
  if (!validSummary(context.summary, scope)) return outcome('stale', 'mismatched-summary');
  ci = context.summary.status;
  if (ci === 'pass' && conclusion !== 'success') ci = 'incomplete';
  try {
    const rows = await investigate(scope, context, config, services, previous, live);
    return summarize(rows);
  } catch {
    services.log?.('review.evaluation.incomplete', { runId: scope.runId });
    return summarize(null);
  }
}

// The caller authenticates the webhook and supplies an installation-scoped Octokit request.
// The durable PR lock also serializes different attempts and commits targeting this PR.
export async function reviewWorkflowRun(event, config, services) {
  let job;
  try {
    job = await validateEvent(event, config, services.resolvePulls);
  } catch {
    services.log?.('review.association.incomplete');
    return outcome('incomplete', 'retry-delivery');
  }
  if (!job) return outcome('incomplete', 'unmatched-event');
  const { run, pr } = job;
  const key = config.repository + '#' + pr;
  const live = config.publish === true && services.canPublish === true;
  const log = (name, extra) => services.log?.(name, { key, run: run.id, attempt: run.run_attempt, ...extra });
  log('review.received', { live });

  async function review(state = {}, save) {
    if (
      run.run_number < state.number ||
      (run.run_number === state.number && (state.runId !== run.id || run.run_attempt < state.attempt))
    )
      return outcome('stale', 'older-run');
    const scope = await currentScope(job, config, services.request);
    if (!scope) return outcome('incomplete', 'unavailable-pr');
    if (run.id === state.runId && run.run_attempt === state.attempt) {
      if (!isDeepStrictEqual(scope, state.scope)) return outcome('stale', 'changed-scope');
      if (state.done) return outcome('duplicate', 'already-reviewed');
    } else {
      state = {
        number: run.run_number,
        runId: run.id,
        attempt: run.run_attempt,
        scope,
        checks: state.checks ?? {},
        open: state.open ?? [],
        done: false,
      };
      if (!['success', 'failure'].includes(run.conclusion)) {
        if (!live) return outcome('incomplete', 'workflow-incomplete');
        // Keep the watermark and unresolved items. An old Check on the same
        // commit must no longer display its previous decision as current.
        state.updateOnly = true;
        state.review = report(scope, 'incomplete', null, state.open, run.conclusion);
      } else {
        state.review = await prepare(scope, config, services, state.open, live, run.conclusion);
      }
      if (!state.review.output) return state.review;
      if (live) await save(state);
    }
    const { output, status } = state.review;
    if (!live) return { output, status, published: false };
    const isCurrent = async () => {
      if (
        job.binding &&
        !isDeepStrictEqual(job.binding, await resolveBinding(run, config, services.resolvePulls))
      )
        return false;
      return isDeepStrictEqual(scope, await currentScope(job, config, services.request));
    };
    const published = await publish(job, config, services.request, state, save, isCurrent);
    if (published === false) return outcome('stale', 'changed-scope');
    if (published === null) {
      await save({ ...state, done: true });
      return outcome('incomplete', 'workflow-incomplete');
    }
    await save({ ...state, open: state.review.open, done: true });
    log('review.confirmed', { status });
    return { output, status, published: true, checkId: state.checks[scope.headSha] };
  }

  try {
    const result = live ? await services.store.withLock(key, review) : await review();
    if (!result.published) log('review.not-published', { status: result.status, reason: result.reason });
    return result;
  } catch {
    log('review.delivery.incomplete');
    return outcome('incomplete', 'retry-delivery');
  }
}
