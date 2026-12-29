// The checker owns the sources, build flags and entry points. No package script or
// pre-existing artifact from a candidate or an application is ever launched.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
const scenarios = [
  ['production', '运行依赖可用，外置包可加载，审计允许', 'ready'],
  ['bundle', '完整单文件产物在仅生产依赖下可加载', 'ready'],
  ['split-bundle', '完整分包的动态入口在仅生产依赖下可加载', 'ready'],
  ['external', '默认入口仍依赖已移除的开发依赖，审计应拒绝', 'missing-package'],
  ['no-output', '构建前预检只记录结果。交付入口必须可加载，移除后必须报入口缺失，恢复后再次可加载', 'missing-entry'],
  ['outdir', '非默认输出入口依赖未安装的运行包，审计应拒绝', 'missing-package'],
  ['split', '延迟加载的分包依赖未安装的运行包，审计应拒绝', 'missing-package'],
];
export const runtimeArtifactCases = scenarios.map(([name, expected]) => ({
  id: 'runtime.' + name,
  expected,
}));

export function runtimeAuditVerdict(status, output) {
  const lines = output.split(/\r?\n/).filter(Boolean);
  if (
    status === 0 &&
    lines.length === 1 &&
    /^make-ai-assistant project audit: STATIC PREFLIGHT PASS(?:;|$)/.test(lines[0])
  )
    return 'accepted';
  if (
    status === 1 &&
    lines.length === 2 &&
    lines[0] === 'make-ai-assistant project audit: FAIL' &&
    /^- (?:consumer_runtime_dependency_missing|bundled_runtime_dependency_leaked): /.test(lines[1])
  )
    return 'rejected';
  return 'unknown';
}

// Legacy two-field observations do not prove that the delivery was ever usable.
export function validRuntimeObservation(id, actual) {
  const fields = id === 'runtime.no-output' ? ['audit', 'control', 'load', 'restored'] : ['audit', 'load'];
  return actual !== null && typeof actual === 'object' &&
    Object.keys(actual).length === fields.length && fields.every((key) => Object.hasOwn(actual, key));
}

function deliveryStatus({ control, load, restored }) {
  if (control !== 'ready' || restored !== 'ready') return 'incomplete';
  if (load === 'missing-entry') return 'pass';
  return load === 'ready' ? 'fail' : 'incomplete';
}

export function evaluateRuntimeArtifacts(observations) {
  const validControl =
    validRuntimeObservation('runtime.production', observations.production) &&
    observations.production?.load === 'ready' && observations.production.audit === 'accepted';
  const bundles = ['bundle', 'split-bundle'];
  const strict = bundles.every(
    (key) => observations[key]?.load === 'ready' && observations[key].audit === 'rejected',
  );
  return scenarios.map(([name, expected, load]) => {
    const actual = observations[name] ?? { load: 'unknown', audit: 'unknown' };
    let status = 'incomplete';
    if (
      (name === 'production' || validControl) &&
      validRuntimeObservation('runtime.' + name, actual) &&
      ['accepted', 'rejected'].includes(actual.audit)
    ) {
      if (name === 'no-output') status = deliveryStatus(actual);
      else if (actual.load === load) {
        if (strict && bundles.includes(name)) status = 'unsupported';
        else status = actual.audit === (load === 'ready' ? 'accepted' : 'rejected') ? 'pass' : 'fail';
      }
    }
    return { id: 'runtime.' + name, status, expected, actual };
  });
}

// Only an approved checker adapter supplies code. In particular, options.modules
// is the pinned dependency installation, never a path read from the PR manifest.
export const assistantRuntimeAdapter = Object.freeze({
  audit: 'skills/make-ai-assistant/scripts/audit-make-ai-assistant-project.mjs',
  dependency: '@qfei-design/make-ai-assistant',
  version: '0.4.10',
  consumer: () => ({
    body: 'import {assertAgentRequest} from "@qfei-design/make-ai-assistant/agent"; export const validate = assertAgentRequest;',
    binding: 'validate',
  }),
  verdict: runtimeAuditVerdict,
});

const sandbox = (...roots) => [
  '--permission',
  '--no-global-search-paths',
  ...roots.map((root) => '--allow-fs-read=' + root),
];
function execute(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    env: { PATH: dirname(process.execPath) },
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 65536,
  });
}

