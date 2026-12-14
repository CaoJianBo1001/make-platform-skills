import { lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, extname, join, relative } from 'node:path';
// Unmodified MIT distribution from js-yaml@4.3.3. Keep manifest identifiers as
// strings, including leading zeroes; resolve YAML merges before checking owners.
import { FAILSAFE_SCHEMA, loadAll, types } from './vendor/js-yaml-4.3.3.mjs';

const schema = FAILSAFE_SCHEMA.extend({ implicit: [types.null, types.merge], explicit: Object.values(types) });

// Match makecli's -f / --max-depth selection. Explicit files have no extension filter.
function* directoryFiles(dir, depth, limit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (limit === 0 || depth < limit) yield* directoryFiles(file, depth + 1, limit);
    } else if (['.yaml', '.yml'].includes(extname(entry.name))) {
      yield file;
    }
  }
}

export function manifestScope(file, maxDepth, snapshotDir) {
  let key;
  const names = { entities: new Map(), relations: new Map() };
  const hashes = [];
  const directory = statSync(file).isDirectory();
  // Go's WalkDir does not descend into a root that is itself a symbolic link.
  if (directory && lstatSync(file).isSymbolicLink()) return { error: 'directory_symlink_use_physical_path' };
  const files = directory ? directoryFiles(file, 1, maxDepth) : [file];
  const input = snapshotDir && join(snapshotDir, directory ? 'batch' : 'manifest.yaml');
  for (const name of files) {
    const bytes = readFileSync(name);
    if (input) {
      // diff must read the same bytes we validate, even if an editor saves and undoes a change.
      const copy = directory ? join(input, relative(file, name)) : input;
      mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
      writeFileSync(copy, bytes, { flag: 'wx', mode: 0o400 });
    }
    const bom = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0;
    const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8';
    const yaml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    hashes.push(name + '\0' + createHash('sha256').update(bytes).digest('hex'));
    for (const doc of loadAll(yaml, null, { schema })) {
      if (doc == null || !doc.key || !doc.type) continue; // CLI skips empty manifests.
      const definition = doc.type === 'Make.Entity' || doc.type === 'Make.Relation';
      if (!definition && doc.type !== 'Make.App') return { error: 'unknown_manifest_type' };
      const owner = definition ? doc.appKey : doc.key;
      if (typeof owner !== 'string' || !owner.trim()) return { error: 'missing_manifest_app' };
      if (key !== undefined && key !== owner) return { error: 'mixed_app_targets' };
      key = owner;
      if (definition) {
        const resources = doc.type === 'Make.Entity' ? names.entities : names.relations;
        if (typeof doc.key !== 'string' || (doc.name != null && typeof doc.name !== 'string')) {
          return { error: 'invalid_resource_name' };
        }
        if (resources.has(doc.key)) return { error: 'duplicate_resource_key' };
        resources.set(doc.key, doc.name || doc.key); // apply uses the key for an omitted or empty display name.
      }
    }
  }
  return key ? { key, names, fingerprint: hashes.sort().join('\0'), input } : { error: 'no_app_resources' };
}
