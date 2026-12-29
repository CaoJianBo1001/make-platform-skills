import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { debuglog, isDeepStrictEqual } from 'node:util';
import { checkDistribution } from './check-distribution.mjs';
import {
  acceptsPermissionObservation,
  baselineFixture,
  observePermissions,
  permissions,
} from './probes/permission.mjs';
import { dateCases, dateObservation } from './probes/date.mjs';
import { reuse, reuseObservation } from './probes/reuse.mjs';
import { evaluatePoc, pocCases } from './probes/poc.mjs';
import { applicabilityFor, classify, evidenceKind, replayCommand } from './comparison-contract.mjs';
import { readRuleVersions, observeContract } from './applicability.mjs';

import { observePlatform, platformCases, platformCaseIds, releaseInventory } from './platform.mjs';

export { classify };

const debug = debuglog('comparison');

// Minimum evidence for a complete run, independent of the results and discovery.
export const COMPARISON_CASE_IDS = Object.freeze([
  'distribution.scan',
  'permission.install',
  'permission.tenant.untrusted',
  'permission.fields.single-line',
  'permission.fields.multiline',
  'permission.fields.declaration',
  'permission.fields.wrong-key',
  'permission.navigation.literal',
  'permission.navigation.as-const',
  'permission.navigation.ternary',
  'permission.navigation.logical',
  'permission.navigation.wrong-key',
  'permission.readonly.clean',
  'permission.readonly.write',
  'permission.readonly.preset.inline',
  'permission.readonly.preset.options',
  'permission.readonly.cache.local',
  'permission.readonly.cache.member',
  'permission.readonly.foundation.tabs',
  'permission.readonly.foundation.make-tabs',
  'permission.readonly.tabs.named',
  'permission.readonly.tabs.namespace',
  'permission.readonly.state.direct',
  'permission.readonly.state.alias',
  'date.save',
  'date.cancel',
  'date.unexpected-write',
  reuse.id,
  ...pocCases.map(({ id }) => id),
]);

export const READONLY_VARIANT_IDS = Object.freeze(permissions.filter((p) => p.variant).map((p) => p.id));

const incomplete = (reason) => ({ status: 'incomplete', reason });
function evidence(
  { id, command, expected, source: probeSource },
  before = incomplete('missing_result'),
  after = incomplete('missing_result'),
) {
  const source =
    probeSource ??
    (id.startsWith('distribution.')
      ? 'scripts/ci/check-distribution.mjs'
      : id.startsWith('date.')
        ? 'scripts/ci/probes/date.mjs'
        : 'scripts/ci/probes/permission.mjs');
  const reproduce = replayCommand(id);
  return {
    id,
    evidenceKind: evidenceKind(id),
    source,
    command,
    reproduce,
    expected,
    before,
    after,
    classification: classify(before, after),
  };
}

function distributionCases(before, after) {
  const command = 'checkDistribution(root, policy.distribution)';
  const summary = (scan) =>
    scan?.units.length && scan.documents > 0
      ? { status: 'pass', units: scan.units.length, documents: scan.documents, issues: scan.issues.length }
      : incomplete('empty_distribution');
  const scan = evidence(
    { id: 'distribution.scan', command, expected: 'scan non-empty distributions' },
    summary(before),
    summary(after),
  );
  if (scan.classification === 'incomplete') return [scan];
  const index = (result) => new Map(result.issues.map((issue) => [issue.id, issue]));
  const previous = index(before),
    current = index(after);
  const ids = new Set([...previous.keys(), ...current.keys()]);
  const issue = (map, id) => (map.has(id) ? { status: 'fail', ...map.get(id) } : { status: 'pass' });
  return [
    scan,
    ...[...ids].sort().map((id) =>
      evidence(
        {
          id: 'distribution.issue.' + id,
          command,
          expected: 'no distribution issue',
        },
        issue(previous, id),
        issue(current, id),
      ),
    ),
  ];
}

function observeScript(name, root, cwd) {
  const probe = fileURLToPath(new URL('./probes/' + name + '.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [probe, root], {
    cwd,
    env: {},
    encoding: 'utf8',
    timeout: 15000,
  });
  if (result.status !== 0) throw new Error(result.error?.code ?? name + '_probe_failed');
  return JSON.parse(result.stdout);
}

function runProbes(probes, observe, work, roots) {
  const [before, after] = roots.map((root, index) => {
    const directory = mkdtempSync(join(work, index === 0 ? 'base ' : 'candidate '));
    try {
      return observe(root, directory);
    } catch (error) {
      const reason = error.code ?? error.message;
      debug('probe failed: %s', reason);
      return Object.fromEntries(probes.map(({ id }) => [id, incomplete(reason)]));
    }
  });
  return probes.map((probe) => evidence(probe, before[probe.id], after[probe.id]));
}

function applyContracts(cases, versions) {
  const sideIndex = (key) => new Map(cases.map((row) => [row.id, row[key]]));
  const base = sideIndex('before'),
    candidate = sideIndex('after');
  return cases.map((row) => {
    const applicability = applicabilityFor(row.id, versions);
    if (!applicability) return row;
    const before = observeContract(row.id, applicability.before, row.before, base);
    const after = observeContract(row.id, applicability.after, row.after, candidate);
    return { ...row, applicability, before, after, classification: classify(before, after) };
  });
}

