// The approved checker owns the probes and their inputs. Only observations
// cross the job boundary. Re-evaluate every verdict from both sets in the gate.
import { mkdtempSync, readFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { isDeepStrictEqual, debuglog } from 'node:util';
import { configSources, configSourceCases, evaluateConfigSources } from './probes/config-source.mjs';
import {
  releaseCommands,
  releaseSpecs,
  releaseCommandCases,
  evaluateReleaseCommands,
} from './probes/release-command.mjs';
import {
  runtimeArtifacts,
  runtimeArtifactCases,
  validRuntimeObservation,
  evaluateRuntimeArtifacts,
} from './probes/runtime-artifacts.mjs';

const debug = debuglog('comparison');
const groups = [
  ['runtime-artifacts', runtimeArtifactCases, runtimeArtifacts],
  ['config-source', configSourceCases, configSources],
  ['release-command', releaseCommandCases, releaseCommands],
];
export const platformCases = groups.flatMap(([name, cases, observe]) =>
  cases.map((probe) => ({ ...probe, source: 'scripts/ci/probes/' + name + '.mjs', command: observe.name })),
);
export const platformCaseIds = Object.freeze(platformCases.map(({ id }) => id));

const releaseId = releaseCommandCases[0].id;

// Independently inventory documented commands in coverage, comparison and gate.
// Never trust a report claiming that an example was absent.
export function releaseInventory(base, candidate) {
  const before = releaseSpecs(base);
  const after = releaseSpecs(candidate);
  return {
    before: { specs: before, removed: false },
    after: { specs: after, removed: Boolean(before.length && !after.length) },
  };
}

export function platformSide({ id, status, actual }, inventory) {
  const side = { status, actual };
  if (id === releaseId && inventory) {
    side.examples = inventory.specs;
    if (inventory.removed && status === 'unsupported')
      return { ...side, status: 'incomplete', reason: 'workspace_example_removed' };
    if (!matchesExamples(side, inventory))
      return { ...side, status: 'incomplete', reason: 'workspace_observation_mismatch' };
  }
  if (status === 'unsupported') side.reason = actual.reason ?? 'bundle_not_supported';
  // A change in the failed behavior needs review even if both versions failed.
  if (status === 'fail' && id === releaseId && inventory) {
    // A new working example cannot mask or reclassify an unrelated existing failure.
    side.diagnostics = actual.commands.flatMap((observation, i) => {
      const [result] = evaluateReleaseCommands({ commands: [observation] });
      return result.status === 'fail' ? [JSON.stringify([inventory.specs[i], observation])] : [];
    });
  } else if (status === 'fail' || status === 'incomplete') side.diagnostics = [JSON.stringify(actual)];
  return side;
}

function matchesExamples(side, { specs }) {
  if (!Array.isArray(specs) || !isDeepStrictEqual(specs, side?.examples)) return false;
  if (side.status === 'incomplete' && !side.actual?.commands) return true;
  if (!specs.length) return side.status === 'unsupported';
  const commands = side.actual?.commands;
  if (!Array.isArray(commands) || commands.length !== specs.length) return false;
  return specs.every((spec, i) => {
    const observed = commands[i];
    if (!spec || !isDeepStrictEqual(observed?.spec, spec)) return false;
    if (spec.dir) return Object.hasOwn(observed, 'misplaced');
    // The pinned pnpm does not exit 1 on a verified filter miss without
    // --fail-if-no-match. Even a relabelled strict result is not proof.
    return Object.hasOwn(observed, 'unmatched') && (spec.strict || observed.unmatched !== 1);
  });
}

export function validatePlatform(index, inventory) {
  const actual = (id) => index.get(id)?.actual;
  const byId = Object.fromEntries(platformCaseIds.map((id) => [id, actual(id)]));
  const runtime = Object.fromEntries(
    runtimeArtifactCases.map(({ id }) => [id.slice('runtime.'.length), actual(id)]),
  );
  const verdicts = [
    ...evaluateRuntimeArtifacts(runtime),
    ...evaluateConfigSources(byId),
    ...evaluateReleaseCommands(actual(releaseId)),
  ];
  return verdicts
    .filter((row) => {
      const side = index.get(row.id);
      if (inventory && row.id === releaseId && !matchesExamples(side, inventory)) return true;
      if (row.id.startsWith('runtime.') && !validRuntimeObservation(row.id, row.actual)) return true;
      return !isDeepStrictEqual(side, platformSide(row, inventory));
    })
    .map(({ id }) => id);
}

export async function observePlatform(root, work, modules, inventory) {
  if (!modules || !isAbsolute(modules)) throw Error('missing pinned platform tools');
  const manifest = JSON.parse(readFileSync(new URL('./tools/package.json', import.meta.url), 'utf8'));
  for (const [name, version] of Object.entries(manifest.devDependencies)) {
    const installed = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
    if (installed.name !== name || installed.version !== version) throw Error('wrong tool version: ' + name);
  }
  const index = new Map();
  for (const [name, cases, observe] of groups) {
    debug('observing %s', name);
    const rows = await observe(root, mkdtempSync(join(work, name + '-')), { modules });
    if (
      !isDeepStrictEqual(
        rows.map(({ id }) => id),
        cases.map(({ id }) => id),
      )
    )
      throw Error('inconsistent platform probe inventory: ' + name);
    for (const row of rows) index.set(row.id, platformSide(row, inventory));
  }
  return index;
}
