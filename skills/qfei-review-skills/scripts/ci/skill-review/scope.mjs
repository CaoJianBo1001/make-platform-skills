import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { debuglog } from 'node:util';
import { linksIn } from '../../check-installed-skill-links.mjs';
import { skillPolicy } from './manifest.mjs';
import { ignoredEntry } from './installation.mjs';

const debug = debuglog('review-scope');
const skillFile = /^skills\/([^/]+)\/(.+)$/;

// Resolve only the logical unit name. A link destination is never opened here.
function provider(file, href) {
  if (href.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return;
  let resource;
  try {
    resource = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  } catch {
    return null;
  }
  if (!resource) return;
  if (resource.startsWith('/') || resource.includes('\\') || resource.includes('\0')) return null;
  const target = posix.join(posix.dirname(file), resource);
  return /^skills\/([^/]+)/.exec(target)?.[1] ?? null;
}

function snapshot(root, units, dependencies) {
  if (!fs.lstatSync(root).isDirectory()) throw new TypeError('评审快照必须是实际目录');
  const files = new Map();
  let uncertain = false;
  function visit(file) {
    const path = join(root, file);
    const stat = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory()) {
      // Check .github itself before looking below it so a linked parent cannot escape the snapshot.
      const entries = file === '.github' ? ['workflows'] : fs.readdirSync(path);
      for (const name of entries) if (!ignoredEntry(name)) visit(file + '/' + name);
      if (/^skills\/[^/]+$/.test(file)) {
        units.add(file.slice('skills/'.length));
        if (!files.has(file + '/SKILL.md')) uncertain = true;
      }
      return;
    }
    if (!stat.isFile()) {
      uncertain = true;
      files.set(file, stat.isSymbolicLink() ? 'link:' + fs.readlinkSync(path) : 'non-file');
      return;
    }
    const bytes = fs.readFileSync(path);
    files.set(file, (stat.mode & 0o111) + ':' + createHash('sha256').update(bytes).digest('hex'));
    const from = skillFile.exec(file)?.[1];
    if (from && /\.md$/i.test(file)) {
      for (const { href } of linksIn(bytes.toString('utf8'))) {
        const to = provider(file, href);
        if (to === null) uncertain = true;
        else if (to && to !== from) dependencies.push({ from, to });
      }
    }
  }
  for (const entry of ['skills', 'README.md', 'scripts', 'ci', '.github']) visit(entry);
  return { files, uncertain };
}

// Include the old edges so a removed reference cannot hide an unchanged downstream consumer.
export function reviewScope(baseRoot, candidateRoot, distributionPolicy = {}) {
  debug('scanning before and after');
  const units = new Set();
  const dependencies = [];
  const before = snapshot(resolve(baseRoot), units, dependencies);
  const after = snapshot(resolve(candidateRoot), units, dependencies);
  const changed = [...new Set([...before.files.keys(), ...after.files.keys()])]
    .filter((file) => before.files.get(file) !== after.files.get(file))
    .sort();
  for (const [from, providers] of Object.entries(distributionPolicy.dependencies ?? {})) {
    for (const to of providers) if (from !== to) dependencies.push({ from, to });
  }

  let uncertain = before.uncertain || after.uncertain;
  const consumers = new Map();
  const edges = [];
  for (const { from, to } of dependencies) {
    if (!units.has(from) || !units.has(to)) {
      uncertain = true;
      continue;
    }
    if (!consumers.has(to)) consumers.set(to, new Set());
    if (consumers.get(to).has(from)) continue;
    consumers.get(to).add(from);
    edges.push({ from, to });
  }
  const affected = new Set();
  for (const file of changed) {
    const match = skillFile.exec(file);
    // CI imports the shared checker from this unit. Its callers span the full distribution.
    const shared =
      match?.[1] === skillPolicy.engine &&
      (match[2].startsWith('scripts/ci/') || match[2] === 'scripts/check-installed-skill-links.mjs');
    if (!match || match[2] === 'SKILL.md' || shared) uncertain = true;
    else affected.add(match[1]);
  }
  const expanded = changed.length > 0 && uncertain;
  if (expanded) {
    for (const name of units) affected.add(name);
  } else {
    // Set iteration visits newly added names and terminates even when references are cyclic.
    for (const name of affected) for (const consumer of consumers.get(name) ?? []) affected.add(consumer);
  }
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  debug('changed %d paths, affected %d units, expanded %s', changed.length, affected.size, expanded);
  return { changed, affected: [...affected].sort(), edges, expanded };
}
