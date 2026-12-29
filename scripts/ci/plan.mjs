// Plan from the protected target's floor plus newly discovered tests. A PR
// dropping a script must not silently remove the obligation to execute it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { releaseChannels } from './publication.mjs';
import { preflightDistribution } from './skill-review/scan.mjs';
import { ignoredEntry } from './skill-review/installation.mjs';
import { join } from 'node:path';

const rootScript = /^scripts\/test-[^/]+\.mjs$/;
// Only direct, non-hidden files are covered by the separate shell glob.
const selfTest = /^scripts\/ci\/tests\/[^./][^/]*\.test\.mjs$/;
const testEntry = /^(?:test(?:[-_].+)?|.+[._-](?:test|spec))\.(?:[cm]?[jt]s|py)$/;
const present = (s) => typeof s === 'string' && Boolean(s.trim());

export function discover(root, policy = {}) {
  const explicit = new Set([...(policy.suites ?? []).map((t) => t.file), ...(policy.waiverFiles ?? [])]);
  const files = [];
  function visit(folder) {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      if (ignoredEntry(entry.name)) continue;
      const file = folder + '/' + entry.name;
      if (entry.isDirectory()) visit(file);
      if (entry.isFile() && (explicit.has(file) || testEntry.test(entry.name))) files.push(file);
    }
  }
  for (const folder of ['scripts', 'skills']) visit(folder);
  return files.sort();
}

// contracts.yml uses the JSON subset of YAML and needs no package installation.
const manifest = 'ci/contracts.yml';
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const strings = (items) =>
  Array.isArray(items) && items.every(present) && new Set(items).size === items.length;

function readPolicy(root) {
  const policy = JSON.parse(readFileSync(join(root, manifest), 'utf8'));
  if (
    policy?.version !== 1 ||
    !record(policy.matrices) ||
    !Object.keys(policy.matrices).length ||
    !strings(policy.distribution?.requiredUnits) ||
    !policy.distribution.requiredUnits.length ||
    !Array.isArray(policy.waivers ?? [])
  )
    throw new Error('Missing CI policy or unsupported version');
  for (const [suite, { files, packages = {}, cases = {} }] of Object.entries(policy.matrices)) {
    if (
      !present(suite) ||
      !strings(files) ||
      !files.length ||
      !record(packages) ||
      !Object.values(packages).every(present) ||
      !record(cases) ||
      Object.entries(cases).some(([file, names]) => !files.includes(file) || !strings(names))
    ) {
      throw new Error('Invalid test matrix: ' + suite);
    }
  }
  releaseChannels(policy.releaseChannels);
  return policy;
}

// Permit additions to the execution matrix in the PR that supplies the tests.
// Retain the approved pins and obligations even when a candidate edit drops one.
function extendMatrices(base, candidate, problems) {
  const retain = (required = [], proposed = [], label) => {
    if (!strings(proposed)) throw new Error('Invalid list: ' + label);
    for (const value of required) {
      if (!proposed.includes(value)) problems.push(manifest + ' removed ' + label + ': ' + value);
    }
    return [...new Set([...required, ...proposed])];
  };
  const matrices = { ...base.matrices, ...candidate.matrices };
  for (const [suite, required] of Object.entries(base.matrices)) {
    if (!Object.hasOwn(candidate.matrices, suite)) {
      problems.push(manifest + ' removed suite: ' + suite);
      continue;
    }
    const proposed = candidate.matrices[suite];
    const files = retain(required.files, proposed.files, suite + ' file');
    const cases = { ...proposed.cases };
    for (const [file, tests] of Object.entries(required.cases ?? {})) {
      // A parent is part of the approved identity. A PR can add a new
      // case, but cannot rebind a required one to a different suite.
      cases[file] = retain(tests, cases[file], suite + ':' + file + ' test');
    }
    for (const [name, version] of Object.entries(required.packages ?? {})) {
      if (proposed.packages?.[name] !== version)
        problems.push(manifest + ' changed pin: ' + suite + ' ' + name + '@' + version);
    }
    matrices[suite] = { ...required, files, cases, packages: { ...proposed.packages, ...required.packages } };
  }
  retain(
    releaseChannels(base.releaseChannels),
    releaseChannels(candidate.releaseChannels),
    'release channel',
  );
  // Keep the approved comparison floor. Preflight additions separately.
  for (const key of ['requiredUnits', 'requiredAssets']) {
    retain(base.distribution[key], candidate.distribution[key], key);
  }
  for (const [unit, providers] of Object.entries(base.distribution.dependencies ?? {})) {
    retain(providers, candidate.distribution.dependencies?.[unit], unit + ' dependency');
  }
  retain(
    base.comparison?.confirmedReadOnlyVariants,
    candidate.comparison?.confirmedReadOnlyVariants,
    'confirmed variant',
  );
  for (const { file, until } of candidate.waivers ?? []) {
    const approved = base.waivers?.find((item) => item.file === file);
    if (!approved || until > approved.until) problems.push(manifest + ' unapproved waiver: ' + file);
  }
  return matrices;
}

