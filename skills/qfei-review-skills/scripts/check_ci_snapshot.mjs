#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { exactEntry, ignoredEntry } from './ci/skill-review/installation.mjs';

// Compare the complete distribution without importing the checkout or following
// links. New rules and reference files participate without a second manifest.
function inventory(root, errors) {
  const files = new Map();
  function visit(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (ignoredEntry(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) files.set(file, path.join(root, file));
      else errors.push('不支持链接或特殊文件 ' + file);
    }
  }
  visit('');
  return files;
}

function verify(root) {
  const unit = 'skills/qfei-review-skills';
  console.log('[qfei-review-skills] 核对完整分发目录 ' + unit);
  if (!exactEntry(root, unit)?.isDirectory()) {
    console.error('[qfei-review-skills] 缺少真实目录 ' + unit);
    process.exitCode = 1;
    return;
  }
  const errors = [];
  const installed = inventory(path.dirname(import.meta.dirname), errors);
  const repository = inventory(path.join(root, unit), errors);
  for (const file of [...new Set([...installed.keys(), ...repository.keys()])].sort()) {
    const a = installed.get(file);
    const b = repository.get(file);
    if (!a || !b) errors.push((a ? '仓库缺少 ' : '安装版缺少 ') + file);
    else if (!fs.readFileSync(a).equals(fs.readFileSync(b))) errors.push('内容不一致 ' + file);
    else if (Boolean(fs.statSync(a).mode & 0o111) !== Boolean(fs.statSync(b).mode & 0o111))
      errors.push('执行权限不一致 ' + file);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('[qfei-review-skills] 分发文件一致，共 ' + installed.size + ' 个文件。');
}

try {
  if (process.argv.length !== 3) throw Error('用法 check_ci_snapshot.mjs <仓库根目录>');
  verify(fs.realpathSync(process.argv[2]));
} catch (error) {
  console.error('[qfei-review-skills] 校验未完成', error.message);
  process.exitCode = 2;
}
