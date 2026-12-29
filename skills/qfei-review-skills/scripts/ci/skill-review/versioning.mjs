import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { debuglog } from 'node:util';
import { load, FAILSAFE_SCHEMA } from './vendor/js-yaml-4.3.3.mjs';
import { ignoredEntry, ignoredPath } from './installation.mjs';
export { ignoredPath };

const debug = debuglog('skill-version');
const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

// js-yaml exposes the scalar spans through the listener. Select only the
// direct value of the parsed mapping, including for inline YAML and quotes.
function yamlSpans() {
  const stack = [],
    mappings = new Map();
  function listener(event, state) {
    if (event === 'open') {
      stack.push({ start: state.position, children: [] });
      return;
    }
    const node = stack.pop();
    node.end = state.position;
    node.value = state.result;
    if (state.kind === 'mapping') mappings.set(state.result, node.children);
    stack.at(-1)?.children.push(node);
  }
  function version(mapping) {
    const pairs = mappings.get(mapping) ?? [];
    for (let i = 0; i < pairs.length; i += 2) if (pairs[i].value === 'version') return pairs[i + 1];
  }
  return { listener, version };
}

function metadata(text, { make = false } = {}, withMask = true) {
  const header = text.match(frontmatter);
  if (!header) return { version: null, reason: 'missing' };
  const spans = withMask ? yamlSpans() : null;
  let parsed;
  try {
    parsed = load(header[1], { schema: FAILSAFE_SCHEMA, listener: spans?.listener });
  } catch {
    return { version: null, reason: 'invalid' };
  }
  const hasNested = parsed?.metadata != null && Object.hasOwn(parsed.metadata, 'version');
  const raw = hasNested ? parsed.metadata.version : make ? undefined : parsed?.version;
  if (raw == null || (typeof raw === 'string' && /^(?:null|~)?$/i.test(raw.trim())))
    return { version: null, reason: 'missing' };
  if (typeof raw !== 'string' || !semver.test(raw)) return { version: null, reason: 'invalid', declared: true };
  const info = {
    name: typeof parsed.name === 'string' ? parsed.name.trim() : null,
    version: raw,
    reason: null,
    declared: true,
  };
  const span = spans?.version(hasNested ? parsed.metadata : parsed);
  if (!span) return info;
  const offset = header[0].indexOf('\n') + 1;
  return {
    ...info,
    masked: sha(text.slice(0, offset + span.start) + '<version>' + text.slice(offset + span.end)),
  };
}

export function readVersion(text, options) {
  return metadata(text, options, false).version;
}
export function versionExitCode(report) {
  return report?.status === 'fail' ? 1 : report?.status === 'pass' ? 0 : 2;
}

export function compareVersion(a, b) {
  if (!semver.test(a) || !semver.test(b)) throw Error('Expected three numeric version components');
  const right = b.split('.');
  for (const [i, left] of a.split('.').entries()) {
    if (left !== right[i]) return left.length - right[i].length || (left < right[i] ? -1 : 1);
  }
  return 0;
}

function inventory(files) {
  const rows = files
    .filter((f) => !ignoredPath(f.path))
    .map(({ path, executable, bytes }) => [path, !!executable, sha(bytes)]);
  return rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
export function contentDigest(files) {
  return sha(JSON.stringify(inventory(files)));
}

function readFiles(root) {
  if (!lstatSync(root).isDirectory()) throw Error('Skill snapshot is not a directory');
  const files = [];
  function visit(directory, prefix) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      if (ignoredEntry(item.name)) continue;
      const path = prefix + item.name,
        full = join(directory, item.name);
      if (item.isDirectory()) visit(full, path + '/');
      else if (item.isFile())
        files.push({ path, bytes: readFileSync(full), executable: !!(lstatSync(full).mode & 0o111) });
      // The distribution checker reports unsupported entries independently.
    }
  }
  visit(root, '');
  return files;
}

