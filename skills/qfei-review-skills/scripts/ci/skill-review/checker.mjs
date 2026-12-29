// Shared qfei-review-skills checker. Keep source and CI snapshots in sync.
// The caller supplies a staged snapshot. No Git, package discovery, or evaluation of candidate code.
import fs from 'node:fs';
import path from 'node:path';
import { debuglog } from 'node:util';
import { exactEntry } from './installation.mjs';
import { load, CORE_SCHEMA } from './vendor/js-yaml-4.3.3.mjs';

const debug = debuglog('skill-review');

const SEVERITY_ORDER = {
  Critical: 0,
  Major: 1,
  Minor: 2,
};

const ALLOWED_FRONTMATTER_KEYS = new Set(['name', 'description', 'version', 'metadata']);
const ALLOWED_TOP_LEVEL = new Set(['SKILL.md', 'agents', 'references', 'scripts', 'assets']);
const REDUNDANT_FILES = new Set([
  'README.md',
  'CHANGELOG.md',
  'INSTALLATION_GUIDE.md',
  'QUICK_REFERENCE.md',
  'TODO.md',
  'NOTES.md',
]);
const TRIGGER_PATTERNS = [/\buse when\b/i, /\btrigger/i, /\bwhen\b/i, /适用/, /用于/, /触发/, /当.+时/];
const BOUNDARY_PATTERNS = [
  /\bdoes not\b/i,
  /\bdo not\b/i,
  /\bnot cover/i,
  /\bout of scope/i,
  /不负责/,
  /不覆盖/,
  /不适用/,
  /不要/,
  /交给/,
  /使用.+skill/,
];
const hasAnyPattern = (value, patterns) => patterns.some((pattern) => pattern.test(value));