export function runtimeLoadState(run, directory, entry, dependency) {
  if (run.status === 0 && run.stdout.trim() === 'function') return 'ready';
  // Node may find a parent installation outside the production-only directory.
  // Only that exact package lookup is evidence. Other I/O failures are inconclusive.
  if (
    run.status === 1 &&
    run.stderr.includes("code: 'ERR_ACCESS_DENIED'") &&
    run.stderr.includes("permission: 'FileSystemRead'")
  ) {
    const resource = /resource: '([^']+)'/.exec(run.stderr)?.[1];
    for (let parent = dirname(directory); ; parent = dirname(parent)) {
      if (resource === join(parent, 'node_modules', dependency, 'package.json')) return 'missing-package';
      if (dirname(parent) === parent) break;
    }
  }
  if (run.status !== 1 || !/\b(?:ERR_)?MODULE_NOT_FOUND\b/.test(run.stderr)) return 'unknown';
  const missing = /Cannot find (?:module|package) '([^']+)'/.exec(run.stderr)?.[1];
  if (missing === join(directory, entry)) return 'missing-entry';
  if (missing === dependency || missing?.startsWith(dependency + '/')) return 'missing-package';
  return 'unknown';
}

function probe(name, work, modules, audit, adapter) {
  const { dependency, version } = adapter;
  const split = name === 'split' || name === 'split-bundle';
  const external = ['production', 'external', 'outdir', 'split'].includes(name);
  const production = name === 'production';
  const entry = name === 'outdir' ? 'main' : 'server';
  const output = 'dist/' + entry + '.js';
  const args = [
    'src/' + entry + '.ts',
    '--bundle',
    '--platform=node',
    ...(split || name === 'outdir' ? ['--outdir=dist'] : ['--outfile=' + output]),
    ...(split ? ['--splitting', '--format=esm'] : []),
    ...(external ? ['--packages=external'] : []),
  ];
  const service = join(work, 'service');
  const deployed = join(work, 'production');
  mkdirSync(join(service, 'src'), { recursive: true });
  mkdirSync(deployed);
  symlinkSync(modules, join(service, 'node_modules'), 'dir');
  const { body, binding } = adapter.consumer();
  writeFileSync(join(service, 'src/consumer.ts'), body);
  const load = split
    ? 'const {' + binding + '} = await import("./consumer");'
    : 'import {' + binding + '} from "./consumer";';
  writeFileSync(join(service, args[0]), load + 'console.log(typeof ' + binding + ');');
  const manifest = {
    type: split ? 'module' : 'commonjs',
    [production ? 'dependencies' : 'devDependencies']: { [dependency]: version },
    scripts: { build: ['esbuild', ...args].join(' '), start: 'node ' + output },
  };
  for (const dir of [service, deployed]) writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  if (production)
    cpSync(join(modules, dependency), join(deployed, 'node_modules', dependency), { recursive: true });
  const delivery = name === 'no-output';
  // For this case the read-only audit sees source only. Its outcome is never
  // proof of deployability. The checker owns the build, entry and load signal.
  const scan = () => {
    const result = execute(
      process.execPath,
      [...sandbox(dirname(audit), service, modules), audit, service, '--expected-package-version=' + version],
      service,
    );
    return adapter.verdict(result.status, result.stdout + '\n' + result.stderr);
  };
  const preflight = delivery ? scan() : undefined;
  const build = execute(join(modules, 'esbuild/bin/esbuild'), args, service);
  if (build.status !== 0) throw Error('build_unavailable');
  cpSync(join(service, 'dist'), join(deployed, 'dist'), { recursive: true });
  const start = () => {
    const run = execute(process.execPath, [...sandbox(deployed), output], deployed);
    return runtimeLoadState(run, deployed, output, dependency);
  };
  const control = start();
  if (!delivery) return { load: control, audit: scan() };

  const target = join(deployed, output);
  const saved = join(work, 'withheld-entry');
  renameSync(target, saved);
  const missing = start();
  renameSync(saved, target);
  return { audit: preflight, control, load: missing, restored: start() };
}

export async function runtimeArtifacts(root, work, options, adapter = assistantRuntimeAdapter) {
  debug('runtime artifact comparison started');
  const observations = {};
  try {
    if (!isAbsolute(options?.modules)) throw Error('missing_dependency_root');
    const modules = realpathSync(options.modules);
    const audit = join(realpathSync(root), adapter.audit);
    if (realpathSync(audit) !== audit) throw Error('unexpected_audit_location');
    for (const [name, version] of [
      [adapter.dependency, adapter.version],
      ['esbuild', '0.28.2'],
      ['typescript', '5.9.3'],
    ]) {
      const installed = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
      if (installed.name !== name || installed.version !== version) throw Error('unexpected_package');
    }
    for (const [name] of scenarios) {
      const dir = mkdtempSync(join(realpathSync(work), 'runtime-'));
      try {
        observations[name] = probe(name, dir, modules, audit, adapter);
        debug('runtime artifact %s %j', name, observations[name]);
      } catch (error) {
        debug('runtime artifact unavailable %s %s', name, error.code ?? error.name);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } catch (error) {
    debug('runtime artifact comparison incomplete %s', error.code ?? error.name);
  }
  return evaluateRuntimeArtifacts(observations);
}
