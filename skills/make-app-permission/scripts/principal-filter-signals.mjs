// Bounded source reader. Start at a principal call or gateway request, never
// classify an arbitrary local object by the spelling of scope or filter.
import { calls, closingIndex, codeMask, escapePattern, expressionEnd, identifier, parseCall, splitTopLevel, stripComments, unwrap } from './permission-source-expressions.mjs';
import {deployedConfig, fieldsOf, gatewayBinding, iamHeaders} from './principal-projection-binding.mjs';
import { bareName, containsScope, namedImports, scopeAt } from './permission-source-bindings.mjs';

const principal = /(?:get|fetch|query)PrincipalPermission(?:s|Response)?/;
const transports = new Set(['fetch', 'send', 'post', 'request', 'Request', 'makeWirePost']);
const browser = /\b(?:req|request)\s*\??\.\s*(?:query|body|params|headers)\b/;
const endpoint = /\/iam\/v1\/principal\/permission\b|\b(?:[A-Z_]*PRINCIPAL_PERMISSION_(?:URL|PATH)|principalPermission(?:Url|Path))\b/;

// Only bindings in an enclosing block can supply an argument. Type annotations
// are skipped at the declaration, never confused with the function's body.
function enclosingClassInfo(text, code, at) {
  const scopes = scopeAt(code, at);
  for (let i = scopes.length - 1; i >= 0; i--) {
    const open = scopes[i];
    const header = code.slice(Math.max(0, open - 200), open);
    const match = header.match(/\bclass\s+([\w$]+)(?:\s+extends\s+[\w$.<>,\s]+)?(?:\s+implements\s+[\w$.<>,\s]+)?\s*$/);
    if (!match) continue;
    const className = match[1];
    const classEnd = closingIndex(text, open);
    if (classEnd < 0 || at > classEnd) continue;
    const readonlyFields = new Map();
    const classBody = text.slice(open + 1, classEnd);
    const classMask = code.slice(open + 1, classEnd);
    let ctorBodyStart = -1;
    let ctorBodyEnd = -1;
    let depth = 0;
    for (let pos = 0; pos < classMask.length; pos++) {
      const ch = classMask[pos];
      if (ch === '{') { depth++; continue; }
      if (ch === '}') { depth = Math.max(0, depth - 1); continue; }
      if (depth !== 0) continue;
      if (classMask.startsWith('constructor', pos) && !/[\w$]/.test(classMask[pos - 1] ?? '') && !/[\w$]/.test(classMask[pos + 11] ?? '')) {
        let p = pos + 11;
        while (p < classMask.length && /\s/.test(classMask[p])) p++;
        if (classMask[p] !== '(') continue;
        const closeParen = closingIndex(classBody, p);
        if (closeParen < 0) break;
        const params = splitTopLevel(classBody.slice(p + 1, closeParen), ',').filter(Boolean);
        params.forEach((raw, paramIndex) => {
          const propMatch = raw.trim().match(/^(?:private|protected|public)\s+readonly\s+([\w$]+)\s*:\s*([\w$]+)\b/);
          if (propMatch) readonlyFields.set(propMatch[1], { typeName: propMatch[2], paramIndex });
        });
        let b = closeParen + 1;
        while (b < classMask.length && /\s/.test(classMask[b])) b++;
        if (classMask[b] === '{') {
          ctorBodyStart = b;
          ctorBodyEnd = closingIndex(classBody, b);
        }
        break;
      }
    }
    const outsideCtor = ctorBodyStart >= 0 && ctorBodyEnd >= 0
      ? classMask.slice(0, ctorBodyStart) + ' '.repeat(ctorBodyEnd - ctorBodyStart + 1) + classMask.slice(ctorBodyEnd + 1)
      : classMask;
    for (const fieldName of [...readonlyFields.keys()]) {
      if (new RegExp(String.raw`\bthis\s*\.\s*${escapePattern(fieldName)}\s*(?:\?\?|\|\||&&|[+\-*/%&|^])?=(?![=>])`).test(outsideCtor)) {
        readonlyFields.delete(fieldName);
      }
    }
    return { className, classStart: open, classEnd, readonlyFields };
  }
  return null;
}

function findClassBody(fileText, fileCode, className, requireExport) {
  const re = new RegExp(String.raw`\b(export\s+)?class\s+${escapePattern(className)}\b`, 'g');
  const matches = [...fileCode.matchAll(re)].filter(m => scopeAt(fileCode, m.index).length === 0);
  if (matches.length !== 1) return null;
  if (requireExport && !matches[0][1]) return null;
  const open = fileCode.indexOf('{', matches[0].index + matches[0][0].length);
  if (open < 0) return null;
  const close = closingIndex(fileText, open);
  if (close < 0) return null;
  return { start: open, end: close };
}

function findClassMethod(fileText, fileCode, classRange, methodName) {
  const body = fileText.slice(classRange.start + 1, classRange.end);
  const mask = fileCode.slice(classRange.start + 1, classRange.end);
  const found = [];
  let depth = 0;
  for (let pos = 0; pos < mask.length; pos++) {
    const ch = mask[pos];
    if (ch === '{') { depth++; continue; }
    if (ch === '}') { depth = Math.max(0, depth - 1); continue; }
    if (depth !== 0) continue;
    const head = mask.slice(pos).match(new RegExp(String.raw`^${escapePattern(methodName)}\s*(?:<[^>\n]*>\s*)?\(`));
    if (!head || /[\w$.]/.test(mask[pos - 1] ?? '')) continue;
    const openParen = pos + head[0].length - 1;
    const closeParen = closingIndex(body, openParen);
    if (closeParen < 0) continue;
    const rawParams = splitTopLevel(body.slice(openParen + 1, closeParen), ',').filter(Boolean);
    if (rawParams.some(p => p.trim().startsWith('...'))) continue;
    const params = rawParams.map(raw => ({
      name: raw.trim().split(/[:=?]/, 1)[0].trim(),
      hasDefault: /=/.test(raw),
    }));
    if (!params.every(p => bareName(p.name)) || new Set(params.map(p => p.name)).size !== params.length) continue;
    let cursor = closeParen + 1;
    let angle = 0;
    let paren = 0;
    let openBrace = -1;
    while (cursor < mask.length) {
      const c = mask[cursor];
      if (c === '<') angle++;
      else if (c === '>' && angle > 0) angle--;
      else if (c === '(') paren++;
      else if (c === ')' && paren > 0) paren--;
      else if (angle === 0 && paren === 0 && c === '{') { openBrace = cursor; break; }
      else if (angle === 0 && paren === 0 && c === ';') break;
      cursor++;
    }
    if (openBrace < 0) continue;
    const closeBrace = closingIndex(body, openBrace);
    if (closeBrace < 0) continue;
    found.push({
      params,
      soleInstanceMethod: /^\s*(?:async\s+)?$/.test(mask.slice(0,pos)) && !mask.slice(closeBrace+1).trim(),
      body: body.slice(openBrace + 1, closeBrace),
      mask: mask.slice(openBrace + 1, closeBrace),
    });
    pos = closeBrace;
  }
  return found.length === 1 ? found[0] : null;
}