const normalizeParagraph = (paragraph) =>
  paragraph
    .replace(/[`*_#>\[\](){},.;:!?，。；：！？、]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const extractTokens = (text) => {
  const asciiTokens = text.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? [];
  const chineseTokens = text.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  const stop = new Set([
    'when',
    'with',
    'from',
    'that',
    'this',
    'skill',
    'skills',
    'codex',
    'review',
    'using',
    'covers',
  ]);
  return new Set([...asciiTokens, ...chineseTokens].filter((token) => !stop.has(token)));
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const hasCrossReference = (text, relatedName) => {
  const normalizedText = text.toLowerCase();
  const names = [relatedName, relatedName.replaceAll('-', ' ')];
  return names.some((name) => {
    const normalizedName = name.toLowerCase();
    const pattern = new RegExp(`(^|[^a-z0-9-])${escapeRegex(normalizedName)}([^a-z0-9-]|$)`, 'i');
    return pattern.test(normalizedText);
  });
};

const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
const text = (file) => fs.readFileSync(file, 'utf8');

function resourceFiles(directory) {
  if (!stat(directory)?.isDirectory()) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return resourceFiles(file);
    return entry.isFile() ? [file] : [];
  });
}

// Scalar syntax used by the metadata in this repository, not a general YAML validator.
function scalar(content, key, topLevel = false) {
  const lines = content.split(/\r?\n/);
  const field = new RegExp('^( *)' + key + ':\\s*(.*)$');
  for (const [index, line] of lines.entries()) {
    const match = line.match(field);
    if (!match || (topLevel && match[1])) continue;
    const value = match[2].trim();
    if (/^[>|][-+]?\d?$/.test(value)) {
      const body = [];
      for (const next of lines.slice(index + 1)) {
        if (next.trim() && next.search(/\S/) <= match[1].length) break;
        if (next.trim()) body.push(next.trim());
      }
      return body.join(' ');
    }
    const quoted = value.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
    if (quoted) return quoted[2].trim();
    return value.replace(/(?:^|\s+)#.*$/, '').trim();
  }
  return '';
}

function parseFrontmatter(content) {
  const match = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const header = match?.[1] ?? '';
  const keys = [...header.matchAll(/^([a-zA-Z0-9_-]+):/gm)].map((m) => m[1]);
  return {
    header,
    keys,
    name: scalar(header, 'name', true),
    description: scalar(header, 'description', true),
    body: content.slice(match?.[0].length ?? 0),
  };
}

// A fenced sample must not advertise a resource or supply a handoff.
function prose(content) {
  let fence;
  return content
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/)
    .map((line) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
        return '';
      }
      if (!marker) return line;
      fence = marker[1];
      return '';
    })
    .join('\n');
}

function reviewRelatedSkills(targetDir, target, relatedDirs, add) {
  const targetName = path.basename(targetDir);
  const tokens = extractTokens(target.description);
  for (const relatedDir of relatedDirs) {
    const entry = path.join(relatedDir, 'SKILL.md');
    if (
      path.dirname(relatedDir) !== path.dirname(targetDir) ||
      !stat(relatedDir)?.isDirectory() ||
      !stat(entry)?.isFile()
    ) {
      add('Major', 'related-skill-missing-skill-md', '关联 Skill 缺少入口，无法核对职责。', relatedDir);
      continue;
    }
    const related = parseFrontmatter(text(entry));
    const peerTokens = extractTokens(related.description);
    const overlap = [...tokens].filter((token) => peerTokens.has(token));
    if (overlap.length < 8 || 2 * overlap.length < Math.min(tokens.size, peerTokens.size)) continue;
    const mentions = (skill, name) => hasCrossReference(skill.description + '\n' + prose(skill.body), name);
    if (!mentions(target, path.basename(relatedDir)) && !mentions(related, targetName)) {
      add(
        'Major',
        'related-skill-overlap-without-handoff',
        '两份描述的触发词重叠，未发现双方直接引用，请核对职责与交接。',
        relatedDir,
        overlap.slice(0, 12).join(', '),
      );
    }
  }
}

function reviewHeader({ header, keys, name, description }, directory, file, add) {
  if (!header) {
    add('Critical', 'frontmatter-missing', '入口缺少 YAML 元数据。', file);
    return;
  }
  if (!name) add('Critical', 'frontmatter-name-missing', '入口元数据缺少 name。', file);
  else {
    if (name !== directory)
      add(
        'Critical',
        'skill-name-folder-mismatch',
        '入口名称与目录名不一致。',
        file,
        `name=${name}, folder=${directory}`,
      );
    if (!/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(name))
      add(
        'Critical',
        'skill-name-invalid',
        '名称应为 2 到 64 位小写字母、数字和连字符，首尾不可为连字符。',
        file,
        name,
      );
  }
  if (!description)
    add('Critical', 'frontmatter-description-missing', '入口缺少 description，无法可靠判断何时触发。', file);
  else {
    if (description.length < 80)
      add(
        'Major',
        'description-too-short',
        '描述较短，请核对能力、触发场景及边界。',
        file,
        description.length + ' chars',
      );
    if (!hasAnyPattern(description, TRIGGER_PATTERNS))
      add('Major', 'description-missing-trigger', '描述中未识别到触发场景，请复核。', file);
    if (!hasAnyPattern(description, BOUNDARY_PATTERNS))
      add('Major', 'description-missing-boundary', '描述中未识别到排除项或职责边界，请复核。', file);
  }
  for (const key of keys)
    if (!ALLOWED_FRONTMATTER_KEYS.has(key))
      add('Major', 'frontmatter-nonstandard-key', '发现非标准元数据字段，请核对仓库约定。', file, key);
}

function reviewBody(body, file, add) {
  const count = body.trimEnd().split(/\r?\n/).length;
  if (count > 500)
    add('Major', 'skill-body-too-long', '入口正文超过 500 行，请核对能否按需加载。', file, count + ' lines');
  else if (count > 300)
    add(
      'Minor',
      'skill-body-long',
      '入口正文超过 300 行，请核对是否应拆分参考文档。',
      file,
      count + ' lines',
    );
  const paragraphs = prose(body)
    .toLowerCase()
    .split(/\n\s*\n/);
  const seen = new Set();
  for (const paragraph of paragraphs.map(normalizeParagraph)) {
    if (paragraph.length < 100) continue;
    if (seen.has(paragraph)) {
      add('Minor', 'duplicate-paragraph', '入口正文有重复段落。', file, paragraph.slice(0, 120));
      break;
    }
    seen.add(paragraph);
  }
  // Opposite modals alone are common in good guidance. Compare the action too.
  for (const paragraph of paragraphs) {
    const seenActions = new Map();
    const clauses = /(禁止|不要|不允许|必须|\b(?:must not|must|do not|never)\b)([^。！？；，.!?;,\n]+)/gu;
    for (const [, modal, phrase] of paragraph.matchAll(clauses)) {
      const action = normalizeParagraph(phrase);
      if (!action) continue;
      const required = modal === 'must' || modal === '必须';
      if (seenActions.has(action) && seenActions.get(action) !== required) {
        add(
          'Minor',
          'possible-conflicting-modals',
          '同一段落含动作相同的禁止和要求，请核对适用条件。',
          file,
          action.slice(0, 120),
        );
        return;
      }
      seenActions.set(action, required);
    }
  }
}

function reviewResources(dir, file, body, add) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const resource = path.join(dir, entry.name);
    if (entry.isFile() && REDUNDANT_FILES.has(entry.name))
      add('Major', 'redundant-doc-file', 'Skill 内有可能冗余的维护文档。', resource);
    else if (!ALLOWED_TOP_LEVEL.has(entry.name))
      add(
        entry.isDirectory() ? 'Minor' : 'Major',
        'unexpected-top-level-entry',
        '请确认非标准顶层内容是否需要随包分发。',
        resource,
      );
    if (entry.isDirectory() && ['references', 'scripts', 'assets'].includes(entry.name)) {
      files[entry.name] = resourceFiles(resource);
      if (!files[entry.name].length) add('Minor', 'empty-resource-directory', '资源目录为空。', resource);
    }
  }
  const relative = (f) => path.relative(dir, f).split(path.sep).join('/');
  const guides = new Map(
    (files.references ?? []).filter((f) => f.endsWith('.md')).map((f) => [relative(f), f]),
  );
  const instructions = prose(body);
  for (const [name, guide] of guides) {
    const advertised = new RegExp(
      '(?:^|[\\s(`<"\\[\'@])(?:\\./)?' + escapeRegex(name) + '(?=$|[^a-zA-Z0-9_./-])',
    );
    if (!advertised.test(instructions))
      add('Major', 'unlinked-reference', '请核对读者能否从入口发现该参考文档。', guide, name);
  }
  // Markdown hyperlinks and anchors belong to the full distribution checker.
  // For inline labels only compare exact paths against the inventory. Never dereference a label.
  const sources = [file, ...guides.values()].map((f) => [f, f === file ? instructions : prose(text(f))]);
  for (const [source, content] of sources) {
    const inline = /`@?(?:\.\/)?(references\/[\p{L}\p{N}_./-]+\.md)(?:#[^`\n]*)?`/gu;
    for (const name of new Set([...content.matchAll(inline)].map((match) => match[1]))) {
      if (!guides.has(name) && !name.split('/').includes('..'))
        add('Major', 'broken-local-reference', '行内指定的本地参考文件未出现在分发目录。', source, name);
    }
  }
  for (const script of files.scripts ?? []) {
    if (!/\.(?:[cm]?[jt]s|py|sh|bash|zsh)$/.test(script)) continue;
    const content = text(script);
    if (!content.trim()) {
      add('Major', 'empty-script', '脚本为空。', script);
      continue;
    }
    const direct = new RegExp('^\\s*(?:\\$\\s+)?\\./' + escapeRegex(relative(script)) + '(?:\\s|$)', 'm');
    if (direct.test(body) && (!content.startsWith('#!') || !(stat(script).mode & 0o111)))
      add('Minor', 'script-not-executable', '入口示例直接执行脚本，请核对解释器和执行位。', script);
  }
}

function reviewAgent(dir, name, add) {
  const file = path.join(dir, 'agents/openai.yaml');
  if (!exactEntry(dir, 'agents/openai.yaml')?.isFile()) {
    add('Minor', 'openai-yaml-missing', '共享 Skill 建议提供 agents/openai.yaml。', file);
    return;
  }
  const source = text(file);
  let config;
  try {
    config = load(source, { schema: CORE_SCHEMA });
  } catch {
    add('Major', 'openai-yaml-invalid', 'Agent 配置无法解析，请先核对 YAML 语法。', file);
    return;
  }
  const mapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!mapping(config) || (Object.hasOwn(config, 'interface') && !mapping(config.interface))) {
    add('Major', 'openai-yaml-invalid', '请核对 Agent 配置与 interface 的映射结构。', file);
    return;
  }
  const fields = config.interface ?? {};
  const short = fields.short_description;
  if (typeof short === 'string' && short.trim() && (short.trim().length < 25 || short.trim().length > 64))
    add(
      'Major',
      'openai-yaml-short-description-length',
      '请核对短描述是否为 25 到 64 个字符。',
      file,
      short.trim().length + ' chars',
    );
  // An optional prompt may be omitted. A declared one must be usable.
  if (!Object.hasOwn(fields, 'default_prompt')) return;
  const prompt = fields.default_prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    add('Major', 'openai-yaml-default-prompt-invalid', '已声明的默认提示必须为非空文本。', file);
  } else if (name && !new RegExp('(?<![$\\\\])\\$' + escapeRegex(name) + '(?![a-zA-Z0-9_-])').test(prompt)) {
    add('Major', 'openai-yaml-default-prompt-missing-skill', '默认提示中未发现完整的 Skill 调用名。', file);
  }
}

export function reviewSkill(skillDir, { relatedDirs = [] } = {}) {
  debug('checking packaged Skill');
  const targetDir = path.resolve(skillDir);
  const peers = [...new Set(relatedDirs.map((d) => path.resolve(d)))].filter((d) => d !== targetDir).sort();
  const findings = [];
  const add = (severity, code, message, file, evidence = null) =>
    findings.push({ severity, code, message, file, evidence });
  const entry = path.join(targetDir, 'SKILL.md');
  const directory = stat(targetDir);
  if (!directory) add('Critical', 'skill-dir-missing', 'Skill 目录不存在。', targetDir);
  else if (!directory.isDirectory())
    add('Critical', 'skill-dir-not-directory', '目标路径不是普通目录。', targetDir);
  else if (!exactEntry(targetDir, 'SKILL.md')?.isFile())
    add('Critical', 'skill-md-missing', '缺少必需的 SKILL.md。', entry);
  else {
    const parsed = parseFrontmatter(text(entry));
    reviewHeader(parsed, path.basename(targetDir), entry, add);
    reviewBody(parsed.body, entry, add);
    reviewResources(targetDir, entry, parsed.body, add);
    reviewAgent(targetDir, parsed.name, add);
    reviewRelatedSkills(targetDir, parsed, peers, add);
  }
  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.code.localeCompare(b.code, 'en') ||
      a.file.localeCompare(b.file, 'en'),
  );
  const summary = { Critical: 0, Major: 0, Minor: 0 };
  for (const finding of findings) summary[finding.severity]++;
  debug('mechanical review finished, %d signals', findings.length);
  return { skillDir: targetDir, relatedDirs: peers, findings, summary };
}
