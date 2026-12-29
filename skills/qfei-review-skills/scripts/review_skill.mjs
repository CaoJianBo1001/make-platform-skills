#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pinnedHistory, gitUnitSnapshot } from './ci/skill-review/releases.mjs';
import { unitSnapshot, assessVersions, versionExitCode } from './ci/skill-review/versioning.mjs';
import { fileURLToPath } from 'node:url';
import { debuglog } from 'node:util';
import { checkInstalledSkillLinks } from './check-installed-skill-links.mjs';
import { reviewSkill as inspect } from './ci/skill-review/checker.mjs';
import { preflightDistribution, reviewSnapshots } from './ci/skill-review/scan.mjs';
import { skillPolicy, newReviewSignals, policyContents } from './ci/skill-review/manifest.mjs';
import { exactEntry, stageSkill } from './ci/skill-review/installation.mjs';

const debug = debuglog('skill-review');
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const entry = (dir) => path.join(dir, 'SKILL.md');
const read = (file) => fs.readFileSync(file, 'utf8');
const actual = (dir) => (fs.existsSync(dir) ? fs.realpathSync(dir) : dir);
const rank = ['Critical', 'Major', 'Minor'];
const bySeverity = (a, b) =>
  rank.indexOf(a.severity) - rank.indexOf(b.severity) || a.code.localeCompare(b.code, 'en');

// Resolve only the roots the caller explicitly provided. Stage ordinary files in
// one temporary installation, even when the source directories are unrelated.
function stage(dir, to, issues) {
  const source = actual(dir);
  if (!stat(source)?.isDirectory()) return;
  stageSkill(source, to, (code, name) => {
    issues.push({
      severity: 'Major',
      code,
      message: '单元内部含未分发的特殊文件，需核对交付内容。',
      file: path.join(dir, name),
      evidence: name,
    });
  });
}

// Always compare the whole unit, including untracked assets and deletions.
function baseline(dir, baseDir) {
  if (baseDir) {
    const source = actual(path.resolve(baseDir));
    if (!stat(source)?.isDirectory() || !exactEntry(source, 'SKILL.md')?.isFile())
      throw Error('基线目录缺少可读取的 SKILL.md');
    return { source: 'explicit', snapshot: unitSnapshot(source, { make: false }) };
  }
  const files = gitUnitSnapshot(actual(dir));
  return files
    ? { source: 'HEAD', snapshot: unitSnapshot(files, { make: false }) }
    : { source: 'unavailable' };
}

function auditUnit(folder, dir, old, history, make) {
  const next = unitSnapshot(dir, { make });
  // Snapshot folder names can be arbitrary. Git release history is keyed by
  // the public Skill name, never by the name of a temporary directory.
  const name = next.name || folder;
  if (!make && !old?.declared && next.reason === 'missing') {
    return { ...assessVersions(new Map(), new Map()), status: 'incomplete', reason: 'no-version-contract' };
  }
  const report = assessVersions(
    old ? new Map([[name, old]]) : new Map(),
    new Map([[name, next]]),
    next.name ? history : null,
  );
  if (!next.name && report.status === 'pass') report.status = 'incomplete';
  // A missing baseline cannot prove this is a new unit or that it was bumped.
  if (!old) {
    report.baseline = 'unavailable';
    if (report.status !== 'fail') report.status = 'incomplete';
  }
  return report;
}

