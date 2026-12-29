import { createHash } from 'node:crypto';
import { organizationRules } from './organization.mjs';
import { organizationRouting } from './routing.mjs';
import { SKILL_RULES, SKILL_POLICY_VERSION, rulesForPath } from './policy.mjs';

export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const policyContents = Object.freeze({
  rules: SKILL_RULES,
  organization: organizationRules,
  routing: organizationRouting,
});

export const skillPolicy = Object.freeze({
  engine: organizationRules.id,
  version: SKILL_POLICY_VERSION,
  digest: digest(policyContents),
});

export function ruleCoverage(paths) {
  return paths.map((path) => ({ path, rules: rulesForPath(path) })).filter((item) => item.rules.length);
}

// Keep the legacy observation in the JSON for clients that still consume it.
// VER-005 already reports the same fact to reviewers and the model.
export function newReviewSignals(report) {
  const missing = new Set(
    report.versions.checks
      .filter((row) => row.issues.some((issue) => issue.code === 'VER-005'))
      .map((row) => row.unit),
  );
  return report.added.filter(
    (row) => row.code !== 'frontmatter-version-metadata-deleted' || !missing.has(row.unit),
  );
}

export function reviewSummary(report) {
  return {
    ...skillPolicy,
    before: report.before.length,
    after: report.after.length,
    affected: report.affected.length,
    added: newReviewSignals(report).length,
    existing: report.existing.length,
    fixed: report.fixed.length,
    versions: {
      status: report.versions.status,
      checked: report.versions.checks.length,
      errors: report.versions.errors,
      warnings: report.versions.warnings,
      history: report.versions.history.status,
    },
    reportDigest: digest(report),
  };
}
