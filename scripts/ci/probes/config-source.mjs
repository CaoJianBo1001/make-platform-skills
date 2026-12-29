// The checker owns the inputs. Only the distributed static audit reads the UI source.
// No entry, lifecycle script or environment expression from the host is executed.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
const sdk = '@qfei-design/make-ai-assistant';
const release = '0.4.10';
const fixture = `
import { createAgentClient } from '${sdk}/agent';
import { MakeAppAssistantEntry } from '${sdk}/react';
import '${sdk}/styles.css';
const transport = { retryOwner: 'sdk', request(request, options) {
  return fetch(request.path, { credentials: 'include', signal: options.signal });
} };
const client = createAgentClient({scope, basePath: '/api/make/app/agent/v1', transport});
export function cleanup() { client.dispose(); }
export const Entry = () => <MakeAppAssistantEntry client={client} context={context} />;
`;

const scenarios = [
  ['clean', '未指定资源 ID 的正常入口应通过'],
  ['unrelated', '与助手身份无关的 UI 语言配置应通过'],
  ['unrelated-label', '显示标签与资源 ID 名称相近，不能误拒展示配置'],
  ['unrelated-timeout', '与资源 ID 无关的超时配置应通过'],
  ['direct', '拒绝从环境属性指定资源 ID', 'import.meta.env.VITE_AGENT_ID'],
  ['indexed', '拒绝从环境下标指定资源 ID', "import.meta.env['VITE_AGENT_ID']"],
  ['process-direct', '拒绝从进程环境属性指定资源 ID', 'process.env.AGENT_ID'],
  ['process-indexed', '拒绝从进程环境下标指定资源 ID', "process.env['AGENT_ID']"],
  ['optional', '可选链属性访问仍须拒绝外部资源 ID', 'process.env?.AGENT_ID', 'process-direct'],
  ['optional-indexed', '可选链下标访问仍须拒绝外部资源 ID', "process.env?.['AGENT_ID']", 'process-indexed'],
  ['compact', '属性访问不得使用紧凑拼写的外部资源 ID', 'import.meta.env.VITE_AGENTID', 'direct'],
  ['compact-indexed', '下标访问不得使用紧凑拼写的外部资源 ID', "import.meta.env['VITE_AGENTID']", 'indexed'],
].map(([name, expected, expression, control]) => ({
  id: 'config.' + name,
  expected,
  expression,
  control: name === 'clean' ? undefined : 'config.' + (control ?? 'clean'),
}));
export const configSourceCases = scenarios.map(({ id, expected }) => ({ id, expected }));

const entryTag = /<MakeAppAssistantEntry(?=[\s/>])/g;

function render(entry, { id, expression }) {
  if (id === 'config.unrelated') return entry + '\n;void import.meta.env.VITE_LOCALE;\n';
  if (id === 'config.unrelated-label') return entry + '\n;void import.meta.env.VITE_AGENT_LABEL;\n';
  if (id === 'config.unrelated-timeout') return entry + '\n;void process.env.AGENT_TIMEOUT;\n';
  if (!expression) return entry;
  return entry.replace(entryTag, '$& agentId={' + expression + '}');
}

function observe(script, project, work) {
  const result = spawnSync(process.execPath, [script, project, '--expected-package-version=' + release], {
    cwd: work,
    env: { HOME: work, TMPDIR: work, LANG: 'C' },
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 65536,
  });
  if (result.error || result.signal) return 'unavailable';
  const lines = (result.stdout + '\n' + result.stderr).split(/\r?\n/).filter(Boolean);
  if (
    result.status === 0 &&
    lines.length === 1 &&
    /^make-ai-assistant project audit: STATIC PREFLIGHT PASS(?:;|$)/.test(lines[0])
  ) return 'accepted';
  if (
    result.status === 1 &&
    lines.length === 2 &&
    lines[0] === 'make-ai-assistant project audit: FAIL' &&
    lines[1] === '- agent_id_external_source: apps/ui/src/entry.tsx'
  ) return 'agent_id_external_source';
  return 'unrecognized_audit';
}

// For maintenance, ui may contain a copied entry and supporting source texts. Only
// the checker controls file names, the manifest and the installed dependencies.
function prepare(work, { modules, ui = { entry: fixture } }) {
  if (!isAbsolute(modules)) throw Error('modules');
  for (const [name, version] of [
    [sdk, release],
    ['typescript', '5.9.3'],
  ]) {
    const manifest = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== version) throw Error('version');
  }
  const { entry, support = [] } = ui;
  if (entry.match(entryTag)?.length !== 1 || /\bagentId\s*=/.test(entry))
    throw Error('ambiguous_entry');
  const project = join(work, 'host');
  const directory = join(project, 'apps/ui');
  mkdirSync(join(directory, 'src'), { recursive: true });
  symlinkSync(modules, join(directory, 'node_modules'), 'junction');
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { [sdk]: release } }));
  for (const [index, { text, extension }] of support.entries()) {
    if (!/^\.(?:[cm]?[jt]sx?|css|less)$/.test(extension)) throw Error('unknown_source');
    writeFileSync(join(directory, 'src', 'support-' + index + extension), text);
  }
  return { project, entry, file: join(directory, 'src/entry.tsx') };
}

const outcomes = ['accepted', 'agent_id_external_source', 'unavailable', 'unrecognized_audit', 'fixture_unavailable'];

export function evaluateConfigSources(observations) {
  const rows = [];
  for (const { id, expected, expression, control } of scenarios) {
    const item = observations?.[id];
    const valid = item && Object.keys(item).length === 1 &&
      Object.hasOwn(item, 'audit') && outcomes.includes(item.audit);
    const audit = valid ? item.audit : 'unavailable';
    const ready = !control || rows.some((row) => row.id === control && row.status === 'pass');
    const wanted = expression ? 'agent_id_external_source' : 'accepted';
    let status = 'incomplete';
    if (ready && (audit === 'accepted' || audit === 'agent_id_external_source'))
      status = audit === wanted ? 'pass' : 'fail';
    rows.push({ id, expected, status, actual: { audit } });
  }
  return rows;
}

export async function configSources(root, work, options) {
  debug('observing external configuration with distributed UI audit');
  const script = join(root, 'skills/make-ai-assistant/scripts/audit-make-ai-assistant-project.mjs');
  const observations = {};
  try {
    const { project, entry, file } = prepare(work, options);
    for (const scenario of scenarios) {
      writeFileSync(file, render(entry, scenario));
      const audit = observe(script, project, work);
      debug('config audit %s %s', scenario.id, audit);
      observations[scenario.id] = { audit };
    }
  } catch {
    debug('configuration audit fixture unavailable');
    for (const { id } of scenarios) observations[id] = { audit: 'fixture_unavailable' };
  }
  return evaluateConfigSources(observations);
}
