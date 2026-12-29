#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageSkill } from './ci/skill-review/installation.mjs';
import { checkInstalledSkillLinks, linksIn } from './check-installed-skill-links.mjs';

const skillNames = [
  'makeui',
  'make-app-permission',
  'make-app-service',
  'make-app-analytics',
  'make-app-auth',
  'make-app-actions',
  'make-app-approval',
  'makedsl',
  'make-app-filter',
  'make-app-sort',
  'make-app-group',
  'make-ai-assistant',
  'make-app-runtime',
  'make-app-observability',
  'make-env-setup',
  'canvas-table-integration',
];

const [sourceSkillsRootArg, installedSkillsRootArg] = process.argv.slice(2);

if (!sourceSkillsRootArg || !installedSkillsRootArg) {
  console.error(
    'usage: node check-installed-make-platform-skills-sync.mjs <source-skills-dir> <installed-skills-dir>',
  );
  process.exitCode = 2;
} else {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const skillChecker = path.join(
    scriptDir,
    '..',
    'skills',
    'make-app-permission',
    'scripts',
    'check-installed-skill-sync.mjs',
  );
  const sourceSkillsRoot = path.resolve(sourceSkillsRootArg);
  const installedSkillsRoot = path.resolve(installedSkillsRootArg);
  let hasFailure = false;

  for (const skillName of skillNames) {
    const result = spawnSync(
      process.execPath,
      [
        skillChecker,
        path.join(sourceSkillsRoot, skillName),
        path.join(installedSkillsRoot, skillName),
      ],
      { encoding: 'utf8' },
    );
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    hasFailure ||= result.status !== 0;
  }

  if (hasFailure || !checkAgentInstallation(installedSkillsRoot)) {
    console.error('installed Make platform skills sync: FAIL');
    process.exitCode = 1;
  } else {
    console.log('installed Make platform skills sync: PASS');
  }
}

// 只补入受检文档直接引用的、本 Agent 已安装的依赖。它们未必在源仓库中。
// 路径可达性、大小写和锚点仍由原检查器在安装快照上统一判断。
function referencedPeers(snapshot, installedNames) {
  const peers = new Set();
  for (const file of fs.readdirSync(snapshot, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.md$/i.test(file.name)) continue;
    const document = fs.readFileSync(path.join(file.parentPath, file.name), 'utf8');
    for (const { href } of linksIn(document)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) continue;
      let resource;
      try {
        resource = decodeURIComponent(href.split(/[?#]/, 1)[0]);
      } catch {
        continue; // 原检查器会报告 invalid_link_encoding 和文件行号。
      }
      const target = path.resolve(file.parentPath, resource);
      const [name] = path.relative(snapshot, target).split(path.sep);
      if (installedNames.has(name) && !skillNames.includes(name)) peers.add(name);
    }
  }
  return peers;
}

// makecli 的顶层安装入口可以是软链接。不能直接改查链接目标的父目录，
// 否则会误用当前 Agent 没有安装的关联 Skill。
function checkAgentInstallation(installed) {
  let snapshot;
  try {
    console.info('installed skill links: checking installation snapshot');
    const names = new Set(fs.readdirSync(installed));
    snapshot = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-skill-links-'));
    // 受检包的特殊文件已由同步检查拒绝。依赖包也只复制普通文件，避免跟随包内软链。
    const stage = name => stageSkill(path.join(installed, name), path.join(snapshot, name), () => {});
    for (const name of skillNames) {
      if (!names.has(name)) {
        console.error('installed skill links: missing installed skill', name);
        return false;
      }
      stage(name);
    }
    for (const name of referencedPeers(snapshot, names)) {
      if (fs.statSync(path.join(installed, name), { throwIfNoEntry: false })?.isDirectory()) stage(name);
    }
    return checkInstalledSkillLinks(snapshot, skillNames);
  } catch (error) {
    console.error('installed skill links: snapshot failed', error.code);
    return false;
  } finally {
    if (snapshot) fs.rmSync(snapshot, { recursive: true, force: true });
  }
}
