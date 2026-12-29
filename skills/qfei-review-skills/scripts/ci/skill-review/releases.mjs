import { spawnSync } from 'node:child_process';
import { debuglog } from 'node:util';
import { contentDigest, ignoredPath, readVersion } from './versioning.mjs';

const debug = debuglog('skill-releases');
const oid = /^[0-9a-f]{40}$/;
const delta = /^\n?:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) [ADMT]$/;

// Only local object reads. Neither the working files nor branch names supplied
// in a pull request choose or override a published revision.
function git(repo, args, input) {
  const { status, stdout } = spawnSync('git', ['-C', repo, ...args], {
    env: {
      PATH: process.env.PATH,
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
    },
    input,
    maxBuffer: 128 * 1024 * 1024,
    timeout: 60000,
  });
  if (status !== 0) throw Error('无法读取完整发布历史，Git 操作失败 ' + args[0]);
  return stdout;
}

// First-parent merge deltas include the net change at promotion without
// treating intermediate commits on a contributor branch as releases.
function changes(repo, tip, units) {
  const data = git(repo, [
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--full-history',
    '--reverse',
    '--root',
    '--raw',
    '-z',
    '--no-abbrev',
    '--no-renames',
    '--no-color',
    '--format=%H',
    tip,
    '--',
    ...units.map((unit) => ':(literal)skills/' + unit + '/'),
  ]);
  if (!data.length) return [];
  const parts = new TextDecoder('utf-8', { fatal: true }).decode(data).split('\0');
  if (parts.pop() !== '') throw Error('发布历史记录不完整');
  const commits = [];
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (oid.test(line)) {
      commits.push({ commit: line, files: [] });
      continue;
    }
    const match = delta.exec(line);
    const [root, unit, ...relative] = (parts[++i] ?? '').split('/');
    if (!commits.length || !match || root !== 'skills' || !units.includes(unit) || !relative.length) {
      throw Error('发布历史含无法识别的文件记录');
    }
    const path = relative.join('/');
    if (ignoredPath(path)) continue;
    const [, oldMode, mode, before, id] = match;
    if (!['000000', '100644', '100755'].includes(mode)) throw Error('发布历史含不支持的文件类型');
    commits.at(-1).files.push({ unit, path, oldMode, before, mode, id });
  }
  return commits;
}

// Git's batch protocol is length-delimited. Binary content and arbitrary
// newlines in the source must be hashed as the original bytes.
function readBlobs(repo, ids) {
  const objects = new Map();
  for (let start = 0; start < ids.length; start += 128) {
    const batch = ids.slice(start, start + 128);
    const buffer = git(repo, ['cat-file', '--batch'], batch.join('\n') + '\n');
    let pos = 0;
    for (const id of batch) {
      const end = buffer.indexOf(10, pos);
      const [hash, type, size] = buffer.toString('ascii', pos, end).split(' ');
      pos = end + 1;
      const next = pos + Number(size);
      if (
        end < 0 ||
        hash !== id ||
        type !== 'blob' ||
        !Number.isSafeInteger(next) ||
        next < pos ||
        buffer[next] !== 10
      ) {
        throw Error('发布文件对象缺失或损坏');
      }
      objects.set(id, buffer.subarray(pos, next));
      pos = next + 1;
    }
    if (pos !== buffer.length) throw Error('发布对象边界不匹配');
  }
  return objects;
}