export function loadPolicy(baseRoot, candidateRoot) {
  const bootstrap = !existsSync(join(baseRoot, manifest));
  const base = readPolicy(bootstrap ? candidateRoot : baseRoot);
  const policyProblems = [];
  let matrices = base.matrices;
  let waivers = base.waivers ?? [];
  if (bootstrap) {
    policyProblems.push(...preflightDistribution({}, base.distribution, candidateRoot));
  } else {
    try {
      const candidate = readPolicy(candidateRoot);
      matrices = extendMatrices(base, candidate, policyProblems);
      policyProblems.push(...preflightDistribution(base.distribution, candidate.distribution, candidateRoot));
      // Keep retired files discoverable: without a replacement execution
      // obligation, removing a waiver must surface an unregistered test.
      waivers = waivers.filter(({ file }) => candidate.waivers?.some((w) => w.file === file));
    } catch (error) {
      policyProblems.push(manifest + ' missing or invalid in candidate: ' + (error.code ?? error.message));
    }
  }
  const suites = Object.entries(matrices).flatMap(([suite, { files, packages = {}, cases = {} }]) =>
    files.map((file) => ({ suite, file, tests: cases[file] ?? [], packages })),
  );
  const waiverFiles = (base.waivers ?? []).map(({ file }) => file);
  return { policy: { ...base, matrices, suites, waivers, waiverFiles, policyProblems }, bootstrap };
}

export function createPlan({ scope, baseline, candidate, policy, today }) {
  const files = new Set(candidate);
  const problems = [...(policy.policyProblems ?? [])];
  for (const file of baseline) if (!files.has(file)) problems.push('removed test: ' + file);
  const explicit = new Set(policy.suites.filter((t) => t.suite === 'contracts').map((t) => t.file));
  const tasks = [...new Set([...baseline, ...candidate])]
    .filter((file) => rootScript.test(file) && !explicit.has(file))
    .sort()
    .map((file) => ({ suite: 'contracts', file }));
  const ids = new Set();
  // Compare both inventories before splitting out the tests run by coverage.
  const selfTests = candidate.filter((file) => selfTest.test(file));
  const registered = new Set(selfTests);
  tasks.push(...policy.suites);
  if (!tasks.length || !candidate.length) throw new Error('Empty CI plan');
  for (const { suite, file, tests = [], packages = {} } of tasks) {
    const id = suite + ':' + file;
    if (
      !present(suite) ||
      !present(file) ||
      ids.has(id) ||
      !Array.isArray(tests) ||
      tests.some((t) => !present(t)) ||
      tests.length !== new Set(tests).size ||
      Object.values(packages).some((v) => !present(v))
    )
      throw new Error('Invalid or duplicate task ' + id);
    ids.add(id);
    registered.add(file);
    if (!files.has(file)) problems.push('missing script: ' + file);
  }
  const waivers = policy.waivers ?? [];
  for (const { file, owner, reason, until } of waivers) {
    if (
      !present(owner) ||
      !present(reason) ||
      !/^\d{4}-\d\d-\d\d$/.test(until) ||
      !Number.isFinite(Date.parse(until)) ||
      new Date(until).toISOString().slice(0, 10) !== until ||
      until < today ||
      !files.has(file) ||
      registered.has(file)
    ) {
      problems.push('invalid waiver: ' + file);
    } else registered.add(file);
  }
  for (const file of candidate) if (!registered.has(file)) problems.push('unregistered test: ' + file);
  return {
    scope,
    tasks,
    selfTests,
    owners: policy.owners ?? {},
    distribution: policy.distribution ?? {},
    waivers,
    conditional: policy.conditional ?? [],
    problems,
  };
}
