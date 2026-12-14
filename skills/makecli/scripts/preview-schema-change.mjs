#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { manifestScope } from './manifest-scope.mjs';
import { readAppMetadata } from './read-app-metadata.mjs';

const statuses = ['added', 'removed', 'changed', 'unchanged'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = reason => ({ verified: false, reason });
const isDiffItem = (item, nameKey, allowed = statuses) => isObject(item)
  && typeof item[nameKey] === 'string' && Boolean(item[nameKey].trim())
  && allowed.includes(item.status) && (item.detail === undefined || typeof item.detail === 'string');
const hasValidDetails = (item, key, nameKey) => item[key] === undefined || item[key] === null
  || (Array.isArray(item[key]) && item[key].every(detail => isDiffItem(detail, nameKey, statuses.slice(0, 3))));

// Pure result validation; CLI execution and diagnostics stay in runPreview.
const verifyDiff = (result, appKey) => {
  if (result.signal || ![0, 1].includes(result.status)) return failure('command_failed');
  if (result.stderr.trim()) return failure('cli_diagnostics_present');
  let diff;
  try { diff = JSON.parse(result.stdout); }
  catch { return failure('invalid_json'); }
  if (!isObject(diff) || typeof diff.appKey !== 'string' || !diff.appKey.trim()
    || !isObject(diff.summary)
    || !['entities', 'relations'].every(key => diff[key] === null || Array.isArray(diff[key]))
    || !statuses.every(key => Number.isSafeInteger(diff.summary[key]) && diff.summary[key] >= 0)) {
    return failure('invalid_diff_result');
  }
  if (diff.appKey !== appKey) return failure('diff_target_mismatch');
  const items = [...(diff.entities ?? []), ...(diff.relations ?? [])];
  if (!items.every(item => isDiffItem(item, 'key'))
    || !(diff.entities ?? []).every(item => hasValidDetails(item, 'fields', 'key')
      && hasValidDetails(item, 'constraints', 'name'))) return failure('invalid_diff_item');
  const counts = items.reduce((total, item) => ({ ...total, [item.status]: total[item.status] + 1 }),
    { added: 0, removed: 0, changed: 0, unchanged: 0 });
  if (!statuses.every(key => diff.summary[key] === counts[key])) return failure('inconsistent_summary');
  const hasChanges = statuses.slice(0, 3).some(key => diff.summary[key] > 0);
  if (result.status !== Number(hasChanges)) return failure('inconsistent_exit_code');
  return { verified: true, hasChanges, diff };
};

const stop = reason => {
  // Do not echo unverified CLI output: it can contain request or credential details.
  console.error(`[schema-preview] failed: ${reason}; no verified diff, stop before apply`);
  return 2;
};

const readCLI = (args, signal) => new Promise(resolve => {
  const child = execFile('makecli', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, signal },
    (error, stdout, stderr) => resolve({ status: error ? error.code : 0, signal: error?.signal, stdout, stderr }));
  child.stdin?.end(); // This read-only probe cannot answer interactive prompts.
});

function metadataJSON(result) {
  if (result.status !== 0 || result.signal || result.stderr.trim()) return;
  let data;
  try { data = JSON.parse(result.stdout); } catch { return; }
  const update = data?._notice?.update;
  const version = value => typeof value === 'string' && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(value);
  if (version(update?.current) && version(update?.latest)) {
    console.error('[schema-preview] makecli ' + update.current + ' → ' + update.latest + ' (makecli update)');
  }
  return data;
}

// Native diff compares fields, constraints and endpoints. apply also writes the resource name.
async function verifyNames(scope, diff, query) {
  let renamed = false;
  for (const [group, kind] of [['entities', 'entity'], ['relations', 'relation']]) {
    const names = scope.names[group];
    const entries = new Map((diff[group] ?? []).map(item => [item.key, item]));
    for (const [key, after] of names) {
      const item = entries.get(key);
      if (!item || item.status === 'removed') return failure('manifest_missing_from_diff');
      if (item.status === 'added') continue;
      const result = metadataJSON(await query([kind, 'list', key, '--app', scope.key]));
      const resource = result?.data;
      if (resource?.key !== key || resource.appKey !== scope.key || typeof resource.name !== 'string'
        || resource.type !== (kind === 'entity' ? 'Make.Entity' : 'Make.Relation')) {
        return failure('resource_name_unavailable');
      }
      if (resource.name === after) continue;
      item.nameChange = { before: resource.name, after };
      if (item.status === 'unchanged') {
        item.status = 'changed';
        diff.summary.unchanged--;
        diff.summary.changed++;
      }
      renamed = true;
    }
  }
  return { verified: true, renamed };
}