function indexChannel(channel, commits, blobs, cache) {
  const trees = new Map();
  const seen = new Set();
  const records = [];
  for (const { commit, files } of commits) {
    const changed = new Set();
    for (const { unit, path, oldMode, before, mode, id } of files) {
      if (!trees.has(unit)) trees.set(unit, new Map());
      const tree = trees.get(unit);
      const previous = tree.get(path);
      if (previous ? previous.id !== before || previous.mode !== oldMode : oldMode !== '000000') {
        throw Error('发布文件历史不连续');
      }
      if (mode === '000000') tree.delete(path);
      else tree.set(path, { mode, id });
      changed.add(unit);
    }
    for (const unit of changed) {
      const tree = trees.get(unit);
      const entry = tree.get('SKILL.md');
      if (!entry) continue;
      const version = readVersion(blobs.get(entry.id).toString('utf8'));
      if (!version) continue;
      const snapshot = [...tree].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const key = JSON.stringify(snapshot);
      if (!cache.has(key))
        cache.set(
          key,
          contentDigest(
            snapshot.map(([path, { mode, id }]) => ({
              path,
              bytes: blobs.get(id),
              executable: mode === '100755',
            })),
          ),
        );
      const digest = cache.get(key);
      const identity = JSON.stringify([unit, version, digest]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      records.push({ channel, commit, unit, version, digest });
    }
  }
  return records;
}

export function releaseHistory(repo, refs, units) {
  debug('checking published Skill versions');
  try {
    if (
      !Array.isArray(units) ||
      units.some(
        (unit) =>
          typeof unit !== 'string' || !unit || unit === '.' || unit === '..' || /[\/\\\0\r\n]/.test(unit),
      )
    ) {
      throw Error('发布单元名称无效');
    }
    const channels = Object.keys(refs ?? {}).sort();
    if (
      !channels.length ||
      Array.isArray(refs) ||
      channels.some((name) => !name.trim() || typeof refs[name] !== 'string' || !oid.test(refs[name]))
    ) {
      throw Error('需要固定发布通道和完整提交 SHA');
    }
    if (git(repo, ['rev-parse', '--is-shallow-repository']).toString().trim() !== 'false')
      throw Error('浅克隆不能证明完整发布历史');
    const selected = [...new Set(units)].sort();
    const index = new Map(),
      ids = new Set();
    for (const channel of channels) {
      const tip = refs[channel];
      if (index.has(tip)) continue;
      if (git(repo, ['cat-file', '-t', tip]).toString().trim() !== 'commit') throw Error('发布快照必须是提交');
      const commits = selected.length ? changes(repo, tip, selected) : [];
      index.set(tip, commits);
      for (const { files } of commits) for (const file of files) if (file.mode !== '000000') ids.add(file.id);
    }
    const blobs = readBlobs(repo, [...ids]);
    const cache = new Map();
    const records = channels.flatMap((channel) =>
      indexChannel(channel, index.get(refs[channel]), blobs, cache),
    );
    debug('checked %d units and %d published versions', selected.length, records.length);
    return { refs: Object.fromEntries(channels.map((channel) => [channel, refs[channel]])), records };
  } catch (error) {
    debug('release history check incomplete');
    throw error;
  }
}

// Standalone review may run outside Git. Resolve HEAD once so a concurrent
// branch switch cannot mix the entry from one revision with assets from another.
export function gitUnitSnapshot(dir) {
  debug('looking for a committed Skill snapshot');
  let tip;
  try {
    tip = git(dir, ['rev-parse', '--verify', 'HEAD']).toString().trim();
  } catch {
    debug('no Git baseline for single Skill review');
    return null;
  }
  if (!oid.test(tip)) throw Error('无法确定当前单元的基线提交');
  const listing = git(dir, ['ls-tree', '-r', '-z', tip, '--', '.']);
  const files = [];
  for (const line of new TextDecoder('utf-8', { fatal: true }).decode(listing).split('\0')) {
    if (!line) continue;
    const match = /^([0-7]{6}) (?:blob|commit) ([0-9a-f]{40})\t(.+)$/s.exec(line);
    if (!match) throw Error('单元发布文件记录不完整');
    const [, mode, id, path] = match;
    if (ignoredPath(path)) continue;
    if (mode === '100644' || mode === '100755') files.push({ path, id, executable: mode === '100755' });
  }
  if (!files.some((file) => file.path === 'SKILL.md')) {
    debug('no committed Skill entry at the given location');
    return null;
  }
  const blobs = readBlobs(dir, [...new Set(files.map(({ id }) => id))]);
  return files.map(({ path, id, executable }) => ({ path, bytes: blobs.get(id), executable }));
}

// The two command line entry points accept exactly the same pinned history.
// Neither searches global remotes, installs dependencies or fetches Git data.
export function pinnedHistory(repo, pins = [], channels = ['main', 'beta']) {
  if (!repo && !pins.length) return null;
  const refs = new Map();
  for (const pin of pins) {
    const match = pin.match(/^([^=]+)=([a-f0-9]{40})$/);
    if (!match || !channels.includes(match[1]) || refs.has(match[1]))
      throw Error('发布通道重复、未登记或缺少完整提交 SHA');
    refs.set(match[1], match[2]);
  }
  if (!repo || refs.size !== channels.length)
    throw Error('请同时提供 --history 和所有 --channel，所需通道为 ' + channels.join('、'));
  return (units) => releaseHistory(repo, Object.fromEntries(refs), units);
}