export function unitSnapshot(input, options = { make: true }) {
  const files = Array.isArray(input) ? input : readFiles(input);
  const rows = inventory(files);
  const entry = files.find((f) => f.path === 'SKILL.md');
  const info = metadata(entry?.bytes.toString('utf8') ?? '', options);
  const withoutVersion = rows.map(([path, exec, hash]) => [
    path,
    exec,
    path === 'SKILL.md' && info.masked ? info.masked : hash,
  ]);
  return {
    ...info,
    digest: sha(JSON.stringify(rows)),
    payload: sha(JSON.stringify(withoutVersion)),
    files: new Map(rows.map(([path, exec, hash]) => [path, Number(exec) + ':' + hash])),
  };
}

const messages = {
  'VER-001': '缺少必需的 Skill 版本。',
  'VER-002': '版本必须是三段非负整数，不能有前导零。请核对入口 YAML。',
  'VER-003': '已修改分发内容，请提高所属 Skill 的版本。',
  'VER-004': '候选版本低于目标版本，请检查是否回退。',
  'VER-005': '原有版本在规定位置缺失或为空。',
  'VER-006': '仅提高了版本号，请确认是否需要单独发版。',
  'VER-007': '该版本已发布过不同内容，请更新版本或使用一致的发布内容。',
};
function issue(code) {
  return { code, level: code === 'VER-006' ? 'warning' : 'error', message: messages[code] };
}

function difference(unit, old, next) {
  const before = old?.version ?? null,
    after = next.version;
  const files = new Set([...(old?.files.keys() ?? []), ...next.files.keys()]);
  const changed = [...files].filter((path) => old?.files.get(path) !== next.files.get(path)).sort();
  const issues = [];
  if (!after) {
    issues.push(issue(next.reason === 'invalid' ? 'VER-002' : old?.declared ? 'VER-005' : 'VER-001'));
  } else if (before) {
    const order = compareVersion(after, before);
    if (order === 0) issues.push(issue('VER-003'));
    else if (order < 0) issues.push(issue('VER-004'));
    else if (old.payload === next.payload) issues.push(issue('VER-006'));
  }
  return { unit, before, after, changed, previousDigest: old?.digest ?? null, digest: next.digest, issues };
}

function validIndex(index) {
  const oid = /^[a-f0-9]{40}$/;
  return (
    index?.refs &&
    !Array.isArray(index.refs) &&
    Object.keys(index.refs).length > 0 &&
    Object.values(index.refs).every((id) => typeof id === 'string' && oid.test(id)) &&
    Array.isArray(index.records) &&
    index.records.every(
      (row) =>
        row &&
        Object.hasOwn(index.refs, row.channel) &&
        typeof row.unit === 'string' &&
        row.unit &&
        semver.test(row.version) &&
        oid.test(row.commit) &&
        /^[a-f0-9]{64}$/.test(row.digest),
    )
  );
}

// Only the current publication is checked. An existing violation in another unit
// or an unchanged consumer must not block an unrelated PR.
export function assessVersions(before, after, source = null) {
  const checks = [];
  for (const [unit, next] of after) {
    const old = before.get(unit);
    if (old?.digest === next.digest) continue;
    checks.push(difference(unit, old, next));
  }
  const targets = checks.filter((row) => row.after && !row.issues.some((i) => i.level === 'error'));
  const history = { status: 'not-applicable', refs: {}, records: [] };
  if (targets.length) {
    history.status = 'unavailable';
    const units = targets.map((row) => row.unit);
    try {
      const index = typeof source === 'function' ? source(units) : source;
      if (validIndex(index)) {
        history.refs = index.refs;
        history.records = index.records.filter((row) => units.includes(row.unit));
        history.status = 'verified';
      }
    } catch {
      debug('release history unavailable');
    }
    for (const row of targets) {
      const conflicts = history.records.filter(
        (record) => record.unit === row.unit && record.version === row.after && record.digest !== row.digest,
      );
      if (conflicts.length) row.issues.push({ ...issue('VER-007'), conflicts });
    }
  }
  const issues = checks.flatMap((row) => row.issues);
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.length - errors;
  const status = errors ? 'fail' : history.status === 'unavailable' ? 'incomplete' : 'pass';
  debug('checked %d units, %d errors, history %s', checks.length, errors, history.status);
  return { status, checks, history, errors, warnings };
}
