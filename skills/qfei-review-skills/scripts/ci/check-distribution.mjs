import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { debuglog } from 'node:util';
import { checkInstalledSkillLinks } from '../check-installed-skill-links.mjs';
import { exactEntry, ignoredEntry, stageSkill } from './skill-review/installation.mjs';

const debug = debuglog('distribution');
const entryPath = (unit) => `skills/${unit}/SKILL.md`;

export function validatePolicy(policy) {
  const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const validText = (text) => typeof text === 'string' && text.trim().length > 0;
  const unit = (name) => validText(name) && !['.', '..'].includes(name) && !/[/\\]/.test(name);
  const list = (items, valid) => Array.isArray(items) && items.every(valid);
  if (
    !isRecord(policy) ||
    Object.keys(policy).some((key) => !['requiredUnits', 'requiredAssets', 'dependencies'].includes(key))
  ) {
    throw new TypeError('distribution 仅支持 requiredUnits、requiredAssets 和 dependencies');
  }
  const { requiredUnits = [], requiredAssets = [], dependencies = {} } = policy;
  if (
    !list(requiredUnits, unit) ||
    !list(requiredAssets, validText) ||
    !isRecord(dependencies) ||
    !Object.entries(dependencies).every(([name, providers]) => unit(name) && list(providers, unit))
  ) {
    throw new TypeError('distribution 的单元、文件或依赖声明格式错误');
  }
  return { requiredUnits, requiredAssets, dependencies };
}

function issueCollector() {
  const issues = [];
  const counts = new Map();
  function report(reason, location, target) {
    // 同一文件中相同失效链接按出现次数区分，空行和无关段落不参与对比。
    const key = JSON.stringify([reason, location.replace(/:\d+$/, ''), target]);
    const occurrence = (counts.get(key) ?? 0) + 1;
    counts.set(key, occurrence);
    const id = createHash('sha256').update(key).update(`#${occurrence}`).digest('hex');
    issues.push({ id, location, reason, target });
  }
  return { issues, report };
}

function declaredName(content) {
  const header = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const name = header?.match(/^name:[ \t]*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^#\r\n]*))/m);
  return (name?.[1] ?? name?.[2] ?? name?.[3] ?? '').trim();
}

function stageUnits(source, installed, report) {
  fs.mkdirSync(installed);
  const units = [];
  const names = new Set();
  for (const unit of fs.readdirSync(source).sort()) {
    if (ignoredEntry(unit)) continue;
    const directory = path.join(source, unit);
    const stat = fs.lstatSync(directory);
    const relative = `skills/${unit}`;
    if (!stat.isDirectory()) {
      if (stat.isSymbolicLink()) report('unsupported_symlink', relative, relative);
      else if (!stat.isFile() || unit.endsWith('.md')) report('unsupported_entry', relative, relative);
      continue;
    }
    // 入口被删除的目录不可安装，其中残留的参考文件也不能满足其他单元的依赖。
    const location = entryPath(unit);
    const entry = exactEntry(directory, 'SKILL.md');
    if (!entry?.isFile()) {
      report(entry?.isSymbolicLink() ? 'unsupported_symlink' : 'missing_entry', location, unit);
      continue;
    }
    const destination = path.join(installed, unit);
    stageSkill(directory, destination, (reason, file) => {
      const location = relative + '/' + file.split(path.sep).join('/');
      report(reason, location, location);
    });
    units.push(unit);
    const name = declaredName(fs.readFileSync(path.join(destination, 'SKILL.md'), 'utf8'));
    if (!name) report('missing_name', location, unit);
    else if (names.has(name)) report('duplicate_name', location, name);
    else names.add(name);
  }
  return units;
}

function checkDeclarations(directory, units, policy, report) {
  const { requiredUnits, requiredAssets, dependencies } = policy;
  for (const unit of new Set([...requiredUnits, ...Object.keys(dependencies)])) {
    if (!units.includes(unit)) report('missing_unit', entryPath(unit), unit);
  }
  for (const [consumer, providers] of Object.entries(dependencies)) {
    for (const provider of providers) {
      if (!units.includes(provider)) report('missing_dependency', entryPath(consumer), provider);
    }
  }
  const cache = new Map();
  for (const asset of requiredAssets) {
    const parts = asset.split('/');
    if (
      parts[0] !== 'skills' ||
      parts.length < 3 ||
      asset.includes('\\') ||
      parts.some((part) => !part || part === '..' || part === '.')
    ) {
      report('invalid_asset_path', 'ci/contracts.yml', asset);
    } else if (!units.includes(parts[1]) || !exactEntry(directory, parts.join(path.sep), cache)?.isFile()) {
      report('missing_asset', asset, asset);
    }
  }
}

function scanLinks(installed, units, report) {
  let documents;
  // 全部消费方都参加扫描，即使本次只改了提供方标题或删除了资产。
  checkInstalledSkillLinks(installed, units, {
    info(_message, detail) {
      if (Number.isInteger(detail.documents)) documents = detail.documents;
    },
    error(_message, { reason, location, target }) {
      if (!location) throw new Error(`分发链接检查未能完成 (${reason})`);
      report(reason, `skills/${location}`, target);
    },
  });
  if (documents === undefined) throw new Error('分发链接检查未返回文档统计');
  return documents;
}

/** 在一次性安装布局检查仓库快照。requiredUnits 是最低保留清单，新增单元自动参与扫描。 */
export function checkDistribution(root, policy = {}, inspectInstalled) {
  debug('checking distribution');
  if (!path.isAbsolute(root)) throw new TypeError('root 必须为仓库根绝对路径');
  const declarations = validatePolicy(policy);
  const source = path.join(root, 'skills');
  const stat = fs.lstatSync(source, { throwIfNoEntry: false });
  const { issues, report } = issueCollector();
  if (!stat?.isDirectory()) {
    debug('skills root unavailable');
    report(stat?.isSymbolicLink() ? 'unsupported_symlink' : 'missing_skills_root', 'skills', 'skills');
    return { units: [], documents: 0, issues };
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'make-distribution-'));
  try {
    const installed = path.join(directory, 'skills');
    const units = stageUnits(source, installed, report);
    if (!units.length) report('empty_distribution', 'skills', 'skills');
    checkDeclarations(directory, units, declarations, report);
    const documents = scanLinks(installed, units, report);
    // Keep the Skill checker inside the exact same disposable, symlink-free distribution.
    inspectInstalled?.(installed, [...units]);
    debug('checked %d units, %d documents, %d issues', units.length, documents, issues.length);
    return { units, documents, issues };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
