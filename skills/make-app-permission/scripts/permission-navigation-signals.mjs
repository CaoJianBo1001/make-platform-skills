// Bounded navigation evidence: local boolean gates/filters, one imported or
// local function component forwarding a destructured collection prop unchanged,
// and strictly proven context-hook wrappers delegating directly to canUseEntityOperation.
import path from 'node:path';
import {
  closingIndex,
  codeMask,
  escapePattern as esc,
  expressionEnd,
  identifier as id,
  parseCall,
  requiresGate,
  skipTypeArguments,
  splitTopLevel,
  stripComments,
  unwrap,
} from './permission-source-expressions.mjs';
import { bareName as isIdentifier, blockEnd, containsScope, localDeclarations, mutated, scopeAt } from './permission-source-bindings.mjs';
import { navigationProps, platformImport, rowSurfaces, shadowed } from './permission-row-surfaces.mjs';

const collectionProps = new Set(['objects', 'entities', 'items', 'menuItems', 'navigationItems']);
const isNavigation = name => /Navigation|Sidebar|SideBar|Menu/.test(name);
const isMemberOrIdentifier = value => new RegExp(`^${id}(?:\\.${id})*$`).test(value);
const ownerAt = (context, at) => context.functions.findLast(fn => fn.start < at && at < fn.end);

function extractDestructuredBindingNames(patternText, names) {
  const trimmed = patternText.trim().replace(/^\.\.\./, '').trim();
  if (!trimmed) return;
  if (trimmed.startsWith('{')) {
    const close = closingIndex(trimmed, 0);
    if (close < 0) return;
    for (const entry of splitTopLevel(trimmed.slice(1, close), ',')) {
      const item = entry.trim();
      if (!item) continue;
      if (item.startsWith('...')) {
        const rest = item.slice(3).trim();
        if (isIdentifier(rest)) names.add(rest);
        continue;
      }
      const lhs = splitTopLevel(item, '=')[0].trim();
      const colonParts = splitTopLevel(lhs, ':');
      if (colonParts.length >= 2) {
        extractDestructuredBindingNames(colonParts.slice(1).join(':').trim(), names);
      } else if (isIdentifier(lhs)) {
        names.add(lhs);
      }
    }
    return;
  }
  if (trimmed.startsWith('[')) {
    const close = closingIndex(trimmed, 0);
    if (close < 0) return;
    for (const entry of splitTopLevel(trimmed.slice(1, close), ',')) {
      const item = entry.trim();
      if (!item) continue;
      const lhs = splitTopLevel(item.replace(/^\.\.\./, ''), '=')[0].trim();
      extractDestructuredBindingNames(lhs, names);
    }
    return;
  }
  const beforeDefault = splitTopLevel(trimmed, '=')[0].trim();
  const baseName = splitTopLevel(beforeDefault, ':')[0].trim().replace(/\?$/, '');
  if (isIdentifier(baseName)) names.add(baseName);
}

function extractBindingNames(paramListText) {
  const names = new Set();
  for (const raw of splitTopLevel(paramListText, ',')) {
    const trimmed = raw.trim().replace(/^\.\.\./, '');
    if (!trimmed) continue;
    const beforeDefault = splitTopLevel(trimmed, '=')[0].trim();
    if (beforeDefault.startsWith('{') || beforeDefault.startsWith('[')) {
      extractDestructuredBindingNames(beforeDefault, names);
      continue;
    }
    const name = splitTopLevel(beforeDefault, ':')[0].trim().replace(/\?$/, '');
    if (isIdentifier(name)) names.add(name);
  }
  return names;
}