function resolveClassTarget(typeName, text, code, resolveTypeImport) {
  const localClass = findClassBody(text, code, typeName, false);
  if (localClass) return { source: text, code, className: typeName, range: localClass, imported: false };
  const resolved = resolveTypeImport?.(typeName);
  if (!resolved?.source || !resolved?.exportedName) return null;
  const targetText = stripComments(resolved.source);
  const targetCode = codeMask(targetText);
  const range = findClassBody(targetText, targetCode, resolved.exportedName, true);
  if (!range) return null;
  return { source: targetText, code: targetCode, className: resolved.exportedName, range, imported: true };
}

function verifyGatewayClassMethod(classTarget, methodName, callArgCount, urlIndex) {
  const method = findClassMethod(classTarget.source, classTarget.code, classTarget.range, methodName);
  if (!method || callArgCount > method.params.length) return;
  if (method.params.slice(callArgCount).some(p => !p.hasDefault)) return;
  if (urlIndex >= method.params.length) return;
  if (browser.test(inputMask(method.body))) return 'untrusted';

  let leaf = method;
  let leafPathParam = method.params[urlIndex].name;
  let leafOptsIndex = -1;
  let leafOptsParam = null;

  const topFetches = calls(method.body, 'fetch');
  if (topFetches.length === 0) {
    // Allow 1-hop delegation to a sibling method on the same class forwarding path + options unchanged.
    const delegates = calls(method.body, identifier).filter(c =>
      /\bthis\s*\.\s*$/.test(method.mask.slice(0, c.index)) && c.name !== methodName);
    const matching = delegates.filter(c => {
      const pIdx = c.args.findIndex(a => unwrap(a) === leafPathParam);
      if (pIdx < 0) return false;
      const otherOpt = c.args.map((a, i) => ({ name: unwrap(a), i })).find(({ name, i }) =>
        i !== pIdx && method.params.some((p, pi) => pi !== urlIndex && pi < callArgCount && p.name === name));
      return Boolean(otherOpt);
    });
    if (matching.length !== 1) return;
    const delegate = matching[0];
    const targetMethod = findClassMethod(classTarget.source, classTarget.code, classTarget.range, delegate.name);
    if (!targetMethod || delegate.args.length > targetMethod.params.length) return;
    if (targetMethod.params.slice(delegate.args.length).some(p => !p.hasDefault)) return;
    if (browser.test(inputMask(targetMethod.body))) return 'untrusted';
    const dPathIdx = delegate.args.findIndex(a => unwrap(a) === leafPathParam);
    const targetOptCandidates = delegate.args
      .map((a, i) => ({ name: unwrap(a), i }))
      .filter(({ name, i }) => i !== dPathIdx
        && i < targetMethod.params.length
        && method.params.some((p, pi) => pi !== urlIndex && pi < callArgCount && p.name === name)
        && new RegExp(String.raw`\b${escapePattern(targetMethod.params[i].name)}\s*\.\s*body\b`).test(targetMethod.mask));
    if (targetOptCandidates.length !== 1) return;
    const dOptArg = targetOptCandidates[0];
    const callerOptIdx = method.params.findIndex(p => p.name === dOptArg.name);
    if (callerOptIdx < 0 || callerOptIdx >= callArgCount) return;
    const optMut = new RegExp(String.raw`\b${escapePattern(dOptArg.name)}(?:\s*\.\s*body)?\s*(?:\?\?|\|\||&&)?=(?![=>])`);
    if (optMut.test(method.mask) || calls(method.body, 'Object\\.assign').some(c => unwrap(c.args[0]) === dOptArg.name)) return;
    leaf = targetMethod;
    leafPathParam = targetMethod.params[dPathIdx].name;
    leafOptsParam = targetMethod.params[dOptArg.i].name;
    leafOptsIndex = callerOptIdx;
  } else if (topFetches.length === 1) {
    const candidateOpt = method.params.map((p, i) => ({ p, i })).filter(({ p, i }) =>
      i !== urlIndex && i < callArgCount && new RegExp(String.raw`\b${escapePattern(p.name)}\s*\.\s*body\b`).test(method.mask));
    if (candidateOpt.length !== 1) return;
    leafOptsParam = candidateOpt[0].p.name;
    leafOptsIndex = candidateOpt[0].i;
  } else {
    return;
  }

  const leafFetches = calls(leaf.body, 'fetch');
  if (leafFetches.length !== 1 || leafFetches[0].args.length !== 2) return;
  if (browser.test(inputMask(leaf.body))) return 'untrusted';
  const optMutRe = new RegExp(String.raw`\b${escapePattern(leafOptsParam)}(?:\s*\.\s*body)?\s*(?:\?\?|\|\||&&)?=(?![=>])`);
  if (optMutRe.test(leaf.mask) || calls(leaf.body, 'Object\\.assign').some(c => unwrap(c.args[0]) === leafOptsParam)) return;

  const [fetchUrlArg, fetchInitArg] = leafFetches[0].args;
  const fetchUrl = unwrap(fetchUrlArg);
  let urlValid = fetchUrl === leafPathParam;
  if (!urlValid) {
    const urlCall = parseCall(fetchUrl);
    if (urlCall && urlCall.name.startsWith('this.') && unwrap(urlCall.args[0] ?? '') === leafPathParam) {
      const helperName = urlCall.name.slice(5);
      const urlHelper = bareName(helperName) && findClassMethod(classTarget.source, classTarget.code, classTarget.range, helperName);
      if (urlHelper && !browser.test(inputMask(urlHelper.body))) urlValid = true;
    }
  }
  if (!urlValid) return;

  const initFields = fieldsOf(unwrap(fetchInitArg));
  if (!initFields.length || initFields.some(f => f.key === '?')) return;
  const bodyField = initFields.find(f => f.key === 'body');
  const methodField = initFields.find(f => f.key === 'method');
  if (!bodyField || !methodField) return;

  const methodVal = unwrap(methodField.value);
  let methodValid = /^(['"])POST\1$/.test(methodVal);
  if (!methodValid && bareName(methodVal)) {
    const mDecl = leaf.body.match(new RegExp(String.raw`\bconst\s+${escapePattern(methodVal)}\s*=\s*([^;]+);`));
    if (mDecl && new RegExp(String.raw`^${escapePattern(leafOptsParam)}\s*\.\s*method\b`).test(unwrap(mDecl[1]))) {
      methodValid = true;
    }
  }
  if (!methodValid) return;

  const isStringifyOptsBody = expr => {
    const c = parseCall(unwrap(expr));
    if (!c || c.args.length !== 1) return false;
    const isJson = c.name === 'JSON.stringify' || (c.name === 'stringify'
      && namedImports(classTarget.source, classTarget.code).some(m => m.specifier === 'lossless-json' && m.names.includes('stringify')));
    return isJson && new RegExp(String.raw`^${escapePattern(leafOptsParam)}\s*\.\s*body$`).test(unwrap(c.args[0]));
  };

  const bodyVal = unwrap(bodyField.value);
  let bodyValid = isStringifyOptsBody(bodyVal);
  let forbidRawBody = false;
  if (!bodyValid && bareName(bodyVal)) {
    const beforeFetch = leaf.body.slice(0, leafFetches[0].index);
    const beforeMask = leaf.mask.slice(0, leafFetches[0].index);
    const assignRe = new RegExp(String.raw`(?<![\w$.])${escapePattern(bodyVal)}\s*=(?![=>])\s*`, 'g');
    const assigns = [];
    for (const m of beforeMask.matchAll(assignRe)) {
      if (/\b(?:const|let|var)\s+$/.test(beforeMask.slice(Math.max(0, m.index - 16), m.index))) continue;
      const rhsStart = m.index + m[0].length;
      const rhsEnd = expressionEnd(leaf.body, leaf.mask, rhsStart);
      assigns.push(unwrap(leaf.body.slice(rhsStart, rhsEnd)));
    }
    let hasJsonBody = false;
    let invalidAssign = false;
    for (const rhs of assigns) {
      if (browser.test(inputMask(rhs))) return 'untrusted';
      if (isStringifyOptsBody(rhs)) {
        hasJsonBody = true;
      } else if (new RegExp(String.raw`^${escapePattern(leafOptsParam)}\s*\.\s*rawBody(?:\s+as\s+[\w$<>|\s]+)?$`).test(rhs)) {
        forbidRawBody = true;
      } else {
        invalidAssign = true;
      }
    }
    if (hasJsonBody && !invalidAssign) bodyValid = true;
  }
  if (!bodyValid) return;

  return { kind: 'class-options', optionsIndex: leafOptsIndex, forbidRawBody };
}

function isTrustedConfigAppKey(serviceSources, propName) {
  let hasEnvOrLiteralSource = false;
  let hasUnverifiedSource = false;
  const propPattern = new RegExp(String.raw`\b${escapePattern(propName)}\b`);
  const envOrLiteral = rhs => /\b(?:process\.)?env\.MAKE_APP_KEY\b/.test(rhs) || /^(['"])[\w-]+\1$/.test(rhs);
  const safeForward = rhs => new RegExp(String.raw`^(?:(?:this|[\w$]+)\.)?${escapePattern(propName)}$`).test(rhs);
  for (const src of serviceSources) {
    if (!propPattern.test(src)) continue;
    const text = stripComments(src);
    const code = codeMask(text);
    const appKeyDecl = new RegExp(String.raw`\b(?:const|let|var)\s+${escapePattern(propName)}\s*(?::[^=;]+)?=\s*([^;]+);`, 'g');
    for (const m of code.matchAll(appKeyDecl)) {
      const rhs = unwrap(text.slice(m.index + m[0].indexOf('=') + 1, m.index + m[0].length - 1));
      if (browser.test(inputMask(rhs))) return 'untrusted';
      if (envOrLiteral(rhs)) hasEnvOrLiteralSource = true;
      else if (!safeForward(rhs)) hasUnverifiedSource = true;
    }
    const propMut = new RegExp(String.raw`\.${escapePattern(propName)}\s*(?:\?\?|\|\||&&)?=(?![=>])\s*([^;]+);`, 'g');
    for (const m of code.matchAll(propMut)) {
      const rhs = unwrap(text.slice(m.index + m[0].indexOf('=') + 1, m.index + m[0].length - 1));
      if (browser.test(inputMask(rhs))) return 'untrusted';
      hasUnverifiedSource = true;
    }
    const propAssign = new RegExp(String.raw`(?:^|[{,\n])\s*${escapePattern(propName)}\s*:\s*([^,}\n]+)`, 'g');
    for (const m of code.matchAll(propAssign)) {
      // Skip TypeScript type annotations like `appKey: string;` inside `type ... = { ... }`
      const rawRhs = text.slice(m.index + m[0].indexOf(':') + 1, m.index + m[0].length).trim();
      if (/^(?:string|unknown|any)\s*;?$/.test(rawRhs)) continue;
      const rhs = unwrap(rawRhs.replace(/;$/, ''));
      if (browser.test(inputMask(rhs))) return 'untrusted';
      if (envOrLiteral(rhs)) hasEnvOrLiteralSource = true;
      else if (!safeForward(rhs)) hasUnverifiedSource = true;
    }
  }
  return hasEnvOrLiteralSource && !hasUnverifiedSource;
}

function visibleBindings(code, index) {
  const stack = [];
  const blocks = new Map();
  for (const match of code.slice(0, index).matchAll(/[{}]|\b(?:const|let|var)\s+([\w$]+)\s*(?::(?:[^=;{}]|\{[^{}]*\})*)?(?:=(?![=>])\s*|(?=;))/g)) {
    if (match[0] === '{') stack.push(match.index);
    else if (match[0] === '}') stack.pop();
    else {
      const block = stack.at(-1);
      if (!blocks.has(block)) blocks.set(block, new Map());
      blocks.get(block).set(match[1], match.index + match[0].length);
    }
  }
  return new Map([undefined, ...stack].flatMap(block => [...(blocks.get(block) ?? [])]));
}

function initializer(text, start) {
  const mask = codeMask(text);
  if (mask[start] === '{') {
    const end = closingIndex(text, start);
    if (end >= 0) return text.slice(start, end + 1);
  }
  return splitTopLevel(splitTopLevel(text.slice(start), ';')[0], '\n')[0];
}

function inputMask(value) {
  return codeMask(value.replace(/\[\s*(['"])(query|body|params|headers)\1\s*\]/g, '.$2'));
}

function enclosingParameter(code,index,name) {
  return scopeAt(code,index).some(open=>{
    const signature=code.slice(0,open).match(/\(([^()]*)\)\s*(?::[^;{}=]+)?(?:=>\s*)?$/);
    return signature && splitTopLevel(signature[1],',').some(param=>param.split(/[:=]/,1)[0].trim()===name);
  });
}

// Follow only references to this binding before the wire call. The same name
// in a sibling block or an independent reporting request supplies no evidence.
function mutations(text, code, name, start, stop) {
  const refs = new Map([[start,start]]);
  const prefix = code.slice(start,stop);
  const refers = (value,index) => bareName(value) && refs.get(visibleBindings(code,index).get(value)) <= index;
  const aliases = /(?<![\w$.])([\w$]+)\s*(?::[^=;{}]+)?=(?![=>])\s*/g;
  for (const match of prefix.matchAll(aliases)) {
    const position = start + match.index + match[0].length;
    const target = unwrap(initializer(text,position));
    if (!bareName(target)) continue;
    const bindings = visibleBindings(code, position);
    const linked = refs.get(bindings.get(target));
    if (linked === undefined || linked > position) continue;
    const binding = bindings.get(match[1]);
    if (binding !== undefined && !refs.has(binding)) refs.set(binding,position);
  }
  const changes = [];
  const writes = /\b([\w$]+)((?:\s*\.\s*[\w$]+|\s*\[[^\]\n]*\])*)\s*(?:\?\?|\|\||&&|[+\-*/%&|^])?=(?![=>])\s*/g;
  for (const match of prefix.matchAll(writes)) {
    const index = start + match.index;
    if (/(?:\b(?:const|let|var)|\.)\s*$/.test(prefix.slice(0,match.index)) || !refers(match[1],index)) continue;
    const key = match[2].replace(/\s/g,'').replace(/^\./,'') || undefined;
    if (!key && match[1] !== name) continue;
    changes.push({key,value:initializer(text,index + match[0].length)});
  }
  for (const merge of calls(text.slice(start,stop),'Object\\.assign')) {
    if (!refers(unwrap(merge.args[0]),start + merge.index)) continue;
    for (const value of merge.args.slice(1).filter(Boolean)) changes.push({value});
  }
  return changes;
}

// Keep destructuring in the declaration's lexical scope. Record the selected
// property, not just the spelling of a local variable.
function destructuredInputs(text, code, at) {
  const scope = scopeAt(code, at);
  const values = new Map();
  for (const match of code.slice(0, at).matchAll(/\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*/g)) {
    if (!containsScope(scopeAt(code, match.index), scope)) continue;
    const input = unwrap(initializer(text, match.index + match[0].length));
    for (const field of splitTopLevel(match[1], ',')) {
      const [key, local = key] = splitTopLevel(field, ':');
      if (bareName(key) && bareName(local)) values.set(local, input + '.' + key);
    }
  }
  return values;
}

// Resolve references from the final body. Unknown transformations stay open.
// Only direct inputs and the visible aliases of those inputs establish a
// browser origin. Never search unrelated declarations for suspicious words.
function requestOrigin(text, code, at, bindings, resolve, classContext) {
  const selected = destructuredInputs(text, code, at);
  const changed = new Map();
  const changes = name => {
    if (!bindings.has(name)) return [];
    if (!changed.has(name)) changed.set(name, mutations(text, code, name, bindings.get(name), at));
    return changed.get(name);
  };
  const identityWrites = name => {
    const owner = scopeAt(code, at).findLast(open =>
      /\([^()]*\)\s*(?::[^;{}=]+)?(?:=>\s*)?$/.test(code.slice(0, open)));
    if (owner === undefined) return [];
    const write = new RegExp(String.raw`\b${escapePattern(name)}\s*\.\s*verifiedIdentity(?:\s*\.\s*tenantId)?\s*=(?!=|>)\s*`, 'g');
    const inputs = [...code.slice(owner, at).matchAll(write)].map(match =>
      initializer(text, owner + match.index + match[0].length));
    for (const [alias, start] of bindings) {
      if (start < owner || resolve(alias) !== name + '.verifiedIdentity') continue;
      for (const change of changes(alias)) inputs.push(change.value);
    }
    return inputs;
  };
  function supplied(value, seen = new Set()) {
    const expression = unwrap(value);
    const mask = inputMask(expression);
    if (browser.test(mask)) return true;
    if (seen.has(expression) || seen.size >= 24) return false;
    seen.add(expression);
    for (const match of mask.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)) {
      const name = match[1];
      const tail = mask.slice(match.index + name.length);
      if (/^\s*\??\.\s*(?:query|body|params|headers)\b/.test(tail)) {
        const root = resolve(name);
        if (/^(?:req|request)$/.test(root) || (bareName(root) && enclosingParameter(code, at, root))) return true;
      }
      if (/^\s*\.\s*verifiedIdentity\b/.test(tail) && identityWrites(name).some(input => supplied(input, seen))) return true;
      if (selected.has(name) && supplied(selected.get(name), seen)) return true;
      if (!bindings.has(name)) continue;
      if (supplied(initializer(text, bindings.get(name)), seen)) return true;
      if (changes(name).some(change => supplied(change.value, seen))) return true;
    }
    return false;
  }
  function stable(input) {
    let value = unwrap(input);
    for (let i = 0; i < 12 && bindings.has(value); i++) {
      if (changes(value).length || selected.has(value) || enclosingParameter(code, at, value)) return;
      value = unwrap(initializer(text, bindings.get(value)));
    }
    return value;
  }
  function trustedTenant(expr) {
    const resolvedExpr = stable(expr);
    const directTenant = resolvedExpr?.match(/^([\w$]+)\.verifiedIdentity\.tenantId$/);
    if (directTenant && enclosingParameter(code, at, directTenant[1]) && !bindings.has(directTenant[1]) && !identityWrites(directTenant[1]).length) {
      return true;
    }
    if (!classContext?.info || !resolvedExpr) return false;
    const repoUser = resolvedExpr.match(/^([\w$]+)\.tenantId$/);
    if (!repoUser) return false;
    const userVar = repoUser[1];
    if (!bindings.has(userVar) || changes(userVar).length || selected.has(userVar)) return false;
    const initExpr = unwrap(initializer(text, bindings.get(userVar)));
    const ctxCallMatch = initExpr.match(/^await\s+this\.([\w$]+)\.([\w$]+)\s*(?:<[^>\n]*>\s*)?\(/);
    if (!ctxCallMatch) return false;
    const [, ctxField, getMethod] = ctxCallMatch;
    const fieldMeta = classContext.info.readonlyFields.get(ctxField);
    if (!fieldMeta) return false;
    const ctxTarget = resolveClassTarget(fieldMeta.typeName, text, code, classContext.resolveTypeImport);
    if (!ctxTarget) return false;
    const method = findClassMethod(ctxTarget.source, ctxTarget.code, ctxTarget.range, getMethod);
    if (!method) return false;
    if (browser.test(inputMask(method.body))) return 'untrusted';
    if (method.params.some(p => new RegExp(String.raw`\b${escapePattern(p.name)}\s*\??\.\s*(?:query|body|params|headers)\b`).test(inputMask(method.body)))) {
      return 'untrusted';
    }
    return /['"`]\/(?:make\/|api\/make\/)?auth\/current-context['"`]/.test(method.body)
      && /\btenantId\b/.test(method.body)
      && /\bthrow\b/.test(method.mask);
  }
  function trustedAppKey(expr, deploymentOnly) {
    const app = stable(expr);
    const local = name=>bindings.has(name) || enclosingParameter(code,at,name);
    if (app === 'process.env.MAKE_APP_KEY') return !local('process');
    // Follow the actual local deployment setting, never a property name alone.
    const config = app?.match(/^([\w$]+)\.appKey$/)?.[1];
    if (config && bindings.has(config)) {
      const init = stable(config);
      const frozen = init && parseCall(init);
      if (frozen?.name !== 'Object.freeze' || frozen.args.length !== 1 || local('Object') || local('process')) return false;
      const fields = fieldsOf(frozen.args[0]);
      return fields.length === 1 && fields[0].key === 'appKey' && fields[0].value === 'process.env.MAKE_APP_KEY';
    }
    if (/^(['"])[\w-]+\1$/.test(app ?? '')) return !deploymentOnly;
    if (!classContext?.info || !app) return false;
    const fieldMatch = app.match(/^this\.([\w$]+)$/);
    if (!fieldMatch) return false;
    const fieldMeta = classContext.info.readonlyFields.get(fieldMatch[1]);
    if (!fieldMeta || fieldMeta.paramIndex < 0) return false;
    const sources = classContext.serviceSources ?? [text];
    let instantiations = 0;
    const ctorRe = new RegExp(String.raw`\bnew\s+${escapePattern(classContext.info.className)}\s*\(`, 'g');
    for (const src of sources) {
      const srcText = stripComments(src);
      const srcCode = codeMask(srcText);
      for (const m of srcCode.matchAll(ctorRe)) {
        const open = m.index + m[0].length - 1;
        const close = closingIndex(srcText, open);
        if (close < 0) return false;
        instantiations++;
        const ctorArgs = splitTopLevel(srcText.slice(open + 1, close), ',');
        if (ctorArgs.length <= fieldMeta.paramIndex) return false;
        if (ctorArgs.slice(0, fieldMeta.paramIndex + 1).some(a => a.trim().startsWith('...'))) return false;
        const arg = unwrap(ctorArgs[fieldMeta.paramIndex]);
        if (browser.test(inputMask(arg))) return 'untrusted';
        if (arg === 'process.env.MAKE_APP_KEY' || /^(['"])[\w-]+\1$/.test(arg)) continue;
        const cfgProp = arg.match(/^([\w$]+)\.([\w$]+)$/);
        if (cfgProp && !/^(?:req|request)$/.test(cfgProp[1])) {
          const cfgTrust = isTrustedConfigAppKey(sources, cfgProp[2]);
          if (cfgTrust === 'untrusted') return 'untrusted';
          if (cfgTrust === true) continue;
        }
        return false;
      }
    }
    return !deploymentOnly && instantiations > 0;
  }
  function trustedScope(value, deploymentOnly) {
    const scope = stable(value);
    if (!scope) return false;
    const template = scope.match(/^\x60make:\/\/\$\{([^{}]+)\}\/meta\/app\/\$\{([^{}]+)\}\x60$/);
    const parts = template ? template.slice(1) : splitTopLevel(scope,'+');
    if (!template && (parts.length !== 4 || !/^(['"])make:\/\/\1$/.test(parts[0]) ||
        !/^(['"])\/meta\/app\/\1$/.test(parts[2]))) return false;
    const tenantOk = trustedTenant(parts[template ? 0 : 1]);
    if (tenantOk === 'untrusted') return 'untrusted';
    const appOk = trustedAppKey(parts.at(-1), deploymentOnly);
    if (appOk === 'untrusted') return 'untrusted';
    return Boolean(appOk && tenantOk);
  }
  return {supplied, trustedScope, changes, stable};
}

// A helper can place the body before or after options. Only a single, visible
// forwarding implementation can establish the slot. Never evaluate a host module.
function forwardedBody(text, code, call, urlIndex, imported, bindings, directTarget) {
  if (/\.\s*$/.test(code.slice(0,call.index))) return directTarget ? instanceArgument(text,code,call,bindings) : undefined;
  if (bindings.has(call.name)) return;
  const owner = imported ?? text;
  const mask = imported ? codeMask(owner) : code;
  const name = escapePattern(call.name);
  const pattern = new RegExp(String.raw`\b(export\s+)?(?:async\s+)?(function\s+${name}|const\s+${name}\s*=\s*(?:async\s*)?)\s*\(`,'g');
  const definitions = [...mask.matchAll(pattern)];
  if (definitions.length !== 1) return;
  const [definition] = definitions;
  if (imported ? !definition[1] || scopeAt(mask,definition.index).length
    : !containsScope(scopeAt(mask,definition.index),scopeAt(code,call.index))) return;
  const open = definition.index + definition[0].length - 1;
  const end = closingIndex(owner,open);
  if (end < 0) return;
  const signature = owner.slice(open+1,end).replace(/<\s*\w+\s*,\s*\w+\s*>/g,'');
  const args = splitTopLevel(signature,',');
  if (args.some(arg=>/[=]/.test(arg))) return;
  const params = args.map(arg=>arg.split(':')[0].trim());
  if (params.length !== call.args.length || new Set(params).size !== params.length || !params.every(bareName)) return;
  const start = mask.indexOf('{',end);
  const between = mask.slice(end+1,start).trim();
  const arrow = definition[2].startsWith('const');
  if (start < 0 || arrow !== between.endsWith('=>') ||
    !/^(?::\s*[\w$.]+(?:\s*<[\w$.\s]+>)?\s*)?(?:=>)?$/.test(between)) return;
  const stop = closingIndex(owner,start);
  if (stop < 0) return;
  return serializedArgument(owner,params,owner.slice(start+1,stop).trim(),urlIndex,directTarget);
}

function serializedArgument(owner,params,body,urlIndex,directTarget) {
  const first = splitTopLevel(body,';')[0];
  const returned = first.match(/^(?:return[ \t]+|const\s+\w+\s*=\s*)(?:await\s+)?(.+)$/s);
  if (!returned || calls(body,'fetch').length !== 1 || (params.length===3 && !/^return\b/.test(first))) return;
  if (params.length===3 && body.slice(first.length).replace(/^;/,'').trim()) return;
  const fetch = parseCall(returned[1]);
  if (fetch?.name !== 'fetch' || fetch.args.length !== 2) return;
  const path = params[urlIndex];
  if (fetch.args[0] !== path && !(params.length===4 && urlIndex===1 &&
    fetch.args[0] === '\x60${'+params[0]+'.baseUrl}${'+path+'}\x60')) return;
  const fields = fieldsOf(fetch.args[1]);
  const options = new Map(fields.map(({key,value})=>[key,value]));
  if (options.size !== fields.length || options.has('?') || !/^(['"])POST\1$/.test(options.get('method'))) return;
  const json = parseCall(options.get('body') ?? '');
  if (!json || json.args.length!==1) return;
  if (browser.test(inputMask(json.args[0]))) return 'untrusted';
  if (json.name!=='JSON.stringify' && !(json.name==='stringify' &&
    namedImports(owner).some(m => m.specifier === 'lossless-json' && m.names.includes('stringify')))) return;
  const index = params.indexOf(json.args[0]);
  if (index < 0 || index === urlIndex) return;
  const usesBody = new RegExp(String.raw`\b${escapePattern(params[index])}\b`);
  if (fields.some(field=>field.key!=='body' && usesBody.test(codeMask(field.value)))) return;
  if (directTarget) {
    if (index!==2 || !iamHeaders(options.get('headers'), 'process.env.MAKE_APP_KEY', params[1])) return;
  } else if (params.length===3 && urlIndex===0 && index===2) {
    // Only the options form can forward the third argument without a proven target.
    if (options.get('headers')!==params[1]+'.headers') return;
  } else if (params.length===4) {
    const headers = parseCall(options.get('headers') ?? '');
    if (urlIndex!==1 || index!==3 || headers?.args.length!==2 ||
      headers.args[0]!==params[0] || headers.args[1]!==params[2]) return;
  }
  return index;
}

// Share the function proof only for an unambiguous local instance and sender.
function instanceArgument(text,code,call,bindings) {
  const type = code.slice(0,call.index).match(/\bnew\s+([\w$]+)\s*\(\s*\)\s*\.\s*$/)?.[1];
  if (!type || bindings.has(type) || enclosingParameter(code,call.index,type)) return;
  const range = findClassBody(text,code,type,false);
  if (!range || code.match(new RegExp('\\b'+escapePattern(type)+'\\b','g'))?.length !== 2 ||
      !new RegExp('class\\s+'+escapePattern(type)+'\\s*$').test(code.slice(0,range.start))) return;
  const method = findClassMethod(text,code,range,call.name);
  if (!method?.soleInstanceMethod || method.params.length !== 3 || method.params.some(p=>p.hasDefault)) return;
  return serializedArgument(text,method.params.map(p=>p.name),method.body.trim(),0,true);
}

// Endpoint text nested in a response initializer is not a URL argument for
// subsequent diagnostics. Suppress only linked response/decoder results.
function responseValue(value, resolve) {
  const awaited = input=>parseCall(input.replace(/^await\s+/,'').replace(/^([\w$.]+)<[\w$.]+>\s*\(/,'$1('));
  const response = input=>{
    const call = awaited(input);
    return call && (call.name==='fetch' || principal.test(call.name));
  };
  if (response(value)) return true;
  const decoder = awaited(value);
  if (!decoder || !/^await\s/.test(value) || decoder.args.filter(Boolean).length!==2) return false;
  const [result,path] = decoder.args;
  return bareName(result) && endpoint.test(path) && response(resolve(result));
}

export function principalFilterSignals(source, resolveImport = () => undefined, extra = {}) {
  const { resolveTypeImport, serviceSources } = extra;
  const results = [];
  if (!/principal[_/]?permission/i.test(source)) return results;
  const text = stripComments(source);
  const code = codeMask(text);
  const principalBodies = [];
  // Inspect custom transports only when the call points at the IAM path.
  // For computed URLs keep the narrower enclosing principal-method boundary.
  for (const invocation of calls(text,identifier)) {
    // A condition is not a transport. Its nested calls are visited independently.
    if (/^(?:if|for|while|switch|catch)$/.test(invocation.name) && !/\.\s*$/.test(code.slice(0,invocation.index))) continue;
    const call = invocation.args.at(-1)==='' && invocation.args.length>1
      ? {...invocation,args:invocation.args.slice(0,-1)} : invocation;
    // new URL(path, base) constructs a destination. Its second argument is
    // not request options. Inspect the enclosing transport and its options.
    if (call.name === 'URL' && /\bnew\s*$/.test(code.slice(0,call.index))) continue;
    const option = principal.test(call.name);
    if (!option && !transports.has(call.name) && !call.args.slice(0,2).some(arg=>
      endpoint.test(arg.split(/[,;\n)]/,1)[0]) || (call.args.length>=3 && bareName(arg)))) continue;
    const opening = code.slice(call.end).match(/^\s*(?:=>\s*)?\{/);
    if (opening) {
      const start = call.end + opening[0].length - 1;
      if (option) principalBodies.push([start, closingIndex(text, start)]);
      continue;
    }
    const bindings = visibleBindings(code, call.index);
    const resolve = input => {
      let value = input;
      const seen = new Set();
      while (bindings.has(value) && !seen.has(value) && seen.size < 12) {
        seen.add(value);
        value = unwrap(initializer(text,bindings.get(value)));
      }
      return value;
    };
    const locations = call.args.slice(0, call.args.length >= 3 ? 2 : 1).flatMap((arg, i) => {
      if (endpoint.test(arg)) return [i];
      const value = resolve(arg);
      return endpoint.test(value) && !responseValue(value, resolve) ? [i] : [];
    });
    const urlIndex = locations[0] ?? (call.name === 'makeWirePost' ? 1 : 0);
    const url = call.args[urlIndex] ?? '';
    const known = locations.length === 1;
    if (!option && !locations.length && !(transports.has(call.name) && !/^['"`]/.test(resolve(url))
        && principalBodies.some(([start, end]) => start < call.index && call.end < end))) continue;
    if (call.name === 'fetch' && /^new\s+Request\s*\(/.test(url)) continue;
    const seenKinds = new Set();
    const line = text.slice(0,call.index).split('\n').length;
    function note(kind, reason, expression) {
      // Different calls (even on one line) and multiple literal projections
      // must never collapse into a single adapter-eligible expression.
      if (kind!=='literal' && seenKinds.has(kind)) return;
      seenKinds.add(kind);
      results.push({kind,line,reason,expression});
    }
    const classInfo = enclosingClassInfo(text, code, call.index);
    const {supplied, trustedScope, changes, stable} = requestOrigin(text, code, call.index, bindings, resolve, {
      info: classInfo,
      resolveTypeImport,
      serviceSources,
    });
    const directTarget = call.args.length===3 && urlIndex===0 && /^(['"])MakeService\.GetResource\1$/.test(stable(call.args[1]));
    const gateway = option ? undefined : gatewayBinding(text,code,call);
    // A joined target is evidence only on a bound IAM transport, never on
    // another helper in the same file. Scope is checked separately below.
    if (!option) extra.observeTarget?.(known && gateway?.bodyIndex===2);
    function inspect(value, fixed) {
      if (supplied(value)) note('untrusted');
      else if (fixed && known && transports.has(call.name)) note('literal','literal filter requires paired evidence',fixed);
      else note('review','unresolved IAM payload or transformation');
    }
    function trace(input, mode, seen = new Set(), merged = false) {
      const value = unwrap(input);
      if (seen.has(value) || seen.size > 12) {
        note('review','unresolved IAM payload or transformation');
        return;
      }
      const next = new Set([...seen, value]);
      const parsed = parseCall(value);
      if (parsed?.name === 'JSON.stringify') return trace(parsed.args[0], 'body', next, merged);
      if (parsed?.name === 'Object.assign') {
        for (const arg of parsed.args.filter(Boolean)) trace(arg,mode,next,true);
        return;
      }
      if (bareName(value) && bindings.has(value)) {
        const start = bindings.get(value);
        const writes = changes(value);
        for (const change of writes) {
          if (!change.key) trace(change.value,mode,next,true);
          else if (mode === 'transport' && /^(?:body|data)$/.test(change.key)) trace(change.value,'body',next,true);
          else inspect(change.value);
        }
        return trace(initializer(text, start),mode,next,merged || writes.length > 0);
      }
      const fields = fieldsOf(value);
      if (mode === 'transport' && ['fetch', 'Request'].includes(call.name) && fields.length
        && !merged && !fields.some(field => ['body', '?'].includes(field.key))) {
        note('review', 'missing final IAM request body');
      }
      if (mode === 'body' && !merged && fields.length && fields.filter(field => field.key === 'scope').length !== 1) {
        note('review', 'missing or ambiguous scope on final IAM body');
      }
      for (const field of fields) {
        if (mode === 'transport' && ['body', 'data'].includes(field.key)) {
          trace(field.value, 'body', next, merged);
        } else if (mode === 'options' && field.key === 'verifiedIdentity') {
          if (supplied(field.value)) note('untrusted');
          else if (!/^[\w$]+\.verifiedIdentity$/.test(resolve(field.value))) note('review', 'unresolved forwarded identity');
        } else if (field.key === 'scope') {
          const scopeTrust = trustedScope(field.value, directTarget || gateway?.bodyIndex===2);
          if (supplied(field.value) || scopeTrust === 'untrusted') note('untrusted');
          else if (scopeTrust !== true || (merged && field.value !== 'scope')) {
            if (!merged && gateway?.configured && deployedConfig(serviceSources,extra.serviceFiles,source,classInfo)) {
              results.push({kind:'review',line,configured:true,reason:'verify the authenticated tenant at the configured IAM call'});
            } else note('review', 'unresolved final IAM scope, verify the authenticated tenant and configured app');
          }
        } else if (field.key === 'filter' || field.key === 'permissionKeys') {
          // Only a single literal on a scoped wire body is eligible for the
          // additional production-adapter gate. Options and transforms stay open.
          const fixed = !merged && mode === 'body' && fields.length === 2 && fields.some(f => f.key === 'scope')
            && field.key === 'filter' && field.value.match(/^\{\s*(?:expression|["']expression["'])\s*:\s*"([^"\\]+)"\s*,?\s*\}$/)?.[1];
          inspect(field.value, fixed);
        } else if (field.key === '?') {
          if (field.value.startsWith('...')) trace(field.value.slice(3),mode,next,true);
          else inspect(field.value);
        }
      }
      if (!fields.length && (merged || mode !== 'options' || /\b(?:filter|permissionKeys)\b/.test(codeMask(value)))) inspect(value);
    }
    if (option) {
      for (const arg of call.args) trace(arg, 'options');
    } else if (call.args.length >= 3) {
      const args = call.args;
      if(gateway?.untrusted)note('untrusted');
      else if(gateway?.keys){
        results.push({kind:'projection',line,reason:'wildcard projection requires wire and paired evidence',...gateway});
        continue;
      }
      const rest = args.filter((_,index)=>index!==urlIndex);
      // Standard post(url, body, options) and makeWirePost(ctx, url, body)
      // retain their signatures. An ambiguous custom call is never scope proof.
      const explicit = [3,4].includes(args.length) && known && !args.some(arg=>arg.startsWith('...'));
      const imported = explicit ? resolveImport(call.name) : undefined;
      const shadowed = enclosingParameter(code,call.index,call.name);
      const local = explicit && !shadowed ? gateway?.bodyIndex ??
        forwardedBody(text,code,call,urlIndex,imported,bindings,directTarget) : undefined;
      if (local==='untrusted') {
        note('untrusted');
        continue;
      }
      const receiver = code.slice(0,call.index).match(/([\w$]+)\s*\.\s*$/)?.[1];
      const localBinding = bindings.has(receiver ?? call.name) || imported !== undefined ||
        new RegExp(String.raw`\bfunction\s+${escapePattern(call.name)}\s*\(`).test(code) ||
        new RegExp(String.raw`\bimport\s+(?:\{[^}]*\b)?${escapePattern(call.name)}\b`).test(code);
      const standard = explicit && !localBinding && !shadowed;
      // An injected post can only be a candidate for the separate wire
      // capture and full-vs-filtered decision gate, never scope-only proof.
      const injectedPost = explicit && shadowed && !receiver && !localBinding
        && args.length===3 && call.name==='post' && urlIndex===0;
      let body = local;
      let classTransport;
      const thisField = explicit && classInfo ? code.slice(0, call.index).match(/\bthis\s*\.\s*([\w$]+)\s*\.\s*$/)?.[1] : undefined;
      if (body === undefined && thisField) {
        const fieldMeta = classInfo.readonlyFields.get(thisField);
        const targetClass = fieldMeta && resolveClassTarget(fieldMeta.typeName, text, code, resolveTypeImport);
        if (targetClass) {
          classTransport = verifyGatewayClassMethod(targetClass, call.name, args.length, urlIndex);
          if (classTransport === 'untrusted') {
            note('untrusted');
            continue;
          }
        }
      }
      if (args.length===4) {
        const target = resolve(args[2]);
        const scoped = fieldsOf(resolve(args[3])).filter(field=>field.key==='scope').length === 1;
        if (urlIndex!==1 || !/^(['"])(?:MakeService\.)?GetResource\1$/.test(target) || !scoped) body=undefined;
        else if (standard && !receiver && call.name==='makeWirePost') body=3;
      } else {
        if (standard && call.name==='makeWirePost' && urlIndex===1) body=2;
        if ((standard || injectedPost) && call.name==='post' && urlIndex===0 && fieldsOf(resolve(args[1])).some(f=>f.key==='scope')) body=1;
      }
      if (classTransport?.kind === 'class-options') {
        const optArg = args[classTransport.optionsIndex];
        const optVal = resolve(optArg);
        const optFields = fieldsOf(optVal);
        const optMutated = changes(optArg).length > 0;
        const allowedOptKeys = new Set(['method', 'target', 'body', 'headers', 'signal', 'scope', 'redirect']);
        const methodField = optFields.find(f => f.key === 'method');
        const bodyField = optFields.find(f => f.key === 'body');
        const targetField = optFields.find(f => f.key === 'target');
        const rawBodyField = optFields.find(f => f.key === 'rawBody');
        const validMethod = methodField && /^(['"])POST\1$/.test(resolve(methodField.value));
        const validTarget = !targetField || /^(['"])(?:MakeService\.)?GetResource\1$/.test(resolve(targetField.value));
        if (supplied(optArg)) {
          note('untrusted');
        } else if (optMutated || !optFields.length || !validMethod || !bodyField || !validTarget
          || (classTransport.forbidRawBody && rawBodyField)
          || optFields.some(f => !allowedOptKeys.has(f.key))) {
          trace(optArg, 'transport', new Set(), true);
          note('review', 'unresolved IAM payload or transformation');
        } else {
          trace(bodyField.value, 'body');
        }
      } else if (body !== undefined) {
        trace(args[body],'body');
        // Options must not override a proven payload.
        if (injectedPost && !seenKinds.has('literal')) note('review','injected transport requires actual request evidence');
        if ((standard || injectedPost) && body === 1) {
          const value = resolve(args[2]);
          const options = fieldsOf(value);
          if (changes(args[2]).length || (!options.length && !/^\{\s*\}$/.test(value)) || options.some(f=>!['headers','signal'].includes(f.key))) {
            trace(args[2],'transport',new Set(),true);
            note('review','unresolved IAM payload or transformation');
          }
        }
      } else {
        // Identify the scope-only argument for review, never infer its origin
        // or the body ultimately sent from the wrapper's signature.
        const payload=explicit && args.length===3 && urlIndex===0 &&
          /^(['"])(?:MakeService\.)?GetResource\1$/.test(stable(args[1])) && fieldsOf(args[2]);
        note('review',payload?.length===1 && payload[0].key==='scope'
          ? 'scope-only argument; verify final transport, authenticated tenant and deployment App with verifyScopeRoute'
          : 'unverified '+args.length+'-argument transport binding');
        for (const arg of rest) trace(arg,'transport',new Set(),true);
      }
    } else if (call.name === 'post') {
      trace(call.args[1] ?? '', 'body');
    } else if (call.name === 'makeWirePost') {
      trace(call.args.at(-1), 'body');
    } else {
      trace(call.args[1] ?? call.args[0], 'transport');
    }
  }
  return results;
}
