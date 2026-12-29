import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { debuglog, isDeepStrictEqual } from 'node:util';
import { readVersion } from './skill-review/versioning.mjs';
import {
  beforeContract,
  applicabilityFor,
  validVersion,
  versionSubjects,
  versionedExample,
} from './comparison-contract.mjs';

const debug = debuglog('comparison');
export function entryVersion(root, skill) {
  try {
    const directory = join(root, 'skills', skill);
    const entry = join(directory, 'SKILL.md');
    if (
      !lstatSync(join(root, 'skills')).isDirectory() ||
      !lstatSync(directory).isDirectory() ||
      !lstatSync(entry).isFile()
    )
      return null;
    return readVersion(readFileSync(entry, 'utf8'), { make: true });
  } catch (error) {
    debug('cannot read entry %s: %s', skill, error.code);
    return null;
  }
}

export function readRuleVersions(base, candidate) {
  debug('reading rule subjects from both snapshots');
  return Object.fromEntries(
    versionSubjects.map((skill) => [
      skill,
      { before: entryVersion(base, skill), after: entryVersion(candidate, skill) },
    ]),
  );
}

export function versionedAudit(id, version, raw, control) {
  const { exit, diagnostics } = raw;
  const evidence = { exit, diagnostics };
  if (raw.warnings !== undefined) evidence.warnings = raw.warnings;
  const incomplete = (reason) => ({ status: 'incomplete', reason, ...evidence });
  if (!validVersion(version)) return incomplete('unknown_rule_version');
  if (control?.status !== 'pass') return incomplete('invalid_control:install');
  if (exit === 1 && isDeepStrictEqual(diagnostics, ['untrusted_permission_filter']))
    return { status: 'pass', ...evidence };
  if (exit !== 0 || !isDeepStrictEqual(diagnostics, [])) return incomplete('unexpected_audit_evidence');
  if (beforeContract(version, applicabilityFor(id).since))
    return { status: 'unsupported', reason: 'before_contract', ...evidence };
  return { status: 'fail', ...evidence };
}

// A failed probe is never a version exemption. Always re-derive successful or rejected
// observations from evidence, including when validating an uploaded comparison.
export function observeContract(id, version, side, index) {
  if (!side || side.status === 'incomplete') return side;
  if (!validVersion(version)) return { ...side, status: 'incomplete', reason: 'unknown_rule_version' };
  if (id === 'reuse.subscription') return side; // Availability is checked separately against the guide.
  if (id === 'permission.readonly.clean') {
    if (side.exit === 2 && side.reason === 'recordWriteMode') {
      const status = beforeContract(version, applicabilityFor(id).since) ? 'unsupported' : 'fail';
      return { status, exit: 2, reason: 'recordWriteMode' };
    }
    if (side.exit === 0 && isDeepStrictEqual(side.diagnostics, []))
      return { status: 'pass', exit: 0, diagnostics: [], ...(side.warnings && { warnings: side.warnings }) };
    if (side.exit === 1 && side.diagnostics?.length) return { ...side, status: 'fail' };
    return { ...side, status: 'incomplete', reason: 'invalid_readonly_control' };
  }
  if (id === 'permission.tenant.untrusted')
    return versionedAudit(id, version, side, index.get('permission.install'));
  return versionedExample(id, version, side.actual, index.get('poc.access.ready'));
}
