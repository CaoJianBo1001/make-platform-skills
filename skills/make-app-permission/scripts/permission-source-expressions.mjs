// A bounded expression reader, not a JavaScript evaluator. Unknown atoms remain
// unknown; only supported boolean structure can establish a necessary gate.
export const identifier = String.raw`[A-Za-z_$][\w$]*`;
export const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Keep offsets and executable template interpolations. A slash inside a regex
// character class is never a comment delimiter. This is lexical masking, not
// a parser or an authorization proof; unknown expressions stay unknown below.
const lexicalCache = new Map();
function lexicalMasks(source) {
  if (lexicalCache.has(source)) return lexicalCache.get(source);
  const code = source.split(''), comments = source.split('');
  const blank = (start, end, comment = false) => {
    for (let i = start; i < end; i++) if (!/[\r\n]/.test(source[i])) {
      code[i] = ' ';
      if (comment) comments[i] = ' ';
    }
    if (!comment) code[start] = '_';
  };
  const regexEnd = start => {
    let inClass = false;
    for (let i = start + 1; i < source.length && !/[\r\n]/.test(source[i]); i++) {
      if (source[i] === '\\') { i++; continue; }
      if (source[i] === '[') inClass = true;
      else if (source[i] === ']') inClass = false;
      else if (source[i] === '/' && !inClass) {
        while (/[a-z]/i.test(source[i + 1] ?? '') && i + 1 < source.length) i++;
        return i + 1;
      }
    }
    return -1;
  };
  const contexts = [{ template: false, regexAllowed: true, previous: '', parens: [], braces: [] }];
  let i = 0;
  while (i < source.length) {
    const context = contexts.at(-1), ch = source[i], next = source[i + 1];
    if (context.template) {
      const start = i;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === '`' || (source[i] === '$' && source[i + 1] === '{')) break;
        i++;
      }
      if (i > start) blank(start, i);
      if (source[i] === '`') { blank(i, ++i); contexts.pop(); }
      else if (i < source.length) {
        i += 2;
        contexts.push({ template: false, interpolation: true, regexAllowed: true, previous: '', parens: [], braces: [] });
      }
      continue;
    }
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '/' && (next === '/' || next === '*')) {
      const start = i;
      if (next === '/') { while (i < source.length && !/[\r\n]/.test(source[i])) i++; }
      else { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; }
      blank(start, i, true); continue;
    }
    if (ch === '"' || ch === "'") {
      const start = i++;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i++] === ch) break;
      }
      blank(start, Math.min(i, source.length)); context.regexAllowed = false; context.previous = 'literal'; continue;
    }
    if (ch === '`') {
      blank(i, ++i); context.regexAllowed = false; context.previous = 'literal';
      contexts.push({ template: true }); continue;
    }
    if (ch === '/' && context.regexAllowed && context.previous !== '<') {
      const end = regexEnd(i);
      if (end >= 0) { blank(i, end); i = end; context.regexAllowed = false; context.previous = 'literal'; continue; }
    }
    if (/[A-Za-z_$\d]/.test(ch)) {
      const start = i++;
      while (i < source.length && /[\w$]/.test(source[i])) i++;
      context.previous = source.slice(start, i);
      context.regexAllowed = /^(?:return|throw|case|delete|void|typeof|yield|await|in|of|instanceof|else|do)$/.test(context.previous);
      continue;
    }
    if (ch === '(') {
      context.parens.push(/^(?:if|while|for|with|switch|catch)$/.test(context.previous));
      context.regexAllowed = true;
    } else if (ch === ')') context.regexAllowed = context.parens.pop() ?? false;
    else if (ch === '{') {
      context.braces.push(context.previous === '=>' || context.previous === ')' || context.previous === 'else' || context.previous === 'try');
      context.regexAllowed = true;
    } else if (ch === '}') {
      if (context.interpolation && !context.braces.length) { contexts.pop(); i++; continue; }
      context.regexAllowed = context.braces.pop() ?? true;
    } else if (ch === ']') context.regexAllowed = false;
    else if ((ch === '+' || ch === '-') && next === ch) { context.previous = ch + ch; i += 2; continue; }
    else context.regexAllowed = ch !== '.';
    context.previous = ch === '>' && source[i - 1] === '=' ? '=>' : ch;
    i++;
  }
  const result = { code: code.join(''), comments: comments.join('') };
  if (lexicalCache.size >= 12) lexicalCache.delete(lexicalCache.keys().next().value);
  lexicalCache.set(source, result);
  return result;
}

