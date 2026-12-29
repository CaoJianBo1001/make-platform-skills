import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join, relative } from 'node:path';

// A reporter may run outside the process that records the script exit.
// All test outcomes in this reporter run share a single invocation.
const invocation = randomUUID();

// npm exec puts its own node_modules/.bin on PATH. Record resolved versions,
// not the requested version in the workflow or a developer's global package.
function installedVersions(names) {
  const dirs = process.env.PATH.split(delimiter).filter((bin) => bin.endsWith('/node_modules/.bin'));
  const result = {};
  for (const name of names) {
    const file = dirs.map((dir) => join(dirname(dir), name, 'package.json')).find(existsSync);
    if (file) result[name] = JSON.parse(readFileSync(file, 'utf8')).version;
  }
  return result;
}

export function record(file, status, test, parents = [], skippedSuite = false) {
  const { CI_EVIDENCE_DIR: dir, CI_SUITE: suite, CI_PACKAGES: packages } = process.env;
  if (!dir || !suite) return;
  const entry = { suite, file: relative(process.cwd(), file), status, test };
  if (test !== undefined) entry.invocation = invocation;
  if (skippedSuite) entry.skippedSuite = true;
  if (parents.length) entry.parents = parents;
  if (packages) entry.packages = installedVersions(packages.split(' '));
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'events.jsonl'), JSON.stringify(entry) + '\n');
}
