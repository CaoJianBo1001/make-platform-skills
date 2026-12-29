import fs from 'node:fs';
import path from 'node:path';
import { exactEntry, ignoredEntry } from './ci/skill-review/installation.mjs';

const blank = (value) => value.replace(/[^\r\n]/g, ' ');

// Markdown 的制表符前进到下一个四列边界，列表标记后的空白也按实际列计算。
function advance(column, spaces) {
  for (const ch of spaces) column += ch === '\t' ? 4 - (column % 4) : 1;
  return column;
}

const listMarker = /^([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const heading = /^#{1,6}(?:\s|$)/;
const separator = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const fenceStart = /^(`{3,}|~{3,})(.*)$/;

const startsBlock = (text) => [/^>/, listMarker, heading, separator, fenceStart].some((pattern) => pattern.test(text));

const withoutCodeBlocks = (content) => {
  let fence;
  let boundary = true;
  let emptyItem = false;
  // 列表记录相对于父级的正文缩进。引用前的可选空格每行重新计算。
  const containers = [];
  return content.replace(/<!--[\s\S]*?-->/g, blank).split(/(?<=\n)/).map((line) => {
    const body = line.replace(/\r?\n$/, '');
    const spaces = body.match(/^[ \t]*/)[0];
    let column = advance(0, spaces);
    let text = body.slice(spaces.length);
    let base = 0;
    function enterQuote() {
      const padding = text.match(/^>([ \t]*)/)[1];
      base = column + 1 + (padding ? 1 : 0);
      column = advance(column + 1, padding);
      text = text.slice(1 + padding.length);
    }

    let depth = 0;
    for (const width of containers) {
      if (width === 'quote') {
        if (column >= base + 4 || !text.startsWith('>')) break;
        enterQuote();
      } else {
        if (text && column < base + width) break;
        base += width;
      }
      depth++;
    }
    if (depth < containers.length) {
      // 普通段落可省略容器前缀。新块结束引用或列表，编号不再受前一段落限制。
      if (!boundary && text && (column >= base + 4 || !startsBlock(text))) return line;
      containers.length = depth;
      fence = undefined;
      emptyItem = false;
      boundary = true;
    }
    if (!text) {
      // 空列表项只可在紧邻的下一行开始正文。
      if (emptyItem) containers.pop();
      emptyItem = false;
      boundary = true;
      return blank(line);
    }
    emptyItem = false;
    if (fence) {
      const close = text.match(/^(`+|~+)[ \t]*$/);
      if (column < base + 4 && close?.[1].startsWith(fence)) fence = undefined;
      return blank(line);
    }
    while (column < base + 4 && !separator.test(text)) {
      if (text.startsWith('>')) {
        enterQuote();
        containers.push('quote');
        boundary = true;
        if (!text) return blank(line);
        continue;
      }
      const marker = text.match(listMarker);
      // 打断已有段落新开有序列表时起始编号必须为 1；同级换项不受此限制。
      if (!marker || (!boundary && /^\d/.test(marker[1]) && !/^1[.)]$/.test(marker[1]))) break;
      // 空标记不能打断段落。紧跟正文的单独短横线是 Setext 标题下划线。
      if (!boundary && marker[0].length === text.length) {
        boundary = marker[1] === '-';
        return line;
      }
      const end = column + marker[1].length;
      column = advance(end, marker[2]);
      text = text.slice(marker[0].length);
      // 标记后超过四列的空白中仅一列归标记，其余可构成缩进代码。
      const contentColumn = column > end && column <= end + 4 ? column : end + 1;
      containers.push(contentColumn - base);
      base = contentColumn;
      boundary = true;
      if (!text) {
        emptyItem = true;
        return blank(line);
      }
    }
    const indent = column - base;
    if (boundary && indent >= 4) return blank(line);
    const open = indent < 4 && text.match(fenceStart);
    if (open && (open[1][0] !== '`' || !open[2].includes('`'))) {
      fence = open[1];
      boundary = true;
      return blank(line);
    }
    boundary = indent < 4 && (heading.test(text) || separator.test(text));
    // 引用定义和标题也以当前列表正文为基准，保留原始换行和行号。
    return ' '.repeat(indent) + text + line.slice(body.length);
  }).join('');
};
const visibleLinks = (content) => withoutCodeBlocks(content)
  .replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, blank);

const referenceKey = (label) => label.trim().replace(/\s+/gu, ' ').toLowerCase();

