// Shared by the installed reviewer and the approved CI checker. No candidate code or configuration.
import { isDeepStrictEqual } from 'node:util';
import { compareVersion } from './skill-review/versioning.mjs';

const kinds = {
  'skill-example': 'Skill 文档示例',
  'skill-module': 'Skill 分发模块',
  'controlled-host': '受控宿主',
  validator: '验收脚本',
  audit: '权限静态审计',
  distribution: '分发检查',
};
export const evidenceLabel = (kind) => kinds[kind];

// Identify platform cases without importing the repository's build or release tools.
export function platformEvidenceKind(id) {
  if (typeof id !== 'string') return;
  if (/^(runtime|config)\.[\w.-]+$/.test(id)) return 'controlled-host';
  if (/^release\.[\w.-]+$/.test(id)) return 'skill-example';
}

export function evidenceKind(id) {
  if (typeof id !== 'string') return;
  if (id === 'reuse.subscription' || id.startsWith('poc.access.')) return 'skill-example';
  if (/^poc\.(record|task|lookup)\./.test(id)) return 'skill-module';
  if (/^poc\.(draft|managed|reference)\./.test(id)) return 'controlled-host';
  if (id.startsWith('date.')) return 'validator';
  if (id.startsWith('permission.')) return 'audit';
  if (id.startsWith('distribution.')) return 'distribution';
  return platformEvidenceKind(id);
}

// Version floors refer to the entry that actually supplies the behavior, never a branch or PR.
// A missing rule means the ordinary, unconditional comparison still applies.
const permission = 'make-app-permission';
const latest = ['other.publish', 'other.read-check'];
const rules = new Map([
  ['reuse.subscription', { skill: 'make-app-service', since: '0.2.41' }],
  ['permission.readonly.clean', { skill: permission, since: '0.4.19' }],
  ['permission.tenant.untrusted', { skill: permission, since: '0.4.14' }],
  ['poc.access.block', { skill: permission, since: '0.4.14', output: { blocked: true, invalidated: true } }],
  ['poc.access.iam-late', { skill: permission, since: '0.4.14', output: latest }],
  ['poc.access.schema-late', { skill: permission, since: '0.4.14', output: latest }],
  [
    'poc.access.reentry',
    { skill: permission, since: '0.4.14', output: [...latest, 'again.publish', 'again.read-check'] },
  ],
  [
    'poc.access.identity',
    {
      skill: permission,
      since: '0.4.15',
      output: [
        'first.schema',
        'retry.reenter',
        'changed.reenter',
        'mismatch.reenter',
        'missing.blocked',
        'blank.blocked',
        'binding.schema',
        'verified.schema',
        'verified.publish',
        'verified.read-check',
      ],
      // Keep each obligation separately observable, including early implementations.
      stages: [
        { since: '0.4.15', labels: ['scope', 'binding', 'verified'] },
        { since: '0.4.16', labels: ['first', 'retry', 'changed'] },
        { since: '0.4.17', labels: ['mismatch', 'missing', 'blank'] },
      ],
    },
  ],
  ['poc.access.query', { skill: permission, since: '0.4.17', output: ['denied.publish'] }],
]);
export const versionSubjects = [...new Set([...rules.values()].map(({ skill }) => skill))];
// The standalone reviewer and CI must check the same positive control,
// including the order of the observations, independently on each side.
const readyOutput = Object.freeze(['current.publish', 'current.recompute', 'current.read-check']);
export const exampleOutput = (id) => (id === 'poc.access.ready' ? readyOutput : rules.get(id)?.output);
export const validAccessControl = (side) => isDeepStrictEqual(side, { status: 'pass', actual: readyOutput });
export function applicabilityFor(id, versions) {
  const rule = rules.get(id);
  if (!rule) return;
  const { skill, since } = rule;
  const { before = null, after = null } = versions?.[skill] ?? {};
  return { skill, since, before, after };
}

export function validVersion(version) {
  if (typeof version !== 'string') return false;
  try {
    compareVersion(version, version);
    return true;
  } catch {
    return false;
  }
}

export function beforeContract(version, since) {
  return validVersion(version) && validVersion(since) && compareVersion(version, since) < 0;
}

export function versionedExample(id, version, actual, control) {
  const rule = rules.get(id);
  const incomplete = (reason) => ({ status: 'incomplete', reason, actual });
  if (!validVersion(version)) return incomplete('unknown_rule_version');
  if (!validAccessControl(control)) return incomplete('missing_control:poc.access.ready');
  const { output, stages, since } = rule;
  if (
    Array.isArray(output)
      ? !Array.isArray(actual) || actual.some((e) => typeof e !== 'string')
      : !actual || Object.keys(output).some((key) => typeof actual[key] !== 'boolean')
  )
    return incomplete('invalid_observation');
  if (Array.isArray(actual)) {
    if (actual.some((event) => !/^[-a-z]+\.[-a-z]+$/.test(event))) return incomplete('unknown_observation');
    if (!actual.length && beforeContract(version, since)) return incomplete('empty_observation');
  }
  const side = { actual };
  let compared = actual;
  let matches = isDeepStrictEqual(actual, output);
  if (stages) {
    const label = (event) => event.split('.')[0];
    const stageOf = (event) => stages.find((stage) => stage.labels.includes(label(event)));
    if (actual.some((event) => !stageOf(event))) return incomplete('unknown_observation');
    const satisfied = stages.filter((stage) => {
      const belongs = (event) => stageOf(event) === stage;
      return isDeepStrictEqual(actual.filter(belongs), output.filter(belongs));
    });
    side.satisfied = satisfied.map((stage) => stage.since);
    const active = (event) => !beforeContract(version, stageOf(event).since);
    if (!beforeContract(version, since)) {
      compared = actual.filter(active);
      matches = isDeepStrictEqual(compared, output.filter(active));
    }
  }
  if (matches) return { status: 'pass', ...side };
  if (beforeContract(version, since)) return { status: 'unsupported', reason: 'before_contract', ...side };
  return { status: 'fail', reason: 'unexpected_output', ...side, diagnostics: [JSON.stringify(compared)] };
}

const outcomes = {
  pass: { pass: 'pass', fail: 'regression', unsupported: 'regression', pending: 'pending' },
  fail: { pass: 'fixed', fail: 'existing', unsupported: 'incomplete', pending: 'pending' },
  unsupported: { pass: 'pass', fail: 'new-failure', unsupported: 'unsupported', pending: 'pending' },
  pending: { pass: 'pass', fail: 'incomplete', unsupported: 'incomplete', pending: 'pending' },
};
export function classify(before, after) {
  const from = before?.status,
    to = after?.status;
  if (!Object.hasOwn(outcomes, from) || !Object.hasOwn(outcomes[from], to)) return 'incomplete';
  for (const { satisfied } of [before, after]) {
    if (satisfied !== undefined && (!Array.isArray(satisfied) || !satisfied.every(validVersion)))
      return 'incomplete';
  }
  if (
    Array.isArray(before.satisfied) &&
    Array.isArray(after.satisfied) &&
    before.satisfied.some((stage) => !after.satisfied.includes(stage))
  )
    return 'regression';
  if (from === 'fail' && to === 'fail') {
    const signature = (entry) => JSON.stringify([entry.reason, [...(entry.diagnostics ?? [])].sort()]);
    if (signature(before) !== signature(after)) return 'incomplete';
  }
  return outcomes[from][to];
}