export const stripComments = source => lexicalMasks(source).comments;

export function closingIndex(source, start) {
  return closingMaskIndex(codeMask(source), start);
}

function closingMaskIndex(source, start) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (')]}'.includes(ch)) {
      if (stack.pop() !== ch) return -1;
      if (!stack.length) return i;
    }
  }
  return -1;
}

export function splitTopLevel(source, separator) {
  const mask = codeMask(source);
  const parts = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    if ('([{'.includes(mask[i])) {
      const end = closingMaskIndex(mask,i);
      if (end < 0) return [source];
      i = end; continue;
    }
    if (mask.startsWith(separator,i)) {
      if (separator === '?' && ['?', '.'].includes(source[i + 1])) { i++; continue; }
      parts.push(source.slice(start,i).trim());
      i += separator.length - 1; start = i + 1;
    }
  }
  return [...parts,source.slice(start).trim()];
}

export function unwrap(source) {
  let value = source.trim();
  while (value.startsWith('(') && closingIndex(value,0) === value.length - 1) value = value.slice(1,-1).trim();
  return value;
}

// Skip balanced TypeScript generic type arguments `<...>` without mistaking
// function-type arrows `=>` or comparisons for closing angle brackets.
export function skipTypeArguments(source, mask, start) {
  let cursor = start;
  while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
  if (mask[cursor] !== '<') return -1;
  let angleDepth = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = cursor; i < mask.length; i++) {
    const ch = mask[i];
    if (ch === '(') { parenDepth++; continue; }
    if (ch === ')') { if (--parenDepth < 0) return -1; continue; }
    if (ch === '{') { braceDepth++; continue; }
    if (ch === '}') { if (--braceDepth < 0) return -1; continue; }
    if (ch === '[') { bracketDepth++; continue; }
    if (ch === ']') { if (--bracketDepth < 0) return -1; continue; }
    if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      if (ch === '=' && mask[i + 1] === '>') { i++; continue; }
      if (ch === ';') return -1;
      if (ch === '<') { angleDepth++; continue; }
      if (ch === '>') {
        angleDepth--;
        if (angleDepth === 0) return i + 1;
      }
    }
  }
  return -1;
}

export function parseCall(source) {
  const value = unwrap(source);
  const match = value.match(new RegExp(`^(${identifier}(?:\\??\\.${identifier})*)`));
  if (!match) return null;
  const mask = codeMask(value);
  let open = match[0].length;
  while (open < value.length && /\s/.test(value[open])) open++;
  if (mask[open] === '?' && mask[open + 1] === '.') {
    open += 2;
    while (open < value.length && /\s/.test(value[open])) open++;
  }
  if (mask[open] === '<') {
    const afterGeneric = skipTypeArguments(value, mask, open);
    if (afterGeneric < 0) return null;
    open = afterGeneric;
    while (open < value.length && /\s/.test(value[open])) open++;
  }
  if (value[open] !== '(' || closingIndex(value, open) !== value.length - 1) return null;
  return { name: match[1].replace(/\?\./g, '.'), args: splitTopLevel(value.slice(open + 1, -1), ',') };
}

// Offsets are preserved when masking literals, so matches cannot come from
// comments/diagnostic strings. Returned arguments still retain real literals.
export function codeMask(source) {
  return lexicalMasks(source).code;
}

export function calls(source, namePattern) {
  const mask = codeMask(source);
  return [...mask.matchAll(new RegExp(`\\b(${namePattern})(?=\\s*(?:\\?\\.)?\\s*[<(])`, 'g'))].flatMap(match => {
    let open = match.index + match[0].length;
    while (open < mask.length && /\s/.test(mask[open])) open++;
    if (mask[open] === '?' && mask[open + 1] === '.') {
      open += 2;
      while (open < mask.length && /\s/.test(mask[open])) open++;
    }
    if (mask[open] === '<') {
      const afterGeneric = skipTypeArguments(source, mask, open);
      if (afterGeneric < 0) return [];
      open = afterGeneric;
      while (open < mask.length && /\s/.test(mask[open])) open++;
    }
    if (mask[open] !== '(') return [];
    const end = closingIndex(source, open);
    if (end < 0) return [];
    return [{ name: match[1].replace(/\?\./g, '.'), index: match.index, end: end + 1, args: splitTopLevel(source.slice(open + 1, end), ',') }];
  });
}