const unescapeDestination = (value) => value.replace(/\\([!-/:-@[-`{-~])/g, '$1');

// 目标中的圆括号需要成对，转义字符和尖括号内的内容不计入深度。
// 只接受完整的目的地和可选标题，避免把不完整的 Markdown 截成文件名。
function inlineDestination(content, open) {
  let i = open + 1;
  function take(pattern) {
    pattern.lastIndex = i;
    const value = pattern.exec(content)?.[0] ?? '';
    i += value.length;
    return value;
  }
  const spaces = () => take(/[ \t]*(?:\r?\n[ \t]*)?/y);
  spaces();
  let href;
  if (content[i] === '<') {
    const enclosed = take(/<(?:\\.|[^<>\\\r\n])*>/y);
    if (!enclosed) return;
    href = enclosed.slice(1, -1);
  } else {
    const start = i;
    let depth = 0;
    for (; i < content.length && !/\s/.test(content[i]); i++) {
      if (content[i] === '\\' && /[()\\]/.test(content[i + 1])) i++;
      else if (content[i] === '(') depth++;
      else if (content[i] === ')') {
        if (!depth) break;
        depth--;
      }
    }
    if (depth) return;
    href = content.slice(start, i);
  }
  if (spaces() && content[i] !== ')') {
    if (!take(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))/y)) return;
    spaces();
  }
  if (content[i] === ')') return { href, end: i + 1 };
}

function referenceDestination(content, references, start, close) {
  if (!references.size) return;
  const suffix = /\[((?:\\.|[^[\]\\\r\n])*)\]/y;
  suffix.lastIndex = close + 1;
  const reference = suffix.exec(content);
  const label = reference?.[1] || content.slice(start, close);
  const href = references.get(referenceKey(label));
  if (href !== undefined) return { href, end: close + 1 + (reference?.[0].length ?? 0) };
}

export const linksIn = (source) => {
  const references = new Map();
  const content = visibleLinks(source).replace(
    /^ {0,3}\[((?:\\.|[^[\]\\\r\n])+)\]:[ \t]*(?:\r?\n[ \t]*)?(?:<([^>\r\n]*)>|([^\s]+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^\)\r\n]*\)))?[ \t]*\r?$/gm,
    (definition, label, enclosed, plain) => {
      const key = referenceKey(label);
      if (!references.has(key)) references.set(key, enclosed ?? plain);
      return blank(definition);
    },
  );
  const links = [];
  const labels = [];
  const blankLine = /[ \t]*\r?\n/y;
  let line = 1;
  let consumed = 0;
  let lastLink = -1;
  // 图像可作链接的标签。普通链接不能包裹另一条链接。
  for (const { 0: token, index } of content.matchAll(/\\.|!?\[|\]|\n/g)) {
    if (token === '\n') {
      line++;
      blankLine.lastIndex = index + 1;
      if (labels.length && blankLine.test(content)) labels.length = 0;
      continue;
    }
    if (index < consumed || token.startsWith('\\')) continue;
    if (token.endsWith('[')) {
      labels.push({ start: index + token.length, line, image: token === '![' });
      continue;
    }
    const label = labels.pop();
    if (!label || (!label.image && label.start < lastLink)) continue;
    const inline = content[index + 1] === '(' ? inlineDestination(content, index + 1) : undefined;
    const target = inline ?? referenceDestination(content, references, label.start, index);
    if (!target) continue;
    consumed = target.end;
    if (!label.image) lastLink = label.start;
    links.push({ href: unescapeDestination(target.href), line: label.line });
  }
  return links;
};

const headingSlug = (heading) => heading
  .replace(/<[^>]*>/g, '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
  .replace(/\s/g, '-');

const anchorsIn = (content) => {
  const text = withoutCodeBlocks(content);
  const anchors = new Set();
  const headings = new Set();
  for (const match of text.matchAll(/^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/gm)) {
    const base = headingSlug(match[1]);
    let slug = base;
    let suffix = 0;
    while (headings.has(slug)) slug = `${base}-${++suffix}`;
    headings.add(slug);
    anchors.add(slug);
  }
  for (const match of text.matchAll(/<(?:a|[a-z][\w-]*)\b[^>]*\b(?:id|name)=["']([^"']+)["'][^>]*>/gi)) {
    anchors.add(match[1]);
  }
  return anchors;
};

const markdownFiles = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => {
    if (ignoredEntry(entry.name)) return [];
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(target);
    return entry.isFile() && /\.md$/i.test(entry.name) ? [target] : [];
  });

/** 维护期检查安装布局；不依赖仓库根 README、个人路径或全局 Agent 配置。 */
export const checkInstalledSkillLinks = (installedRoot, skillNames, logger = console) => {
  logger.info('installed skill links: checking', { skills: skillNames.length });
  const root = path.resolve(installedRoot);
  let files;
  try {
    files = skillNames.flatMap((name) => {
      const skill = path.join(root, name);
      return fs.existsSync(skill) ? markdownFiles(skill) : [];
    });
  } catch {
    logger.error('installed skill links: FAIL', { reason: 'read_failed' });
    return false;
  }

  const issues = [];
  const entries = new Map();
  const anchorCache = new Map();
  try {
    for (const file of files) {
      for (const { href, line } of linksIn(fs.readFileSync(file, 'utf8'))) {
        const location = `${path.relative(root, file)}:${line}`;
        const issue = (reason) => issues.push({ location, target: href, reason });
        if (/^file:/i.test(href)) {
          issue('non_portable_file_url');
          continue;
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) continue;
        let resource;
        let anchor;
        try {
          const [pathname, fragment = ''] = href.split('#', 2);
          resource = decodeURIComponent(pathname.split('?', 1)[0]);
          anchor = decodeURIComponent(fragment);
        } catch {
          issue('invalid_link_encoding');
          continue;
        }
        const target = resource ? path.resolve(path.dirname(file), resource) : file;
        const relative = path.relative(root, target);
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
          issue('outside_skills_root');
        } else if (relative && !exactEntry(root, relative, entries)) {
          issue('missing_link_target');
        } else if (anchor && /\.md$/i.test(target)) {
          if (!anchorCache.has(target)) anchorCache.set(target, anchorsIn(fs.readFileSync(target, 'utf8')));
          if (!anchorCache.get(target).has(anchor)) issue('missing_link_anchor');
        }
      }
    }
  } catch {
    logger.error('installed skill links: FAIL', { reason: 'read_failed' });
    return false;
  }

  for (const issue of issues) logger.error('installed skill link: FAIL', issue);
  logger.info(`installed skill links: ${issues.length ? 'FAIL' : 'PASS'}`, {
    documents: files.length, issues: issues.length,
  });
  return issues.length === 0;
};