const runPreview = async (args, workspace, signal) => {
  console.error('[schema-preview] start: read-only scope and diff');
  const string = { type: 'string' };
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      file: { ...string, short: 'f' }, 'max-depth': string, 'expected-app': string,
      context: string, profile: string, 'meta-server-url': string, 'access-token': { ...string, short: 't' },
      output: string, debug: { type: 'boolean' },
    } }));
  } catch { return stop('invalid_preview_options'); }
  const depthArg = values['max-depth'] ?? '2';
  // pflag reads Go integer literals, including a leading zero for octal.
  const digits = depthArg.replace(/^\+/, '').replaceAll('_', '');
  const depth = Number(/^0\d/.test(digits) ? '0o' + digits.slice(1) : digits);
  if (!values.file || !digits || !Number.isSafeInteger(depth) || depth < 0) return stop('invalid_file_or_depth');
  let scope;
  try { scope = manifestScope(values.file, depth, workspace); }
  catch { return stop('unreadable_manifest'); }
  if (scope.error) return stop(scope.error);
  if (values['expected-app'] !== undefined && scope.key !== values['expected-app']) return stop('expected_app_mismatch');

  const common = [];
  for (const flag of ['context', 'profile', 'meta-server-url', 'access-token']) {
    if (values[flag] !== undefined) common.push('--' + flag, values[flag]);
  }
  if (values.debug) common.push('--debug');
  const query = args => readCLI([...args, ...common, '--output', 'json'], signal);
  if (scope.names.entities.size || scope.names.relations.size) {
    // diff reads the Beta side; apply writes Entity/Relation to the literal manifest key.
    const info = await query(['app', 'info', scope.key]);
    if (signal.aborted) return stop('preview_interrupted');
    let app = metadataJSON(info)?.app;
    if (info.status === 1 && !info.signal) {
      const config = metadataJSON(await query(['configure', 'resolve', '--target', 'local-preview']));
      console.error('[schema-preview] checking the physical App directly in Meta');
      try { app = await readAppMetadata(scope.key, config, values, signal); }
      catch { return stop(signal.aborted ? 'preview_interrupted' : 'app_metadata_unavailable'); }
    }
    if (!app) return stop('app_metadata_unavailable');
    if (app.key !== scope.key || app.meta?.appRole !== 'beta') return stop('expected_physical_beta');
  }
  const diffArgs = ['diff', '-f', scope.input];
  if (values['max-depth'] !== undefined) diffArgs.push('--max-depth', depthArg);
  const result = await query(diffArgs);
  if (signal.aborted) return stop('preview_interrupted');
  const verification = verifyDiff(result, scope.key);
  if (!verification.verified) return stop(verification.reason);
  const names = await verifyNames(scope, verification.diff, query);
  if (signal.aborted) return stop('preview_interrupted');
  if (!names.verified) return stop(names.reason);
  try {
    if (manifestScope(values.file, depth).fingerprint !== scope.fingerprint) return stop('manifest_changed_during_preview');
  } catch { return stop('manifest_changed_during_preview'); }
  const hasChanges = verification.hasChanges || names.renamed;
  console.error('[schema-preview] verified: ' + (hasChanges ? 'changes' : 'no_changes') + '; apply was not run');
  const output = names.renamed ? JSON.stringify(verification.diff, null, 2) : result.stdout;
  process.stdout.write(output.endsWith('\n') ? output : output + '\n');
  return Number(hasChanges);
};

let workspace;
const cancellation = new AbortController();
const cancel = () => cancellation.abort();
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);
try {
  workspace = mkdtempSync(resolve(tmpdir(), '.make-schema-preview-'));
  process.exitCode = await runPreview(process.argv.slice(2), workspace, cancellation.signal);
} catch {
  process.exitCode = stop('preview_unavailable');
} finally {
  if (workspace) rmSync(workspace, { recursive: true, force: true, maxRetries: 2 });
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
}