function isJsxStartPosition(mask, start, index, jsxDepth) {
  if (jsxDepth > 0 || index === start) return true;
  let prev = index - 1;
  while (prev >= start && /\s/.test(mask[prev])) prev--;
  if (prev < start) return true;
  if ('([{?:,=&|!;'.includes(mask[prev])) return true;
  if (mask[prev] === '>' && mask[prev - 1] === '=') return true;
  if (/[A-Za-z_$]/.test(mask[prev])) {
    let wordStart = prev;
    while (wordStart > start && /[\w$]/.test(mask[wordStart - 1])) wordStart--;
    return /^(?:return|yield|await|case|default)$/.test(mask.slice(wordStart, prev + 1));
  }
  return false;
}

export function expressionEnd(source, mask, start) {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let jsxDepth = 0;
  let inJsxTag = false;
  let jsxTagName = '';
  let jsxTagIsClosing = false;
  let jsxTagBraceBase = 0;
  let lineStart = start;
  for (let i = start; i < mask.length; i++) {
    const ch = mask[i];
    if (ch === '(') { parenDepth++; continue; }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      else if (!inJsxTag && jsxDepth === 0) return i;
      continue;
    }
    if (ch === '[') { bracketDepth++; continue; }
    if (ch === ']') {
      if (bracketDepth > 0) bracketDepth--;
      else if (!inJsxTag && jsxDepth === 0) return i;
      continue;
    }
    if (ch === '{') { braceDepth++; continue; }
    if (ch === '}') {
      if (braceDepth > 0) braceDepth--;
      else if (!inJsxTag && jsxDepth === 0) return i;
      continue;
    }
    if (inJsxTag) {
      if (parenDepth === 0 && bracketDepth === 0 && braceDepth === jsxTagBraceBase && ch === '>') {
        let prev = i - 1;
        while (prev >= start && /\s/.test(mask[prev])) prev--;
        const selfClosing = prev >= start && mask[prev] === '/';
        inJsxTag = false;
        if (jsxTagIsClosing) {
          jsxDepth = Math.max(0, jsxDepth - 1);
        } else if (!selfClosing && jsxTagName) {
          const closeRe = new RegExp(`</\\s*${escapePattern(jsxTagName)}\\s*>`);
          if (closeRe.test(mask.slice(i + 1))) jsxDepth++;
        }
        jsxTagName = '';
        jsxTagIsClosing = false;
      }
      continue;
    }
    if (ch === '<' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      // Fragment open `<>`
      if (mask[i + 1] === '>' && isJsxStartPosition(mask, start, i, jsxDepth)) {
        if (mask.indexOf('</>', i + 2) >= 0) jsxDepth++;
        i++;
        continue;
      }
      // Fragment close `</>`
      if (mask[i + 1] === '/' && mask[i + 2] === '>') {
        jsxDepth = Math.max(0, jsxDepth - 1);
        i += 2;
        continue;
      }
      // Closing JSX tag `</TagName>`
      const closeMatch = mask.slice(i).match(new RegExp(`^</\\s*(${identifier}(?:\\.${identifier})*)\\s*>`));
      if (closeMatch && jsxDepth > 0) {
        jsxDepth = Math.max(0, jsxDepth - 1);
        i += closeMatch[0].length - 1;
        continue;
      }
      // Opening / self-closing JSX tag `<TagName ...>`
      if (isJsxStartPosition(mask, start, i, jsxDepth)) {
        const openMatch = mask.slice(i).match(new RegExp(`^<(${identifier}(?:\\.${identifier})*)`));
        if (openMatch) {
          let afterName = i + openMatch[0].length;
          if (mask[afterName] === '<') {
            const afterGeneric = skipTypeArguments(source, mask, afterName);
            if (afterGeneric >= 0) afterName = afterGeneric;
          }
          if (afterName < mask.length && /[\s/>]/.test(mask[afterName])) {
            inJsxTag = true;
            jsxTagName = openMatch[1];
            jsxTagIsClosing = false;
            jsxTagBraceBase = braceDepth;
            i = afterName - 1;
            continue;
          }
        }
      }
    }
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && !inJsxTag && jsxDepth === 0) {
      if (ch === ';') return i;
      if (ch === '\n' || ch === '\r') {
        const before = mask.slice(lineStart, i).trimEnd();
        const nextIndex = ch === '\r' && mask[i + 1] === '\n' ? i + 2 : i + 1;
        const after = mask.slice(nextIndex).trimStart();
        if (!before) { lineStart = nextIndex; continue; }
        const continuesBefore = /(?:=>|\?\?|\|\||&&|\*\*|===|!==|==|!=|<=|>=|[+\-*/%&|^<>=?:,.])$/.test(before)
          || /\b(?:as|satisfies|in|instanceof|new|typeof|void|delete|await|yield)$/.test(before);
        const continuesAfter = /^(?:\?\.|[.? :,]|\?\?|\|\||&&|\*\*|===|!==|==|!=|<=|>=|[+\-*/%&|^<>=]|(?:as|satisfies|in|instanceof)\b)/.test(after);
        if (!continuesBefore && !continuesAfter) return i;
        lineStart = nextIndex;
      }
    }
  }
  return source.length;
}

