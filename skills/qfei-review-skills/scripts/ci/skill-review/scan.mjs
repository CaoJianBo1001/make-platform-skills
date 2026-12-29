import { unitSnapshot, assessVersions } from './versioning.mjs';
import { join, relative, resolve } from 'node:path';
import { debuglog } from 'node:util';
import { checkDistribution, validatePolicy } from '../check-distribution.mjs';
import { reviewSkill } from './checker.mjs';
import { reviewScope } from './scope.mjs';
import { digest, ruleCoverage, skillPolicy } from './manifest.mjs';

const debug = debuglog('skill-review');

function observe(index, unit, file, code, discriminator = '') {
  const id = digest([unit, file, code, discriminator]);
  index.set(id, { id, unit, file, code });
}

function inspect(root, policy, make = true) {
  const observations = new Map();
  const versions = new Map();
  const distribution = checkDistribution(root, policy, (installed, units) => {
    for (const [index, unit] of units.entries()) {
      const dir = join(installed, unit);
      // Pairwise overlap is symmetric. Include new and unrelated neighbors, as
      // a missing handoff is not necessarily represented by an existing edge.
      const relatedDirs = units.slice(index + 1).map((other) => join(installed, other));
      const { findings } = reviewSkill(dir, { relatedDirs });
      versions.set(unit, unitSnapshot(dir, { make }));
      for (const { code, file, evidence } of findings) {
        const name = relative(installed, file);
        if (!name || name.startsWith('../')) throw Error('Unexpected qfei-review-skills location');
        const location = 'skills/' + name + (units.includes(name) ? '/SKILL.md' : '');
        // Ignore line movement, body length, token overlap and free-form messages.
        // Locations alone cannot distinguish two missing references in one file.
        const discriminator = [
          'broken-local-reference',
          'frontmatter-nonstandard-key',
          'duplicate-paragraph',
        ].includes(code)
          ? evidence
          : '';
        observe(observations, unit, location, code, discriminator);
      }
    }
  });
  return { distribution, observations, versions };
}

// Use the approved policy for both snapshots. Separately verify only the obligations
// being introduced, in the same clean installation as all other distribution checks.
export function preflightDistribution(approved, proposed, root) {
  const problems = [];
  const before = validatePolicy(approved);
  const after = validatePolicy(proposed);
  const additions = (next, prev = []) => next.filter((item) => !prev.includes(item));
  const requiredAssets = additions(after.requiredAssets, before.requiredAssets);
  const previousUnits = [...before.requiredUnits, ...Object.keys(before.dependencies)];
  const requiredUnits = additions(
    [...after.requiredUnits, ...Object.keys(after.dependencies)],
    previousUnits,
  );
  const dependencies = Object.fromEntries(
    Object.entries(after.dependencies)
      .map(([unit, providers]) => [
        unit,
        additions(providers, Object.hasOwn(before.dependencies, unit) ? before.dependencies[unit] : []),
      ])
      .filter(([, added]) => added.length),
  );
  if (!requiredUnits.length && !requiredAssets.length && !Object.keys(dependencies).length) return problems;
  const { issues } = checkDistribution(resolve(root), { requiredAssets, requiredUnits, dependencies });
  for (const { reason, location, target } of issues) {
    if (reason === 'missing_unit' && !requiredUnits.includes(target)) continue;
    if (
      [
        'missing_unit',
        'missing_dependency',
        'invalid_asset_path',
        'missing_asset',
        'missing_skills_root',
        'empty_distribution',
      ].includes(reason)
    ) {
      problems.push(
        'ci/contracts.yml ' + reason + ' ' + location + (location === target ? '' : ' → ' + target),
      );
    }
  }
  return problems;
}

export function reviewSnapshots(baseRoot, candidateRoot, policy, history = null) {
  debug('running both Skill snapshots');
  const scope = reviewScope(baseRoot, candidateRoot, policy);
  const base = inspect(baseRoot, policy, false);
  const candidate = inspect(candidateRoot, policy);
  const versions = assessVersions(base.versions, candidate.versions, history);
  // A missing entry can leave an otherwise changed directory out of the
  // staged distribution. Only unresolved changes in this diff need attention.
  const changedUnits = new Set(
    scope.changed.filter((p) => p.startsWith('skills/')).map((p) => p.split('/')[1]),
  );
  const unresolved = new Set(
    candidate.distribution.issues
      .filter(
        ({ reason, location }) =>
          ['missing_entry', 'unsupported_symlink', 'unsupported_entry'].includes(reason) &&
          changedUnits.has(location.split('/')[1]),
      )
      .map((row) => row.location),
  );
  for (const { unit, after } of versions.checks) {
    if (after && candidate.versions.get(unit).name !== unit) unresolved.add('skills/' + unit + '/SKILL.md');
  }
  if (unresolved.size) {
    versions.unresolved = [...unresolved].sort();
    if (versions.status === 'pass') versions.status = 'incomplete';
  }
  for (const { unit, issues } of versions.checks) {
    if (issues.some((row) => row.code === 'VER-005')) {
      observe(
        candidate.observations,
        unit,
        'skills/' + unit + '/SKILL.md',
        'frontmatter-version-metadata-deleted',
      );
    }
  }
  const before = [...base.observations.values()];
  const after = [...candidate.observations.values()];
  const review = {
    ...skillPolicy,
    ...scope,
    versions,
    coverage: ruleCoverage(scope.changed),
    before: [...base.versions.keys()],
    after: [...candidate.versions.keys()],
    added: after.filter((row) => !base.observations.has(row.id)),
    existing: after.filter((row) => base.observations.has(row.id)),
    fixed: before.filter((row) => !candidate.observations.has(row.id)),
  };
  debug('checked %d entries, %d new signals', review.after.length, review.added.length);
  return { review, distribution: { before: base.distribution, after: candidate.distribution } };
}