// Collect ALL lexical binding scopes (functions, methods, arrows, AND `catch` blocks),
// tagging `isFunction` separately so `catch` bindings shadow variables without hijacking `return` ownership.
function collectFunctionScopes(source, mask) {
  const scopes = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== '(') continue;
    const before = mask.slice(Math.max(0, i - 32), i);
    if (/\b(?:if|while|for|switch|return|throw|new)\s*$/.test(before)) continue;
    const close = closingIndex(source, i);
    if (close < 0) continue;
    const tail = mask.slice(close + 1);
    const arrowMatch = tail.match(/^\s*(?::\s*[^;={\n]{1,120})?=>\s*/);
    if (arrowMatch) {
      const afterArrow = close + 1 + arrowMatch[0].length;
      if (mask[afterArrow] === '{') {
        const end = closingIndex(source, afterArrow);
        if (end >= 0) {
          scopes.push({ headerStart: i, bodyStart: afterArrow, bodyEnd: end, isBlock: true, isFunction: true, params: extractBindingNames(source.slice(i + 1, close)) });
        }
      } else {
        const end = expressionEnd(source, mask, afterArrow);
        scopes.push({ headerStart: i, bodyStart: afterArrow, bodyEnd: end, isBlock: false, isFunction: true, params: extractBindingNames(source.slice(i + 1, close)) });
      }
      continue;
    }
    const isCatch = /\bcatch\s*$/.test(before);
    const isFuncOrMethod = isCatch
      || /\bfunction(?:\s+[A-Za-z_$][\w$]*)?\s*(?:<[^>\n]*>\s*)?$/.test(before)
      || /(?:^|[{,;\n])\s*(?:async\s+)?[A-Za-z_$][\w$]*\s*$/.test(before);
    if (isFuncOrMethod) {
      const braceMatch = tail.match(/^\s*(?::\s*[^;={\n]{1,120})?\{/);
      if (braceMatch) {
        const openBrace = close + 1 + braceMatch[0].length - 1;
        const end = closingIndex(source, openBrace);
        if (end >= 0) {
          scopes.push({ headerStart: i, bodyStart: openBrace, bodyEnd: end, isBlock: true, isFunction: !isCatch, params: extractBindingNames(source.slice(i + 1, close)) });
        }
      }
    }
  }
  for (const match of mask.matchAll(new RegExp(`\\b(${id})\\s*=>\\s*`, 'g'))) {
    const afterArrow = match.index + match[0].length;
    if (mask[afterArrow] === '{') {
      const end = closingIndex(source, afterArrow);
      if (end >= 0) {
        scopes.push({ headerStart: match.index, bodyStart: afterArrow, bodyEnd: end, isBlock: true, isFunction: true, params: new Set([match[1]]) });
      }
    } else {
      const end = expressionEnd(source, mask, afterArrow);
      scopes.push({ headerStart: match.index, bodyStart: afterArrow, bodyEnd: end, isBlock: false, isFunction: true, params: new Set([match[1]]) });
    }
  }
  return scopes;
}

function innermostBlockFunctionStart(context, at) {
  let best = null;
  for (const fn of context.allFunctionScopes) {
    if (!fn.isFunction || !fn.isBlock) continue;
    if (fn.bodyStart < at && at < fn.bodyEnd) {
      if (!best || fn.bodyStart > best.bodyStart) best = fn;
    }
  }
  return best ? best.bodyStart : -1;
}

function functions(view) {
  const { source, mask } = view;
  const results = [];
  // 1. Traditional function declarations: `function Name(...) { ... }`
  for (const match of mask.matchAll(new RegExp(`\\bfunction\\s+(${id})\\s*\\(`, 'g'))) {
    const open = match.index + match[0].length - 1, end = closingIndex(source, open);
    const body = /^\s*(?::\s*[^={\n]+)?\{/.exec(mask.slice(end + 1));
    if (end < 0 || !body) continue;
    const start = end + body[0].length, close = closingIndex(source, start);
    if (close < 0) continue;
    const fn = { name: match[1], index: match.index, params: source.slice(open + 1, end), start, end: close, kind: 'declaration' };
    fn.rendered = view.tags.some(tag => start < tag.index && tag.index < close) ? renderedTags(view, fn) : [];
    results.push(fn);
  }
  // 2. Block-bodied arrow function declarations: `const Name = (...) => { ... }`
  for (const decl of view.declarations) {
    const rhs = unwrap(decl.expression);
    const arrow = splitTopLevel(rhs, '=>');
    if (arrow.length !== 2) continue;
    const rawBody = arrow[1].trim();
    if (!rawBody.startsWith('{')) continue;
    const rhsStart = source.indexOf(decl.expression, decl.index);
    if (rhsStart < 0) continue;
    const bodyOffset = decl.expression.indexOf(rawBody);
    if (bodyOffset < 0) continue;
    const start = rhsStart + bodyOffset;
    const close = closingIndex(source, start);
    if (close < 0) continue;
    const rawParams = arrow[0].trim();
    let params = rawParams;
    if (rawParams.startsWith('(')) {
      const pEnd = closingIndex(rawParams, 0);
      if (pEnd >= 0) params = rawParams.slice(1, pEnd);
    }
    const fn = { name: decl.name, index: decl.index, params, start, end: close, kind: 'arrow' };
    fn.rendered = view.tags.some(tag => start < tag.index && tag.index < close) ? renderedTags(view, fn) : [];
    results.push(fn);
  }
  return results;
}

function localDeclaration(context, name, at) {
  const declaration = localDeclarations(context.declarations, context.mask, name, at).at(-1);
  if (!declaration || mutated(context, name, declaration.end, at)) return null;
  // A function parameter cannot borrow evidence from an outer const of the same name.
  if (parameterShadow(context, name, declaration.index, at)) return null;
  return declaration;
}

function parameterShadow(context, name, start, at) {
  return context.allFunctionScopes.some(fn =>
    fn.headerStart >= start
    && fn.bodyStart <= at
    && at < fn.bodyEnd
    && fn.params.has(name));
}

function hasAnyLocalBindingAt(context, name, at, ignoreDeclIndex = -1) {
  const scope = scopeAt(context.mask, at);
  for (const m of context.mask.matchAll(new RegExp(`\\b(?:const|let|var|function)\\s+(${esc(name)})\\b`, 'g'))) {
    if (m.index === ignoreDeclIndex || m.index >= at) continue;
    if (containsScope(scopeAt(context.mask, m.index), scope)) return true;
  }
  for (const m of context.mask.matchAll(/\b(?:const|let|var)\s*([{[ ])/g)) {
    if (m.index === ignoreDeclIndex || m.index >= at) continue;
    if (!containsScope(scopeAt(context.mask, m.index), scope)) continue;
    let open = m.index + m[0].length - 1;
    while (open < context.mask.length && /\s/.test(context.mask[open])) open++;
    if (context.mask[open] !== '{' && context.mask[open] !== '[') continue;
    const close = closingIndex(context.source, open);
    if (close < 0 || close >= at) continue;
    const bound = new Set();
    extractDestructuredBindingNames(context.source.slice(open, close + 1), bound);
    if (bound.has(name)) return true;
  }
  return false;
}

function stripTypeAssertions(expression) {
  let value = unwrap(expression ?? '');
  while (value) {
    if (value.endsWith('!') && !value.endsWith('!=') && !value.endsWith('!==')) {
      value = unwrap(value.slice(0, -1));
      continue;
    }
    const mask = codeMask(value);
    let cut = -1;
    let depth = 0;
    for (let i = 0; i < mask.length; i++) {
      const ch = mask[i];
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        const rest = mask.slice(i);
        if (/^(?:as|satisfies)\b/.test(rest) && (i === 0 || !/[\w$]/.test(mask[i - 1]))) {
          cut = i;
          break;
        }
      }
    }
    if (cut < 0) break;
    value = unwrap(value.slice(0, cut));
  }
  return value;
}

function findObjectPropertyExpression(objectLiteral, propName) {
  const entries = parseInlineObjectEntries(stripTypeAssertions(objectLiteral));
  if (!entries) return null;
  const matching = entries.filter(item => item.name === propName);
  if (matching.length !== 1 || matching[0].kind !== 'opaque') return null;
  return matching[0].raw;
}

function findVisibleConstDecl(context, name, at) {
  const direct = localDeclaration(context, name, at);
  if (direct) return direct;
  // Module-level `const` declared after a component function is lexically readable at call time.
  if (scopeAt(context.mask, at).length > 0 && !parameterShadow(context, name, 0, at)) {
    const moduleDecls = context.declarations.filter(
      item => item.name === name && scopeAt(context.mask, item.index).length === 0,
    );
    if (moduleDecls.length === 1 && !mutated(context, name, moduleDecls[0].end, context.mask.length)) {
      return moduleDecls[0];
    }
  }
  return null;
}

function findDestructuredConstBinding(context, name, at) {
  const scope = scopeAt(context.mask, at);
  let matched = null;
  for (const m of context.mask.matchAll(/\bconst\s*\{/g)) {
    if (m.index >= at || !containsScope(scopeAt(context.mask, m.index), scope)) continue;
    const open = m.index + m[0].length - 1;
    const close = closingIndex(context.source, open);
    if (close < 0 || close >= at) continue;
    const pattern = context.source.slice(open + 1, close);
    let sourceProp = null;
    for (const part of splitTopLevel(pattern, ',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.startsWith('...')) continue;
      const lhs = splitTopLevel(trimmed, '=')[0].trim();
      const colonParts = splitTopLevel(lhs, ':').map(s => s.trim());
      if (colonParts.length === 1 && colonParts[0] === name) {
        sourceProp = name;
      } else if (colonParts.length === 2 && colonParts[1] === name) {
        sourceProp = colonParts[0].replace(/^['"`]|['"`]$/g, '');
      }
    }
    if (!sourceProp) continue;
    let cursor = close + 1;
    while (cursor < context.mask.length && /\s/.test(context.mask[cursor])) cursor++;
    if (context.mask[cursor] === ':') {
      cursor++;
      let depth = 0;
      while (cursor < context.mask.length) {
        const ch = context.mask[cursor];
        if ('([{<'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
        else if (ch === '>' && context.mask[cursor - 1] !== '=') depth = Math.max(0, depth - 1);
        else if (depth === 0 && ch === '=' && context.mask[cursor + 1] !== '>' && context.mask[cursor + 1] !== '=') break;
        cursor++;
      }
    }
    if (context.mask[cursor] !== '=') continue;
    let rhsStart = cursor + 1;
    while (rhsStart < context.source.length && /[ \t]/.test(context.source[rhsStart])) rhsStart++;
    const rhsEnd = Math.min(at, expressionEnd(context.source, context.mask, rhsStart));
    matched = { index: m.index, sourceProp, rhs: context.source.slice(rhsStart, rhsEnd).trim() };
  }
  return matched;
}

function resolveMetaEntityReadKey(context, rawExpression, at, depth = 0) {
  if (depth > 4) return false;
  const val = stripTypeAssertions(rawExpression);
  if (/^(['"`])meta\.entity\.read\1$/.test(val)) return true;

  // Constant object property lookup: `PERMISSION_KEYS.META_ENTITY_READ` or `PERMISSION_KEYS['META_ENTITY_READ']`
  const memberMatch = val.match(new RegExp(`^(${id})\\s*(?:\\.\\s*(${id})|\\[\\s*(['"\`])(${id})\\3\\s*\\])$`));
  if (memberMatch) {
    const objName = memberMatch[1];
    const propName = memberMatch[2] ?? memberMatch[4];
    if (parameterShadow(context, objName, 0, at)) return false;
    const objDecl = findVisibleConstDecl(context, objName, at);
    if (!objDecl) return false;
    const propExpr = findObjectPropertyExpression(objDecl.expression, propName);
    if (!propExpr) return false;
    return resolveMetaEntityReadKey(context, propExpr, objDecl.index, depth + 1);
  }

  if (!isIdentifier(val)) return false;
  if (parameterShadow(context, val, 0, at)) return false;

  const scope = scopeAt(context.mask, at);
  for (const m of context.mask.matchAll(new RegExp(`\\b(?:let|var|function)\\s+${esc(val)}\\b`, 'g'))) {
    const declScope = scopeAt(context.mask, m.index);
    if ((m.index < at && containsScope(declScope, scope)) || declScope.length === 0) return false;
  }

  const decl = findVisibleConstDecl(context, val, at);
  const destructured = findDestructuredConstBinding(context, val, at);
  // Use whichever binding is innermost/closest before `at`, rejecting conflicting shadowing bindings.
  if (destructured && (!decl || destructured.index > decl.index)) {
    if (hasAnyLocalBindingAt(context, val, at, destructured.index)) return false;
    const rhsVal = stripTypeAssertions(destructured.rhs);
    if (rhsVal.startsWith('{')) {
      const propExpr = findObjectPropertyExpression(rhsVal, destructured.sourceProp);
      return Boolean(propExpr && resolveMetaEntityReadKey(context, propExpr, destructured.index, depth + 1));
    }
    if (isIdentifier(rhsVal)) {
      if (parameterShadow(context, rhsVal, 0, destructured.index)) return false;
      const objDecl = findVisibleConstDecl(context, rhsVal, destructured.index);
      if (!objDecl) return false;
      const propExpr = findObjectPropertyExpression(objDecl.expression, destructured.sourceProp);
      return Boolean(propExpr && resolveMetaEntityReadKey(context, propExpr, objDecl.index, depth + 1));
    }
    return false;
  }

  if (decl) {
    if (hasAnyLocalBindingAt(context, val, at, decl.index)) return false;
    return resolveMetaEntityReadKey(context, decl.expression, decl.index, depth + 1);
  }

  if (hasAnyLocalBindingAt(context, val, at)) return false;
  return val === 'META_ENTITY_READ';
}

function canUseEntityOperationValidAt(context, at) {
  if (parameterShadow(context, 'canUseEntityOperation', 0, at)) return false;
  if (hasAnyLocalBindingAt(context, 'canUseEntityOperation', at)) return false;
  return true;
}

function permissionCall(value, item, context, at, contextCanUse = []) {
  const call = parseCall(value);
  if (!call) return false;
  if (call.name === 'canUseEntityOperation' && call.args.length === 3) {
    if (!canUseEntityOperationValidAt(context, at)) return false;
    return resolveMetaEntityReadKey(context, call.args[2], at)
      && (!item || [`${item}.entityKey`, `${item}.key`].includes(unwrap(call.args[1])));
  }
  if (call.args.length === 2 && contextCanUse.includes(call.name)) {
    return resolveMetaEntityReadKey(context, call.args[1], at)
      && (!item || [`${item}.entityKey`, `${item}.key`].includes(unwrap(call.args[0])));
  }
  return false;
}

function gateProof(context, expression, at, contextCanUse = []) {
  return requiresGate(expression, atom => {
    if (permissionCall(atom, undefined, context, at, contextCanUse)) return true;
    if (!isIdentifier(atom)) return false;
    const declaration = localDeclaration(context, atom, at);
    return Boolean(declaration && requiresGate(declaration.expression, value => permissionCall(value, undefined, context, declaration.index, contextCanUse)));
  });
}

// In a mixed navigation a missing entity may bypass the gate only for fixed
// links. Do not assume this about externally supplied or mergeable objects.
function literalLinks(array) {
  if (!array.startsWith('[') || closingIndex(array, 0) !== array.length - 1) return null;
  const links = [];
  for (const entry of splitTopLevel(array.slice(1, -1), ',').filter(Boolean)) {
    if (entry.startsWith('...')) {
      const branches = splitTopLevel(unwrap(entry.slice(3)), '?');
      if (branches.length !== 2) return null;
      const choices = splitTopLevel(branches[1], ':');
      if (choices.length !== 2 || choices[1] !== '[]') return null;
      const nested = literalLinks(choices[0]);
      if (!nested) return null;
      links.push(...nested);
      continue;
    }
    if (!entry.startsWith('{') || closingIndex(entry, 0) !== entry.length - 1) return null;
    const fields = splitTopLevel(entry.slice(1, -1), ',').filter(Boolean);
    if (fields.some(field => !/^(?:key|label|entity|icon)\s*:/.test(field))) return null;
    const literal = name => {
      const props = fields.filter(field => field.split(':')[0].trim() === name);
      if (!props.length) return undefined;
      if (props.length !== 1) return null;
      return props[0].match(/^\w+\s*:\s*(['"])([\/\w-]+)\1$/)?.[2] || null;
    };
    const key = literal('key'), entity = literal('entity');
    if (!key || entity === null || (entity && entity.includes('/'))) return null;
    if (!/^\/[\w-]*$/.test(key)
      && (!entity || !/^\/(?:[\w-]+\/)+[\w-]+$/.test(key) || key.split('/').at(-1) !== entity)) return null;
    links.push({ key, entity });
  }
  return links;
}

function mixedLinks(context, binding, value, at, contextCanUse = []) {
  if (!isIdentifier(binding) || !value.startsWith('[')) return false;
  const end = closingIndex(value, 0);
  const links = literalLinks(value.slice(0, end + 1));
  if (!links?.some(link => link.entity)) return false;
  const filter = parseCall('items' + value.slice(end + 1).trim());
  if (filter?.name !== 'items.filter' || filter.args.filter(Boolean).length !== 1) return false;
  const arrow = splitTopLevel(filter.args[0], '=>');
  const item = unwrap(arrow[0]).replace(/:\s*[^,)]+$/, '').trim();
  if (arrow.length !== 2 || !isIdentifier(item)) return false;
  const alternatives = splitTopLevel(unwrap(arrow[1]), '||');
  if (alternatives.length !== 2 || alternatives[0] !== '!' + item + '.entity') return false;
  const condition = alternatives[1];
  const permission = atom => {
    const call = parseCall(atom);
    if (!call) return false;
    if (call.name === 'canUseEntityOperation' && call.args.length === 3) {
      return permissionCall(atom, undefined, context, at, contextCanUse)
        && isIdentifier(call.args[0])
        && unwrap(call.args[1]) === item + '.entity'
        && resolveMetaEntityReadKey(context, call.args[2], at);
    }
    if (call.args.length === 2 && contextCanUse.includes(call.name)) {
      return permissionCall(atom, undefined, context, at, contextCanUse)
        && unwrap(call.args[0]) === item + '.entity'
        && resolveMetaEntityReadKey(context, call.args[1], at);
    }
    return false;
  };
  const schema = new RegExp(String.raw`^${id}\.entities\.some\(\s*\(?(${id})\)?\s*=>\s*\1\.key\s*===\s*${esc(item)}\.entity\s*\)$`);
  if (!requiresGate(condition, permission) || !requiresGate(condition, atom => schema.test(atom))) return false;
  const owner = context.functions.find(fn => fn.start < at && at < fn.end);
  if (!owner) return false;
  const body = context.mask.slice(owner.start, owner.end);
  const desktop = [...body.matchAll(/<nav\b[^>]*>\s*\{([^;]*?)\}\s*<\/nav>/g)];
  const sameLinks = new RegExp(String.raw`^${esc(binding)}\.map\(\s*\(?(${id})\)?\s*=>\s*<NavLink\b[^]*<\/NavLink>\s*\)$`);
  return desktop.length > 0 && desktop.every(link => {
    const mapped = link[1].match(sameLinks);
    const start = owner.start + link.index;
    const targets = context.tags.filter(tag => tag.name === 'NavLink' && tag.index >= start && tag.index < start + link[0].length);
    return mapped && targets.length === 1 && !targets[0].uncertain && targets[0].props.get('to') === mapped[1] + '.key';
  })
    && (body.match(/<NavLink\b/g) ?? []).length === desktop.length;
}

// A destructured prop is not current just because its local name resembles
// "access". If authority is caller supplied, the collection must have a
// single unambiguous companion input in this bounded shape.
function boundAuthority(owner, access, collection) {
  if (!isIdentifier(access) || access === collection) return false;
  const fields = owner?.params.match(/^\s*\{([^}]+)\}/)?.[1];
  if (!fields) return true;
  const inputs = splitTopLevel(fields, ',').filter(Boolean).map(field => field.split(':').at(-1).trim());
  if (!inputs.includes(access)) return !inputs.includes(collection);
  return inputs.length === 2 && inputs.includes(collection);
}

function collectionProof(context, expression, at, contextCanUse = []) {
  if (!expression) return false;
  const owner = ownerAt(context, at);
  const open = owner?.start ?? scopeAt(context.mask, at).at(-1);
  const end = owner?.end ?? blockEnd(context.source, open);
  const arrowParams = open !== undefined && context.mask.slice(0, open).match(/\(\s*(\{[^{}]*\})\s*(?::\s*[\w$]+)?\s*\)\s*=>\s*$/)?.[1];
  const caller = arrowParams ? { params: arrowParams } : owner;
  let value = unwrap(expression);
  if (isIdentifier(value)) {
    const declaration = localDeclaration(context, value, at);
    if (!declaration || mutated(context, value, declaration.end, end)) return false;
    value = unwrap(declaration.expression);
  }
  if (value.startsWith('[')) return mixedLinks(context, expression, value, at, contextCanUse);
  const filter = parseCall(value);
  if (!filter?.name.endsWith('.filter') || filter.args.filter(Boolean).length !== 1) return false;
  const arrow = splitTopLevel(filter.args[0], '=>'), item = unwrap(arrow[0] ?? '').replace(/:\s*[^,)]+$/, '').trim();
  const collection = filter.name.slice(0, -7);
  const collectionRoot = collection.split('.')[0];
  const collectionDecl = localDeclaration(context, collectionRoot, at);
  if (mutated(context, collectionRoot, collectionDecl?.end ?? open ?? 0, end)) return false;
  return arrow.length === 2 && isIdentifier(item) && requiresGate(arrow[1], atom => {
    if (!permissionCall(atom, item, context, at, contextCanUse)) return false;
    const parsed = parseCall(atom);
    // Proven 2-arg Context Hook `canUse` calls already verified provider access binding & immutability.
    if (parsed.args.length === 2 && contextCanUse.includes(parsed.name)) return true;
    const [access] = parsed.args;
    if (access === item || !boundAuthority(caller, access, collection)) return false;
    const binding = localDeclaration(context, access, at);
    return !mutated(context, access, binding?.end ?? open ?? 0, end);
  });
}

function resolveRelativeTarget(fromFile, specifier, contexts) {
  if (!specifier.startsWith('.')) return null;
  const raw = path.resolve(path.dirname(fromFile), specifier);
  // Apply module-kind specific extension resolution, failing closed when ambiguous
  // (e.g. if both `Foo.js` and `Foo.tsx` coexist in the same directory).
  let candidates = [];
  if (/\.(?:js|jsx)$/i.test(raw)) {
    const stem = raw.replace(/\.(?:js|jsx)$/i, '');
    candidates = [...new Set([raw, `${stem}.tsx`, `${stem}.ts`, `${stem}.jsx`, `${stem}.js`])];
  } else if (/\.mjs$/i.test(raw)) {
    const stem = raw.replace(/\.mjs$/i, '');
    candidates = [...new Set([raw, `${stem}.mts`, `${stem}.mjs`])];
  } else if (/\.cjs$/i.test(raw)) {
    const stem = raw.replace(/\.cjs$/i, '');
    candidates = [...new Set([raw, `${stem}.cts`, `${stem}.cjs`])];
  } else {
    candidates = [raw, ...['.tsx', '.jsx', '.ts', '.js', '.mts', '.mjs', '/index.tsx', '/index.jsx', '/index.ts', '/index.js']
      .map(suffix => raw + suffix)];
  }
  const matched = contexts.filter(candidate => candidates.includes(candidate.file));
  return matched.length === 1 ? matched[0] : null;
}

function exportedNames(context) {
  const names = new Set();
  for (const match of context.mask.matchAll(/\bexport\s*\{([^}]+)\}(?!\s*from\b)/g)) {
    for (const part of context.source.slice(match.index + match[0].indexOf('{') + 1, match.index + match[0].indexOf('}')).split(',')) {
      const pieces = part.trim().split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
      if (pieces.length === 1 && isIdentifier(pieces[0])) names.add(pieces[0]);
      else if (pieces.length === 2 && isIdentifier(pieces[0]) && isIdentifier(pieces[1])) {
        names.add(`${pieces[0]}::${pieces[1]}`);
      }
    }
  }
  return names;
}

function publicExportNames(context, localName, inlineExport) {
  const namedExports = exportedNames(context);
  const out = new Set();
  if (inlineExport) out.add(localName);
  if (namedExports.has(localName)) out.add(localName);
  for (const entry of namedExports) {
    if (entry.startsWith(`${localName}::`)) out.add(entry.slice(localName.length + 2));
  }
  return [...out];
}

function importedComponent(context, name, contexts) {
  for (const { specifier, names } of context.imports) {
    if (!specifier.startsWith('.')) continue;
    const binding = names.map(part => part.split(/\s+as\s+/)).find(parts => parts.at(-1) === name);
    if (!binding) continue;
    const resolved = resolveRelativeTarget(context.file, specifier, contexts);
    if (!resolved) return null;
    const definition = resolved.functions.find(fn => fn.kind === 'declaration' && fn.name === binding[0] && /\bexport\s*$/.test(resolved.mask.slice(0, fn.index)));
    return definition ? { context: resolved, definition } : null;
  }
  return null;
}

function extractBodyReturnExpression(body) {
  const trimmed = unwrap(body);
  if (!trimmed.startsWith('{') || closingIndex(trimmed, 0) !== trimmed.length - 1) return trimmed;
  const inner = trimmed.slice(1, -1).trim();
  const ret = inner.match(/^return(?![\w$])\s*([\s\S]+?);?$/);
  return ret ? ret[1].trim() : null;
}

function parseInlineObjectEntries(objectLiteral) {
  const value = unwrap(objectLiteral);
  if (!value.startsWith('{') || closingIndex(value, 0) !== value.length - 1) return null;
  const rawEntries = splitTopLevel(value.slice(1, -1), ',').map(e => e.trim()).filter(Boolean);
  const parsed = [];
  for (const entry of rawEntries) {
    // Spreads or computed keys can overwrite or introduce arbitrary methods -> fail closed.
    if (entry.startsWith('...') || entry.startsWith('[')) return null;
    const shorthand = entry.match(new RegExp(`^(?:(async)\\s+)?(${id})\\s*\\(`));
    if (shorthand) {
      const isAsync = Boolean(shorthand[1]);
      const openParen = shorthand[0].length - 1;
      const closeParen = closingIndex(entry, openParen);
      if (closeParen < 0) return null;
      const afterParen = entry.slice(closeParen + 1);
      const bodyStartOffset = afterParen.indexOf('{');
      if (bodyStartOffset < 0) return null;
      const bodyStart = closeParen + 1 + bodyStartOffset;
      const bodyEnd = closingIndex(entry, bodyStart);
      if (bodyEnd !== entry.length - 1) return null;
      const params = splitTopLevel(entry.slice(openParen + 1, closeParen), ',')
        .map(p => p.split(/[:=]/)[0].trim())
        .filter(Boolean);
      parsed.push({ name: shorthand[2], kind: 'method', async: isAsync, params, body: entry.slice(bodyStart, bodyEnd + 1) });
      continue;
    }
    const pair = splitTopLevel(entry, ':');
    if (pair.length === 1 && isIdentifier(entry)) {
      parsed.push({ name: entry, kind: 'opaque', raw: entry });
      continue;
    }
    if (pair.length >= 2) {
      const key = pair[0].trim().replace(/^['"`]|['"`]$/g, '');
      if (!isIdentifier(key)) return null;
      const rhs = unwrap(pair.slice(1).join(':'));
      const arrow = splitTopLevel(rhs, '=>');
      if (arrow.length === 2) {
        let lhs = arrow[0].trim();
        let isAsync = false;
        if (/^async\b/.test(lhs)) {
          isAsync = true;
          lhs = lhs.replace(/^async\s+/, '').trim();
        }
        const params = splitTopLevel(unwrap(lhs), ',').map(p => p.split(/[:=]/)[0].trim()).filter(Boolean);
        parsed.push({ name: key, kind: 'method', async: isAsync, params, body: arrow[1].trim() });
      } else {
        parsed.push({ name: key, kind: 'opaque', raw: rhs });
      }
      continue;
    }
    return null;
  }
  return parsed;
}

function delegatesDirectlyToCanUseEntityOperation(method, allEntries, memoDeps, context, providerAt) {
  if (method.async) return false;
  if (method.params.length !== 2 || !method.params.every(isIdentifier)) return false;
  if (parameterShadow(context, 'canUseEntityOperation', 0, providerAt)) return false;
  if (hasAnyLocalBindingAt(context, 'canUseEntityOperation', providerAt)) return false;
  const [entityParam, permissionParam] = method.params;
  const expression = extractBodyReturnExpression(method.body);
  if (!expression) return false;

  const exposedAccessEntry = allEntries.find(e => e.name === 'access' && e.kind === 'opaque');
  const exposedAccessExpr = exposedAccessEntry ? unwrap(exposedAccessEntry.raw) : null;

  return requiresGate(expression, atom => {
    const call = parseCall(atom);
    if (call?.name !== 'canUseEntityOperation' || call.args.length !== 3) return false;
    if (unwrap(call.args[1]) !== entityParam || unwrap(call.args[2]) !== permissionParam) return false;
    const accessArg = unwrap(call.args[0]);
    if (!isMemberOrIdentifier(accessArg)) return false;
    if (exposedAccessExpr && accessArg !== exposedAccessExpr) return false;
    if (memoDeps !== null) {
      const rootId = accessArg.split('.')[0];
      if (!memoDeps.includes(accessArg) && !memoDeps.includes(rootId)) return false;
    }
    return true;
  });
}

function fallbackMethodIsFalse(fallbackObject, methodName, allowNullish = false) {
  const value = unwrap(fallbackObject);
  if (value === 'null' || value === 'undefined') return allowNullish;
  const entries = parseInlineObjectEntries(value);
  if (!entries) return false;
  const matching = entries.filter(item => item.name === methodName);
  if (matching.length !== 1 || matching[0].kind !== 'method' || matching[0].async) return false;
  const expression = extractBodyReturnExpression(matching[0].body);
  return expression !== null && unwrap(expression) === 'false';
}

function stripUseMemoTypeArgs(expr) {
  const head = expr.match(/^useMemo\s*</);
  if (!head) return expr;
  const mask = codeMask(expr);
  const afterGeneric = skipTypeArguments(expr, mask, head[0].length - 1);
  if (afterGeneric < 0) return expr;
  return `useMemo${expr.slice(afterGeneric)}`;
}

function extractMemoDeps(depsArg) {
  const trimmed = unwrap(depsArg ?? '');
  if (!trimmed.startsWith('[') || closingIndex(trimmed, 0) !== trimmed.length - 1) return [];
  return splitTopLevel(trimmed.slice(1, -1), ',').map(s => unwrap(s)).filter(Boolean);
}

function extractFactoryReturnedObjectLiteral(context, factoryExpr, at) {
  let rawFactory = unwrap(factoryExpr);
  if (isIdentifier(rawFactory)) {
    const decl = localDeclaration(context, rawFactory, at);
    if (decl) {
      rawFactory = unwrap(decl.expression);
    } else {
      const fn = context.functions.find(f => f.kind === 'declaration' && f.name === rawFactory && containsScope(scopeAt(context.mask, f.index), scopeAt(context.mask, at)));
      if (!fn) return null;
      rawFactory = `(${fn.params}) => ${context.source.slice(fn.start, fn.end + 1)}`;
    }
  }
  const arrow = splitTopLevel(rawFactory, '=>');
  if (arrow.length !== 2) return null;
  const rawBody = arrow[1].trim();
  const body = unwrap(rawBody);
  if (rawBody.startsWith('(') && body.startsWith('{') && closingIndex(body, 0) === body.length - 1) {
    return body;
  }
  if (body.startsWith('{') && closingIndex(body, 0) === body.length - 1) {
    const bodyMask = codeMask(body);
    const returns = [...bodyMask.matchAll(/\breturn(?![\w$])/g)];
    const objectReturns = [];
    let lastReturnEnd = -1;
    for (const ret of returns) {
      if (ret.index < lastReturnEnd) continue;
      const start = ret.index + ret[0].length;
      const expr = splitTopLevel(body.slice(start, -1), ';')[0];
      lastReturnEnd = start + expr.length;
      const returned = unwrap(expr);
      if (returned === 'null' || returned === 'undefined') continue;
      if (returned.startsWith('{') && closingIndex(returned, 0) === returned.length - 1) {
        objectReturns.push(returned);
      } else {
        return null;
      }
    }
    return objectReturns.length === 1 ? objectReturns[0] : null;
  }
  return null;
}

function extractProvidedObjectInfo(context, valueExpression, at) {
  let expr = unwrap(valueExpression);
  let exprAt = at;
  if (isIdentifier(expr)) {
    const decl = localDeclaration(context, expr, at);
    if (!decl) return null;
    expr = unwrap(decl.expression);
    exprAt = decl.index;
  }
  if (expr.startsWith('{') && closingIndex(expr, 0) === expr.length - 1) {
    return { objectLiteral: expr, memoDeps: null };
  }
  const memoCall = parseCall(stripUseMemoTypeArgs(expr));
  if (memoCall?.name === 'useMemo' && memoCall.args.length >= 2) {
    const objectLiteral = extractFactoryReturnedObjectLiteral(context, memoCall.args[0], exprAt);
    if (!objectLiteral) return null;
    return { objectLiteral, memoDeps: extractMemoDeps(memoCall.args[1]) };
  }
  return null;
}

function providerOverridesCanUseEntityOperation(context) {
  return /\b(?:const|let|var|function)\s+canUseEntityOperation\b/.test(context.mask);
}

function contextDefaultValueSafe(context, ctxName, methodName) {
  const decl = context.declarations.find(item => item.name === ctxName);
  if (!decl) return false;
  const call = parseCall(decl.expression);
  if (!call || (call.name !== 'createContext' && call.name !== 'React.createContext')) return false;
  const defaultArg = call.args[0];
  if (!defaultArg || !defaultArg.trim()) return true;
  return fallbackMethodIsFalse(defaultArg, methodName, true);
}

function evaluateProviderTagSafeMethods(context, tagStart, tagContentEnd) {
  let idx = tagStart;
  let valueExpr = null;
  let uncertain = false;
  while (idx < tagContentEnd) {
    if (context.mask[idx] === '{') {
      const end = closingIndex(context.source, idx);
      if (end < 0) { uncertain = true; break; }
      uncertain = true;
      idx = end + 1;
      continue;
    }
    const valProp = context.mask.slice(idx).match(/^value\s*=\s*\{/);
    if (valProp) {
      const open = idx + valProp[0].length - 1;
      const end = closingIndex(context.source, open);
      if (end < 0) { uncertain = true; break; }
      if (valueExpr !== null) uncertain = true;
      valueExpr = context.source.slice(open + 1, end);
      idx = end + 1;
      continue;
    }
    idx++;
  }
  if (uncertain || valueExpr === null || providerOverridesCanUseEntityOperation(context)) {
    return new Set();
  }
  const info = extractProvidedObjectInfo(context, valueExpr, tagStart);
  if (!info) return new Set();
  const entries = parseInlineObjectEntries(info.objectLiteral);
  if (!entries) return new Set();
  const counts = new Map();
  for (const entry of entries) counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
  return new Set(
    entries
      .filter(entry => entry.kind === 'method' && counts.get(entry.name) === 1
        && delegatesDirectlyToCanUseEntityOperation(entry, entries, info.memoDeps, context, tagStart))
      .map(entry => entry.name),
  );
}

function collectProviderTagsForName(context, localCtxName) {
  const results = [];
  const pattern = new RegExp(`<${esc(localCtxName)}\\.Provider\\b`, 'g');
  for (const match of context.mask.matchAll(pattern)) {
    const start = match.index + match[0].length;
    let end = start;
    while (end < context.mask.length && context.mask[end] !== '>') {
      if (context.mask[end] === '{') {
        const close = closingIndex(context.source, end);
        if (close < 0) break;
        end = close + 1;
        continue;
      }
      end++;
    }
    results.push(evaluateProviderTagSafeMethods(context, start, end));
  }
  return results;
}

function collectExternalProviderMethodSets(providerContext, ctxPublicNames, contexts) {
  if (!ctxPublicNames.length) return [];
  const sets = [];
  const namedImportsRe = /\bimport\s*\{([^}]+)\}\s*from\s*(['"])([^'"]+)\2/g;
  const nsImportsRe = /\bimport\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"]+)\2/g;
  for (const other of contexts) {
    if (other.file === providerContext.file) continue;
    for (const match of other.source.matchAll(namedImportsRe)) {
      if (other.mask.slice(match.index, match.index + 6) !== 'import' || !match[3].startsWith('.')) continue;
      const resolved = resolveRelativeTarget(other.file, match[3], contexts);
      if (!resolved || resolved.file !== providerContext.file) continue;
      for (const part of match[1].split(',')) {
        const clean = part.trim();
        if (!clean || /^type\s+/.test(clean)) continue;
        const pieces = clean.split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
        if (pieces.length && ctxPublicNames.includes(pieces[0])) {
          sets.push(...collectProviderTagsForName(other, pieces.at(-1)));
        }
      }
    }
    for (const match of other.source.matchAll(nsImportsRe)) {
      if (other.mask.slice(match.index, match.index + 6) !== 'import' || !match[2].startsWith('.')) continue;
      const resolved = resolveRelativeTarget(other.file, match[2], contexts);
      if (!resolved || resolved.file !== providerContext.file) continue;
      for (const pub of ctxPublicNames) {
        sets.push(...collectProviderTagsForName(other, `${match[1]}.${pub}`));
      }
    }
  }
  return sets;
}

function findProvenContextCanUseHooks(contexts) {
  const hooks = [];
  for (const context of contexts) {
    if (providerOverridesCanUseEntityOperation(context)) continue;

    const providers = new Map();
    for (const decl of context.declarations) {
      const call = parseCall(decl.expression);
      if (!call || (call.name !== 'createContext' && call.name !== 'React.createContext')) continue;
      const ctxName = decl.name;
      const inlineExport = /\bexport\s+$/.test(context.mask.slice(Math.max(0, decl.index - 16), decl.index));
      const ctxPublicNames = publicExportNames(context, ctxName, inlineExport);
      const allProviderSets = [
        ...collectProviderTagsForName(context, ctxName),
        ...collectExternalProviderMethodSets(context, ctxPublicNames, contexts),
      ];
      if (!allProviderSets.length) continue;
      let intersection = new Set(allProviderSets[0]);
      for (const nextSet of allProviderSets.slice(1)) {
        intersection = new Set([...intersection].filter(m => nextSet.has(m)));
      }
      if (intersection.size > 0) providers.set(ctxName, intersection);
    }
    if (!providers.size) continue;

    const hookDecls = [
      ...context.declarations.map(d => ({
        name: d.name,
        declIndex: d.index,
        inlineExport: /\bexport\s+$/.test(context.mask.slice(Math.max(0, d.index - 16), d.index)),
        expression: d.expression,
      })),
      ...context.functions.filter(fn => fn.kind === 'declaration').map(fn => ({
        name: fn.name,
        declIndex: fn.index,
        inlineExport: /\bexport\s+$/.test(context.mask.slice(Math.max(0, fn.index - 16), fn.index)),
        expression: `(${fn.params}) => ${context.source.slice(fn.start, fn.end + 1)}`,
      })),
    ];

    for (const hook of hookDecls) {
      const arrow = splitTopLevel(unwrap(hook.expression), '=>');
      if (arrow.length !== 2) continue;
      const bodyExpr = extractBodyReturnExpression(arrow[1]);
      if (!bodyExpr) continue;
      const coalesce = splitTopLevel(bodyExpr, '??');
      if (coalesce.length > 2) continue;
      const useCtxCall = parseCall(coalesce[0]);
      if (!useCtxCall || (useCtxCall.name !== 'useContext' && useCtxCall.name !== 'React.useContext') || useCtxCall.args.length !== 1) continue;
      const ctxName = unwrap(useCtxCall.args[0]);
      const methods = providers.get(ctxName);
      if (!methods || !methods.size) continue;
      const fallback = coalesce.length === 2 ? unwrap(coalesce[1]) : null;
      const publicNames = publicExportNames(context, hook.name, hook.inlineExport);
      for (const methodName of methods) {
        if (!contextDefaultValueSafe(context, ctxName, methodName)) continue;
        if (fallback && !fallbackMethodIsFalse(fallback, methodName, false)) continue;
        hooks.push({
          file: context.file,
          localName: hook.name,
          declIndex: hook.declIndex,
          exportedNames: publicNames,
          methodName,
        });
      }
    }
  }
  return hooks;
}

function resolveContextCanUseBindings(context, contexts, provenHooks, at) {
  const reachable = new Map();
  const addReachable = (localHookName, methodName, ownDeclIndex) => {
    if (!reachable.has(localHookName)) {
      reachable.set(localHookName, { methods: new Set(), ownDeclIndex });
    }
    reachable.get(localHookName).methods.add(methodName);
  };
  for (const hook of provenHooks) {
    if (hook.file === context.file) addReachable(hook.localName, hook.methodName, hook.declIndex);
  }
  for (const { specifier, names } of context.imports) {
    if (!specifier.startsWith('.')) continue;
    const resolved = resolveRelativeTarget(context.file, specifier, contexts);
    if (!resolved) continue;
    for (const clean of names) {
      if (!clean || /^type\s+/.test(clean)) continue;
      const pieces = clean.split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
      if (!pieces.length) continue;
      const importedName = pieces[0];
      const localName = pieces.at(-1);
      for (const hook of provenHooks) {
        if (hook.file === resolved.file && hook.exportedNames.includes(importedName)) {
          addReachable(localName, hook.methodName, -1);
        }
      }
    }
  }
  if (!reachable.size) return [];

  const scope = scopeAt(context.mask, at);
  const owner = ownerAt(context, at);
  const checkEnd = owner?.end ?? blockEnd(context.source, scope.at(-1));
  const bindings = [];

  const hookIsUnshadowed = (hookName, useIndex) => {
    const entry = reachable.get(hookName);
    if (!entry) return false;
    if (parameterShadow(context, hookName, 0, useIndex)) return false;
    if (hasAnyLocalBindingAt(context, hookName, useIndex, entry.ownDeclIndex)) return false;
    return true;
  };

  // 1. `const permission = usePermission();` (with optional TS type annotation)
  for (const decl of context.declarations) {
    if (decl.end >= at || !containsScope(scopeAt(context.mask, decl.index), scope)) continue;
    const call = parseCall(decl.expression);
    if (!call || call.args.filter(Boolean).length !== 0 || !hookIsUnshadowed(call.name, decl.index)) continue;
    if (mutated(context, decl.name, decl.end, checkEnd) || parameterShadow(context, decl.name, decl.index, at)) continue;
    for (const methodName of reachable.get(call.name).methods) {
      bindings.push({
        callName: `${decl.name}.${methodName}`,
        authorityKey: `hook:${decl.index}:${decl.name}`,
        accessExpr: `${decl.name}.access`,
        ownerVar: decl.name,
      });
    }
  }

  // 2. `const { canUse } = usePermission();`
  const destructPattern = /\bconst\s*\{([^}]+)\}\s*(?::\s*[^=\n]+)?=\s*/g;
  for (const match of context.mask.matchAll(destructPattern)) {
    const rhsStart = match.index + match[0].length;
    if (rhsStart >= at || !containsScope(scopeAt(context.mask, match.index), scope)) continue;
    const rhsEnd = Math.min(at, expressionEnd(context.source, context.mask, rhsStart));
    const rhsRaw = context.source.slice(rhsStart, rhsEnd).trim();
    const call = parseCall(rhsRaw);
    if (!call || call.args.filter(Boolean).length !== 0 || !hookIsUnshadowed(call.name, match.index)) continue;
    const allowedMethods = reachable.get(call.name).methods;
    const braceInner = context.source.slice(match.index + match[0].indexOf('{') + 1, match.index + match[0].indexOf('}'));
    const entries = [];
    for (const part of braceInner.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.includes('=')) continue;
      const pieces = trimmed.split(':').map(s => s.trim()).filter(Boolean);
      if (pieces.length < 1 || pieces.length > 2 || !pieces.every(isIdentifier)) continue;
      const [prop, alias = prop] = pieces;
      entries.push([prop, alias]);
    }
    const accessPair = entries.find(([prop, alias]) =>
      prop === 'access' && !mutated(context, alias, rhsEnd, checkEnd) && !parameterShadow(context, alias, match.index, at));
    for (const [prop, alias] of entries) {
      if (!allowedMethods.has(prop)) continue;
      if (mutated(context, alias, rhsEnd, checkEnd) || parameterShadow(context, alias, match.index, at)) continue;
      bindings.push({
        callName: alias,
        authorityKey: `hook-destructured:${match.index}`,
        accessExpr: accessPair ? accessPair[1] : null,
        ownerVar: alias,
      });
    }
  }
  const unique = new Map();
  for (const item of bindings) {
    if (!unique.has(item.callName)) unique.set(item.callName, item);
  }
  return [...unique.values()];
}

function resolveContextCanUseCalls(context, contexts, provenHooks, at) {
  return resolveContextCanUseBindings(context, contexts, provenHooks, at).map(item => item.callName);
}

function forwardedProps(context, definition, navigation) {
  const params = definition.params.trim();
  if (!params.startsWith('{')) return [];
  const end = closingIndex(params, 0);
  if (end < 0 || !/^\s*(?::\s*[\w.<>]+)?\s*$/.test(params.slice(end + 1))) return [];

  if (!navigation.length || navigation.some(tag => tag.uncertain)) return [];
  const bindings = splitTopLevel(params.slice(1, end), ',').map(part => part.split(':').map(value => value.trim()));
  const required = new Set();
  for (const tag of navigation) {
    for (const [key, value] of tag.props) {
      if (!collectionProps.has(key)) continue;
      const matches = bindings.filter(parts => parts.length <= 2 && parts.every(isIdentifier) && parts.at(-1) === value);
      if (matches.length !== 1 || mutated(context, value, definition.start, definition.end)
        || parameterShadow(context, value, definition.start, tag.index)) return [];
      required.add(matches[0][0]);
    }
  }
  return [...required];
}

// Recognize direct JSX, conditional logical JSX (`cond && <Nav />`, `a || <Nav />`,
// `a ?? <Nav />`), and single or chained ternary JSX (`a ? <A /> : b ? <B /> : null`)
// while rejecting function-valued expressions (`() => <Nav />`) and plain objects.
function isConditionalJsxExpression(expression, depth = 0) {
  if (depth > 8) return false;
  const val = unwrap(expression ?? '');
  if (!val || splitTopLevel(val, '=>').length !== 1) return false;
  if (val.startsWith('<')) return true;

  const ternary = splitTopLevel(val, '?');
  if (ternary.length >= 2) {
    const rest = ternary.slice(1).join(' ? ');
    const branches = splitTopLevel(rest, ':');
    if (branches.length >= 2) {
      return branches.some(branch => isConditionalJsxExpression(branch, depth + 1));
    }
  }
  for (const op of ['&&', '||', '??']) {
    const parts = splitTopLevel(val, op);
    if (parts.length >= 2) {
      return parts.some(part => isConditionalJsxExpression(part, depth + 1));
    }
  }
  return false;
}

// Determine whether `expression` actually renders `varName` as a value output
// (e.g. `nav`, `cond && nav`, `cond ? nav : null`, `a ?? nav`), excluding bare
// condition tests (`nav ? <div /> : null`, `nav && <div />`) and member reads (`obj.nav`).
function expressionRendersIdentifier(expression, varName, depth = 0) {
  if (depth > 8) return false;
  const val = unwrap(expression ?? '');
  if (!val) return false;
  if (val === varName) return true;

  const ternary = splitTopLevel(val, '?');
  if (ternary.length >= 2) {
    const rest = ternary.slice(1).join(' ? ');
    const branches = splitTopLevel(rest, ':');
    if (branches.length >= 2) {
      return branches.some(branch => expressionRendersIdentifier(branch, varName, depth + 1));
    }
  }
  const andParts = splitTopLevel(val, '&&');
  if (andParts.length >= 2) {
    return expressionRendersIdentifier(andParts.at(-1), varName, depth + 1);
  }
  for (const op of ['||', '??']) {
    const parts = splitTopLevel(val, op);
    if (parts.length >= 2) {
      return parts.some(part => expressionRendersIdentifier(part, varName, depth + 1));
    }
  }
  return false;
}

function rendersLocalJsxVar(returnMask, varName) {
  if (expressionRendersIdentifier(returnMask, varName)) return true;
  // Inspect top-level JSX `{ ... }` expression containers inside the returned JSX tree.
  for (let i = 0; i < returnMask.length; i++) {
    if (returnMask[i] !== '{') continue;
    const close = closingIndex(returnMask, i);
    if (close < 0) continue;
    const inner = returnMask.slice(i + 1, close);
    if (expressionRendersIdentifier(inner, varName)) return true;
  }
  return false;
}

function collectLetJsxAssignments(context, definition) {
  const slots = [];
  const declaredLets = new Map();
  for (const m of context.mask.matchAll(new RegExp(`\\blet\\s+(${id})\\b`, 'g'))) {
    if (m.index <= definition.start || m.index >= definition.end) continue;
    if (innermostBlockFunctionStart(context, m.index) !== definition.start) continue;
    declaredLets.set(m[1], m.index);
  }
  if (!declaredLets.size) return slots;
  for (const [name, declIndex] of declaredLets) {
    const assignRe = new RegExp(`(?<![\\w$.])${esc(name)}\\s*=(?![=>])\\s*`, 'g');
    for (const m of context.mask.matchAll(assignRe)) {
      if (m.index < declIndex || m.index >= definition.end) continue;
      if (innermostBlockFunctionStart(context, m.index) !== definition.start) continue;
      const rhsStart = m.index + m[0].length;
      const rhsEnd = Math.min(definition.end, expressionEnd(context.source, context.mask, rhsStart));
      const expression = context.source.slice(rhsStart, rhsEnd).trim();
      if (isConditionalJsxExpression(expression)) {
        slots.push({ name, index: m.index, end: rhsEnd, expression, declIndex });
      }
    }
  }
  return slots;
}

function renderedTags(context, definition) {
  // Include ALL returns belonging to `definition` (including returns inside `if`/`else`/`switch`/`catch`
  // blocks), while excluding returns inside nested inner functions/callbacks.
  const returns = [...context.mask.matchAll(/\breturn(?![\w$])/g)]
    .filter(match => definition.start < match.index
      && match.index < definition.end
      && innermostBlockFunctionStart(context, match.index) === definition.start)
    .map(match => {
      let start = match.index + match[0].length;
      while (start < definition.end && /[ \t]/.test(context.source[start])) start++;
      const end = Math.min(definition.end, expressionEnd(context.source, context.mask, start));
      const expression = context.source.slice(start, end);
      return { start, end, returnIndex: match.index, expression: codeMask(expression) };
    });
  const letSlots = collectLetJsxAssignments(context, definition);
  return context.tags.filter(tag => definition.start < tag.index && tag.index < definition.end
    && returns.some(result => (result.start <= tag.index && tag.index < result.end)
      || context.declarations.some(declaration => definition.start < declaration.index
        && declaration.index < tag.index
        && tag.index < declaration.end
        && declaration.end < result.returnIndex
        && isConditionalJsxExpression(declaration.expression)
        && innermostBlockFunctionStart(context, declaration.index) === definition.start
        && containsScope(scopeAt(context.mask, declaration.index), scopeAt(context.mask, result.returnIndex))
        && rendersLocalJsxVar(result.expression, declaration.name))
      || letSlots.some(slot => slot.index < tag.index
        && tag.index < slot.end
        && slot.end < result.returnIndex
        && containsScope(scopeAt(context.mask, slot.declIndex), scopeAt(context.mask, result.returnIndex))
        && rendersLocalJsxVar(result.expression, slot.name))));
}

function renderedNavigation(definition) {
  return definition.rendered.filter(tag => isNavigation(tag.name)
    && (tag.uncertain || [...tag.props.keys()].some(prop => collectionProps.has(prop))));
}

export function navigationGate(entries) {
  return navigationEvidence(entries).verified;
}

// The public launcher selects item.key. Filtering on a different property,
// transforming the collection, or selecting a different target needs proof.
function workspaceGate(context, tag, contextCanUse = []) {
  if (!navigationProps(tag) || shadowed(context.mask, tag.name)) return false;
  const owner = ownerAt(context, tag.index);
  const props = owner?.params.match(/^\s*\{([^}]+)\}\s*(?::\s*[\w$]+)?\s*$/)?.[1];
  if (!props || !owner.rendered.includes(tag)
    || !platformImport(context, 'react-router-dom', 'useNavigate', 'useNavigate')
    || !canUseEntityOperationValidAt(context, tag.index)) return false;
  const inputs = splitTopLevel(props, ',');
  let items = tag.props.get('items');
  if (isIdentifier(items)) {
    const list = localDeclaration(context, items, tag.index);
    if (!list || list.index < owner.start || mutated(context, items, list.end, owner.end)
      || new RegExp(String.raw`\b${esc(items)}\b`).test(context.mask.slice(list.end, tag.index))) return false;
    items = list.expression;
  }
  const filter = items && parseCall(items);
  const collection = filter?.name.slice(0, -7);
  if (!filter?.name.endsWith('.filter') || filter.args.filter(Boolean).length !== 1 || !inputs.includes(collection)
    || mutated(context, collection, owner.start, owner.end)) return false;
  const predicate = splitTopLevel(filter.args[0], '=>');
  const item = unwrap(predicate[0]).replace(/:\s*[^,)]+$/, '').trim();
  if (predicate.length !== 2 || !isIdentifier(item) || !permissionCall(predicate[1], item, context, tag.index, contextCanUse)) return false;
  const parsed = parseCall(predicate[1]);
  if (parsed.args.length === 3) {
    const [access, entity, permission] = parsed.args;
    if (!inputs.includes(access) || !boundAuthority(owner, access, collection) || access === item || access === collection || unwrap(entity) !== item + '.key'
      || mutated(context, access, owner.start, owner.end)) return false;
    if (!resolveMetaEntityReadKey(context, permission, tag.index)) return false;
  } else {
    const [entity, permission] = parsed.args;
    if (unwrap(entity) !== item + '.key' || !resolveMetaEntityReadKey(context, permission, tag.index)) return false;
  }
  const select = splitTopLevel(tag.props.get('onSelect'), '=>');
  const key = unwrap(select[0]);
  if (select.length !== 2 || !isIdentifier(key)) return false;
  const go = parseCall(select[1]);
  if (!go || go.args.length !== 1 || !isIdentifier(go.name) || go.name === key
    || localDeclaration(context, go.name, tag.index)?.expression !== 'useNavigate()') return false;
  const target = splitTopLevel(go.args[0], '+');
  return target.length === 2 && /^(['"])\/(?:[\w-]+\/)+\1$/.test(target[0]) &&
    (target[1] === key || (target[1] === 'encodeURIComponent(' + key + ')' && !shadowed(context.mask, 'encodeURIComponent')));
}

function buildNavigationContexts(entries) {
  return entries.map(entry => {
    const view = entry.surfaces ?? rowSurfaces(stripComments(entry.source));
    const ctx = {
      ...view,
      file: path.resolve(entry.file),
      allFunctionScopes: collectFunctionScopes(view.source, view.mask),
    };
    ctx.functions = functions(ctx);
    return ctx;
  });
}

export function createContextCanUseResolver(entries) {
  const contexts = buildNavigationContexts(entries);
  const provenHooks = findProvenContextCanUseHooks(contexts);
  return (fileIndex, at) => {
    const context = contexts[fileIndex];
    if (!context || !provenHooks.length) return [];
    return resolveContextCanUseBindings(context, contexts, provenHooks, at);
  };
}

export function navigationEvidence(entries) {
  const unverified = [];
  const contexts = buildNavigationContexts(entries);
  const provenHooks = findProvenContextCanUseHooks(contexts);
  // Check every caller of a forwarding component. Its internal JSX consumes
  // parameters and is accounted for at each call site, never as a second root.
  const forwarded = new Set();
  const evidence = new Map();
  const missing = new Map();
  for (const context of contexts) {
    for (const tag of context.tags) {
      const contextCanUse = resolveContextCanUseCalls(context, contexts, provenHooks, tag.index);
      if (context.grids.some(grid => grid.index === tag.index)) {
        const verified = workspaceGate(context, tag, contextCanUse);
        if (!verified) {
          unverified.push({ file: context.file, line: context.source.slice(0, tag.index).split('\n').length, props: ['items', 'onSelect'] });
        }
        evidence.set(tag, verified);
        continue;
      }
      const owner = ownerAt(context, tag.index);
      if (owner && !owner.rendered.includes(tag)) continue;
      let proof, sites;
      if (isNavigation(tag.name)) {
        if (!tag.uncertain && ![...tag.props.keys()].some(prop => collectionProps.has(prop) || ['visible', 'enabled'].includes(prop))) continue;
        const collections = [...tag.props].filter(([prop]) => collectionProps.has(prop));
        const unresolved = collections.filter(([, value]) => !collectionProof(context, value, tag.index, contextCanUse));
        if (unresolved.length && unresolved.length < collections.length) {
          unverified.push({ file: context.file, line: context.source.slice(0, tag.index).split('\n').length,
            props: unresolved.map(([prop]) => prop) });
          evidence.set(tag, false);
          continue;
        }
        proof = !tag.uncertain && (collections.length
          ? !unresolved.length
          : ['visible', 'enabled'].some(prop => tag.props.get(prop) && gateProof(context, tag.props.get(prop), tag.index, contextCanUse)));
      } else {
        const local = context.functions.find(fn => fn.kind === 'declaration' && fn.name === tag.name && containsScope(scopeAt(context.mask, fn.index), scopeAt(context.mask, tag.index)));
        const target = local ? { context, definition: local } : importedComponent(context, tag.name, contexts);
        if (!target) continue;
        const consumed = renderedNavigation(target.definition);
        if (!consumed.length) continue;
        for (const consumer of consumed) forwarded.add(consumer);
        const props = forwardedProps(target.context, target.definition, consumed);
        proof = !tag.uncertain && props.length > 0 && props.every(prop => collectionProof(context, tag.props.get(prop), tag.index, contextCanUse));
        // Without proven forwarding, locate the menu itself. Rendering the
        // wrapper does not imply rendering its conditional navigation.
        if (!props.length) sites = consumed.map(consumer => [consumer, target.context]);
      }
      evidence.set(tag, Boolean(proof));
      if (!proof) missing.set(tag, sites ?? [[tag, context]]);
    }
  }
  const roots = [...evidence.keys()].filter(tag => !forwarded.has(tag));
  const verified = !unverified.length && roots.length > 0 && roots.every(tag => evidence.get(tag));
  const locations = new Map(roots.flatMap(tag => missing.get(tag) ?? []));
  const missingGates = Array.from(locations, ([tag, context]) => ({
    file: context.file, line: context.source.slice(0, tag.index).split('\n').length,
  }));
  return { verified, unverified, hasEntries: evidence.size > 0, missingGates };
}
