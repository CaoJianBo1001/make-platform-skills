import fs from 'node:fs';
import path from 'node:path';

// 仓库快照、单包安装和发布历史使用相同的路径段规则，不能按文件名子串排除。
const ignored = new Set([
  '.git',
  'node_modules',
  '.cache',
  '.tmp',
  '__pycache__',
  '.pytest_cache',
  '.DS_Store',
]);
export const ignoredEntry = (name) => ignored.has(name);
export const ignoredPath = (relative) => relative.split('/').some(ignoredEntry);

// 逐段查真实目录项，避免大小写不敏感的本机接受无法在 Linux 上解析的路径。
// 缓存只属于一次静态快照，不能复用于下次安装或修改后的目录。
export function exactEntry(root, relative, cache = new Map()) {
  if (!relative || path.isAbsolute(relative)) return;
  let directory = root;
  const parts = path.normalize(relative).split(path.sep);
  for (const [i, part] of parts.entries()) {
    if (ignoredEntry(part)) return;
    if (!cache.has(directory)) {
      const entries = fs.readdirSync(directory, { withFileTypes: true });
      cache.set(directory, new Map(entries.map((entry) => [entry.name, entry])));
    }
    const entry = cache.get(directory).get(part);
    if (i === parts.length - 1) return entry;
    if (!entry?.isDirectory()) return;
    directory = path.join(directory, part);
  }
}

// 仅普通文件参与快照。按需创建父目录，避免仅含缓存的目录产生空目录告警。
export function stageSkill(source, destination, report) {
  fs.mkdirSync(destination);
  function copy(dir, relative) {
    const names = fs.readdirSync(dir).sort();
    if (relative && !names.length) fs.mkdirSync(path.join(destination, relative), { recursive: true });
    for (const name of names) {
      if (ignoredEntry(name)) continue;
      const input = path.join(dir, name);
      const file = path.join(relative, name);
      const stat = fs.lstatSync(input);
      if (stat.isDirectory()) copy(input, file);
      else if (stat.isFile()) {
        const output = path.join(destination, file);
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.copyFileSync(input, output);
      } else report(stat.isSymbolicLink() ? 'unsupported_symlink' : 'unsupported_entry', file);
    }
  }
  copy(source, '');
}