export function declarations(source) {
  const mask = codeMask(source);
  const results = [];
  for (const match of mask.matchAll(new RegExp(`\\bconst\\s+(${identifier})\\b`, 'g'))) {
    let cursor = match.index + match[0].length;
    while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    // Optional TypeScript type annotation: `const name: Type = expr`
    if (mask[cursor] === ':') {
      cursor++;
      let depth = 0;
      let foundEq = false;
      while (cursor < mask.length) {
        const ch = mask[cursor];
        if ('([{<'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
        else if (ch === '>' && mask[cursor - 1] !== '=') depth = Math.max(0, depth - 1);
        else if (depth === 0 && ch === '=' && mask[cursor + 1] !== '>' && mask[cursor + 1] !== '=') {
          foundEq = true;
          break;
        } else if (depth === 0 && ch === ';') {
          break;
        }
        cursor++;
      }
      if (!foundEq) continue;
    }
    if (mask[cursor] !== '=' || mask[cursor + 1] === '=' || mask[cursor + 1] === '>') continue;
    let start = cursor + 1;
    while (start < source.length && /[ \t]/.test(source[start])) start++;
    const end = expressionEnd(source, mask, start);
    const expression = source.slice(start, end).trim();
    results.push({ name: match[1], expression, index: match.index, end });
  }
  return results;
}

function possibleTruths(source, atom) {
  const value = unwrap(source);
  const conditional = splitTopLevel(value,'?');
  if (conditional.length > 1) {
    if (conditional.length !== 2) return [true,false];
    const branches = splitTopLevel(conditional[1],':');
    if (branches.length !== 2) return [true,false];
    return possibleTruths(conditional[0],atom).flatMap(test => possibleTruths(branches[test ? 0 : 1],atom));
  }
  for (const operator of ['||','&&']) {
    const parts = splitTopLevel(value,operator);
    if (parts.length > 1) return [...new Set(parts.map(part=>possibleTruths(part,atom)).reduce((a,b)=>a.flatMap(x=>b.map(y=>operator === '&&' ? x && y : x || y))))];
  }
  if (value.startsWith('!') && !value.startsWith('!=')) return possibleTruths(value.slice(1),atom).map(x=>!x);
  const call = parseCall(value);
  if (call?.name === 'Boolean' && call.args.length === 1) return possibleTruths(call.args[0],atom);
  if (value === 'true') return [true];
  if (['false','null','undefined','0'].includes(value)) return [false];
  const known = atom(value);
  return known === undefined ? [true,false] : [known];
}

export function requiresGate(expression, matchesGate, knownTrue = []) {
  // A false/unknown expression with no occurrence of the gate is not evidence
  // that this particular permission is consumed.
  let seen = false;
  const outcomes = possibleTruths(expression, value => {
    if (matchesGate(value)) { seen = true; return false; }
    if (knownTrue.includes(value)) return true;
    return undefined;
  });
  return seen && !outcomes.includes(true);
}

export function deniesWithoutGate(expression, gate, knownTrue = []) {
  return possibleTruths(expression, value => value === gate ? false : knownTrue.includes(value) ? true : undefined).every(Boolean);
}