export async function compare({ baseRoot, candidateRoot, policy = {}, platformModules }) {
  const roots = [baseRoot, candidateRoot];
  if (!roots.every(isAbsolute)) throw new TypeError('Expected absolute repository roots');
  const approvals = policy.comparison?.confirmedReadOnlyVariants ?? [];
  if (
    !Array.isArray(approvals) ||
    approvals.some((id) => !READONLY_VARIANT_IDS.includes(id)) ||
    new Set(approvals).size !== approvals.length
  ) {
    throw new TypeError('confirmedReadOnlyVariants must list distinct read-only variant IDs');
  }
  const confirmed = new Set(approvals);
  const work = mkdtempSync(join(tmpdir(), 'skill comparison '));
  debug('starting paired comparison');
  try {
    const versions = readRuleVersions(...roots);
    const distribution = roots.map((root) => checkDistribution(root, policy.distribution));
    let fixture;
    const permissionsAt = (root, dir) =>
      observePermissions(root, dir, (fixture ??= baselineFixture(baseRoot)), baseRoot, confirmed);
    const cases = [
      ...distributionCases(...distribution),
      ...runProbes(permissions, permissionsAt, work, roots),
      ...runProbes(dateCases, observeScript.bind(null, 'date'), work, roots),
      ...runProbes([reuse], observeScript.bind(null, 'reuse'), work, roots),
      ...runProbes(pocCases, observeScript.bind(null, 'poc'), work, roots),
    ];
    if (platformModules !== undefined) {
      const inventory = releaseInventory(baseRoot, candidateRoot);
      const before = await observePlatform(baseRoot, work, platformModules, inventory.before);
      const after = await observePlatform(candidateRoot, work, platformModules, inventory.after);
      for (const probe of platformCases)
        cases.push(evidence(probe, before.get(probe.id), after.get(probe.id)));
    }
    debug('completed %d comparisons', cases.length);
    return { cases: applyContracts(cases, versions) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function validDiagnosticCodes(codes) {
  return (
    Array.isArray(codes) &&
    codes.length > 0 &&
    new Set(codes).size === codes.length &&
    codes.every((code) => typeof code === 'string' && /^[a-z_][a-z_0-9-]*$/.test(code))
  );
}

// Domain-specific exceptions are opt-in. All other cases require an actual result.
export function validateObservations(cases, confirmed, reuseAvailable, versions) {
  const problems = [];
  for (const key of ['before', 'after']) {
    const index = new Map(cases.map((row) => [row.id, row[key]]));
    for (const scenario of dateCases) {
      const side = index.get(scenario.id);
      if (!index.has(scenario.id) || side?.status === 'incomplete') continue;
      if (!isDeepStrictEqual(side, dateObservation(scenario, side, index)))
        problems.push('inconsistent observation: ' + scenario.id + ' ' + key);
    }
    for (const scenario of pocCases) {
      if (applicabilityFor(scenario.id, versions)) continue;
      const side = index.get(scenario.id);
      if (!side || side.status === 'incomplete') continue;
      const expected = evaluatePoc(scenario, side.actual, index.get(scenario.control));
      if (!isDeepStrictEqual(side, expected))
        problems.push('inconsistent observation: ' + scenario.id + ' ' + key);
    }
    for (const { id, expected, control } of permissions) {
      const side = index.get(id);
      if (!side) continue;
      if (
        (side.warnings !== undefined && !validDiagnosticCodes(side.warnings)) ||
        (side.reviews !== undefined &&
          (!['fail', 'incomplete'].includes(side.status) || !validDiagnosticCodes(side.reviews)))
      )
        problems.push('invalid permission diagnostics: ' + id + ' ' + key);
      if (side.status !== 'pass') continue;
      const accepted = expected === 'PASS';
      if (
        (control && index.get('permission.' + control)?.status !== 'pass') ||
        side.exit !== (accepted ? 0 : 1) ||
        !isDeepStrictEqual(side.diagnostics, accepted ? [] : [expected])
      )
        problems.push('inconsistent permission audit: ' + id + ' ' + key);
    }
    for (const [id, side] of index) {
      const rule = applicabilityFor(id, versions);
      if (rule && id !== reuse.id) {
        if (!isDeepStrictEqual(side, observeContract(id, rule[key], side, index)))
          problems.push('inconsistent versioned observation: ' + id + ' ' + key);
        continue;
      }
      if (id === reuse.id) {
        const available = reuseAvailable?.[key];
        if (
          typeof available !== 'boolean' ||
          !isDeepStrictEqual(side, reuseObservation(available, side?.actual))
        )
          problems.push('inconsistent subscription observation: ' + key);
        continue;
      }
      // The gate independently re-evaluates the full group and its controls.
      if (platformCaseIds.includes(id)) continue;
      if (!['pending', 'unsupported'].includes(side?.status)) continue;
      if (!acceptsPermissionObservation(id, side, index, confirmed)) {
        problems.push('unexpected ' + side.status + ' case: ' + id + ' ' + key);
      }
    }
  }
  return problems;
}