function inspectLinks(root, name, dirs, findings, pending) {
  const unresolved = new Map();
  checkInstalledSkillLinks(root, [name], {
    info() {},
    error(_msg, { reason, location, target }) {
      if (!location) throw Error('无法完成分发目录链接检查');
      const split = location.lastIndexOf(':');
      const rel = location.slice(0, split);
      const info = {
        file: path.join(dirs.get(name), path.relative(name, rel)),
        line: Number(location.slice(split + 1)),
        evidence: target,
      };
      if (reason === 'missing_link_target') {
        const resource = decodeURIComponent(target.split(/[?#]/, 1)[0]);
        const owner = path.normalize(path.join(path.dirname(rel), resource)).split(path.sep)[0];
        if (!dirs.has(owner) || (owner !== name && !stat(entry(path.join(root, owner)))?.isFile())) {
          if (!unresolved.has(owner)) {
            const group = {
              ...info,
              code: 'peer-not-provided',
              unit: owner,
              references: [],
              message: '关联单元 ' + owner + ' 不可用，请补充 --related 或对照完整仓库。',
            };
            unresolved.set(owner, group);
            pending.push(group);
          }
          unresolved.get(owner).references.push(info);
          return;
        }
      }
      findings.push({
        ...info,
        severity: 'Major',
        code: reason,
        message:
          reason === 'missing_link_anchor' ? '引用的 Markdown 锚点不存在。' : '安装目录中的链接未通过校验。',
      });
    },
  });
}

export function reviewSkill(skillDir, { relatedDirs = [], baseDir, history, make = false } = {}) {
  debug('starting single Skill review');
  const target = path.resolve(skillDir);
  const peers = [...new Set(relatedDirs.map((p) => path.resolve(p)))].filter((p) => p !== target);
  const name = path.basename(target);
  if (!name) throw Error('目标必须是具体 Skill 目录');
  const dirs = new Map([[name, target]]);
  for (const peer of peers) {
    const key = path.basename(peer);
    if (!key || dirs.has(key)) throw Error('待评审单元的目录名重复或无效');
    dirs.set(key, peer);
  }
  const fields = { ...skillPolicy, skillDir: target, relatedDirs: peers };
  if (!stat(actual(target))?.isDirectory() || !exactEntry(actual(target), 'SKILL.md')?.isFile()) {
    const result = inspect(actual(target));
    return { ...result, ...fields, pending: [], baseline: 'unavailable' };
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qfei-skill-'));
  try {
    const findings = [],
      pending = [];
    for (const [unit, dir] of dirs) stage(dir, path.join(root, unit), findings);
    const dir = path.join(root, name);
    const report = inspect(dir, { relatedDirs: peers.map((peer) => path.join(root, path.basename(peer))) });
    for (const item of report.findings) {
      const [unit, ...parts] = path.relative(root, item.file).split(path.sep);
      findings.push({ ...item, file: path.join(dirs.get(unit), ...parts) });
    }
    inspectLinks(root, name, dirs, findings, pending);
    const old = baseline(target, baseDir);
    const versions = auditUnit(name, dir, old.snapshot, history, make);
    for (const row of versions.checks) {
      for (const issue of row.issues) {
        findings.push({
          severity: issue.level === 'warning' ? 'Minor' : 'Major',
          code: issue.code === 'VER-005' ? 'frontmatter-version-metadata-deleted' : issue.code,
          rule: issue.code,
          message: issue.message,
          file: entry(target),
          evidence: (row.before ?? '无') + ' → ' + (row.after ?? '无有效版本'),
        });
      }
    }
    findings.sort(bySeverity);
    const summary = { Critical: 0, Major: 0, Minor: 0 };
    for (const item of findings) summary[item.severity]++;
    debug('single Skill finished with %d signals and %d unresolved links', findings.length, pending.length);
    return { ...fields, baseline: old.source, findings, pending, summary, versions };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function distributionPolicy(root) {
  const dir = path.join(root, 'ci'),
    file = path.join(dir, 'contracts.yml');
  if (!stat(dir)) return;
  if (!stat(dir).isDirectory()) throw Error('ci 目录不可用');
  if (!stat(file)) return;
  if (!stat(file).isFile()) throw Error('无法读取分发清单');
  const policy = JSON.parse(read(file));
  if (policy.version !== 1 || !policy.distribution) throw Error('不支持该清单，请核对版本及 distribution');
  return policy.distribution;
}

export function compareRepositories(base, candidate, history = null) {
  debug('starting repository comparison');
  const [before, after] = [base, candidate].map((p) => actual(path.resolve(p)));
  if (![before, after].every((parent) => stat(path.join(parent, 'skills'))?.isDirectory())) {
    throw Error('请提供两个均含有真实 skills 目录的完整仓库快照');
  }
  const policy = distributionPolicy(before);
  const proposed = distributionPolicy(after);
  const verification = {
    declarationProblems: proposed
      ? preflightDistribution(policy ?? {}, proposed, after)
      : policy
        ? ['ci/contracts.yml missing in candidate']
        : [],
    distributionPolicy: policy ? 'baseline' : 'unavailable',
    semanticReview: 'not-run',
    behaviorTests: 'not-run',
  };
  const { review, distribution } = reviewSnapshots(before, after, policy ?? {}, history);
  if (!review.before.length || !review.after.length) throw Error('未发现可对照的 Skill 入口');
  const prior = new Set(distribution.before.issues.map((x) => x.id));
  const current = new Set(distribution.after.issues.map((x) => x.id));
  const links = {
    added: distribution.after.issues.filter((item) => !prior.has(item.id)),
    existing: distribution.after.issues.filter((item) => prior.has(item.id)),
    fixed: distribution.before.issues.filter((item) => !current.has(item.id)),
  };
  return { review, distribution, links, verification };
}

export function formatHuman(report) {
  const lines = ['### ' + skillPolicy.engine + ' 机械检查', ''];
  if (report.review) {
    const { review, links } = report;
    lines.push(
      report.verification.distributionPolicy === 'baseline'
        ? '已核对基线分发清单。'
        : '没有基线分发清单，已核对实际目录、链接及可用的候选声明。',
      ...report.verification.declarationProblems.map((item) => '候选分发声明待处理 ' + item),
      '语义评审与行为测试尚未执行。',
      '受影响单元 ' + (review.affected.join('、') || '没有检测到相关改动'),
      '新增机械线索 ' +
        newReviewSignals(review).length +
        ' 项，延续 ' +
        review.existing.length +
        ' 项，消失 ' +
        review.fixed.length +
        ' 项。',
    );
    for (const row of newReviewSignals(review)) lines.push('- ' + row.file + ' · ' + row.code);
    lines.push(
      '分发问题新增 ' +
        links.added.length +
        ' 项，既有 ' +
        links.existing.length +
        ' 项，已消除 ' +
        links.fixed.length +
        ' 项。',
    );
    for (const row of links.added) lines.push('- ' + row.location + ' · ' + row.reason + ' · ' + row.target);
  } else {
    lines.push(
      '目标 ' + report.skillDir,
      '版本对照 ' + report.baseline,
      '关联单元 ' + (report.relatedDirs.join('、') || '无'),
    );
    for (const row of [...report.findings, ...report.pending]) {
      lines.push(
        '- ' +
          (row.severity ?? '待核验') +
          ' · ' +
          row.code +
          ' · ' +
          row.file +
          (row.line ? ':' + row.line : '') +
          ' · ' +
          row.message +
          (row.references
            ? ' 共 ' + row.references.length + ' 处引用。'
            : row.evidence
              ? ' ' + row.evidence
              : ''),
      );
    }
    lines.push(
      rank.map((k) => k + ' ' + report.summary[k]).join(' / ') + ' · 待核验 ' + report.pending.length,
    );
  }
  const versions = report.review?.versions ?? report.versions;
  if (versions) {
    lines.push(
      '版本核验 ' +
        versions.status +
        ' · 错误 ' +
        versions.errors +
        ' · 提醒 ' +
        versions.warnings +
        ' · 发布历史 ' +
        versions.history.status,
    );
    for (const row of versions.checks) {
      lines.push(
        '- ' +
          row.unit +
          ' · ' +
          (row.before ?? '无') +
          ' → ' +
          (row.after ?? '无有效版本') +
          ' · ' +
          row.changed.length +
          ' 个文件',
      );
      if (report.review) for (const issue of row.issues) lines.push('  ' + issue.code + ' ' + issue.message);
    }
    for (const file of versions.unresolved ?? []) lines.push('待核验入口或特殊文件 ' + file);
    if (versions.reason === 'no-version-contract') lines.push('未声明版本约定，未启用 Make 强制规则。');
    if (versions.history.status === 'unavailable') lines.push('缺少完整发布历史，VER-007 尚未核验。');
  }
  lines.push('机械线索供复核，合并归因还需同输入对照和可达性证据。');
  return lines.join(os.EOL) + os.EOL;
}

function main(argv) {
  const json = argv.includes('--json'),
    check = argv.includes('--check');
  const args = argv.filter((a) => !['--json', '--check'].includes(a));
  if (args.length === 1 && args[0] === '--rules' && !check) {
    console.log(JSON.stringify({ ...skillPolicy, ...policyContents }, null, 2));
    return;
  }
  const take = () => {
    const value = args.shift();
    if (!value || value.startsWith('--')) throw Error('缺少路径或参数，请查看 SKILL.md 中的调用方式。');
    return value;
  };
  const pair = args[0] === '--compare';
  if (pair) args.shift();
  const target = take(),
    candidate = pair ? take() : null;
  const options = { relatedDirs: [] };
  let repo;
  const pins = [];
  while (args.length) {
    const flag = args.shift();
    if (!pair && flag === '--related') options.relatedDirs.push(take());
    else if (!pair && flag === '--base' && !options.baseDir) options.baseDir = take();
    else if (!pair && flag === '--make') options.make = true;
    else if (flag === '--history' && !repo) repo = path.resolve(take());
    else if (flag === '--channel') pins.push(take());
    else throw Error('无法识别或重复的选项');
  }
  options.history = pinnedHistory(repo, pins);
  const result = pair
    ? compareRepositories(target, candidate, options.history)
    : reviewSkill(target, options);
  if (check) process.exitCode = versionExitCode(result.review?.versions ?? result.versions);
  process.stdout.write(json ? JSON.stringify(result, null, 2) + '\n' : formatHuman(result));
}

if (process.argv[1] && actual(process.argv[1]) === actual(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error('[qfei-review-skills] 检查未完成', error.message);
    process.exitCode = 2;
  }
}
