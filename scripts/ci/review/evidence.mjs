import { hasCurrentChecklist, unverifiedRules, unverifiedGeneralRules } from './skills.mjs';
import {
  classify as compareStatuses,
  evidenceKind,
  evidenceLabel,
  replayCommand,
  validVersion,
} from '../comparison-contract.mjs';
import { selectReviewRules } from './rules.mjs';
import { policyContents, skillPolicy } from '../skill-review/manifest.mjs';
import { isDeepStrictEqual } from 'node:util';

const text = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 500;
const identifier = (value) => text(value) && /^[a-zA-Z0-9_.-]{1,100}$/.test(value);
const repository = (value) => text(value) && /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(value);
const runUrl = ({ repository, runId, runAttempt }) =>
  `https://github.com/${repository}/actions/runs/${runId}/attempts/${runAttempt}`;
const MAX_PROPOSALS = 20;
const stringFields = (value, fields) => fields.every((field) => text(value?.[field]));
const candidateFields = [
  'caseId',
  'inputId',
  'rule',
  'path',
  'reachability',
  'trigger',
  'expected',
  'counterexample',
];

async function boundedCall(service, input, timeout) {
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 3_600_000) throw Error('timeout');
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('deadline'));
      controller.abort();
    }, timeout);
  });
  try {
    return await Promise.race([service(structuredClone(input), controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function readRules(scope, config, changes) {
  if (
    scope.rulesVersion !== skillPolicy.version ||
    config.rulesVersion !== skillPolicy.version ||
    config.rulesSha256 !== skillPolicy.digest
  )
    throw Error('rule integrity');
  return selectReviewRules(policyContents.organization, changes);
}

// Proposals select cases. Their free text never becomes a command, a verdict or Check output.
function identity(item, rulesVersion) {
  const { caseId, inputId, environment, expected, rule } = item;
  return {
    caseId,
    inputId,
    environment,
    expected,
    rule,
    rulesVersion,
    ...(text(item.newContract) ? { newContract: item.newContract } : {}),
  };
}

function sameCaseIdentity(item, earlier) {
  const current = identity(item, earlier.rulesVersion);
  // Older releases only retained the rule, expectation, input and environment.
  // Recheck all recorded fields. Fresh independent proof is still mandatory.
  if (earlier.rulesVersion !== skillPolicy.version && !Object.hasOwn(earlier, 'newContract')) {
    const { newContract, ...legacy } = current;
    return isDeepStrictEqual(earlier, legacy);
  }
  return isDeepStrictEqual(earlier, current);
}

function validProposal(proposal) {
  return (
    stringFields(proposal, candidateFields) &&
    identifier(proposal.caseId) &&
    identifier(proposal.inputId) &&
    Number.isSafeInteger(proposal.line) &&
    proposal.line > 0 &&
    Object.keys(proposal).every((key) => key === 'line' || candidateFields.includes(key))
  );
}

function selectCases(proposals, catalog, previous, required) {
  const history = new Map(previous.map((item) => [item.caseId, item]));
  const selected = new Set(history.keys());
  for (const proposal of proposals) selected.add(proposal.caseId);
  for (const id of required) selected.add(id);
  const index = new Map();
  for (const item of catalog) index.set(item.caseId, index.has(item.caseId) ? null : item);
  return [...selected].map((id) => {
    const item = index.get(id);
    if (
      !identifier(id) ||
      !stringFields(item, ['rule', 'path', 'environment', 'impact', 'reproduce', 'expected', 'owner']) ||
      !identifier(item.inputId) ||
      !Number.isSafeInteger(item.line) ||
      item.line < 1
    )
      return null;
    // Match the contract, not the bundle release. Proof still has to match the
    // entire new scope (including rulesVersion) in matchedRecords.
    const earlier = history.get(id);
    if (earlier && !sameCaseIdentity(item, earlier)) return null;
    const sameCase = (proposal) =>
      ['inputId', 'rule', 'path', 'line', 'expected'].every((key) => proposal[key] === item[key]);
    if (
      !required.has(id) &&
      !earlier &&
      proposals.some((proposal) => proposal.caseId === id && !sameCase(proposal))
    )
      return null;
    return item;
  });
}

function matchedRecords(scope, item, evidence) {
  return evidence.filter(
    (entry) =>
      entry?.caseId === item.caseId &&
      entry.inputId === item.inputId &&
      entry.environment === item.environment &&
      isDeepStrictEqual(entry.scope, scope),
  );
}

const transition = (row) =>
  compareStatuses(
    { status: row.before, reason: row.beforeReason, satisfied: row.beforeSatisfied },
    { status: row.after, reason: row.afterReason, satisfied: row.afterSatisfied },
  );

// Legacy artifacts and independent replays can omit the label. Only the
// approved case registry determines the scope, never the model or the PR.
function scoped(row) {
  const kind = evidenceKind(row?.caseId);
  if (!kind) return row;
  const evidenceScope = evidenceLabel(kind);
  return {
    ...row,
    evidenceKind: kind,
    evidenceScope,
    ...(row.impact !== undefined ? { impact: `仅核验本项（${evidenceScope}），未验证真实应用或租户。` } : {}),
  };
}

function consistentBoundary(row, boundary) {
  return ['before', 'after'].every((side) => {
    const stages = side + 'Satisfied';
    if (!isDeepStrictEqual(boundary?.[stages], row[stages])) return false;
    const reason = side + 'Reason';
    if (boundary?.[reason] !== 'before_contract') return true;
    return row[side] === 'unsupported' && (row[reason] === undefined || row[reason] === 'before_contract');
  });
}

function classify(item, records) {
  const row = records[0];
  if (
    records.length !== 1 ||
    (row.evidenceKind !== undefined && row.evidenceKind !== evidenceKind(item.caseId)) ||
    [row.beforeSatisfied, row.afterSatisfied].some(
      (stages) => stages !== undefined && (!Array.isArray(stages) || !stages.every(validVersion)),
    ) ||
    row.controlsPass !== true ||
    !stringFields(row, ['baselineActual', 'candidateActual'])
  )
    return 'pending';
  const result = transition(row);
  if (
    result === 'unsupported' &&
    row.beforeReason === 'before_contract' &&
    row.afterReason === 'before_contract'
  )
    return 'observed';
  if (result === 'pass' && row.before === 'pass') return 'clear';
  if (result === 'existing') return 'historical';
  if (row.causeConfirmed !== true) return 'pending';
  if (result === 'fixed' || result === 'regression') return result;
  if (row.before === 'unsupported' && text(item.newContract)) {
    if (result === 'new-failure') return 'new';
    // The unchanged baseline still predates the obligation when the PR is fixed.
    if (result === 'pass' && (row.beforeSatisfied === undefined) === (row.afterSatisfied === undefined))
      return 'clear';
  }
  return 'pending';
}

// Pinned in the approved service release. Never load the candidate workflow
// or its manifest to decide which changes require independent review.
const platformEntries = new Set([
  '.github/workflows/skill-metadata-lint.yml',
  'ci/contracts.yml',
  // The approved service protects both registries and their acceptance tests.
  'ci/platform-evidence.json',
  'ci/poc-evidence.json',
  'scripts/ci/tests/platform-evidence.test.mjs',
  'scripts/ci/tests/poc-evidence.test.mjs',
  'scripts/lint-skill-metadata.mjs',
  'scripts/check-installed-skill-links.mjs',
]);

function changesReviewer(path) {
  if (!path) return false;
  return (
    platformEntries.has(path) ||
    path.startsWith('skills/' + skillPolicy.engine + '/') ||
    path.startsWith('ci/review-rules/') ||
    (path.startsWith('scripts/ci/') && !path.startsWith('scripts/ci/tests/') && !/\.mdx?$/i.test(path))
  );
}

// The adapter supplies independently verified records, not an unvalidated artifact from the PR.
export async function investigate(scope, context, config, services, previous, live) {
  const { cases, changes, callers, summary, evidence } = context;
  if (!Array.isArray(changes) || !changes.length || !Array.isArray(callers) || !Array.isArray(evidence))
    throw Error('context');
  const { skillReview } = context;
  if (!hasCurrentChecklist(changes, skillReview))
    return [{ kind: 'pending', skillRule: '当前提交的 qfei-review-skills 报告缺失或规则不匹配' }];
  const { rules, coverage } = readRules(scope, config, changes);
  services.log?.('review.rules.coverage', {
    runId: scope.runId,
    engine: rules.id,
    version: rules.version,
    coverage,
  });
  const gaps = coverage
    .filter((file) => file.missing.length)
    .map((coverage) => ({ kind: 'pending', coverage }));
  if (!skillReview && gaps.length === coverage.length) return gaps;
  const uncovered = new Set(gaps.map((row) => row.coverage.path));
  if (changes.some(({ path, previousPath }) => changesReviewer(path) || changesReviewer(previousPath)))
    gaps.push({ kind: 'reviewer-change' });
  const matched = evidence.filter((row) => isDeepStrictEqual(row?.scope, scope));
  let response;
  try {
    response = await boundedCall(
      services.model,
      {
        scope,
        rules,
        coverage,
        ...(skillReview ? { skillReview } : {}),
        changes,
        callers,
        summary,
        cases: cases.map(scoped),
        previous,
        evidence: matched.map(scoped),
      },
      config.modelTimeoutMs ?? 90_000,
    );
  } catch {
    // An unavailable model cannot erase independently observed regressions.
    services.log?.('review.model.incomplete', { runId: scope.runId });
  }
  gaps.push(...unverifiedGeneralRules(coverage, response?.ruleChecks));
  gaps.push(...unverifiedRules(skillReview, response?.skillChecks));
  // An invalid or oversized model response invalidates the AI assessment,
  // not the independent evidence or the obligation to recheck open cases.
  let proposals = response?.candidates;
  if (!Array.isArray(proposals) || proposals.length > MAX_PROPOSALS || !proposals.every(validProposal)) {
    services.log?.('review.proposals.incomplete', { runId: scope.runId });
    gaps.push({ kind: 'pending' });
    proposals = [];
  }
  // Independent CI proof and unresolved cases apply even to a docs-only PR.
  const required = new Set(context.needsVerification ?? []);
  for (const row of matched) {
    if (['regression', 'new-failure'].includes(transition(row))) required.add(row.caseId);
  }
  const selected = selectCases(proposals, cases, previous, required).filter(
    (item) => !uncovered.has(item?.path),
  );
  const applicability = new Map((context.applicability ?? []).map((entry) => [entry.caseId, entry]));
  const tasks = selected
    .filter(
      (item) =>
        item &&
        // Status-only replay cannot establish which contract applied to an incomplete comparison.
        !applicability.get(item.caseId)?.incomplete &&
        !matchedRecords(scope, item, evidence).length &&
        identifier(item.template) &&
        Array.isArray(config.templates) &&
        config.templates.includes(item.template),
    )
    .map(({ template, caseId, inputId }) => ({ template, caseId, inputId }));
  let additional = [];
  if (live && tasks.length && services.replay && repository(config.verificationRepository)) {
    const jobId = [scope.repository, scope.pr, scope.runId, scope.runAttempt].join(':');
    try {
      const result = await boundedCall(
        services.replay,
        { jobId, scope, tasks },
        config.replayTimeoutMs ?? 600_000,
      );
      if (Array.isArray(result))
        additional = result.filter((row) => {
          const proof = row?.verification;
          return (
            proof?.repository === config.verificationRepository &&
            typeof proof.runId === 'string' &&
            /^[1-9][0-9]*$/.test(proof.runId) &&
            Number.isSafeInteger(proof.runAttempt) &&
            proof.runAttempt > 0 &&
            consistentBoundary(row, applicability.get(row.caseId)) &&
            tasks.some((task) => task.caseId === row.caseId)
          );
        });
    } catch {
      services.log?.('review.replay.incomplete', { jobId });
    }
  }
  const rows = [...evidence, ...additional];
  return selected
    .map((item) => {
      if (!item) return { kind: 'pending' };
      const records = matchedRecords(scope, item, rows);
      const proof = additional.includes(records[0]) ? records[0].verification : scope;
      return { kind: classify(item, records), item, record: records[0], evidenceUrl: runUrl(proof) };
    })
    .concat(gaps);
}

const plain = (value) =>
  value
    .replace(/[\p{C}]/gu, ' ')
    .replace(/[^\p{L}\p{N} ./_\-，。；、（）]/gu, ' ')
    .slice(0, 160);

function reproduction(item) {
  const command = replayCommand(item.caseId);
  if (identifier(item.caseId) && item.reproduce === command) return '`' + command + '`';
  if (item.reproduce.includes('scripts/ci/replay.mjs')) return '请按证据链接核对复验参数';
  return plain(item.reproduce);
}

const severity = (item) =>
  ['Critical', 'Major', 'Minor'].includes(item?.severity) ? item.severity : '待定级';
const priority = (item) => ['Critical', 'Major', 'Minor', '待定级'].indexOf(severity(item));

function observation(record, side, actual, limited) {
  if (!limited) return plain(record[actual]);
  const statuses = {
    pass: '符合当前版本要求',
    fail: '未达到当前版本要求',
    unsupported: record[side + 'Reason'] === 'before_contract' ? '该版本尚未适用' : '未支持',
  };
  const status = statuses[record[side]];
  const { beforeSatisfied, afterSatisfied } = record;
  if (!Array.isArray(beforeSatisfied) || !Array.isArray(afterSatisfied)) return status;
  const lost = beforeSatisfied.filter((stage) => validVersion(stage) && !afterSatisfied.includes(stage));
  if (!lost.length) return status;
  return status + (side === 'before' ? '，已满足 ' : '，未保持 ') + lost.join('、') + ' 阶段要求';
}

export function report(scope, ci, results, previous, conclusion, assessmentComplete = false) {
  const url = runUrl(scope);
  const pending = results?.some((row) => row.kind === 'pending');
  const incomplete = !results || pending;
  const findings = results?.filter((row) => ['regression', 'new'].includes(row.kind)) ?? [];
  const lines = [`CI ${conclusion} · quality-gate ${ci} · [检查日志](${url})`];
  const reviewerChanged = results?.some((row) => row.kind === 'reviewer-change');
  if (reviewerChanged)
    lines.push('本次修改评审器、执行入口、实测登记或 CI 门禁，须由维护者独立复核。当前评审仍使用已批准的版本。');
  const open = new Map(previous.map((item) => [item.caseId, item]));
  const grouped = new Set();
  const sorted = [...(results ?? [])].sort((a, b) => priority(a.item) - priority(b.item));
  for (const { kind, item, record, evidenceUrl, coverage, skillRule, generalRule } of sorted) {
    const limited = item && evidenceKind(item.caseId);
    const label = limited ? evidenceLabel(limited) + ' · ' : '';
    if (kind === 'observed') {
      lines.push(`仅观察 · ${label}${item.caseId} · 两版均早于此规则的适用版本。`);
      continue;
    }
    if (kind === 'pending') {
      if (generalRule) lines.push('通用规则待核验 · ' + plain(generalRule));
      if (skillRule) lines.push('专项规则待核验 · ' + plain(skillRule));
      if (coverage)
        lines.push('规则未覆盖 · ' + plain(coverage.path) + ' · ' + plain(coverage.missing.join(' ')));
      if (item) lines.push(`待核验 · ${label}${item.caseId} · ${reproduction(item)} · ${plain(item.owner)}`);
      continue;
    }
    if ((kind === 'fixed' || kind === 'clear') && open.has(item.caseId)) {
      lines.push(`已修复 · ${label}${item.caseId} · 对照用例有效。`);
      open.delete(item.caseId);
    }
    if (kind !== 'regression' && kind !== 'new') continue;
    open.set(item.caseId, identity(item, scope.rulesVersion));
    const group = identifier(item.causeId) ? kind + ':cause:' + item.causeId : kind + ':case:' + item.caseId;
    const heading = grouped.has(group)
      ? '同一原因的其他样例'
      : kind === 'regression'
        ? '新增回归'
        : limited
          ? '首次适用未通过'
          : '新功能缺陷';
    grouped.add(group);
    const baseline = observation(record, 'before', 'baselineActual', limited);
    const candidate = observation(record, 'after', 'candidateActual', limited);
    lines.push(
      `**${heading}** · ${label}${severity(item)} · ${plain(item.path)} 第 ${item.line} 行 · ${plain(item.rule)}`,
      `影响　${plain(scoped(item).impact)}　复现　${reproduction(item)}`,
      `预期　${plain(item.expected)}${kind === 'new' ? '　依据　' + plain(item.newContract) : ''}`,
      `基线　${baseline}　候选　${candidate}　[证据 ${item.caseId}](${evidenceUrl})`,
    );
  }
  // Only independently reviewed impact and coverage may change the advisory label.
  const decision = findings.some((row) => priority(row.item) <= 1)
    ? 'Request Changes'
    : incomplete ||
        reviewerChanged ||
        ci !== 'pass' ||
        conclusion !== 'success' ||
        findings.some((row) => severity(row.item) === '待定级')
      ? 'Needs Manual Verification'
      : assessmentComplete && !findings.length && !open.size
        ? 'Approve'
        : 'Comment';
  const state = incomplete
    ? 'AI Review 未完成，保留独立 CI 结果。'
    : 'AI Review 完成，已核实 ' + grouped.size + ' 项。';
  lines.splice(1, 0, state + '　评审建议 **' + decision + '**（仅摘要）');
  const title = incomplete ? 'AI Review 未完成' : 'AI Review 已完成';
  return {
    status: incomplete ? 'incomplete' : 'completed',
    output: { title, summary: lines.join('\n\n') },
    url,
    open: [...open.values()],
  };
}
