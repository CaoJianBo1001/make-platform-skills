// Bounded, source-only links. Do not execute imports from the audited project.
import path from 'node:path';
import { closingIndex, codeMask, escapePattern, identifier, parseCall, splitTopLevel, unwrap } from './permission-source-expressions.mjs';

// Parse the named clause once. Each consumer keeps its own restrictions on
// aliases, relative paths, unique targets and top-level platform imports.
export function namedImports(source, mask = codeMask(source)) {
  return [...source.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*(['"])([^'"]+)\2/g)]
    .filter(m => mask.startsWith('import', m.index))
    .map(m => ({ index: m.index, specifier: m[3], names: m[1].split(',').map(part => part.trim()) }));
}

export function importedSource(sources, files, owner, name) {
  const file = files[sources.indexOf(owner)];
  if (!file) return;
  const targets = [];
  for (const {specifier, names} of namedImports(owner)) {
    if (!/^\.[\s\S]+$/.test(specifier) || !names.includes(name)) continue;
    const target = path.resolve(path.dirname(file), specifier).replace(/\.[jt]sx?$/, '');
    for (const [index, candidate] of files.entries()) {
      if (path.resolve(candidate).replace(/\.[jt]sx?$/, '') === target) targets.push(sources[index]);
    }
  }
  return targets.length === 1 ? targets[0] : undefined;
}

export function importedTypeSource(sources, files, owner, name) {
  const file = files[sources.indexOf(owner)];
  if (!file) return;
  const mask = codeMask(owner);
  const targets = [];
  for (const match of owner.matchAll(/\bimport(?:\s+type)?\s*\{([^}]+)\}\s*from\s*(['"])([^'"]+)\2/g)) {
    if (!mask.startsWith('import', match.index)) continue;
    const specifier = match[3];
    if (!/^\.[\s\S]+$/.test(specifier)) continue;
    let exportedName = null;
    for (const raw of match[1].split(',')) {
      const clean = raw.trim().replace(/^type\s+/, '').trim();
      if (!clean) continue;
      const parts = clean.split(/\s+as\s+/).map(part => part.trim()).filter(Boolean);
      if (parts.length === 1 && parts[0] === name) exportedName = parts[0];
      else if (parts.length === 2 && parts[1] === name) exportedName = parts[0];
    }
    if (!exportedName) continue;
    const target = path.resolve(path.dirname(file), specifier).replace(/\.[cm]?[jt]sx?$/, '');
    for (const [index, candidate] of files.entries()) {
      if (path.resolve(candidate).replace(/\.[cm]?[jt]sx?$/, '') === target) {
        targets.push({ source: sources[index], exportedName });
      }
    }
  }
  return targets.length === 1 ? targets[0] : undefined;
}

export function functionParts(source, name, local = false) {
  if (!source) return;
  const mask = codeMask(source);
  const prefix = local ? String.raw`\bfunction\s+` : String.raw`\bexport\s+function\s+`;
  const matches = [...mask.matchAll(new RegExp(prefix + escapePattern(name) + String.raw`\s*\(`, 'g'))];
  if (matches.length !== 1) return;
  const start = matches[0].index + matches[0][0].length - 1;
  const end = closingIndex(source, start);
  const block = mask.slice(end + 1).match(/^\s*\{/);
  if (end < 0 || !block) return;
  const open = end + block[0].length;
  const close = closingIndex(source, open);
  if (close < 0) return;
  return {args: splitTopLevel(source.slice(start + 1, end), ','), body: source.slice(open + 1, close), bodyStart:open+1};
}

// A nested effect, a string literal or an unreachable sibling cannot supply
// the return value of the inspected function.
export function singleReturn(body) {
  const statements = splitTopLevel(body, ';').filter(Boolean);
  const last = statements.pop();
  if (!/^return[ \t]+/.test(last ?? '') || statements.some(s => !/^(?:const\s|useEffect\s*\()/.test(codeMask(s)))) return;
  return last.replace(/^return[ \t]+/, '');
}

const namePattern = new RegExp('^' + identifier + '$');
export const bareName = value => namePattern.test(value ?? '');

export function scopeAt(mask, at) {
  const scope = [];
  for (let i = 0; i < at; i++) {
    if (mask[i] === '{') scope.push(i);
    else if (mask[i] === '}') scope.pop();
  }
  return scope;
}

export const containsScope = (parent, child) => parent.every((brace, index) => child[index] === brace);

export function localDeclarations(bindings, mask, name, at) {
  const scope = scopeAt(mask, at);
  return bindings.filter(item => item.name === name && item.end < at && containsScope(scopeAt(mask, item.index), scope));
}

// Follow one returned JSX tree, never an import, an unused example or a
// provider next to an unguarded router. Wrappers must enclose the same tree.
export function mountedRouter(root) {
  if (!root.includes('<PermissionProvider>')) return;
  const app = functionParts(root,'App');
  const result = app ? singleReturn(app.body)
    : codeMask(root).match(/\bconst\s+(\w+)\s*=\s*\(\)\s*=>\s*(\([^;]*\));\s*export\s+default\s+\1\s*;?\s*$/)?.[2];
  if (!result) return;
  let tree = unwrap(codeMask(result));
  const fragment = tree.match(/^<>\s*<\w+\s*\/>\s*([^]*)<\/>$/);
  if (fragment) tree = fragment[1].trim();
  const wrappers = [];
  for (let layer; (layer = tree.match(/^<(\w+)>\s*([^]*)<\/\1>$/));) {
    wrappers.push(layer[1]);
    tree = layer[2].trim();
  }
  if (wrappers.filter(name => name === 'PermissionProvider').length !== 1) return;
  return tree.match(/^<RouterProvider\s+router=\{(\w+)\}\s*\/>$/)?.[1];
}

// A simple type argument in fn<Model | null>(...) has no JSX attributes.
// Limit this distinction to a direct callee and an immediately following call.
const typeArgumentCall = new RegExp(String.raw`^(?:\[\])?(?:\s*\|\s*${identifier}(?:\[\])?)*\s*>\s*\(`);

// Preserve attribute order and refuse ambiguous spreads/duplicates. Consume
// complete expressions so a nested callback or quoted ">" cannot end a tag.
export function jsxTags(source, mask = codeMask(source), attributeMask) {
  return [...mask.matchAll(new RegExp(`<(${identifier}(?:\\.${identifier})*)\\b`,'g'))].flatMap(match => {
    const props = new Map();
    const literals = new Map();
    const attributes = [];
    let index = match.index + match[0].length, uncertain = false;
    if (match.index>0 && /[\w$]/.test(mask[match.index-1]) && typeArgumentCall.test(mask.slice(index))) return [];
    while (index < mask.length && mask[index] !== '>') {
      if (/\s|\//.test(mask[index])) { index++; continue; }
      if (mask[index] === '{') {
        const end = closingIndex(source,index);
        if (end < 0) return [];
        uncertain = true;
        index = end + 1;
        continue;
      }
      const prop = mask.slice(index).match(/^([\w$:-]+)(?:\s*=\s*)?/);
      if (!prop) { uncertain = true; index++; continue; }
      const name = prop[1];
      if (attributeMask && prop[0].includes('=')) attributes.push([index,index+name.length]);
      index += prop[0].length;
      if (props.has(name)) uncertain = true;
      let value;
      if (prop[0].includes('=')) {
        if (mask[index] === '{') {
          const end = closingIndex(source,index);
          if (end < 0) return [];
          value = source.slice(index + 1,end).trim();
          index = end + 1;
        } else if (/['"]/.test(source[index])) {
          const end = source.indexOf(source[index],index+1);
          if (end < 0) return [];
          literals.set(name,source.slice(index,end+1));
          index=end+1;
        }
        else uncertain = true;
      }
      props.set(name,value);
    }
    uncertain ||= index === mask.length;
    // A comparison or generic can also start with "<identifier". Mask only
    // complete, unambiguous JSX attributes, never an expression inside one.
    if (attributeMask && !uncertain) {
      for (const [start,end] of attributes) attributeMask.fill(' ',start,end);
    }
    return [{name:match[1],index:match.index,end:index+1,props,literals,uncertain}];
  });
}

const rowProps = ['rows','data','items','records','dataSource'];
export const hasRowProps = tag => tag.uncertain || tag.props.has('virtualSource') || rowProps.some(prop=>tag.props.has(prop));
export function rowBinding(tag) {
  const props = rowProps.filter(prop => tag.props.has(prop));
  if (tag.uncertain || props.length !== 1) return;
  return tag.props.get(props[0]);
}

export const isTableTag = tag => /(?:Table|Grid|Canvas)$/.test(tag.name);
export const tableTags = source => jsxTags(source).filter(isTableTag);

export function sameBinding(left,right) {
  const normalize = value=>unwrap(value).replace(/\s*\.\s*/g,'.');
  return Boolean(left && right && normalize(left)===normalize(right));
}

export function matchesTableEntity(tag,entity) {
  return ['entityKey','objectKey'].every(key=>!tag.props.has(key) || sameBinding(tag.props.get(key),entity));
}

// JSX holds references. Writes after element construction can still change
// its inputs. Follow them to the end of the block containing the binding.
export function blockEnd(source, open) {
  if (open === undefined) return source.length;
  const end = closingIndex(source, open);
  return end < 0 ? source.length : end;
}

const member = String.raw`(?:\s*(?:\??\.\s*[\w$]+|\[[^\]\n]*\]))`;
const assign = String.raw`(?:=(?!=|>)|(?:\?\?|\|\||&&|[+%&|*/^-])=|\+\+|--)`;
const method = String.raw`\??\.\s*(?:push|pop|shift|unshift|splice|fill|copyWithin|sort|reverse|set|add|delete)\s*\(`;
const aliases = new RegExp(String.raw`(?<![\w$.])(${identifier})\s*(?::[^=;{}]+)?=(?![=>])\s*\(*\s*(${identifier})${member}*\s*\)*(?=\s*(?:[,;}\n]|$))`, 'g');

// Track direct aliases and aliases of shared entries. Attribute names are
// blanked separately, leaving expressions and callback bodies intact.
export function mutated({mask, writes = mask}, name, start, end) {
  const text = writes.slice(start, end);
  const refs = new Map([[name, 0]]);
  const links = [...text.matchAll(aliases)].map(match => ({
    root:match[2], aliases:[match[1]], start:match.index + match[0].length,
  }));
  for (const match of text.matchAll(/\b(?:const|let|var)\s*[\[{]([^{}\[\]]+)[\]}]\s*=\s*([\w$]+)\b/g)) {
    const fields = match[1].split(',').map(item => item.split(':').at(-1).trim()).filter(bareName);
    links.push({root:match[2], aliases:fields, start:match.index + match[0].length});
  }
  for (const link of links.sort((a,b) => a.start - b.start)) {
    if (!refs.has(link.root)) continue;
    for (const alias of link.aliases) if (!refs.has(alias)) refs.set(alias, link.start);
    if (refs.size > 32) return true;
  }
  for (const [alias, offset] of refs) {
    const ref = String.raw`(?<![\w$.])${escapePattern(alias)}(?![\w$])${member}*`;
    const write = String.raw`${ref}\s*(?:${assign}|${method})|(?:\bdelete\s+|\+\+|--)${ref}|\bObject\.(?:assign|defineProperty|defineProperties)\s*\(\s*${ref}\s*,`;
    if (new RegExp(write).test(text.slice(offset))) return true;
  }
  return false;
}

// Inspect the returned call and dependencies together. The owner still checks
// its own required argument count, row source and binding lifetime.
export function memoCall(memo) {
  if (memo?.name !== 'useMemo') return;
  const arrow = splitTopLevel(memo.args[0], '=>');
  const deps = memo.args[1] ?? '';
  if (arrow.length !== 2 || arrow[0] !== '()' || !deps.startsWith('[') || !deps.endsWith(']')) return;
  const call = parseCall(arrow[1]);
  if (call) return {call, dependencies: splitTopLevel(deps.slice(1, -1), ',')};
}

// A map can format the current row, but may not look up other rows, spread
// external fields, or index into a previous snapshot.
export function currentRowMap(call, mask) {
  if (call?.args.length !== 1) return false;
  const callback = unwrap(call.args[0]);
  const formatter = name => bareName(name) &&
    !new RegExp(String.raw`\b(?:function|class|const|let|var)\s+${escapePattern(name)}\b`).test(mask);
  if (bareName(callback)) return formatter(callback);
  const arrow = splitTopLevel(callback, '=>');
  const row = unwrap(arrow[0]);
  if (arrow.length !== 2 || !bareName(row)) return false;
  const field = new RegExp(String.raw`^${escapePattern(row)}(?:\??\.${identifier})*$`);
  const current = value => {
    const item = unwrap(value);
    if (field.test(item)) return true;
    const format = parseCall(item);
    return format && formatter(format.name) && format.args.length === 1 && field.test(unwrap(format.args[0]));
  };
  const result = unwrap(arrow[1]);
  if (!result.startsWith('{') || closingIndex(result, 0) !== result.length - 1) return Boolean(current(result));
  const properties = splitTopLevel(result.slice(1, -1), ',').filter(Boolean);
  return properties.length > 0 && properties.every(property => {
    if (property.startsWith('...')) return unwrap(property.slice(3)) === row;
    const parts = splitTopLevel(property, ':');
    return parts.length === 2 && bareName(parts[0]) && current(parts[1]);
  });
}
