import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const entries = {
  beta: 'https://test-make.qtech.cn/design/',
  stable: 'https://make.qfei.cn/design/',
};

const officialSources = new Set([
  'qfeius/make-platform-skills',
  'https://github.com/qfeius/make-platform-skills',
  'https://github.com/qfeius/make-platform-skills.git',
]);

function isGlobalInstallation(root) {
  const home = homedir();
  if (relative(home, root) === '') return true;
  try {
    return relative(realpathSync(home), root) === '';
  } catch {
    return false;
  }
}

function isOfficialSource(source) {
  return typeof source === 'string' && officialSources.has(source.toLowerCase());
}

function skillFiles(root, directory = root) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '.git' || entry.name === 'node_modules' ? [] : skillFiles(root, path);
    }
    return entry.isFile() ? [relative(root, path).split(sep).join('/')] : [];
  });
}

function matchesProjectLock(skill, expected) {
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) return false;
  // npx skills computes the project lock digest from sorted relative paths and file bytes.
  const hash = createHash('sha256');
  for (const path of skillFiles(skill).sort((first, second) => first.localeCompare(second))) {
    hash.update(path);
    hash.update(readFileSync(join(skill, path)));
  }
  return hash.digest('hex') === expected;
}

function installedChannel() {
  const script = realpathSync(fileURLToPath(import.meta.url));
  const skill = dirname(dirname(script));
  const skills = dirname(skill);
  const agents = dirname(skills);
  if (basename(skill) !== 'makeui' || basename(skills) !== 'skills' || basename(agents) !== '.agents') return;

  // Match the installer scope of this copy even when the caller is in another project.
  const root = dirname(agents);
  const global = isGlobalInstallation(root);
  const stateHome = process.env.XDG_STATE_HOME;
  if (global && stateHome && !isAbsolute(stateHome)) return;
  const lockPath = global
    ? join(stateHome ? join(stateHome, 'skills') : agents, '.skill-lock.json')
    : join(root, 'skills-lock.json');

  try {
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (!Number.isInteger(lock?.version) || lock.version < (global ? 3 : 1)) return;

    const record = lock.skills?.makeui;
    if (record?.sourceType !== 'github' || !isOfficialSource(record.source)) return;
    if (record.sourceUrl !== undefined && !isOfficialSource(record.sourceUrl)) return;
    if (record.skillPath !== undefined && record.skillPath !== 'skills/makeui/SKILL.md') return;
    if (record.ref !== 'beta' && record.ref !== 'main' && record.ref !== undefined) return;
    // A checked-out project lock can change independently of its installed files.
    if (!global && !matchesProjectLock(skill, record.computedHash)) return;

    // The default branch of the official source is main.
    return record.ref === 'beta' ? 'beta' : 'stable';
  } catch {
    return;
  }
}

function configuredChannel() {
  const result = spawnSync('makecli', ['settings', 'get', 'channel'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 3000,
  });
  return result.status === 0 && result.stdout.trim() === 'beta' ? 'beta' : 'stable';
}

const args = process.argv.slice(2);
let channel;
if (args.length === 0) {
  channel = installedChannel() ?? configuredChannel();
} else if (args.length === 2 && args[0] === '--channel' && Object.hasOwn(entries, args[1])) {
  channel = args[1];
} else {
  process.stderr.write('请使用 node resolve-makedesign-entry.mjs [--channel beta|stable]\n');
  process.exit(2);
}

process.stdout.write(entries[channel] + '\n');
