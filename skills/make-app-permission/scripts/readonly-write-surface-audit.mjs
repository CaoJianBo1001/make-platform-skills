// Reverse static verification for strict read-only Make Apps.
// Three-state bounded static analysis:
//   - WRITE_FOUND        -> definite business-record write surface -> FAIL (exit 1), CRUD checks retained
//   - UNPROVEN           -> unresolved write candidate on a known boundary -> REVIEW_REQUIRED (exit 2), never auto-PASS
//   - VERIFIED_READ_ONLY -> all covered UI/Service boundaries verified write-free -> read-only mode permitted
import path from 'node:path';
import {
  calls,
  closingIndex,
  codeMask,
  declarations,
  escapePattern,
  expressionEnd,
  identifier,
  skipTypeArguments,
  splitTopLevel,
  stripComments,
  unwrap,
} from './permission-source-expressions.mjs';

const UI_MUTATION_CALL_NAMES = new Set([
  'createRecord',
  'createRecords',
  'createMakeEntityRecord',
  'createEntityRecord',
  'createBusinessRecord',
  'createRecordForApproval',
  'submitCreateRecord',
  'saveRecord',
  'submitRecord',
  'updateRecord',
  'updateRecords',
  'updateMakeEntityRecord',
  'updateEntityRecord',
  'patchRecord',
  'patchEntityRecord',
  'updateRecordCell',
  'updateCell',
  'saveCell',
  'commitCellEdit',
  'updateLookupRelations',
  'deleteRecord',
  'deleteRecords',
  'deleteMakeEntityRecord',
  'deleteEntityRecord',
  'removeRecord',
  'bulkUpdate',
  'batchUpdate',
  'bulkUpdateRecords',
  'batchUpdateRecords',
  'bulkDelete',
  'batchDelete',
  'bulkDeleteRecords',
  'batchDeleteRecords',
  'precheckRecordWritePermission',
  'uploadRecordFile',
  'uploadFiles',
  'deleteRecordFile',
  'deleteFile',
  'submitApproval',
  'startApproval',
  'withdrawApproval',
  'submitTaskAction',
]);

const ALWAYS_RECORD_JSX_WRITE_PROPS = new Set([
  'onCellEditCommit',
  'onSaveRecord',
  'onBulkEdit',
  'onBatchEdit',
  'onBatchDelete',
  'onRowEdit',
  'customEdit',
]);

const GENERIC_JSX_WRITE_PROPS = new Set([
  'onCreate',
  'onEdit',
  'onDelete',
]);

const NON_RECORD_UI_COMPONENT = /^(?:Filter|Preset|Tag|Chip|Badge|Pill|Search|Sort|Group|Column|View|Tab|Notification|Toast|Assistant|Chat|Session|Message|Breadcrumb|Alert|Banner|Image|Photo|Avatar|Media|Thumbnail|Preview|UploadPreview|FilePreview|AttachmentPreview)/i;
const RECORD_TABLE_SURFACE = /(?:CanvasTable|GroupTable|RecordTable|DataTable|MasterDataTable|MasterDataCanvasTable|MasterDataToolbar|RecordToolbar|RecordDetail|DetailDrawer)/i;

const SERVICE_REPO_WRITE_NAMES = new Set([
  'create',
  'update',
  'patch',
  'delete',
  'remove',
  'bulkUpdate',
  'batchUpdate',
  'bulkDelete',
  'batchDelete',
  'updateCell',
  'updateLookupRelations',
  'createRecord',
  'updateRecord',
  'deleteRecord',
  'deleteRecords',
  'upload',
  'uploadFiles',
  'deleteFile',
  'preUpload',
]);

const SERVICE_REPO_RECEIVER = /(?:^|\.)(?:records|recordRepo|recordRepository|recordService|makeRecords|recordAdapter|files|fileRepo|fileRepository|recordFiles|fileAdapter)$/i;
const HTTP_CLIENT_RECEIVER = /(?:^|\.)(?:api|http|axios|client|fetcher|requestClient|serviceApi|gateway)$/i;
const ROUTER_RECEIVER = /(?:^|\.)(?:app|router|server|fastify|hono|apiRouter|v1|routeGroup|subRouter|recordsRouter|entityRouter|entitiesRouter|[A-Za-z_$][\w$]*(?:App|Router|Server))$/;

const MAKE_WRITE_TARGET_RE = /(['"`])(MakeService\.(?:CreateResource|UpdateResource|DeleteResource|PatchResource|UpsertResource|BatchCreateResources?|BatchUpdateResources?|BatchDeleteResources?))\1/g;
const MAKE_READ_TARGET_RE = /^(?:MakeService\.)?(?:GetResource|ListResources|AggregateResources|CountResources)$/;
const MAKE_WRITE_TARGET_VALUE_RE = /^(?:MakeService\.)?(?:CreateResource|UpdateResource|DeleteResource|PatchResource|UpsertResource|BatchCreateResources?|BatchUpdateResources?|BatchDeleteResources?)$/;
const MAKE_WRITE_TARGET_HINT_RE = /(?:CreateResource|UpdateResource|DeleteResource|PatchResource|UpsertResource|BatchCreate|BatchUpdate|BatchDelete)/;

function lineOf(source, index) {
  return source.slice(0, Math.max(0, index)).split('\n').length;
}

function isTypeScriptFile(file) {
  return /\.(?:ts|tsx|mts|cts)$/i.test(file);
}

function scopeAt(mask, at) {
  const scope = [];
  for (let i = 0; i < at; i++) {
    if (mask[i] === '{') scope.push(i);
    else if (mask[i] === '}') scope.pop();
  }
  return scope;
}

const containsScope = (parent, child) => parent.every((brace, index) => child[index] === brace);

function isIdentifier(value) {
  return new RegExp(`^${identifier}$`).test(value);
}

function isSingleQuotedLiteral(value) {
  if (value.length < 2) return false;
  const quote = value[0];
  if ((quote !== "'" && quote !== '"') || value[value.length - 1] !== quote) return false;
  for (let i = 1; i < value.length - 1; i++) {
    if (value[i] === '\\') { i++; continue; }
    if (value[i] === quote) return false;
  }
  return true;
}

function stripTypeAssertion(expression) {
  let value = unwrap(expression ?? '');
  while (value) {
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

// Mask compile-time TypeScript `type`, `interface`, parameter type annotations
// (including arrow function parameters), and variable type annotations containing
// `import(...)` or `MakeService.*` while preserving exact offsets and newlines.
export function maskTypeDeclarations(stripped, file) {
  if (!isTypeScriptFile(file)) return stripped;
  const code = codeMask(stripped);
  const chars = stripped.split('');
  const blank = (start, end) => {
    for (let i = start; i < end; i++) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
    }
  };

  // 1. interface Foo<...> { ... }
  const interfaceDecl = /(?:^|[;\n}])([ \t]*(?:export\s+)?(?:declare\s+)?interface\s+[A-Za-z_$][\w$]*)/g;
  for (const match of code.matchAll(interfaceDecl)) {
    const start = match.index + match[0].length - match[1].length;
    let cursor = match.index + match[0].length;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    if (code[cursor] === '<') {
      const afterGeneric = skipTypeArguments(stripped, code, cursor);
      if (afterGeneric >= 0) cursor = afterGeneric;
    }
    const openBrace = code.indexOf('{', cursor);
    const semiBefore = code.indexOf(';', cursor);
    if (openBrace >= 0 && (semiBefore < 0 || openBrace < semiBefore)) {
      const closeBrace = closingIndex(stripped, openBrace);
      if (closeBrace >= 0) blank(start, closeBrace + 1);
    }
  }

  // 2. type Foo<...> = ...;
  const typeAliasDecl = /(?:^|[;\n}])([ \t]*(?:export\s+)?(?:declare\s+)?type\s+[A-Za-z_$][\w$]*)/g;
  for (const match of code.matchAll(typeAliasDecl)) {
    const start = match.index + match[0].length - match[1].length;
    let cursor = match.index + match[0].length;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    if (code[cursor] === '<') {
      const afterGeneric = skipTypeArguments(stripped, code, cursor);
      if (afterGeneric < 0) continue;
      cursor = afterGeneric;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
    }
    if (code[cursor] !== '=' || code[cursor + 1] === '=' || code[cursor + 1] === '>') continue;
    let i = cursor + 1;
    let depth = 0;
    let lineStart = start;
    while (i < code.length) {
      const ch = code[i];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
      else if (depth === 0 && ch === ';') {
        i++;
        break;
      } else if (depth === 0 && ch === '\n') {
        const currentLine = code.slice(lineStart, i).trimEnd();
        const rest = code.slice(i + 1);
        const nextNonEmpty = rest.match(/^[ \t]*(?:\r?\n[ \t]*)*([^\r\n]*)/)?.[1]?.trimStart() ?? '';
        // Do NOT treat property access like `NS.readonly` as a type modifier.
        const continuesFromCurrent = /(?:=|=>|\||&|\?|:|,|<)$/.test(currentLine)
          || /(?:^|[^.\w$])(?:extends|infer|keyof|typeof|readonly)$/.test(currentLine);
        const continuesOnNext = /^(?:\||&|\?|:|\bextends\b)/.test(nextNonEmpty);
        if (!continuesFromCurrent && !continuesOnNext) break;
        lineStart = i + 1;
      }
      i++;
    }
    blank(start, i);
  }

  // 3. Function, method, AND arrow parameter type annotations:
  //    - `function request(target: 'MakeService.GetResource' | 'MakeService.CreateResource') {}`
  //    - `const f = (t: 'MakeService.GetResource' | 'MakeService.CreateResource') => {}`
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== '(') continue;
    const before = code.slice(Math.max(0, i - 24), i);
    if (/\b(?:if|while|for|switch|catch|return|throw)\s*$/.test(before)) continue;
    const close = closingIndex(stripped, i);
    if (close < 0) continue;
    const afterClose = code.slice(close + 1, Math.min(code.length, close + 160));
    const isArrowParams = /^\s*(?:=>|:\s*[^;={\n]{1,120}=>)/.test(afterClose);
    const isDeclParams = /\b(?:function(?:\s+[A-Za-z_$][\w$]*)?|[A-Za-z_$][\w$]*)\s*(?:<[^>\n]*>\s*)?$/.test(before)
      && /^\s*(?:\{|:\s*[^;={\n]{1,120}\{)/.test(afterClose);
    if (!isArrowParams && !isDeclParams) continue;
    let p = i + 1;
    let depth = 0;
    while (p < close) {
      const ch = code[p];
      if ('([{<'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      else if (ch === '>' && code[p - 1] !== '=') depth = Math.max(0, depth - 1);
      else if (depth === 0 && ch === ':') {
        const typeStart = p;
        let t = p + 1;
        let tDepth = 0;
        while (t < close) {
          const tc = code[t];
          if ('([{<'.includes(tc)) tDepth++;
          else if (')]}'.includes(tc)) tDepth = Math.max(0, tDepth - 1);
          else if (tc === '>' && code[t - 1] !== '=') tDepth = Math.max(0, tDepth - 1);
          else if (tDepth === 0 && (tc === ',' || (tc === '=' && code[t + 1] !== '>'))) break;
          t++;
        }
        blank(typeStart, t);
        p = t;
        continue;
      }
      p++;
    }
  }

  // 4. Variable type annotations containing `import(...)` or `MakeService.*` literals:
  //    e.g. `const x: import('@qfei-design/make-app-actions').Props = ...`
  for (const match of code.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(${identifier})\\s*:`, 'g'))) {
    const colon = match.index + match[0].length - 1;
    const cursor = annotationEnd(code, colon);
    if (code[cursor] === '=') {
      const rawType = stripped.slice(colon, cursor);
      if (/\bimport\s*\(|MakeService\./.test(rawType)) blank(colon, cursor);
    }
  }

  return chars.join('');
}

function extractDestructuredNames(patternText, names) {
  let trimmed = patternText.trim().replace(/^\.\.\./, '').trim();
  if (!trimmed) return;
  if (trimmed.startsWith('{')) {
    const close = closingIndex(trimmed, 0);
    if (close < 0) return;
    const inner = trimmed.slice(1, close);
    for (const entry of splitTopLevel(inner, ',')) {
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
        // `{ propKey: localAlias }` or `{ propKey: { nested: alias } }` -> bound name is RHS of `:`!
        extractDestructuredNames(colonParts.slice(1).join(':').trim(), names);
      } else if (isIdentifier(lhs)) {
        names.add(lhs);
      }
    }
    return;
  }
  if (trimmed.startsWith('[')) {
    const close = closingIndex(trimmed, 0);
    if (close < 0) return;
    const inner = trimmed.slice(1, close);
    for (const entry of splitTopLevel(inner, ',')) {
      const item = entry.trim();
      if (!item) continue;
      const lhs = splitTopLevel(item.replace(/^\.\.\./, ''), '=')[0].trim();
      extractDestructuredNames(lhs, names);
    }
    return;
  }
  const beforeDefault = splitTopLevel(trimmed, '=')[0].trim();
  const baseName = splitTopLevel(beforeDefault, ':')[0].trim().replace(/\?$/, '');
  if (isIdentifier(baseName)) names.add(baseName);
}

function extractParamNames(paramListText) {
  const names = new Set();
  const literalUnions = new Map();
  const paramTypes = new Map();
  let firstParam = null;
  for (const raw of splitTopLevel(paramListText, ',')) {
    const trimmed = raw.trim().replace(/^\.\.\./, '').replace(/^(?:public|private|protected|readonly)\s+/g, '');
    if (!trimmed) continue;
    const eqIdx = splitTopLevel(trimmed, '=')[0].trim();
    if (eqIdx.startsWith('{') || eqIdx.startsWith('[')) {
      const colonParts = splitTopLevel(eqIdx, ':');
      const patternPart = colonParts[0].trim();
      extractDestructuredNames(patternPart, names);
      if (patternPart.startsWith('{') && closingIndex(patternPart, 0) === patternPart.length - 1 && colonParts.length >= 2) {
        // Map source property key -> local binding name (`{ other: assistant }` maps `other` -> `assistant`,
        // NEVER letting `assistant` inherit the type of a different property named `assistant`!).
        const localToSourceKey = new Map();
        const patInner = patternPart.slice(1, -1);
        for (const entry of splitTopLevel(patInner, ',')) {
          const item = entry.trim();
          if (!item || item.startsWith('...')) continue;
          const noDefault = splitTopLevel(item, '=')[0].trim();
          const pair = splitTopLevel(noDefault, ':');
          if (pair.length === 2) {
            const srcKey = pair[0].trim().replace(/^['"`]|['"`]$/g, '');
            const localBinding = splitTopLevel(pair[1].trim(), '=')[0].trim();
            if (isIdentifier(srcKey) && isIdentifier(localBinding)) {
              localToSourceKey.set(localBinding, srcKey);
            }
          } else if (pair.length === 1 && isIdentifier(noDefault)) {
            localToSourceKey.set(noDefault, noDefault);
          }
        }
        const typeText = colonParts.slice(1).join(':').trim();
        if (typeText.startsWith('{') && closingIndex(typeText, 0) === typeText.length - 1) {
          const propTypeMap = new Map();
          const innerType = typeText.slice(1, -1);
          for (const propEntry of splitTopLevel(innerType, ';').flatMap(seg => splitTopLevel(seg, ','))) {
            const propParts = splitTopLevel(propEntry.trim(), ':');
            if (propParts.length >= 2) {
              const pName = propParts[0].trim().replace(/\?$/, '').replace(/^['"`]|['"`]$/g, '');
              const pType = propParts.slice(1).join(':').trim();
              if (isIdentifier(pName)) propTypeMap.set(pName, pType);
            }
          }
          for (const [localName, srcKey] of localToSourceKey) {
            if (propTypeMap.has(srcKey)) paramTypes.set(localName, propTypeMap.get(srcKey));
          }
        }
      }
      continue;
    }
    const colonParts = splitTopLevel(eqIdx, ':');
    const name = colonParts[0].trim().replace(/\?$/, '');
    if (isIdentifier(name)) {
      if (firstParam === null) firstParam = name;
      names.add(name);
      if (colonParts.length >= 2) {
        const typeStr = colonParts.slice(1).join(':').trim();
        paramTypes.set(name, typeStr);
        const unionParts = splitTopLevel(typeStr, '|').map(s => s.trim()).filter(Boolean);
        if (unionParts.length > 0 && unionParts.every(isSingleQuotedLiteral)) {
          literalUnions.set(name, unionParts.map(s => s.slice(1, -1)));
        }
      }
    }
  }
  return { names, literalUnions, paramTypes, firstParam };
}

// Locate the body delimiter after a balanced return annotation. A leading
// object type is part of the signature, not the function body.
function bodyDelimiter(source, mask, afterParams) {
  let i = afterParams;
  while (/\s/.test(mask[i])) i++;
  if (mask[i] !== ':') return i;
  const colon = i++;
  while (i < mask.length) {
    const ch = mask[i];
    if (ch === '=' && mask[i + 1] === '>') return i;
    if (ch === '{' && !/[:|&?]$/.test(mask.slice(colon, i).trimEnd())) return i;
    if ('([{'.includes(ch)) {
      const close = closingIndex(source, i);
      if (close < 0) return -1;
      i = close + 1;
    } else if (ch === '<') {
      i = skipTypeArguments(source, mask, i);
      if (i < 0) return -1;
    } else if (',;=)}]'.includes(ch)) return -1;
    else i++;
  }
  return -1;
}

function findBodyBraceAfterParams(source, mask, afterCloseParen) {
  const delimiter = bodyDelimiter(source, mask, afterCloseParen);
  return mask[delimiter] === '{' ? delimiter : -1;
}

function isMethodOrFunctionDeclaration(source, mask, call) {
  const before = mask.slice(Math.max(0, call.index - 24), call.index);
  if (/\b(?:function|async)\s+$/.test(before) && !/[=(,:?&|]\s*async\s+$/.test(before)) {
    // e.g. `async fetchRaw(...) {` or `function request(...) {`
    if (findBodyBraceAfterParams(source, mask, call.end) >= 0) return true;
  }
  // Class or object shorthand method: `request(a, b): Promise<Response> {`
  if (!call.name.includes('.') && findBodyBraceAfterParams(source, mask, call.end) >= 0) {
    return true;
  }
  return false;
}

// A comma at depth zero ends a concise arrow or a variable initializer,
// not a parameter scope covering all subsequent arguments/declarators.
function initializerEnd(source, mask, start) {
  const end = expressionEnd(source, mask, start);
  for (let i = start; i < end; i++) {
    if (mask[i] === ',') return i;
    if ('([{'.includes(mask[i])) {
      const close = closingIndex(source, i);
      if (close < 0) break;
      i = close;
    } else if (mask[i] === '<') {
      const after = skipTypeArguments(source, mask, i);
      if (after > i) i = after - 1;
    }
  }
  return end;
}

function collectParamScopes(stripped, mask) {
  const scopes = [];
  // 1. Parenthesized parameter lists followed by `=>` or `{` (functions, methods, arrows)
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== '(') continue;
    const before = mask.slice(0, i);
    if (/\b(?:if|while|for|switch)\s*$/.test(before)) continue;
    const close = closingIndex(stripped, i);
    if (close < 0) continue;
    const delimiter = bodyDelimiter(stripped, mask, close + 1);
    let bodyStart = -1;
    let bodyEnd = -1;
    let fnName = null;
    const fnHeader = before.match(/([A-Za-z_$][\w$]*)\s*(?:<[^;{}]*>\s*)?$/);
    if (fnHeader && !/^(?:return|throw|await|typeof|void|delete|case|else)$/.test(fnHeader[1])) {
      fnName = fnHeader[1];
    }
    const isCatch = /\bcatch\s*$/.test(before);
    if (delimiter >= 0 && mask.startsWith('=>', delimiter)) {
      fnName = null;
      let afterArrow = delimiter + 2;
      while (/\s/.test(mask[afterArrow])) afterArrow++;
      if (mask[afterArrow] === '{') {
        const end = closingIndex(stripped, afterArrow);
        if (end >= 0) { bodyStart = afterArrow; bodyEnd = end + 1; }
      } else {
        bodyStart = afterArrow;
        bodyEnd = initializerEnd(stripped, mask, afterArrow);
      }
    } else if (isCatch || fnName || /(?:\bfunction\s*\*?|[\]>])\s*$/.test(before)) {
      const openBrace = delimiter;
      if (mask[openBrace] === '{') {
        const end = closingIndex(stripped, openBrace);
        if (end >= 0) { bodyStart = openBrace; bodyEnd = end + 1; }
      }
    }
    if (bodyStart >= 0 && bodyEnd > bodyStart) {
      const { names, literalUnions, paramTypes, firstParam } = extractParamNames(stripped.slice(i + 1, close));
      scopes.push({ headerStart: i, bodyStart, bodyEnd, params: names, literalUnions, paramTypes, fnName, firstParam, isFunctionScope: !isCatch });
    }
  }
  // 2. Single-identifier arrow parameters: `x => ...` (excluding TS return type annotations `(...): ReturnType =>`)
  for (const match of mask.matchAll(new RegExp(`\\b(${identifier})\\s*=>\\s*`, 'g'))) {
    const before = mask.slice(Math.max(0, match.index - 24), match.index);
    if (/\)\s*:\s*$/.test(before)) continue;
    const paramName = match[1];
    const afterArrow = match.index + match[0].length;
    let bodyStart = afterArrow;
    let bodyEnd = -1;
    if (mask[afterArrow] === '{') {
      const end = closingIndex(stripped, afterArrow);
      if (end >= 0) bodyEnd = end + 1;
    } else {
      bodyEnd = initializerEnd(stripped, mask, afterArrow);
    }
    if (bodyEnd > bodyStart) {
      scopes.push({
        headerStart: match.index,
        bodyStart,
        bodyEnd,
        params: new Set([paramName]),
        literalUnions: new Map(),
        paramTypes: new Map(),
        fnName: null,
        firstParam: paramName,
        isFunctionScope: true,
      });
    }
  }
  // 3. `for (const|let|var <binding> of|in ...)` loop-scoped bindings
  for (const match of mask.matchAll(/\bfor\s*(?:await\s*)?\(\s*(const|let|var)\s+/g)) {
    const openParen = match.index + match[0].indexOf('(');
    const closeParen = closingIndex(stripped, openParen);
    if (closeParen < 0) continue;
    const bindingStart = match.index + match[0].length;
    const headerInner = stripped.slice(bindingStart, closeParen);
    const ofInMatch = mask.slice(bindingStart, closeParen).match(/\b(?:of|in)\b/);
    if (!ofInMatch) continue;
    const bindingText = headerInner.slice(0, ofInMatch.index).trim();
    const names = new Set();
    extractDestructuredNames(bindingText, names);
    if (!names.size) continue;
    let bodyCursor = closeParen + 1;
    while (bodyCursor < mask.length && /\s/.test(mask[bodyCursor])) bodyCursor++;
    let bodyStart = bodyCursor;
    let bodyEnd = -1;
    if (mask[bodyCursor] === '{') {
      const end = closingIndex(stripped, bodyCursor);
      if (end >= 0) bodyEnd = end + 1;
    } else {
      bodyEnd = expressionEnd(stripped, mask, bodyCursor);
    }
    if (bodyEnd > bodyStart) {
      scopes.push({
        headerStart: match.index,
        bodyStart,
        bodyEnd,
        params: names,
        literalUnions: new Map(),
        paramTypes: new Map(),
        fnName: null,
        firstParam: null,
        isFunctionScope: false,
      });
    }
  }
  return scopes.sort((a, b) => (a.bodyStart - b.bodyStart) || (b.bodyEnd - a.bodyEnd));
}

// Only complete annotations may terminate at ASI. In particular a newline
// before the type, a union arm, or the initializer does not end the binding.
function annotationEnd(mask, colon) {
  let depth = 0;
  for (let i = colon + 1; i < mask.length; i++) {
    const ch = mask[i];
    if ('([{<'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || (ch === '>' && mask[i - 1] !== '=')) {
      if (depth === 0) return i;
      depth--;
    } else if (depth === 0) {
      if (ch === ';' || ch === ',' || (ch === '=' && mask[i + 1] !== '>')) return i;
      if (ch === '\n' || ch === '\r') {
        const before = mask.slice(colon, i).trimEnd();
        const after = mask.slice(i + 1).trimStart();
        if (!/(?:[:|&?.]|=>|\b(?:extends|infer|keyof|typeof|readonly))$/.test(before)
          && !/^(?:[=|&?:.<]|\bextends\b)/.test(after)) return i;
      }
    }
  }
  return mask.length;
}

function collectAllDeclarations(source, mask) {
  const results = [];
  for (const match of mask.matchAll(/\b(const|let|var)\s+/g)) {
    const kind = match[1];
    let index = match.index;
    let cursor = match.index + match[0].length;
    while (cursor < mask.length) {
      const start = cursor;
      const destructured = /[{[]/.test(mask[start]);
      if (destructured) {
        const close = closingIndex(source, start);
        if (close < 0) break;
        cursor = close + 1;
      } else {
        const id = mask.slice(start).match(/^[A-Za-z_$][\w$]*/);
        if (!id) break;
        cursor += id[0].length;
      }
      const patternText = source.slice(start, cursor);
      while (/\s/.test(mask[cursor])) cursor++;
      if (mask[cursor] === ':') cursor = annotationEnd(mask, cursor);
      if (/^(?:of|in)\b/.test(mask.slice(cursor))) break;
      const initialized = mask[cursor] === '=' && !/[=>]/.test(mask[cursor + 1]);
      if (!initialized && (kind === 'const' || destructured)) break;
      const end = initialized ? initializerEnd(source, mask, cursor + 1) : cursor;
      const rhs = initialized ? source.slice(cursor + 1, end).trim() : '';
      const rhsStart = initialized ? source.indexOf(rhs, cursor + 1) : -1;
      const names = new Set();
      extractDestructuredNames(patternText, names);
      for (const name of names) {
        results.push({
          kind, name, index, end, nameStart: start, rhsStart, isDestructured: destructured,
          uninitialized: !initialized, expression: destructured ? '' : rhs,
          ...(destructured ? { patternText, rhsExpr: rhs } : {}),
        });
      }
      if (mask[end] !== ',') break;
      cursor = end + 1;
      while (/\s/.test(mask[cursor])) cursor++;
      index = cursor;
    }
  }
  // 3. Nested `function name(...)` declarations (shadow outer bindings cleanly)
  for (const match of mask.matchAll(new RegExp(`(?<![.\\w$])\\bfunction\\s*\\*?\\s+(${identifier})\\s*(?:<[^>\\n]*>\\s*)?\\(`, 'g'))) {
    results.push({
      kind: 'function',
      name: match[1],
      expression: '',
      isDestructured: true,
      index: match.index,
      end: match.index + match[0].length,
    });
  }
  return results.sort((a, b) => a.index - b.index);
}

// Permission-key evidence and write detection must agree on the binding
// visible at a use, including parameters of nested methods and callbacks.
export function permissionKeyBindings(source) {
  const ctx = buildFileContext({ file: 'helper.ts', source });
  return {
    scopes: ctx.paramScopes,
    resolve: (name, at) => resolveLexicalBindingAt(ctx, name, at),
  };
}

function buildFileContext(entry) {
  const stripped = stripComments(entry.source);
  const runtimeSource = maskTypeDeclarations(stripped, entry.file);
  const mask = codeMask(stripped);
  const runtimeMask = codeMask(runtimeSource);
  const decls = collectAllDeclarations(stripped, mask);
  const paramScopes = collectParamScopes(stripped, mask);
  const blockRanges = new Map();
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === '{') {
      const close = closingIndex(stripped, i);
      if (close >= 0) blockRanges.set(i, close + 1);
    }
  }
  return {
    file: entry.file,
    resolvedFile: path.resolve(entry.file),
    source: entry.source,
    stripped,
    runtimeSource,
    mask,
    runtimeMask,
    decls,
    paramScopes,
    blockRanges,
  };
}

function enclosingFunctionScopeAt(ctx, pos) {
  return ctx.paramScopes
    .filter(s => s.isFunctionScope && s.bodyStart <= pos && pos < s.bodyEnd)
    .at(-1) ?? null;
}

function bindingExtentForDecl(ctx, decl) {
  if (decl.kind === 'var' || decl.kind === 'function') {
    const fnScope = enclosingFunctionScopeAt(ctx, decl.index);
    return fnScope
      ? { start: fnScope.bodyStart, end: fnScope.bodyEnd, fnScope }
      : { start: 0, end: ctx.mask.length, fnScope: null };
  }
  const blockPath = scopeAt(ctx.mask, decl.index);
  const openBrace = blockPath.at(-1);
  const fnScope = enclosingFunctionScopeAt(ctx, decl.index);
  if (openBrace === undefined) {
    return { start: 0, end: ctx.mask.length, fnScope };
  }
  const closeEnd = ctx.blockRanges.get(openBrace) ?? ctx.mask.length;
  return { start: openBrace, end: closeEnd, fnScope };
}

const ASSIGNMENT = /^(?:=(?!=|>)|(?:&&|\|\||\?\?|\*\*|>>>|>>|<<|[+\-*/%&|^])=)/;

// Read identifiers from masked code, but recover computed property keys from
// the offset-aligned source. Unknown keys remain possible matches.
function* references(ctx, names, start, end) {
  const pattern = new RegExp(`(?<![.\\w$])(${[...names].map(escapePattern).join('|')})(?![\\w$])`, 'g');
  for (const match of ctx.runtimeMask.slice(start, end).matchAll(pattern)) {
    const name = match[1];
    const pos = start + match.index;
    if (/\.\s*$/.test(ctx.runtimeMask.slice(0, pos)) && !/\.\.\.\s*$/.test(ctx.runtimeMask.slice(0, pos))) continue;
    const binding = resolveLexicalBindingAt(ctx, name, pos);
    if (binding?.decl?.nameStart === pos) continue;
    if (ctx.paramScopes.some(s => s.headerStart <= pos && pos < s.bodyStart && s.params.has(name))) continue;
    let cursor = pos + name.length;
    const keys = [];
    while (cursor < end) {
      const tail = ctx.runtimeMask.slice(cursor, end);
      const member = tail.match(/^\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/);
      if (member) {
        keys.push(member[1]);
        cursor += member[0].length;
        continue;
      }
      const bracket = tail.match(/^\s*(?:\?\.\s*)?\[/);
      if (bracket) {
        const open = cursor + bracket[0].length - 1;
        const close = closingIndex(ctx.runtimeSource, open);
        if (close < 0) break;
        const key = unwrap(ctx.runtimeSource.slice(open + 1, close));
        keys.push(isSingleQuotedLiteral(key) ? key.slice(1, -1) : null);
        cursor = close + 1;
        continue;
      }
      // Parenthesized lvalues and TS non-null assertions are transparent.
      const wrapper = tail.match(/^\s*(?:!(?!=)|\)(?=\s*(?:[.[]|[?&|+*/%^-]*=(?!=|>))))/);
      if (!wrapper) break;
      cursor += wrapper[0].length;
    }
    const after = ctx.runtimeMask.slice(cursor, end).trimStart();
    const operator = after.match(ASSIGNMENT)?.[0];
    const before = ctx.runtimeMask.slice(start, pos).trimEnd();
    yield { name, pos, binding, keys, cursor, before, after, operator };
  }
}

function isPropertyKey(ref) {
  return ref.after.startsWith(':') && /[{,]$/.test(ref.before);
}

function sameBinding(a, b) {
  return a?.decl === b?.decl && a?.scope === b?.scope && a?.name === b?.name;
}

function hasAnyAssignmentToTarget(ctx, targetExpr, startPos, endPos, binding) {
  if (startPos >= endPos) return false;
  const [name, ...path] = targetExpr.split('.');
  const matches = ref => sameBinding(binding, ref.binding) && ref.keys.length === path.length
    && ref.keys.every((key, i) => key === null || key === path[i]);
  for (const ref of references(ctx, [name], startPos, endPos)) {
    if (!matches(ref)) continue;
    if (ref.operator || /^(?:\+\+|--|(?:of|in)\b)/.test(ref.after)
      || /(?:\+\+|--|\bdelete)$/.test(ref.before)) return true;
  }
  // Destructuring assigns the value position, not the property name.
  for (const match of ctx.runtimeMask.slice(startPos, endPos).matchAll(/[}\]]\s*=(?!=|>)/g)) {
    const close = startPos + match.index;
    const openChar = match[0][0] === '}' ? '{' : '[';
    let depth = 1;
    let open = close;
    while (--open >= startPos) {
      if (ctx.runtimeMask[open] === match[0][0]) depth++;
      if (ctx.runtimeMask[open] === openChar && --depth === 0) break;
    }
    if (open < startPos || /\b(?:const|let|var)\s*$/.test(ctx.mask.slice(0, open))) continue;
    for (const ref of references(ctx, [name], open + 1, close)) {
      if (matches(ref) && !ref.after.startsWith(':')) return true;
    }
  }
  return false;
}

// A later textual assignment can run first in a closure. Only a stable
// binding can lend its initializer to a positive identity proof.
function isStableBinding(ctx, name, binding, at) {
  if (!binding) return false;
  const decl = binding.decl;
  if (decl && (decl.uninitialized || decl.isDestructured || decl.end > at)) return false;
  if (decl?.kind === 'const') return true;
  const extent = decl ? bindingExtentForDecl(ctx, decl) : null;
  if (decl?.kind === 'var' && ctx.decls.some(other => other !== decl && other.kind === 'var'
    && other.name === name && !other.uninitialized && bindingExtentForDecl(ctx, other).fnScope === extent.fnScope)) return false;
  const start = extent?.start ?? binding.scope.bodyStart;
  const end = extent?.end ?? binding.scope.bodyEnd;
  return !hasAnyAssignmentToTarget(ctx, name, start, end, binding);
}

// Resolve the innermost lexical binding (variable declaration with true JS `var` hoisting & closure capture,
// destructuring, function declaration, or parameter/loop scope) for `name` visible at offset `at`.
function resolveLexicalBindingAt(ctx, name, at) {
  if (!isIdentifier(name)) return null;
  const candidates = [];

  for (const decl of ctx.decls) {
    if (decl.name !== name) continue;
    const extent = bindingExtentForDecl(ctx, decl);
    if (at < extent.start || at >= extent.end) continue;
    // The lexical binding also shadows outer names in its TDZ. Whether
    // its initializer is available is checked separately by the consumer.
    candidates.push({
      kind: 'decl',
      decl,
      declIndex: decl.index,
      extentStart: extent.start,
      extentEnd: extent.end,
      isBeforeAt: decl.end <= at,
    });
  }

  for (const s of ctx.paramScopes) {
    if (s.bodyStart <= at && at < s.bodyEnd && s.params.has(name)) {
      candidates.push({
        kind: 'param',
        scope: s,
        declIndex: s.headerStart,
        extentStart: s.bodyStart,
        extentEnd: s.bodyEnd,
        isBeforeAt: true,
      });
    }
  }

  if (!candidates.length) return null;
  // Innermost lexical extent wins (smallest span; tie-break by latest declaration <= at, else earliest hoisted).
  candidates.sort((a, b) => {
    const spanDiff = (a.extentEnd - a.extentStart) - (b.extentEnd - b.extentStart);
    if (spanDiff !== 0) return spanDiff;
    if (a.isBeforeAt !== b.isBeforeAt) return a.isBeforeAt ? -1 : 1;
    return b.declIndex - a.declIndex;
  });
  const best = candidates[0];
  return best.kind === 'param'
    ? { kind: 'param', name, scope: best.scope, declIndex: best.declIndex }
    : { kind: 'decl', decl: best.decl, declIndex: best.declIndex };
}

function visibleDeclaration(ctx, name, at) {
  const binding = resolveLexicalBindingAt(ctx, name, at);
  if (!binding || binding.kind !== 'decl') return null;
  const decl = binding.decl;
  if (!isStableBinding(ctx, name, binding, at)) return null;
  return decl;
}

function paramLiteralUnionAt(ctx, name, at) {
  const binding = resolveLexicalBindingAt(ctx, name, at);
  return binding?.scope && isStableBinding(ctx, name, binding, at)
    ? binding.scope.literalUnions.get(name) ?? null : null;
}

function isLocalCollectionAt(ctx, name, at) {
  if (!isIdentifier(name)) return false;
  const decl = visibleDeclaration(ctx, name, at);
  if (!decl) return false;
  return /^new\s+(?:Map|Set|WeakMap|WeakSet|Headers|URLSearchParams)\b/.test(unwrap(decl.expression));
}

function resolveStringExpressionWithDecl(ctx, rawExpression, at, depth = 0) {
  if (depth > 8) return { value: null, decl: null };
  const value = stripTypeAssertion(rawExpression ?? '');
  if (!value) return { value: null, decl: null };

  // Split top-level `+` concatenation BEFORE checking outer quotes so
  // `'/api/make/app' + '/entities/order/records'` is not mistaken for one literal.
  const parts = splitTopLevel(value, '+');
  if (parts.length > 1) {
    let anyResolved = false;
    const segments = parts.map(part => {
      const resolved = resolveStringExpressionWithDecl(ctx, part, at, depth + 1).value;
      if (resolved !== null) {
        anyResolved = true;
        return resolved;
      }
      return ':param';
    });
    const joined = segments.join('');
    if (anyResolved && joined.includes('/')) {
      return { value: joined.split('?')[0], decl: null };
    }
    return { value: null, decl: null };
  }

  if (isIdentifier(value)) {
    const decl = visibleDeclaration(ctx, value, at);
    if (!decl) return { value: null, decl: null };
    const inner = resolveStringExpressionWithDecl(ctx, decl.expression, decl.index, depth + 1);
    return { value: inner.value, decl: inner.decl ?? decl };
  }

  if (isSingleQuotedLiteral(value)) {
    return { value: value.slice(1, -1).split('?')[0], decl: null };
  }

  if (value.startsWith('`') && value.endsWith('`')) {
    const inner = value.slice(1, -1);
    // Check if template contains a parameter typed as a safe string literal union (e.g. `/${namespace}${suffix}` where namespace: "auth" | "oauth")
    let out = '';
    const unionHoles = [];
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '\\') {
        out += inner.slice(i, i + 2);
        i++;
        continue;
      }
      if (inner[i] === '$' && inner[i + 1] === '{') {
        const end = closingIndex(inner, i + 1);
        if (end < 0) return { value: null, decl: null };
        const hole = inner.slice(i + 2, end).trim();
        const resolvedHole = resolveStringExpressionWithDecl(ctx, hole, at, depth + 1).value;
        if (resolvedHole !== null) {
          out += resolvedHole;
        } else {
          const unionVals = isIdentifier(hole) ? paramLiteralUnionAt(ctx, hole, at) : null;
          if (unionVals) {
            const placeholder = `__UNION_${unionHoles.length}__`;
            unionHoles.push({ placeholder, values: unionVals });
            out += placeholder;
          } else {
            out += ':param';
          }
        }
        i = end;
        continue;
      }
      out += inner[i];
    }
    const base = out.split('?')[0];
    if (unionHoles.length === 1) {
      const { placeholder, values } = unionHoles[0];
      const expanded = values.map(v => base.replace(placeholder, v));
      // If all union branches classify as `read_safe`, return the first representative so it stays read_safe;
      // if any branch is a write path, return that write branch so it fails closed!
      const writeBranch = expanded.find(p => classifyBusinessRoute('post', p) === 'write');
      if (writeBranch) return { value: writeBranch, decl: null };
      if (expanded.every(p => classifyBusinessRoute('post', p) === 'read_safe')) {
        return { value: expanded[0], decl: null };
      }
      return { value: base.replace(placeholder, ':param'), decl: null };
    }
    return { value: base, decl: null };
  }

  // Check explicit `if (!<expr>.startsWith("<prefix>") ...) throw|return ...` prefix guards in the
  // enclosing function body, including `<expr>.slice("<trim>".length)` (e.g. authenticated Agent transport).
  const normalizedPath = value.replace(/^[\w$]+(?:\s*\.\s*[\w$]+)+/, path => path.replace(/\s/g, ''));
  const sliceMatch = normalizedPath.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.slice\(\s*(['"])([^'"]+)\2\.length\s*\)$/);
  const guardedTarget = sliceMatch ? sliceMatch[1] : (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(normalizedPath) ? normalizedPath : null);
  if (guardedTarget) {
    const enclosing = ctx.paramScopes
      .filter(scope => scope.bodyStart <= at && at < scope.bodyEnd)
      .at(-1);
    const baseOffset = enclosing ? enclosing.bodyStart : Math.max(0, at - 800);
    const guardSlice = ctx.stripped.slice(baseOffset, at);
    const guardMask = codeMask(guardSlice);
    const atScope = scopeAt(ctx.mask, at);
    // Exact sole negated `startsWith(...)` disjunct — rejects `!url.startsWith(...) && strict`!
    const pathPattern = guardedTarget.split('.').map(escapePattern).join('\\s*\\.\\s*');
    const exactNegStartsWithRe = new RegExp(`^!\\s*${pathPattern}\\s*\\.\\s*startsWith\\s*\\(\\s*(['"])([^'"]+)\\1\\s*\\)$`);
    const isPrecededByUnbracedControl = (sliceMask, idx) => {
      const before = sliceMask.slice(0, idx).trimEnd();
      if (!before) return false;
      if (/(?:\belse|\bdo|&&|\|\||\?|:|,|=>)$/.test(before)) return true;
      if (before.endsWith(')')) {
        // Walk back to matching `(` and reject if it belonged to `if (...)`, `while (...)`, `for (...)`, or `with (...)`
        let depth = 0;
        let openPos = -1;
        for (let k = before.length - 1; k >= 0; k--) {
          if (before[k] === ')') depth++;
          else if (before[k] === '(') {
            if (--depth === 0) { openPos = k; break; }
          }
        }
        if (openPos >= 0 && /\b(?:if|while|for|with)\s*$/.test(before.slice(0, openPos))) return true;
      }
      return false;
    };
    const blockHasUnconditionalTopLevelReturnOrThrow = (blockSource, blockMask) => {
      let cur = 0;
      const len = blockMask.length;
      while (cur < len) {
        while (cur < len && /[\s;]/.test(blockMask[cur])) cur++;
        if (cur >= len) break;
        const rest = blockMask.slice(cur);
        if (/^(?:throw|return)\b/.test(rest)) return true;
        // Control statements with parenthesized condition: require braced body `{ ... }`; reject unbraced body (fail-closed!)
        const ctrlParen = rest.match(/^(?:if|while|for|with|switch|catch)\s*\(/);
        if (ctrlParen) {
          const openP = cur + ctrlParen[0].length - 1;
          const closeP = closingIndex(blockSource, openP);
          if (closeP < 0) return false;
          cur = closeP + 1;
          while (cur < len && /\s/.test(blockMask[cur])) cur++;
          if (blockMask[cur] !== '{') return false;
          const closeB = closingIndex(blockSource, cur);
          if (closeB < 0) return false;
          cur = closeB + 1;
          continue;
        }
        const ctrlKw = rest.match(/^(?:else|try|finally|do)\b/);
        if (ctrlKw) {
          cur += ctrlKw[0].length;
          while (cur < len && /\s/.test(blockMask[cur])) cur++;
          if (ctrlKw[0] === 'else' && /^if\s*\(/.test(blockMask.slice(cur))) continue;
          if (blockMask[cur] !== '{') return false;
          const closeB = closingIndex(blockSource, cur);
          if (closeB < 0) return false;
          cur = closeB + 1;
          continue;
        }
        // Strip leading statement labels (`lbl:`) so labeled `lbl: if (strict)\n return;` is still rejected!
        const labelMatch = rest.match(new RegExp(`^(${identifier})\\s*:(?!:)`));
        if (labelMatch) {
          cur += labelMatch[0].length;
          continue;
        }
        // Skip a single plain top-level statement (no control keywords at start) up to `;` or newline at depth 0
        const stmtStart = cur;
        let depth = 0;
        while (cur < len) {
          const ch = blockMask[cur];
          if ('([{'.includes(ch)) depth++;
          else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
          else if (depth === 0 && (ch === ';' || ch === '\n')) {
            cur++;
            break;
          }
          cur++;
        }
        if (/\b(?:if|else|while|for|switch|try|catch)\b/.test(blockMask.slice(stmtStart, cur))) {
          return false;
        }
      }
      return false;
    };
    for (const ifMatch of guardMask.matchAll(/\bif\s*\(/g)) {
      // The `if` guard must dominate `at` (same enclosing block scope, not nested inside another `if` or unbraced control header).
      if (!containsScope(scopeAt(ctx.mask, baseOffset + ifMatch.index), atScope)) continue;
      if (isPrecededByUnbracedControl(guardMask, ifMatch.index)) continue;
      const openParen = ifMatch.index + ifMatch[0].length - 1;
      const closeParen = closingIndex(guardSlice, openParen);
      if (closeParen < 0) continue;
      const condText = guardSlice.slice(openParen + 1, closeParen);
      const disjuncts = splitTopLevel(condText, '||');
      const matchedPart = disjuncts.map(part => unwrap(part).match(exactNegStartsWithRe)).find(Boolean);
      if (!matchedPart) continue;
      const afterIfIdx = closeParen + 1;
      let bodyCursor = afterIfIdx;
      while (bodyCursor < guardMask.length && /\s/.test(guardMask[bodyCursor])) bodyCursor++;
      let unconditionallyTerminates = false;
      let guardEndAbs = baseOffset + bodyCursor;
      if (/^(?:throw|return)\b/.test(guardMask.slice(bodyCursor))) {
        unconditionallyTerminates = true;
        guardEndAbs = baseOffset + expressionEnd(guardSlice, guardMask, bodyCursor);
      } else if (guardMask[bodyCursor] === '{') {
        const blockClose = closingIndex(guardSlice, bodyCursor);
        if (blockClose >= 0) {
          guardEndAbs = baseOffset + blockClose + 1;
          unconditionallyTerminates = blockHasUnconditionalTopLevelReturnOrThrow(
            guardSlice.slice(bodyCursor + 1, blockClose),
            guardMask.slice(bodyCursor + 1, blockClose),
          );
        }
      }
      if (!unconditionallyTerminates) continue;
      const parts = guardedTarget.split('.');
      const root = parts[0];
      const binding = resolveLexicalBindingAt(ctx, root, at);
      if (!sameBinding(binding, resolveLexicalBindingAt(ctx, root, baseOffset + ifMatch.index))) continue;
      // A guard proves this path only. Passing or saving the root (or an
      // intermediate object) lets another reference change the path.
      const start = binding?.scope?.bodyStart ?? (binding?.decl ? bindingExtentForDecl(ctx, binding.decl).start : baseOffset);
      const end = binding?.scope?.bodyEnd ?? (binding?.decl ? bindingExtentForDecl(ctx, binding.decl).end : ctx.mask.length);
      let invalid = false;
      for (const ref of references(ctx, [root], start, end)) {
        const inClosure = enclosingFunctionScopeAt(ctx, ref.pos) !== enclosingFunctionScopeAt(ctx, at);
        if (ref.pos >= at && !inClosure) continue;
        if (!sameBinding(ref.binding, binding)) continue;
        const parent = ref.keys.length < parts.length - 1 && ref.keys.every((k, i) => !k || k === parts[i + 1]);
        if (parent && !isPropertyKey(ref)) { invalid = true; break; }
        if (inClosure && (ref.operator || /\bdelete$/.test(ref.before))) { invalid = true; break; }
      }
      for (let i = 1; !invalid && i <= parts.length; i++) {
        invalid = hasAnyAssignmentToTarget(ctx, parts.slice(0, i).join('.'), guardEndAbs, at, binding);
      }
      if (invalid) continue;
      let guardedPrefix = matchedPart[2];
      if (sliceMatch && guardedPrefix.startsWith(sliceMatch[3])) {
        guardedPrefix = guardedPrefix.slice(sliceMatch[3].length);
      }
      if (guardedPrefix.startsWith('/')) {
        return { value: `${guardedPrefix}:rest`, decl: null };
      }
    }
  }

  return { value: null, decl: null };
}

function resolveStringExpression(ctx, rawExpression, at, depth = 0) {
  return resolveStringExpressionWithDecl(ctx, rawExpression, at, depth).value;
}

function resolveObjectExpressionWithDecl(ctx, rawExpression, at, depth = 0) {
  if (depth > 6) return { expr: null, decl: null, at };
  const value = stripTypeAssertion(rawExpression ?? '');
  if (!value) return { expr: null, decl: null, at };
  if (value.startsWith('{') && closingIndex(value, 0) === value.length - 1) {
    return { expr: value, decl: null, at };
  }
  if (isIdentifier(value)) {
    const decl = visibleDeclaration(ctx, value, at);
    if (!decl) return { expr: null, decl: null, at };
    const inner = resolveObjectExpressionWithDecl(ctx, decl.expression, decl.index, depth + 1);
    return { expr: inner.expr, decl: inner.decl ?? decl, at: inner.at };
  }
  return { expr: null, decl: null, at };
}

function resolveObjectExpression(ctx, rawExpression, at, depth = 0) {
  return resolveObjectExpressionWithDecl(ctx, rawExpression, at, depth).expr;
}

// May-alias is a monotone graph. A conditional rebind can add an edge,
// never remove a possible writer. Nodes are lexical bindings, not spellings.
function collectObjectAliasBindings(ctx, rootDecl, scanStart, end) {
  const identity = binding => {
    if (binding?.scope) return 'param:' + binding.scope.headerStart + ':' + binding.name;
    const decl = binding?.decl;
    if (decl?.kind !== 'var') return decl;
    return 'var:' + bindingExtentForDecl(ctx, decl).start + ':' + decl.name;
  };
  const tracked = new Set([identity({ decl: rootDecl })]);
  const trackedNames = new Set([rootDecl.name]);
  const aliasUses = new Set();
  const edges = [];
  const addEdge = (lhs, name, rhs, pos) => {
    if (!lhs || !isIdentifier(rhs)) return;
    const src = resolveLexicalBindingAt(ctx, rhs, pos);
    if (src) edges.push({ from: identity(src), lhs, name, pos });
  };
  for (const decl of ctx.decls) {
    if (!decl.expression || decl.index < scanStart || decl.end > end) continue;
    const rhs = stripTypeAssertion(decl.expression);
    if (!isIdentifier(rhs)) continue;
    const pos = decl.rhsStart + decl.expression.indexOf(rhs);
    addEdge(identity({ decl }), decl.name, rhs, pos);
  }
  const assignment = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?:&&|\|\||\?\?)?=(?!=|>)\s*\(*\s*([A-Za-z_$][\w$]*)(?![\w$])/g;
  for (const m of ctx.runtimeMask.slice(scanStart, end).matchAll(assignment)) {
    const start = scanStart + m.index;
    const pos = start + m[0].length - m[2].length;
    const lhs = resolveLexicalBindingAt(ctx, m[1], start);
    if (lhs?.decl?.nameStart === start || /\.\s*$/.test(ctx.mask.slice(0, start))) continue;
    if (/^\s*(?:[.[]|\?\.)/.test(ctx.mask.slice(pos + m[2].length))) continue;
    addEdge(identity(lhs), m[1], m[2], pos);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (!tracked.has(edge.from)) continue;
      aliasUses.add(edge.pos);
      if (tracked.has(edge.lhs)) continue;
      tracked.add(edge.lhs);
      trackedNames.add(edge.name);
      changed = true;
    }
  }
  const includes = binding => tracked.has(identity(binding));
  return { includes, trackedNames, aliasUses };
}

// Must-alias is a different query. Every link must have a stable initializer
// at its use. Never use a may-alias edge to prove the identity of a read.
function stableObjectRoot(ctx, name, at) {
  const seen = new Set();
  while (isIdentifier(name)) {
    const decl = visibleDeclaration(ctx, name, at);
    if (!decl || seen.has(decl)) return null;
    seen.add(decl);
    name = stripTypeAssertion(decl.expression);
    if (!isIdentifier(name)) return decl;
    at = decl.index;
  }
  return null;
}

function objectReferences(ctx, decl, at) {
  const { start, end } = bindingExtentForDecl(ctx, decl);
  const aliases = collectObjectAliasBindings(ctx, decl, start, end);
  const useScope = enclosingFunctionScopeAt(ctx, at);
  const refs = [];
  for (const ref of references(ctx, aliases.trackedNames, start, end)) {
    if (!aliases.includes(ref.binding) || aliases.aliasUses.has(ref.pos)) continue;
    // A function declared below the call can be invoked above it.
    if (ref.pos >= at && enclosingFunctionScopeAt(ctx, ref.pos) === useScope) continue;
    refs.push(ref);
  }
  return { start, refs, includes: aliases.includes };
}

function isHeaderCapture(ref, opts) {
  return opts && opts.index < ref.pos && ref.pos < opts.end
    && (/(?:^|[{,])\s*headers\s*:\s*\(*$/.test(ref.before)
      || (ref.name === 'headers' && /[{,]$/.test(ref.before) && /^[,}]/.test(ref.after)));
}

// Union mutations across all possible aliases, including closures defined
// before the declaration. Unknown escapes invalidate positive evidence.
function inspectObjectMutations(ctx, decl, at, propName, opts) {
  if (!decl || decl.end >= at) return [];
  const { start: scanStart, refs, includes } = objectReferences(ctx, decl, at);
  const slice = ctx.runtimeSource.slice(scanStart, at);
  const targetLower = propName.toLowerCase();
  const events = [];
  const mutators = calls(slice, 'Object\\.(?:assign|definePropert(?:y|ies))|Reflect\\.set');
  const localTargets = new Set();
  for (const call of mutators) {
    const arg = call.args[0];
    if (!arg || !isIdentifier(unwrap(arg))) continue;
    const open = slice.indexOf('(', call.index);
    // Object.assign/defineProperty return the target. A consumed result
    // creates another possible escape even when the source is empty.
    if (call.name !== 'Reflect.set' && (!startsStandaloneStatement(slice.slice(0, call.index))
      || !/^(?:[ \t]*(?:;|}|$)|\s*\n\s*[A-Za-z_$])/.test(slice.slice(call.end)))) continue;
    localTargets.add(scanStart + slice.indexOf(unwrap(arg), open + 1));
  }
  for (const ref of refs) {
    const { keys, pos, operator, cursor, before, after } = ref;
    const unknown = () => events.push({ index: pos - scanStart, candidate: { state: 'unresolved', expr: null, at: pos } });
    if (!keys.length) {
      if (operator || isPropertyKey(ref) || isHeaderCapture(ref, opts)) continue;
      if (localTargets.has(pos)) continue;
      if (/\bnew\s+Headers\s*\($/.test(before) && targetLower === 'x-make-target') continue;
      unknown();
      continue;
    }
    if (keys.length !== 1 || (keys[0] && keys[0].toLowerCase() !== targetLower)) continue;
    if (!operator) {
      if (/\bdelete$/.test(before) || /^(?:\+\+|--)/.test(after) || /^[,}\]]/.test(after)) unknown();
      continue;
    }
    if (!keys[0] || !['=', '&&=', '||=', '??='].includes(operator)) {
      unknown();
      continue;
    }
    const rhsStart = ctx.runtimeMask.indexOf(operator, cursor) + operator.length;
    const rhsEnd = initializerEnd(ctx.runtimeSource, ctx.runtimeMask, rhsStart);
    const rhs = ctx.runtimeSource.slice(rhsStart, rhsEnd).trim();
    events.push({ index: pos - scanStart, candidate: { state: 'found', expr: rhs, at: rhsStart } });
  }

  // Direct mutators add candidates even when their result also escapes.
  for (const call of mutators) {
    const targetName = unwrap(call.args[0] ?? '');
    const absPos = scanStart + call.index;
    const binding = resolveLexicalBindingAt(ctx, targetName, absPos);
    if (!includes(binding)) continue;
    if (call.name === 'Object.assign') {
      for (const srcArg of call.args.slice(1)) {
        const resolved = extractObjectPropertyCandidates(ctx, srcArg, propName, absPos);
        for (const candidate of resolved) {
          if (candidate.state !== 'missing') events.push({ index: call.index, candidate });
        }
      }
      continue;
    }
    if (call.name === 'Reflect.set') {
      const key = resolveStringExpression(ctx, call.args[1], absPos);
      if (!key) {
        events.push({ index: call.index, candidate: { state: 'unresolved', expr: call.args[2] ?? null, at: absPos } });
      } else if (key.toLowerCase() === targetLower) {
        events.push({ index: call.index, candidate: { state: 'found', expr: call.args[2] ?? '', at: absPos } });
      }
    } else if (call.name === 'Object.defineProperty') {
      const key = resolveStringExpression(ctx, call.args[1], absPos);
      if (!key || key.toLowerCase() === targetLower) {
        events.push({ index: call.index, candidate: { state: 'unresolved', expr: null, at: absPos } });
      }
    } else {
      events.push({ index: call.index, candidate: { state: 'unresolved', expr: null, at: absPos } });
    }
  }

  return events.sort((a, b) => a.index - b.index);
}

// Resolve ALL possible values for a property on an object expression following JavaScript
// left-to-right override order + monotonic fail-closed mutation union up to `mutateUntilAt`.
function extractObjectPropertyCandidates(ctx, rawObjExpr, propName, at, depth = 0, mutateUntilAt = at, opts = null) {
  if (depth > 5) return [{ state: 'unresolved', expr: null, at }];
  const resolved = resolveObjectExpressionWithDecl(ctx, rawObjExpr, at, depth);
  if (!resolved.expr) return [{ state: 'unresolved', expr: null, at }];
  const obj = unwrap(resolved.expr);
  if (!obj.startsWith('{') || closingIndex(obj, 0) !== obj.length - 1) {
    return [{ state: 'unresolved', expr: null, at }];
  }

  const targetLower = propName.toLowerCase();
  let current = [{ state: 'missing', expr: null, at: resolved.at }];

  for (const entry of splitTopLevel(obj.slice(1, -1), ',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('...')) {
      const spreadExpr = trimmed.slice(3).trim();
      const spreadCands = extractObjectPropertyCandidates(ctx, spreadExpr, propName, resolved.at, depth + 1, resolved.at);
      const nonMissing = spreadCands.filter(c => c.state !== 'missing');
      if (nonMissing.length > 0) {
        const allFoundUnconditional = spreadCands.every(c => c.state === 'found');
        current = allFoundUnconditional ? nonMissing : [...current, ...nonMissing];
      }
      continue;
    }
    // Strip leading method/accessor modifiers (`get`, `set`, `async`, `*`) BEFORE parsing computed or identifier keys
    // (supports both spaced `get ['method']()` AND compact `get['method']()` / `get'method'()`!).
    const strippedMod = trimmed.replace(/^(?:(?:async|get|set)(?:\s+|(?=\[|\*|['"]))|\*\s*)+/, '').trim();
    const hadModifier = strippedMod !== trimmed;

    if (strippedMod.startsWith('[')) {
      const closeBracket = closingIndex(strippedMod, 0);
      const keyExpr = closeBracket > 0 ? strippedMod.slice(1, closeBracket) : '';
      const resolvedKey = resolveStringExpression(ctx, keyExpr, resolved.at);
      if (resolvedKey) {
        if (resolvedKey.toLowerCase() === targetLower) {
          const rest = strippedMod.slice(closeBracket + 1).trim();
          if (!hadModifier && rest.startsWith(':')) {
            current = [{ state: 'found', expr: rest.slice(1).trim(), at: resolved.at }];
          } else {
            // Accessor (`get ['method']() {}`) or shorthand method (`['method']() {}`) cannot be treated as missing!
            current = [{ state: 'unresolved', expr: null, at: resolved.at }];
          }
        }
      } else {
        current = [...current, { state: 'unresolved', expr: null, at: resolved.at }];
      }
      continue;
    }
    // Accessor or shorthand method: `get method() { ... }`, `get 'X-Make-Target'() { ... }`, `method() { ... }`
    const accessorMatch = strippedMod.match(new RegExp(`^(${identifier}|(['"])[^'"]+\\2)\\s*(?:<[^>\\n]*>\\s*)?\\(`));
    if (accessorMatch && (hadModifier || !trimmed.includes(':'))) {
      const key = accessorMatch[1].replace(/^['"]|['"]$/g, '').toLowerCase();
      if (key === targetLower) {
        current = [{ state: 'unresolved', expr: null, at: resolved.at }];
      }
      continue;
    }
    const pair = splitTopLevel(trimmed, ':');
    if (pair.length >= 2) {
      const key = pair[0].trim().replace(/^['"`]|['"`]$/g, '').toLowerCase();
      if (key === targetLower) {
        current = [{ state: 'found', expr: pair.slice(1).join(':').trim(), at: resolved.at }];
      }
    } else if (pair.length === 1 && isIdentifier(trimmed) && trimmed.toLowerCase() === targetLower) {
      current = [{ state: 'found', expr: trimmed, at: resolved.at }];
    }
  }

  // Monotonic post-declaration mutations up to consumption point `mutateUntilAt`:
  // ALWAYS union (never let a mutation erase an earlier write!)
  if (resolved.decl) {
    const events = inspectObjectMutations(ctx, resolved.decl, Math.max(at, mutateUntilAt), propName, opts);
    for (const ev of events) {
      current = [...current, ev.candidate];
    }
  }

  return current;
}

function extractObjectPropertyResolved(ctx, rawObjExpr, propName, at, depth = 0) {
  const cands = extractObjectPropertyCandidates(ctx, rawObjExpr, propName, at, depth);
  const unresolved = cands.find(c => c.state === 'unresolved');
  if (unresolved) return unresolved;
  const found = cands.filter(c => c.state === 'found');
  if (found.length === 1) return found[0];
  if (found.length > 1) return { state: 'unresolved', expr: null, at };
  return { state: 'missing', expr: null, at };
}

function normalizePath(routePath) {
  const trimmed = String(routePath ?? '').trim();
  if (!trimmed) return '';
  const withoutOrigin = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  const withoutQuery = withoutOrigin.split('?')[0].replace(/\/{2,}/g, '/');
  return withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery;
}

function stripAppRoutePrefix(lowerPath) {
  return lowerPath
    .replace(/^\/api\/make\/app(?=\/|$)/, '')
    .replace(/^\/api\/make(?=\/|$)/, '')
    .replace(/^\/make\/app(?=\/|$)/, '')
    .replace(/^\/make(?=\/|$)/, '')
    .replace(/^\/api(?=\/|$)/, '')
    .replace(/^\/app(?=\/|$)/, '') || '/';
}

// Classify a resolved HTTP route path into:
//   'write'     -> definite business-record / approval / record-file write path
//   'read_safe' -> known read-only or non-record path (Auth, IAM, Agent, Preset, Analytics, BPM read)
//   'other'     -> unrelated/custom path
export function classifyBusinessRoute(method, routePath) {
  if (!routePath || typeof routePath !== 'string') return 'other';
  const m = String(method ?? '').toLowerCase();
  const clean = normalizePath(routePath);
  if (!clean.includes('/')) return 'other';
  const lower = clean.toLowerCase();
  const stripped = stripAppRoutePrefix(lower);

  // 1. Anchored non-business-record top-level namespaces (never match entity named `auth` under `/entities/auth/...`)
  if (/^\/agent\/v1(?:\/|:param|$)/.test(stripped)) return 'read_safe';
  if (/^\/(?:auth|oauth)(?:\/|$)/.test(stripped)) return 'read_safe';
  if (/^\/(?:iam\/v1\/)?principal\/permission(?:\/|$)/.test(stripped)) return 'read_safe';
  if (/^\/meta\/v1\/schema(?:\/|$)/.test(stripped)) return 'read_safe';
  if (/^\/preset\/v1\/entity(?:\/|$)/.test(stripped)) return 'read_safe';
  if (/^\/(?:health|config|users|departments|lookup-options|analytics|metrics|stats)(?:\/|$)/.test(stripped)) {
    return 'read_safe';
  }
  if (/^\/files\/download(?:\/|$)/.test(stripped) || /^\/data\/v1\/download(?:\/|$)/.test(stripped)) {
    return 'read_safe';
  }

  // 2. Entity-scoped routes (`/entities/:entityKey/...`)
  const entityMatch = stripped.match(/^\/entities\/[^/]+(\/.*)?$/);
  if (entityMatch) {
    const rest = entityMatch[1] || '';
    if (/^\/preset(?:\/|$)/.test(rest)) return 'read_safe';
    if (/^\/(?:fields|record-groups|bpm-start-config)(?:\/|$)/.test(rest)) return 'read_safe';
    if (!['post', 'put', 'patch', 'delete', 'del'].includes(m)) return 'read_safe';

    if (/^\/bpm-submit(?:\/|$)/.test(rest)) return 'write';
    if (/^\/bpm-files(?:\/|$)/.test(rest)) return 'write';
    if (/^\/record-write-permission(?:\/|$)/.test(rest)) return 'write';
    if (/^\/records\/[^/]+\/bpm-(?:start|withdraw)(?:\/|$)/.test(rest)) return 'write';
    if (/^\/records(?:\/|$)/.test(rest)) {
      if (m === 'post' && /^\/records\/(?:query|search|list|aggregate|stats|groups|count|summary)(?:\/|$)/.test(rest)) {
        return 'read_safe';
      }
      return 'write';
    }
    return 'other';
  }

  // 3. Approval / BPM routes (aligned with make-app-approval/references/workflow-api.md)
  if (/^\/bpm(?:\/|$)/.test(stripped)) {
    if (!['post', 'put', 'patch', 'delete', 'del'].includes(m)) return 'read_safe';
    if (/^\/bpm\/(?:entity-definitions\/query|tasks\/(?:form|lookup-options|query|detail)|process\/(?:form|query|detail)|timeline\/query)(?:\/|$)/.test(stripped)) {
      return 'read_safe';
    }
    if (/^\/bpm\/(?:tasks\/actions|tasks\/[^/]+\/action(?:s)?|tasks\/[^/]+\/[^/]+\/files(?:\/|$)|process-submit(?:\/|$)|process(?:\/(?:start|submit|withdraw|cancel))?$)/.test(stripped)) {
      return 'write';
    }
    return 'other';
  }

  // 4. Standalone business-record / file-upload routes
  if (['post', 'put', 'patch', 'delete', 'del'].includes(m)) {
    if (/^\/records\/(?:query|search|list|aggregate|stats|groups|count|summary)(?:\/|$)/.test(stripped) && m === 'post') {
      return 'read_safe';
    }
    if (/^\/records(?:\/|$)/.test(stripped)) return 'write';
    if (/^\/lookup-relations(?:\/|$)/.test(stripped)) return 'write';
    if (/^\/record-write-permission(?:\/|$)/.test(stripped)) return 'write';
    if (/^\/files\/(?:pre-upload|upload)(?:\/|$)/.test(stripped)) return 'write';
  }

  return 'other';
}

export function isBusinessRecordWritePath(method, routePath) {
  return classifyBusinessRoute(method, routePath) === 'write';
}

function classifyUpstreamMakePath(routePath) {
  const clean = normalizePath(routePath).toLowerCase();
  const stripped = stripAppRoutePrefix(clean);
  if (/^\/agent\/v1(?:\/|:param|$)/.test(stripped)) return 'agent';
  if (/^\/preset\/v1\/entity(?:\/|$)/.test(stripped)) return 'preset';
  if (/^\/(?:auth|oauth)(?:\/|$)/.test(stripped)) return 'read_only_upstream';
  if (/^\/(?:iam\/v1\/principal\/permission|meta\/v1\/schema|data\/v1\/(?:aggregate|user|download)|workflow\/v1\/(?:bpm-entity-definitions|bpm-start-config|bpm-timeline))(?:\/|$)/.test(stripped)) {
    return 'read_only_upstream';
  }
  if (/^\/data\/v1\/(?:record|records|file|files|relation|relations|bulk|batch)(?:\/|$)/.test(stripped)) {
    return 'data_record';
  }
  if (/^\/workflow\/v1\/bpm-process-submit(?:\/|$)/.test(stripped)) return 'workflow_submit';
  if (/^\/workflow\/v1\/(?:bpm-process|bpm-task)(?:\/|$)/.test(stripped)) return 'workflow_mixed';
  return 'other';
}

function classifyTargetExpr(ctx, targetExpr, at) {
  const resolved = resolveStringExpressionWithDecl(ctx, targetExpr, at);
  if (resolved.value) {
    if (MAKE_WRITE_TARGET_VALUE_RE.test(resolved.value)) {
      return { state: 'write', value: resolved.value, decl: resolved.decl };
    }
    if (MAKE_READ_TARGET_RE.test(resolved.value)) {
      return { state: 'read', value: resolved.value, decl: resolved.decl };
    }
    return { state: 'unresolved', value: resolved.value, decl: resolved.decl };
  }
  if (MAKE_WRITE_TARGET_HINT_RE.test(targetExpr)) {
    return { state: 'write', value: targetExpr, decl: null };
  }
  return { state: 'unresolved', value: targetExpr, decl: null };
}

function extractTargetFromOptions(ctx, optionsExpr, at) {
  const raw = unwrap(optionsExpr ?? '');
  if (!raw) return { state: 'none', value: null, decl: null };

  const targetCands = extractObjectPropertyCandidates(ctx, optionsExpr, 'target', at);
  let hasTargetUnresolved = false;
  let foundReadTarget = null;
  for (const cand of targetCands) {
    if (cand.state === 'found') {
      const cls = classifyTargetExpr(ctx, cand.expr, cand.at);
      if (cls.state === 'write') return cls;
      if (cls.state === 'unresolved') hasTargetUnresolved = true;
      else if (cls.state === 'read') foundReadTarget = cls;
    } else if (cand.state === 'unresolved') {
      if (MAKE_WRITE_TARGET_HINT_RE.test(raw)) return { state: 'write', value: raw, decl: null };
      hasTargetUnresolved = true;
    }
  }

  const headersCands = extractObjectPropertyCandidates(ctx, optionsExpr, 'headers', at);
  let hasHeadersUnresolved = false;
  let foundHeaderRead = null;

  // The header object may escape through any options alias. Even a
  // computed key might select headers. Only direct replacement is already
  // accounted for by the property candidates above.
  const opts = resolveObjectExpressionWithDecl(ctx, optionsExpr, at).decl;
  if (opts) {
    for (const ref of objectReferences(ctx, opts, at).refs) {
      if (!ref.keys.length || (ref.keys[0] !== null && ref.keys[0] !== 'headers')) continue;
      if (ref.keys.length === 1 && ref.operator) continue;
      hasHeadersUnresolved = true;
    }
  }

  for (const hCand of headersCands) {
    if (hCand.state === 'unresolved') {
      hasHeadersUnresolved = true;
      continue;
    }
    if (hCand.state !== 'found') continue;
    // Distinguish plain object literal headers (including `{ 'X-Make-Target': ..., ...extra }` and post-declaration
    // mutations up to consumption point `at`) from `new Headers()` instances mutated via `.set()` / `.append()`.
    const resolvedHdrObj = resolveObjectExpressionWithDecl(ctx, hCand.expr, hCand.at);
    if (resolvedHdrObj.expr) {
      const makeTargetCands = extractObjectPropertyCandidates(ctx, hCand.expr, 'x-make-target', hCand.at, 0, at, opts);
      for (const mt of makeTargetCands) {
        if (mt.state !== 'found') {
          hasHeadersUnresolved = true;
        } else {
          const cls = classifyTargetExpr(ctx, mt.expr, mt.at);
          if (cls.state === 'write') return cls;
          if (cls.state === 'unresolved') hasHeadersUnresolved = true;
          else if (cls.state === 'read') foundHeaderRead = cls;
        }
      }
      continue;
    }

    const hdrName = stripTypeAssertion(hCand.expr);
    if (isIdentifier(hdrName)) {
      const hdrBinding = resolveLexicalBindingAt(ctx, hdrName, hCand.at);
      const rootHdrDecl = stableObjectRoot(ctx, hdrName, hCand.at);
      const hdrRhs = rootHdrDecl ? stripTypeAssertion(rootHdrDecl.expression) : '';
      const isHeadersCtor = /^new\s+Headers\s*\(/.test(hdrRhs)
        && closingIndex(hdrRhs, hdrRhs.indexOf('(')) === hdrRhs.length - 1
        && !resolveLexicalBindingAt(ctx, 'Headers', rootHdrDecl.index);
      // Each possible Headers instance must supply its own proof.
      let instanceRead = null;
      let ctorInitUnresolved = false;
      if (isHeadersCtor) {
        const openP = hdrRhs.indexOf('(');
        const closeP = closingIndex(hdrRhs, openP);
        const initArg = closeP > openP ? hdrRhs.slice(openP + 1, closeP).trim() : '';
        if (initArg) {
          const initCands = extractObjectPropertyCandidates(ctx, initArg, 'x-make-target', rootHdrDecl.index, 0, at);
          for (const mt of initCands) {
            if (mt.state === 'found') {
              const cls = classifyTargetExpr(ctx, mt.expr, mt.at);
              if (cls.state === 'write') return cls;
              if (cls.state === 'unresolved') ctorInitUnresolved = true;
              else if (cls.state === 'read') instanceRead = cls;
            } else if (mt.state === 'unresolved') {
              ctorInitUnresolved = true;
            }
          }
        }
      }
      // Only a verified local `new Headers(...)` instance can supply positive read evidence;
      // unbound/parameter headers may still report definite writes on the SAME binding, never positive read proof!
      const refs = rootHdrDecl ? objectReferences(ctx, rootHdrDecl, at).refs
        : [...references(ctx, [hdrName], hdrBinding?.scope?.bodyStart ?? 0, at)]
          .filter(ref => hdrBinding && sameBinding(hdrBinding, ref.binding));
      let anyUnresolvedSet = false;
      for (const ref of refs) {
        if (isHeaderCapture(ref, opts)) continue;
        const [method] = ref.keys;
        const call = ref.after.match(/^(?:\?\.\s*)?\(/);
        if (ref.keys.length !== 1 || !call || !['set', 'append', 'delete', 'get', 'has'].includes(method)) {
          anyUnresolvedSet = true;
          continue;
        }
        if (method === 'get' || method === 'has') continue;
        const open = ctx.runtimeMask.indexOf('(', ref.cursor);
        const close = closingIndex(ctx.runtimeSource, open);
        const args = splitTopLevel(ctx.runtimeSource.slice(open + 1, close), ',');
        const key = resolveStringExpression(ctx, args[0], ref.pos)?.toLowerCase();
        if (!key) { anyUnresolvedSet = true; continue; }
        if (key !== 'x-make-target') continue;
        const cls = classifyTargetExpr(ctx, args[1] ?? '', ref.pos);
        if (cls.state === 'write') return cls;
        // A conditional setter or a setter on a detached alias cannot prove
        // the target of the consumed instance.
        if (cls.state !== 'read' || !isHeadersCtor || method === 'delete'
          || stableObjectRoot(ctx, ref.name, ref.pos) !== rootHdrDecl
          || ref.pos >= at || enclosingFunctionScopeAt(ctx, ref.pos) !== enclosingFunctionScopeAt(ctx, at)
          || !containsScope(scopeAt(ctx.mask, ref.pos), scopeAt(ctx.mask, at))
          || !startsStandaloneStatement(ctx.runtimeMask.slice(0, ref.pos))) {
          anyUnresolvedSet = true;
        } else {
          instanceRead = cls;
        }
      }
      if (!isHeadersCtor || anyUnresolvedSet || ctorInitUnresolved || !instanceRead) hasHeadersUnresolved = true;
      else foundHeaderRead = instanceRead;
    } else {
      hasHeadersUnresolved = true;
    }
  }
  if (hasHeadersUnresolved || hasTargetUnresolved) return { state: 'unresolved', value: null, decl: null };
  if (foundHeaderRead || foundReadTarget) return foundHeaderRead ?? foundReadTarget;
  return { state: 'none', value: null, decl: null };
}

function extractMethodFromOptions(ctx, optionsExpr, at) {
  const raw = unwrap(optionsExpr ?? '');
  if (!raw) return { state: 'default_get', value: 'get' };

  const methodCands = extractObjectPropertyCandidates(ctx, optionsExpr, 'method', at);
  const WRITE_METHODS = new Set(['post', 'put', 'patch', 'delete', 'del']);
  let anyUnresolved = false;
  let lastSafe = null;
  for (const cand of methodCands) {
    if (cand.state === 'missing') {
      if (!lastSafe) lastSafe = { state: 'default_get', value: 'get' };
      continue;
    }
    if (cand.state === 'unresolved') {
      anyUnresolved = true;
      continue;
    }
    const resolved = resolveStringExpression(ctx, cand.expr, cand.at);
    if (!resolved) {
      anyUnresolved = true;
      continue;
    }
    const m = resolved.toLowerCase();
    // Sound may-write merge: if ANY branch can execute a write HTTP method, report that write method!
    if (WRITE_METHODS.has(m)) return { state: 'resolved', value: m };
    lastSafe = { state: 'resolved', value: m };
  }
  if (anyUnresolved) return { state: 'unresolved', value: null };
  return lastSafe ?? { state: 'default_get', value: 'get' };
}

// Resolve a HTTP method expression that may be a string literal, local const, or array literal of methods.
function resolveMethodList(ctx, methodExpr, at) {
  const value = stripTypeAssertion(methodExpr ?? '');
  if (!value) return { state: 'unresolved', methods: [] };
  if (value.startsWith('[') && closingIndex(value, 0) === value.length - 1) {
    const items = splitTopLevel(value.slice(1, -1), ',').map(s => s.trim()).filter(Boolean);
    if (!items.length) return { state: 'unresolved', methods: [] };
    const methods = [];
    for (const item of items) {
      const resolved = resolveStringExpression(ctx, item, at);
      if (!resolved) return { state: 'unresolved', methods: [] };
      methods.push(resolved.toLowerCase());
    }
    return { state: 'resolved', methods };
  }
  const single = resolveStringExpression(ctx, value, at);
  if (!single) return { state: 'unresolved', methods: [] };
  return { state: 'resolved', methods: [single.toLowerCase()] };
}

function resolveRelativeFile(fromFile, specifier, contexts) {
  if (!specifier.startsWith('.')) return null;
  const raw = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [raw];
  if (/\.(?:js|jsx)$/i.test(raw)) {
    const stem = raw.replace(/\.(?:js|jsx)$/i, '');
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.jsx`);
  } else if (/\.mjs$/i.test(raw)) {
    const stem = raw.replace(/\.mjs$/i, '');
    candidates.push(`${stem}.mts`, `${stem}.mjs`);
  } else if (/\.cjs$/i.test(raw)) {
    const stem = raw.replace(/\.cjs$/i, '');
    candidates.push(`${stem}.cts`, `${stem}.cjs`);
  } else {
    for (const suffix of ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']) {
      candidates.push(raw + suffix);
    }
  }
  for (const candidate of candidates) {
    const found = contexts.find(c => c.resolvedFile === candidate);
    if (found) return found;
  }
  return null;
}

// Identify proven Agent-only repository classes and the EXACT method names on each class
// whose upstream calls all strictly prepend `/agent/v1` (e.g. `MakeAppAssistantRepository.request`).
function collectProvenAgentRepoMethods(contexts) {
  const provenMethods = new Map();
  for (const ctx of contexts) {
    for (const match of ctx.mask.matchAll(new RegExp(`\\bclass\\s+(${identifier})\\b[^{]*\\{`, 'g'))) {
      const className = match[1];
      const openBrace = match.index + match[0].length - 1;
      const closeBrace = closingIndex(ctx.stripped, openBrace);
      if (closeBrace < 0) continue;
      for (const scope of ctx.paramScopes) {
        if (!scope.fnName || scope.fnName === 'constructor') continue;
        if (scope.headerStart <= openBrace || scope.bodyEnd > closeBrace) continue;
        // Require the method scope to be a direct member of this class (depth 1 inside class body)
        if (scopeAt(ctx.mask, scope.headerStart).at(-1) !== openBrace) continue;
        const methodBody = ctx.stripped.slice(scope.bodyStart, scope.bodyEnd);
        const upstreamCalls = calls(methodBody, `(?:${identifier}\\.)*(?:fetchRaw|requestJson|fetch|request)`)
          .filter(call => !isMethodOrFunctionDeclaration(ctx.stripped, ctx.mask, {
            ...call,
            index: scope.bodyStart + call.index,
            end: scope.bodyStart + call.end,
          }));
        if (!upstreamCalls.length) continue;
        const allAgentPrefixed = upstreamCalls.every(call => {
          const urlArg = call.args.length >= 2 ? unwrap(call.args[1]) : unwrap(call.args[0] ?? '');
          const resolved = resolveStringExpression(ctx, urlArg, scope.bodyStart + call.index);
          return Boolean(resolved && classifyUpstreamMakePath(resolved) === 'agent');
        });
        if (allAgentPrefixed) {
          if (!provenMethods.has(className)) provenMethods.set(className, new Set());
          provenMethods.get(className).add(scope.fnName);
        }
      }
    }
  }
  return provenMethods;
}

function isProvenAgentRepoMethodCall(ctx, receiver, methodTail, at, provenAgentMethods) {
  if (!provenAgentMethods.size || !isIdentifier(receiver) || !methodTail) return false;
  // Resolve the EXACT innermost lexical binding of `receiver` at `at` so inner destructuring/const/param
  // shadows (`const { assistant } = other`) NEVER inherit an outer parameter's Agent repository type!
  const binding = resolveLexicalBindingAt(ctx, receiver, at);
  if (!isStableBinding(ctx, receiver, binding, at)) return false;
  const start = binding.scope?.bodyStart ?? binding.decl.end;
  const end = binding.scope?.bodyEnd ?? bindingExtentForDecl(ctx, binding.decl).end;
  for (const ref of references(ctx, [receiver], start, end)) {
    if (!sameBinding(binding, ref.binding)) continue;
    if (!ref.keys.length || ref.operator || /\bdelete$/.test(ref.before)) return false;
  }
  let matchedClass = null;
  if (binding.kind === 'param') {
    const typeStr = binding.scope.paramTypes?.get(receiver)?.trim() ?? '';
    const m = typeStr.match(new RegExp(`^(?:Readonly<\\s*)?(?:Pick<\\s*)?(${identifier})(?:\\s*,\\s*['"][^'"]+['"](?:\\s*\\|\\s*['"][^'"]+['"])*\\s*>|\\s*>)?$`));
    if (m && provenAgentMethods.has(m[1])) matchedClass = m[1];
  } else if (binding.kind === 'decl') {
    const rhs = stripTypeAssertion(binding.decl.expression);
    const m = rhs.match(/^new\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (m && closingIndex(rhs, m[0].length - 1) === rhs.length - 1 && provenAgentMethods.has(m[1])) matchedClass = m[1];
  }
  if (!matchedClass) return false;
  return Boolean(provenAgentMethods.get(matchedClass)?.has(methodTail));
}

function isTransportWrapperDelegation(ctx, call, urlExpr, optsExpr) {
  // Recognize generic transport methods (like `MakeGatewayClient.fetchRaw(ctx, path, options)`)
  // forwarding their own `path` parameter without hardcoding a write method/target.
  const enclosing = ctx.paramScopes
    .filter(scope => scope.bodyStart <= call.index && call.index < scope.bodyEnd && /^(?:fetchRaw|requestJson|callMakeApi|sendRequest)$/.test(scope.fnName ?? ''))
    .at(-1);
  if (!enclosing) return false;
  const urlClean = unwrap(urlExpr ?? '');
  const usesOwnParam = [...enclosing.params].some(p => new RegExp(`\\b${escapePattern(p)}\\b`).test(urlClean));
  if (!usesOwnParam) return false;
  // Ensure the call itself does not hardcode a write target or write HTTP method literal
  const target = extractTargetFromOptions(ctx, optsExpr, call.index);
  const method = extractMethodFromOptions(ctx, optsExpr, call.index);
  if (target.state === 'write') return false;
  if (method.state === 'resolved' && ['post', 'put', 'patch', 'delete'].includes(method.value)) return false;
  return true;
}

function collectMountedSubRouterPrefixes(contexts) {
  // byFile: cross-file mounts onto imported child router modules (resolvedFile -> Set<prefix>)
  // byExport: cross-file mounts per exported symbol (`${resolvedFile}::${exportName}` -> Set<prefix>)
  // unsafeExports: exports that have ANY non-read_safe, dynamic, aliased, or non-mount usage
  // unsafeFiles: modules referenced via namespace import or re-export (never exclusively safe-mounted)
  // localMounts: scoped local mounts per file keyed by exact lexical binding (bindingKind + bindingIndex)
  // unprovenMounts: unresolved write-prefix mounts (resolvedFile -> Array<{ index, detail }>)
  const byFile = new Map();
  const byExport = new Map();
  const unsafeExports = new Set();
  const unsafeFiles = new Set();
  const localMounts = new Map();
  const unprovenMounts = new Map();
  const addFilePrefix = (targetFile, prefix) => {
    if (!byFile.has(targetFile)) byFile.set(targetFile, new Set());
    byFile.get(targetFile).add(prefix);
  };
  const addExportPrefix = (targetFile, exportedName, prefix) => {
    const key = `${targetFile}::${exportedName}`;
    if (!byExport.has(key)) byExport.set(key, new Set());
    byExport.get(key).add(prefix);
  };
  const markExportUnsafe = (targetFile, exportedName) => {
    unsafeExports.add(`${targetFile}::${exportedName}`);
  };
  const addLocalMount = (targetFile, entry) => {
    if (!localMounts.has(targetFile)) localMounts.set(targetFile, []);
    localMounts.get(targetFile).push(entry);
  };
  const addUnprovenMount = (targetFile, index, detail) => {
    if (!unprovenMounts.has(targetFile)) unprovenMounts.set(targetFile, []);
    unprovenMounts.get(targetFile).push({ index, detail });
  };

  for (const ctx of contexts) {
    // localName -> { targetFile, exportedName, importEnd }
    const importedSymbols = new Map();
    const safeMountSpansByLocal = new Map(); // localName -> Array<[start, end]>
    const recordSafeMountSpan = (localName, start, end) => {
      if (!safeMountSpansByLocal.has(localName)) safeMountSpansByLocal.set(localName, []);
      safeMountSpansByLocal.get(localName).push([start, end]);
    };

    // Re-exports (`export * from './x'` / `export { foo } from './x'`) prevent exclusive-mount proof on target module
    for (const match of ctx.stripped.matchAll(/\bexport\s+(?:[\w$,*{}\s]+?)\s+from\s*(['"])([^'"]+)\1/g)) {
      if (ctx.mask.slice(match.index, match.index + 6) !== 'export') continue;
      if (/^\s*type\b/.test(match[0].slice(6))) continue;
      const target = resolveRelativeFile(ctx.resolvedFile, match[2], contexts);
      if (target) unsafeFiles.add(target.resolvedFile);
    }

    const importRe = /\bimport\s+([\w$,*{}\s]+?)\s+from\s*(['"])([^'"]+)\2/g;
    for (const match of ctx.stripped.matchAll(importRe)) {
      if (ctx.mask.slice(match.index, match.index + 6) !== 'import') continue;
      if (/^\s*type\b/.test(match[1])) continue;
      const target = resolveRelativeFile(ctx.resolvedFile, match[3], contexts);
      if (!target) continue;
      const importEnd = match.index + match[0].length;
      const clause = match[1].trim();
      if (/\*\s+as\s+/.test(clause)) {
        unsafeFiles.add(target.resolvedFile);
      }
      const named = clause.match(/\{([^}]+)\}/);
      if (named) {
        for (const item of named[1].split(',')) {
          const clean = item.trim().replace(/^type\s+/, '');
          if (!clean) continue;
          const parts = clean.split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
          if (parts.length) {
            importedSymbols.set(parts.at(-1), {
              targetFile: target.resolvedFile,
              exportedName: parts[0],
              importEnd,
            });
          }
        }
      }
      const def = clause.replace(/\{[^}]*\}/, '').replace(/\*\s+as\s+\w+/, '').replace(/,/g, '').trim();
      if (isIdentifier(def)) {
        importedSymbols.set(def, {
          targetFile: target.resolvedFile,
          exportedName: 'default',
          importEnd,
        });
      }
    }

    // Express/Hono: app.use('/prefix', routerOrFactory)
    for (const call of calls(ctx.stripped, `${identifier}(?:\\??\\.${identifier})*\\.use`)) {
      const prefix = resolveStringExpression(ctx, call.args[0], call.index);
      const hasStaticPrefix = Boolean(prefix && prefix.startsWith('/'));
      const handlerArgs = hasStaticPrefix ? call.args.slice(1) : call.args;
      let searchCursor = call.index;
      for (const handlerArg of handlerArgs) {
        const argPos = ctx.stripped.indexOf(handlerArg, searchCursor);
        if (argPos >= 0) searchCursor = argPos + handlerArg.length;
        const cleanArg = unwrap(handlerArg);
        const refMatch = cleanArg.match(new RegExp(`^(${identifier})(?:\\s*\\(|$)`));
        const ref = refMatch?.[1];
        if (!ref) continue;
        // Require the handler argument to be either the bare identifier `ref` or a single direct call `ref(...)`
        const isDirectRefOrCall = isIdentifier(cleanArg)
          || (cleanArg.includes('(') && closingIndex(cleanArg, cleanArg.indexOf('(')) === cleanArg.length - 1);
        const imported = importedSymbols.get(ref);
        if (imported) {
          if (hasStaticPrefix && isDirectRefOrCall) {
            addFilePrefix(imported.targetFile, prefix);
            addExportPrefix(imported.targetFile, imported.exportedName, prefix);
            if (classifyBusinessRoute('post', prefix) === 'read_safe') {
              const refPos = argPos >= 0 ? ctx.stripped.indexOf(ref, argPos) : -1;
              if (refPos >= 0) recordSafeMountSpan(ref, refPos, refPos + ref.length);
            } else {
              markExportUnsafe(imported.targetFile, imported.exportedName);
            }
          } else {
            markExportUnsafe(imported.targetFile, imported.exportedName);
          }
        } else {
          const binding = resolveLexicalBindingAt(ctx, ref, call.index);
          if (hasStaticPrefix) {
            // If local var was instantiated from an imported factory (`const second = createAssistantRouter(); app.use('/records', second)`),
            // propagate the mount prefix back to that imported module AND mark the export non-exclusive!
            if (binding?.kind === 'decl' && !binding.decl.isDestructured) {
              const factoryRef = unwrap(binding.decl.expression).match(new RegExp(`^(${identifier})\\s*(?:\\(|$)`))?.[1];
              if (factoryRef && importedSymbols.has(factoryRef)) {
                const targetImp = importedSymbols.get(factoryRef);
                addFilePrefix(targetImp.targetFile, prefix);
                markExportUnsafe(targetImp.targetFile, targetImp.exportedName);
              }
            }
            addLocalMount(ctx.resolvedFile, {
              prefix,
              varName: ref,
              bindingKind: binding?.kind ?? 'unbound',
              bindingIndex: binding?.declIndex ?? -1,
            });
          } else if (binding?.kind === 'decl') {
            // Unprefixed local mount (`app.use(router)`) prevents `router` from claiming exclusive safe mounting!
            addLocalMount(ctx.resolvedFile, {
              prefix: '/',
              varName: ref,
              bindingKind: 'decl',
              bindingIndex: binding.declIndex,
            });
          }
        }
      }
    }

    // Fastify: fastify.register(plugin, { prefix: '/records' }) — supports imported, local named function/const,
    // inline async callback plugins, AND multi-branch options.prefix candidates!
    for (const call of calls(ctx.stripped, `${identifier}(?:\\??\\.${identifier})*\\.register`)) {
      const rawPlugin = unwrap(call.args[0] ?? '');
      if (!rawPlugin || !call.args[1]) {
        if (isIdentifier(rawPlugin) && importedSymbols.has(rawPlugin)) {
          const imp = importedSymbols.get(rawPlugin);
          markExportUnsafe(imp.targetFile, imp.exportedName);
        }
        continue;
      }
      const prefixCands = extractObjectPropertyCandidates(ctx, call.args[1], 'prefix', call.index);
      const resolvedPrefixes = [];
      let hasUnresolvedPrefix = false;
      for (const cand of prefixCands) {
        if (cand.state === 'found') {
          const p = resolveStringExpression(ctx, cand.expr, cand.at);
          if (p) resolvedPrefixes.push(p);
          else hasUnresolvedPrefix = true;
        } else if (cand.state === 'unresolved') {
          hasUnresolvedPrefix = true;
        }
      }
      if (hasUnresolvedPrefix && !resolvedPrefixes.some(p => classifyBusinessRoute('post', joinPrefixes(p, '/')) === 'write')) {
        addUnprovenMount(ctx.resolvedFile, call.index, `register(${rawPlugin}, ...) has unresolved mount prefix`);
      }
      if (isIdentifier(rawPlugin) && importedSymbols.has(rawPlugin)) {
        const imp = importedSymbols.get(rawPlugin);
        if (!hasUnresolvedPrefix && resolvedPrefixes.length > 0 && resolvedPrefixes.every(p => classifyBusinessRoute('post', p) === 'read_safe')) {
          const pluginPos = ctx.stripped.indexOf(rawPlugin, call.index);
          if (pluginPos >= 0 && pluginPos < call.end) recordSafeMountSpan(rawPlugin, pluginPos, pluginPos + rawPlugin.length);
        } else {
          markExportUnsafe(imp.targetFile, imp.exportedName);
        }
      }
      for (const prefix of [...new Set(resolvedPrefixes)]) {
        if (isIdentifier(rawPlugin)) {
          if (importedSymbols.has(rawPlugin)) {
            const imp = importedSymbols.get(rawPlugin);
            addFilePrefix(imp.targetFile, prefix);
            addExportPrefix(imp.targetFile, imp.exportedName, prefix);
            continue;
          }
          let bound = false;
          for (const scope of ctx.paramScopes) {
            if (scope.fnName === rawPlugin && scope.firstParam) {
              addLocalMount(ctx.resolvedFile, {
                prefix,
                varName: scope.firstParam,
                bindingKind: 'param',
                bindingIndex: scope.headerStart,
              });
              bound = true;
            }
          }
          if (!bound) {
            const decl = visibleDeclaration(ctx, rawPlugin, call.index)
              ?? ctx.decls.find(d => !d.isDestructured && d.name === rawPlugin);
            if (decl) {
              const innerScope = ctx.paramScopes.find(scope => scope.headerStart >= decl.index && scope.bodyEnd <= decl.end + 2 && scope.firstParam);
              if (innerScope) {
                addLocalMount(ctx.resolvedFile, {
                  prefix,
                  varName: innerScope.firstParam,
                  bindingKind: 'param',
                  bindingIndex: innerScope.headerStart,
                });
                bound = true;
              }
            }
          }
          if (!bound && classifyBusinessRoute('post', joinPrefixes(prefix, '/')) === 'write') {
            addUnprovenMount(ctx.resolvedFile, call.index, `register(${rawPlugin}, { prefix: '${prefix}' }) plugin target could not be statically resolved`);
          }
          continue;
        }

        const inlineScope = ctx.paramScopes.find(scope => scope.headerStart >= call.index && scope.bodyEnd <= call.end && scope.firstParam);
        if (inlineScope) {
          addLocalMount(ctx.resolvedFile, {
            prefix,
            varName: inlineScope.firstParam,
            bindingKind: 'param',
            bindingIndex: inlineScope.headerStart,
          });
        } else if (classifyBusinessRoute('post', joinPrefixes(prefix, '/')) === 'write') {
          addUnprovenMount(ctx.resolvedFile, call.index, `register(<plugin>, { prefix: '${prefix}' }) plugin callback could not be statically resolved`);
        }
      }
    }

    // Exclusivity check: ANY runtime occurrence of an imported router/factory outside a verified
    // read_safe direct mount (e.g. `const second = createAssistantRouter()`, dynamic mount, or helper call)
    // immediately invalidates its exclusive-safe-mount qualification!
    for (const [localName, info] of importedSymbols) {
      const safeSpans = safeMountSpansByLocal.get(localName) ?? [];
      const refRe = new RegExp(`(?<![.\\w$])${escapePattern(localName)}(?![\\w$])`, 'g');
      for (const m of ctx.runtimeMask.matchAll(refRe)) {
        if (m.index < info.importEnd) continue;
        const inSafeSpan = safeSpans.some(([s, e]) => m.index >= s && m.index < e);
        if (!inSafeSpan) {
          markExportUnsafe(info.targetFile, info.exportedName);
          break;
        }
      }
    }
  }
  return { byFile, byExport, unsafeExports, unsafeFiles, localMounts, unprovenMounts };
}

function joinPrefixes(prefix, subPath) {
  const left = normalizePath(prefix);
  const right = normalizePath(subPath);
  if (right === '/') return left || '/';
  return normalizePath(`${left}/${right}`);
}

// Walk exact chained `.post(...)`, `.patch(...)`, `.put(...)`, `.delete(...)`
// right after `router.route(path)` without bleeding across statements.
function walkChainedRouteMethods(stripped, mask, startIndex) {
  const methods = [];
  let cursor = startIndex;
  while (cursor < mask.length) {
    while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    if (mask[cursor] === '?' && mask[cursor + 1] === '.') cursor += 2;
    else if (mask[cursor] === '.') cursor++;
    else break;
    while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    const nameMatch = mask.slice(cursor).match(new RegExp(`^(${identifier})`));
    if (!nameMatch) break;
    const methodName = nameMatch[1].toLowerCase();
    cursor += nameMatch[0].length;
    while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    if (mask[cursor] === '?' && mask[cursor + 1] === '.') {
      cursor += 2;
      while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    }
    if (mask[cursor] === '<') {
      const afterGeneric = skipTypeArguments(stripped, mask, cursor);
      if (afterGeneric < 0) break;
      cursor = afterGeneric;
      while (cursor < mask.length && /\s/.test(mask[cursor])) cursor++;
    }
    if (mask[cursor] !== '(') break;
    const close = closingIndex(stripped, cursor);
    if (close < 0) break;
    methods.push({ name: methodName, index: cursor, end: close + 1 });
    cursor = close + 1;
  }
  return methods;
}

function startsStandaloneStatement(prefix) {
  return /(?:^|[;{}])\s*$/.test(prefix)
    || (/[)\]\w$]\s*\n\s*$/.test(prefix) && !/\b(?:if|while|for)\s*\([^;{}]*\)\s*$/.test(prefix));
}

function isRouterConstructor(expr) {
  const rhs = unwrap(expr);
  const ctor = rhs.match(/^(?:express\.)?Router\s*\(/);
  return ctor && closingIndex(rhs, ctor[0].length - 1) === rhs.length - 1;
}

// Express chaining methods return the same router. Require a discarded
// expression statement, including the entire chain, or an exact factory
// return. Assignments, captures, nested returns and arguments all escape.
function isExclusiveRouter(ctx, decl, start, end, returns = new Set()) {
  if (decl.kind !== 'const' || !isRouterConstructor(decl.expression)) return false;
  for (const ref of references(ctx, [decl.name], start, end)) {
    if (ref.binding?.decl !== decl || returns.has(ref.pos)) continue;
    const prefix = ctx.runtimeMask.slice(start, ref.pos);
    if (!startsStandaloneStatement(prefix)) return false;
    const chain = walkChainedRouteMethods(ctx.runtimeSource, ctx.runtimeMask, ref.pos + decl.name.length);
    if (!chain.length || chain.some(m => !['use', 'get', 'head', 'options'].includes(m.name))) return false;
    const suffix = ctx.runtimeMask.slice(chain.at(-1).end, end);
    if (!/^\s*(?:;|}|$)/.test(suffix) && !/^\s*\n\s*[A-Za-z_$]/.test(suffix)) return false;
  }
  return true;
}

function collectAliasedMutationImports(ctx) {
  const aliases = new Map();
  const importRe = /\bimport\s+([\w$,*{}\s]+?)\s+from\s*(['"])([^'"]+)\2/g;
  for (const match of ctx.stripped.matchAll(importRe)) {
    if (ctx.mask.slice(match.index, match.index + 6) !== 'import') continue;
    if (/^\s*type\b/.test(match[1])) continue;
    const named = match[1].match(/\{([^}]+)\}/);
    if (!named) continue;
    for (const part of named[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed || /^type\s+/.test(trimmed)) continue;
      const pieces = trimmed.split(/\s+as\s+/).map(s => s.trim()).filter(Boolean);
      if (pieces.length === 2 && UI_MUTATION_CALL_NAMES.has(pieces[0])) {
        aliases.set(pieces[1], pieces[0]);
      }
    }
  }
  return aliases;
}

// Extract the enclosing `if (...)` condition (and its immediate branch body if any)
// for a `req.method === '...'` check so sibling `if` statements never cross-pollinate.
function extractRawHttpBranchSnippet(runtimeSource, runtimeMask, matchIndex) {
  // Walk backwards to see if we are inside an `if (...)` header
  let depth = 0;
  let openParen = -1;
  for (let i = matchIndex; i >= Math.max(0, matchIndex - 200); i--) {
    const ch = runtimeMask[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth === 0) {
        if (/\bif\s*$/.test(runtimeMask.slice(Math.max(0, i - 10), i))) {
          openParen = i;
        }
        break;
      }
      depth--;
    } else if (ch === ';' || ch === '{' || ch === '}') {
      break;
    }
  }
  if (openParen >= 0) {
    const closeParen = closingIndex(runtimeSource, openParen);
    if (closeParen >= 0) {
      let bodyEnd = closeParen + 1;
      let cursor = closeParen + 1;
      while (cursor < runtimeMask.length && /\s/.test(runtimeMask[cursor])) cursor++;
      if (runtimeMask[cursor] === '{') {
        const braceClose = closingIndex(runtimeSource, cursor);
        if (braceClose >= 0) bodyEnd = braceClose + 1;
      } else {
        bodyEnd = expressionEnd(runtimeSource, runtimeMask, cursor);
      }
      return runtimeSource.slice(openParen, Math.min(bodyEnd, openParen + 400));
    }
  }
  // Fallback: stay within the same statement bounded by `;` or newline
  let stmtStart = matchIndex;
  while (stmtStart > 0 && runtimeMask[stmtStart - 1] !== ';' && runtimeMask[stmtStart - 1] !== '{' && runtimeMask[stmtStart - 1] !== '}') {
    stmtStart--;
  }
  const stmtEnd = expressionEnd(runtimeSource, runtimeMask, matchIndex);
  return runtimeSource.slice(stmtStart, Math.min(stmtEnd, matchIndex + 320));
}

export function auditServiceReadOnlySurface(serviceEntries) {
  const contexts = serviceEntries.map(buildFileContext);
  const mounts = collectMountedSubRouterPrefixes(contexts);
  const provenAgentMethods = collectProvenAgentRepoMethods(contexts);
  const findings = [];
  const unproven = [];

  for (const ctx of contexts) {
    const { file, resolvedFile, stripped, runtimeSource, mask, runtimeMask } = ctx;
    const seen = new Set();
    const recordWrite = (index, kind, detail) => {
      const line = lineOf(stripped, index);
      const key = `W:${line}:${kind}:${detail}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push({ file, line, surface: 'service', kind, detail });
    };
    const recordUnproven = (index, kind, detail) => {
      const line = lineOf(stripped, index);
      const key = `U:${line}:${kind}:${detail}`;
      if (seen.has(key)) return;
      seen.add(key);
      unproven.push({ file, line, surface: 'service', kind, detail });
    };

    const crossFilePrefixes = new Set(mounts.byFile.get(resolvedFile) ?? []);
    const fileLocalMounts = mounts.localMounts.get(resolvedFile) ?? [];
    for (const item of mounts.unprovenMounts.get(resolvedFile) ?? []) {
      recordUnproven(item.index, 'service_subrouter_mount_unproven', item.detail);
    }
    const verifiedSafeSpans = [];
    const presetTargetDecls = new Map(); // decl -> Set<[callStart, callEnd]>

    const matchingLocalPrefixes = (receiverName, atIndex) => {
      const binding = resolveLexicalBindingAt(ctx, receiverName, atIndex);
      const matched = [];
      for (const entry of fileLocalMounts) {
        if (entry.varName !== receiverName) continue;
        if (binding) {
          if (entry.bindingKind === binding.kind && entry.bindingIndex === binding.declIndex) {
            matched.push(entry.prefix);
          }
        } else if (entry.bindingKind === 'unbound') {
          matched.push(entry.prefix);
        }
      }
      return matched;
    };

    const checkRoute = (index, method, rawPathExpr, receiverName, argCount) => {
      const resolved = resolveStringExpression(ctx, rawPathExpr, index);
      if (resolved !== null) {
        const cls = classifyBusinessRoute(method, resolved);
        if (cls === 'write') {
          recordWrite(index, 'service_write_route', `${method.toUpperCase()} ${resolved}`);
          return;
        }
        // Only combine cross-file prefixes (for imported sub-router modules) + prefixes scoped to THIS router instance/plugin param
        const prefixes = new Set([
          ...crossFilePrefixes,
          ...matchingLocalPrefixes(receiverName, index),
        ]);
        for (const prefix of prefixes) {
          const combined = joinPrefixes(prefix, resolved);
          if (classifyBusinessRoute(method, combined) === 'write') {
            recordWrite(index, 'service_subrouter_write_route', `${method.toUpperCase()} ${combined}`);
            return;
          }
        }
        return;
      }
      const isKnownRouter = ROUTER_RECEIVER.test(receiverName)
        || matchingLocalPrefixes(receiverName, index).length > 0
        || crossFilePrefixes.size > 0;
      if (argCount >= 2 && isKnownRouter && !isLocalCollectionAt(ctx, receiverName, index)) {
        recordUnproven(index, 'service_route_path_unproven', `${method.toUpperCase()} route on ${receiverName} has unresolved path (${unwrap(rawPathExpr)})`);
      }
    };

    // S1a: Express/Fastify/Hono/Koa shorthand HTTP route registrations
    for (const call of calls(stripped, `${identifier}(?:\\??\\.${identifier})*\\??\\.(?:post|put|patch|delete|del)`)) {
      const parts = call.name.split('.');
      const method = parts.at(-1).toLowerCase();
      const receiver = parts.slice(0, -1).join('.');
      if (isLocalCollectionAt(ctx, receiver, call.index) && call.args.length === 1) continue;
      checkRoute(call.index, method, call.args[0], receiver, call.args.length);
    }

    // S1b: Hono-style `app.on('POST', '/records', handler)` or `app.on(M, ...)` or `app.on(['POST', 'PATCH'], ...)`
    for (const call of calls(stripped, `${identifier}(?:\\??\\.${identifier})*\\??\\.on`)) {
      if (call.args.length < 3) continue;
      const receiver = call.name.split('.').slice(0, -1).join('.');
      const methodRes = resolveMethodList(ctx, call.args[0], call.index);
      if (methodRes.state === 'resolved') {
        for (const method of methodRes.methods) {
          if (['post', 'put', 'patch', 'delete', 'del'].includes(method)) {
            checkRoute(call.index, method, call.args[1], receiver, call.args.length);
          }
        }
      } else if (ROUTER_RECEIVER.test(receiver)) {
        recordUnproven(call.index, 'service_route_method_unproven', `${call.name}() has unresolved HTTP method (${unwrap(call.args[0])})`);
      }
    }

    // S1c: Exact chained `router.route(path).post(...)` and Fastify `route({ method, url })`
    for (const call of calls(stripped, `${identifier}(?:\\??\\.${identifier})*\\??\\.route`)) {
      const receiver = call.name.split('.').slice(0, -1).join('.');
      const arg0Obj = resolveObjectExpression(ctx, call.args[0], call.index);
      if (arg0Obj) {
        const urlProp = extractObjectPropertyResolved(ctx, call.args[0], 'url', call.index);
        const pathProp = urlProp.state === 'missing' ? extractObjectPropertyResolved(ctx, call.args[0], 'path', call.index) : urlProp;
        const methodProp = extractObjectPropertyResolved(ctx, call.args[0], 'method', call.index);
        if (methodProp.state === 'found') {
          const methodRes = resolveMethodList(ctx, methodProp.expr, methodProp.at);
          if (methodRes.state === 'resolved') {
            for (const method of methodRes.methods) {
              if (['post', 'put', 'patch', 'delete', 'del'].includes(method)) {
                if (pathProp.state === 'found') {
                  checkRoute(call.index, method, pathProp.expr, receiver, 2);
                } else if (ROUTER_RECEIVER.test(receiver)) {
                  recordUnproven(call.index, 'service_route_config_unproven', `${call.name}() has unresolved url/path`);
                }
              }
            }
          } else if (ROUTER_RECEIVER.test(receiver)) {
            recordUnproven(call.index, 'service_route_method_unproven', `${call.name}() has unresolved method (${unwrap(methodProp.expr)})`);
          }
        } else if (methodProp.state === 'unresolved' && ROUTER_RECEIVER.test(receiver)) {
          recordUnproven(call.index, 'service_route_config_unproven', `${call.name}() has unresolved route config method`);
        }
        continue;
      }
      const chained = walkChainedRouteMethods(stripped, mask, call.end);
      if (chained.length > 0) {
        for (const item of chained) {
          if (['post', 'put', 'patch', 'delete', 'del'].includes(item.name)) {
            checkRoute(item.index, item.name, call.args[0], receiver, 2);
          }
        }
      } else if (call.args.length === 1 && ROUTER_RECEIVER.test(receiver) && resolveStringExpression(ctx, call.args[0], call.index) === null) {
        recordUnproven(call.index, 'service_route_config_unproven', `${call.name}() has unresolved route config (${unwrap(call.args[0])})`);
      }
    }

    // S1d: Declarative route config objects `{ method: 'POST', path|url: '...' }`
    for (const match of runtimeSource.matchAll(/\{[^{}]{0,320}\bmethod\s*:\s*(['"`])(POST|PUT|PATCH|DELETE)\1[^{}]{0,320}\}/gi)) {
      const obj = match[0];
      const urlProp = extractObjectPropertyResolved(ctx, obj, 'url', match.index);
      const pathProp = urlProp.state === 'missing' ? extractObjectPropertyResolved(ctx, obj, 'path', match.index) : urlProp;
      if (pathProp.state !== 'found') continue;
      const resolvedUrl = resolveStringExpression(ctx, pathProp.expr, match.index);
      if (resolvedUrl && isBusinessRecordWritePath(match[2], resolvedUrl)) {
        recordWrite(match.index, 'service_write_route', `${match[2].toUpperCase()} ${resolvedUrl}`);
      }
    }

    // Bind exclusive-safe-mount proof strictly to the EXACT `Router()` instance returned by an
    // exported factory (or directly exported `Router()`) whose EVERY reference across all service files
    // is a direct `read_safe` mount (never covering sibling routers, local aliases, or dynamic mounts).
    const safeRouterDeclIndices = new Set();
    const isExportExclusivelyReadSafe = (exportName) => {
      if (mounts.unsafeFiles.has(resolvedFile)) return false;
      const key = `${resolvedFile}::${exportName}`;
      if (mounts.unsafeExports.has(key)) return false;
      const prefixes = mounts.byExport.get(key);
      return Boolean(prefixes && prefixes.size > 0 && [...prefixes].every(p => classifyBusinessRoute('post', p) === 'read_safe'));
    };
    const isLocallyMountedDecl = (declIdx) =>
      fileLocalMounts.some(entry => entry.bindingKind === 'decl' && entry.bindingIndex === declIdx);

    // 1. Exported factory functions (`export function createXxxRouter(...)` / `export const createXxxRouter = (...) => { ... }`)
    for (const expMatch of runtimeMask.matchAll(new RegExp(`\\bexport\\s+(?:(default)\\s+)?(?:(?:async\\s+)?function\\s+(${identifier})|(const|let|var)\\s+(${identifier})\\b)`, 'g'))) {
      const isDefault = Boolean(expMatch[1]);
      const exportName = isDefault ? 'default' : (expMatch[2] ?? expMatch[4]);
      const localName = expMatch[2] ?? expMatch[4];
      if (!exportName || !isExportExclusivelyReadSafe(exportName)) continue;
      // Find the defining scope/declaration end and ensure the factory is not also called locally inside this same file
      let bodyStart = -1;
      let bodyEnd = -1;
      let declEnd = expMatch.index + expMatch[0].length;
      if (expMatch[2]) {
        const fnScope = ctx.paramScopes.find(s => s.fnName === localName && s.headerStart >= expMatch.index && s.headerStart < expMatch.index + 80);
        if (fnScope) { bodyStart = fnScope.bodyStart; bodyEnd = fnScope.bodyEnd; declEnd = fnScope.bodyEnd; }
      } else {
        const decl = ctx.decls.find(d => !d.isDestructured && d.name === localName && d.index >= expMatch.index && d.index < expMatch.index + 24);
        if (decl) {
          declEnd = decl.end;
          if (/^(?:express\.)?Router\s*\(/.test(unwrap(decl.expression))) {
            if (!isLocallyMountedDecl(decl.index) && isExclusiveRouter(ctx, decl, 0, runtimeMask.length)) safeRouterDeclIndices.add(decl.index);
            continue;
          }
          const fnScope = ctx.paramScopes.find(s => s.headerStart >= decl.index && s.bodyEnd <= decl.end + 2);
          if (fnScope) { bodyStart = fnScope.bodyStart; bodyEnd = fnScope.bodyEnd; }
        }
      }
      if (bodyStart < 0 || bodyEnd <= bodyStart) continue;
      // Reject if this factory is referenced anywhere else in the same file outside its own definition
      const selfRefRe = new RegExp(`(?<![.\\w$])${escapePattern(localName)}(?![\\w$])`, 'g');
      let hasExternalSelfRef = false;
      for (const m of runtimeMask.matchAll(selfRefRe)) {
        if (m.index >= expMatch.index && m.index < declEnd) continue;
        hasExternalSelfRef = true;
        break;
      }
      if (hasExternalSelfRef) continue;
      // Verify the factory returns a local `const router = Router()` declared inside `[bodyStart, bodyEnd)`
      const bodyMask = runtimeMask.slice(bodyStart, bodyEnd);
      const bodySrc = runtimeSource.slice(bodyStart, bodyEnd);
      const returnRouterIndices = new Set();
      const returnUses = new Set();
      let hasNonRouterReturn = false;
      for (const retMatch of bodyMask.matchAll(/\breturn\s+/g)) {
        const absRet = bodyStart + retMatch.index;
        // Only inspect direct returns of the factory function itself (not nested middleware callbacks!)
        const innermostScope = ctx.paramScopes.filter(s => s.bodyStart <= absRet && absRet < s.bodyEnd).at(-1);
        if (!innermostScope || innermostScope.bodyStart !== bodyStart) continue;
        const exprStart = retMatch.index + retMatch[0].length;
        const exprEnd = expressionEnd(bodySrc, bodyMask, exprStart);
        const retExpr = unwrap(bodySrc.slice(exprStart, exprEnd));
        if (!isIdentifier(retExpr)) { hasNonRouterReturn = true; break; }
        const retBinding = resolveLexicalBindingAt(ctx, retExpr, absRet);
        if (retBinding?.kind === 'decl'
          && !retBinding.decl.isDestructured
          && retBinding.decl.kind === 'const'
          && retBinding.decl.index >= bodyStart
          && retBinding.decl.end <= bodyEnd
          && /^(?:express\.)?Router\s*\(/.test(unwrap(retBinding.decl.expression))
          && !isLocallyMountedDecl(retBinding.decl.index)) {
          returnRouterIndices.add(retBinding.decl.index);
          returnUses.add(bodyStart + bodyMask.indexOf(retExpr, exprStart));
        } else {
          hasNonRouterReturn = true;
          break;
        }
      }
      if (!hasNonRouterReturn && returnRouterIndices.size > 0) {
        for (const index of returnRouterIndices) {
          const decl = ctx.decls.find(d => d.index === index);
          if (decl && isExclusiveRouter(ctx, decl, bodyStart, bodyEnd, returnUses)) safeRouterDeclIndices.add(index);
        }
      }
    }

    const safeRouterUseSpans = [];
    if (safeRouterDeclIndices.size > 0) {
      for (const c of calls(runtimeSource, `${identifier}(?:\\??\\.${identifier})*\\.use`)) {
        const recv = c.name.split('.').slice(0, -1).join('.');
        if (!isIdentifier(recv)) continue;
        const b = resolveLexicalBindingAt(ctx, recv, c.index);
        if (b?.kind === 'decl' && safeRouterDeclIndices.has(b.declIndex)) {
          safeRouterUseSpans.push([c.index, c.end]);
        }
      }
    }

    // S1e: Raw Node HTTP method dispatch (`req.method === 'POST' && req.url === '/records'`)
    for (const match of runtimeSource.matchAll(/\b(?:req|request)\s*\.\s*method\s*===?\s*(['"`])(POST|PUT|PATCH|DELETE)\1/gi)) {
      const method = match[2].toLowerCase();
      const snippet = extractRawHttpBranchSnippet(runtimeSource, runtimeMask, match.index);
      const pathLiterals = [...snippet.matchAll(/(['"`])(\/[^'"`\s]+)\1/g)].map(m => m[2]);
      if (pathLiterals.some(p => isBusinessRecordWritePath(method, p))) {
        const hit = pathLiterals.find(p => isBusinessRecordWritePath(method, p));
        recordWrite(match.index, 'service_raw_http_write_route', `raw HTTP ${method.toUpperCase()} ${hit}`);
      } else if (safeRouterUseSpans.some(([s, e]) => match.index >= s && match.index <= e)) {
        // Provably inside a specific Router instance returned by an exported factory whose ONLY mount(s) are verified read_safe.
        continue;
      } else if (pathLiterals.length === 0 || !pathLiterals.every(p => classifyBusinessRoute(method, p) === 'read_safe')) {
        if (!/createMakeAgentProxyMiddleware|authProxy|\/auth\/|\/oauth\/|\/agent\/v1/.test(snippet)) {
          recordUnproven(match.index, 'service_raw_http_method_unproven', `raw HTTP ${method.toUpperCase()} handler path could not be statically proved read-only`);
        }
      }
    }

    // S2: Call-level upstream Make Gateway / fetch / axios binding
    for (const call of calls(runtimeSource, `(?:${identifier}\\??\\.)*(?:requestJson|fetchRaw|fetch|request|axios|callMakeApi)`)) {
      if (isMethodOrFunctionDeclaration(runtimeSource, runtimeMask, call)) continue;
      const callParts = call.name.split('.');
      const methodTail = callParts.at(-1);
      const receiver = callParts.slice(0, -1).join('.');
      let urlExpr = call.args[0] ?? '';
      let optsExpr = call.args[1] ?? '';

      // Honor known 3-arg Gateway wrapper signature `(context, path, options)` FIRST
      // (even if `context` happens to be a local object `{ url: '/auth/logout' }`).
      const isKnownGatewayMethod = methodTail === 'fetchRaw' || methodTail === 'requestJson' || methodTail === 'callMakeApi';
      const arg0Obj = resolveObjectExpression(ctx, call.args[0], call.index);
      const arg1Obj = resolveObjectExpression(ctx, call.args[1], call.index);
      const arg1UrlProp = arg1Obj ? extractObjectPropertyResolved(ctx, call.args[1], 'url', call.index) : { state: 'missing' };
      const arg1PathProp = arg1Obj && arg1UrlProp.state === 'missing' ? extractObjectPropertyResolved(ctx, call.args[1], 'path', call.index) : arg1UrlProp;

      if (isKnownGatewayMethod && call.args.length >= 3) {
        urlExpr = call.args[1];
        optsExpr = call.args[2];
      } else if (call.args.length === 1 && arg0Obj) {
        const arg0UrlProp = extractObjectPropertyResolved(ctx, call.args[0], 'url', call.index);
        const arg0PathProp = arg0UrlProp.state === 'missing' ? extractObjectPropertyResolved(ctx, call.args[0], 'path', call.index) : arg0UrlProp;
        urlExpr = arg0PathProp.state === 'found' ? arg0PathProp.expr : '';
        optsExpr = call.args[0];
      } else if (call.args.length >= 2 && arg1Obj && arg1PathProp.state === 'found' && resolveStringExpression(ctx, call.args[0], call.index) === null) {
        // 2/3-arg `(context, { method, path, headers }, signal)` (e.g. MakeAppAssistantRepository.request)
        urlExpr = arg1PathProp.expr;
        optsExpr = call.args[1];
      } else if (call.args.length >= 3 && resolveStringExpression(ctx, call.args[0], call.index) === null) {
        urlExpr = call.args[1];
        optsExpr = call.args[2];
      }

      if (isTransportWrapperDelegation(ctx, call, urlExpr, optsExpr)) {
        continue;
      }

      let resolvedUrl = resolveStringExpression(ctx, urlExpr, call.index);
      // If the EXACT innermost lexical binding of `receiver` is provably typed/instantiated from a verified
      // `/agent/v1`-only repository class AND `methodTail` is a verified `/agent/v1` method on that class
      // AND the passed path does not point to `/data/v1`, `/workflow/v1`, `/records`, or `/entities`,
      // resolve its effective upstream path under `/agent/v1`.
      if (isProvenAgentRepoMethodCall(ctx, receiver, methodTail, call.index, provenAgentMethods)) {
        const explicitKind = resolvedUrl ? classifyUpstreamMakePath(resolvedUrl) : 'other';
        const explicitWrite = resolvedUrl ? isBusinessRecordWritePath('post', resolvedUrl) : false;
        if (explicitKind !== 'data_record' && explicitKind !== 'workflow_submit' && explicitKind !== 'workflow_mixed' && !explicitWrite) {
          resolvedUrl = `/agent/v1${resolvedUrl ? (resolvedUrl.startsWith('/') ? resolvedUrl : `/${resolvedUrl}`) : '/:resource'}`;
        }
      }

      const target = extractTargetFromOptions(ctx, optsExpr, call.index);
      const httpMethod = extractMethodFromOptions(ctx, optsExpr, call.index);

      if (resolvedUrl !== null) {
        const upstreamKind = classifyUpstreamMakePath(resolvedUrl);
        if (upstreamKind === 'agent') {
          verifiedSafeSpans.push([call.index, call.end]);
          continue;
        }
        if (upstreamKind === 'preset') {
          if (target.state === 'write' && target.value === 'MakeService.UpdateResource') {
            verifiedSafeSpans.push([call.index, call.end]);
            if (target.decl) {
              if (!presetTargetDecls.has(target.decl)) presetTargetDecls.set(target.decl, []);
              presetTargetDecls.get(target.decl).push([call.index, call.end]);
            }
            continue;
          }
          if (target.state === 'read' || target.state === 'none') {
            verifiedSafeSpans.push([call.index, call.end]);
            continue;
          }
          if (target.state === 'write') {
            recordWrite(call.index, 'service_preset_invalid_write_target', `unexpected write target ${target.value} on ${resolvedUrl}`);
            verifiedSafeSpans.push([call.index, call.end]);
            continue;
          }
          recordUnproven(call.index, 'service_preset_target_unproven', `unresolved target on ${resolvedUrl}`);
          continue;
        }
        if (upstreamKind === 'read_only_upstream') {
          if (target.state === 'write') {
            recordWrite(call.index, 'service_make_write_target', `upstream write target ${target.value} on ${resolvedUrl}`);
            verifiedSafeSpans.push([call.index, call.end]);
          } else {
            verifiedSafeSpans.push([call.index, call.end]);
          }
          continue;
        }
        if (upstreamKind === 'workflow_submit') {
          recordWrite(call.index, 'service_workflow_write_call', `Workflow record submission ${resolvedUrl}`);
          verifiedSafeSpans.push([call.index, call.end]);
          continue;
        }
        if (upstreamKind === 'data_record' || upstreamKind === 'workflow_mixed') {
          if (target.state === 'write') {
            recordWrite(call.index, 'service_make_write_target', `upstream write target ${target.value} on ${resolvedUrl}`);
            verifiedSafeSpans.push([call.index, call.end]);
          } else if (httpMethod.state === 'resolved' && ['put', 'patch', 'delete'].includes(httpMethod.value)) {
            recordWrite(call.index, 'service_data_write_method', `upstream ${httpMethod.value.toUpperCase()} on ${resolvedUrl}`);
            verifiedSafeSpans.push([call.index, call.end]);
          } else if (target.state === 'read' && (httpMethod.state !== 'unresolved')) {
            verifiedSafeSpans.push([call.index, call.end]);
          } else {
            recordUnproven(call.index, 'service_upstream_target_unproven', `unresolved Make target/method for ${resolvedUrl}`);
          }
          continue;
        }
        // Any business-record HTTP URL called directly
        if (httpMethod.state === 'resolved' && isBusinessRecordWritePath(httpMethod.value, resolvedUrl)) {
          recordWrite(call.index, 'service_write_route', `${httpMethod.value.toUpperCase()} ${resolvedUrl}`);
        } else if (httpMethod.state === 'unresolved' && isBusinessRecordWritePath('post', resolvedUrl)) {
          recordUnproven(call.index, 'service_http_method_unproven', `${call.name}(${resolvedUrl}) has unresolved HTTP method/options`);
        }
      } else {
        // Unresolved URL on a known Service HTTP/Gateway call:
        if (target.state === 'write') {
          recordWrite(call.index, 'service_make_write_target', `upstream write target ${target.value} with unresolved URL (${unwrap(urlExpr)})`);
          verifiedSafeSpans.push([call.index, call.end]);
        } else if (httpMethod.state === 'resolved' && ['post', 'put', 'patch', 'delete'].includes(httpMethod.value)) {
          recordUnproven(call.index, 'service_upstream_url_unproven', `HTTP ${httpMethod.value.toUpperCase()} call ${call.name}() has unresolved URL (${unwrap(urlExpr)})`);
        } else if (httpMethod.state === 'unresolved' || target.state === 'unresolved') {
          recordUnproven(call.index, 'service_upstream_call_unproven', `${call.name}() has unresolved URL and request options (${unwrap(urlExpr)})`);
        }
      }
    }

    // Track `createMakeAgentProxyMiddleware(...)` call spans so official Agent proxy config is never flagged
    for (const call of calls(runtimeSource, 'createMakeAgentProxyMiddleware')) {
      verifiedSafeSpans.push([call.index, call.end]);
    }

    // Allow a local `const T = 'MakeService.UpdateResource'` ONLY when EVERY use of `T`
    // in this file lies strictly inside verified Preset calls.
    for (const [decl, callSpans] of presetTargetDecls) {
      const refs = [...runtimeMask.matchAll(new RegExp(`(?<![.\\w$])${escapePattern(decl.name)}(?![\\w$])`, 'g'))];
      const allUsesInPreset = refs.every(ref => {
        const idx = ref.index;
        if (idx >= decl.index && idx <= decl.end) return true;
        return callSpans.some(([s, e]) => idx >= s && idx <= e);
      });
      if (allUsesInPreset) verifiedSafeSpans.push([decl.index, decl.end]);
    }

    // S2b: Residual standalone `MakeService.(Create|Update|Delete|Batch...)Resource` literals
    // outside verified safe calls and already-reported write calls
    for (const match of runtimeSource.matchAll(MAKE_WRITE_TARGET_RE)) {
      const idx = match.index;
      if (verifiedSafeSpans.some(([start, end]) => idx >= start && idx <= end)) continue;
      recordWrite(idx, 'service_make_write_target', `upstream write target ${match[2]}`);
    }

    // S3: Service record/file repository write calls + aliased mutation imports
    const aliases = collectAliasedMutationImports(ctx);
    for (const call of calls(runtimeSource, `${identifier}(?:\\??\\.${identifier})*`)) {
      if (/\b(?:function|async)\s*$/.test(runtimeSource.slice(Math.max(0, call.index - 16), call.index))) continue;
      const parts = call.name.split('.');
      const method = parts.at(-1);
      const receiver = parts.slice(0, -1).join('.');
      if (receiver) {
        if (isLocalCollectionAt(ctx, receiver, call.index)) continue;
        if (SERVICE_REPO_RECEIVER.test(receiver) && SERVICE_REPO_WRITE_NAMES.has(method)) {
          recordWrite(call.index, 'service_record_write_call', `record write call ${call.name}()`);
        } else if (UI_MUTATION_CALL_NAMES.has(method)) {
          recordWrite(call.index, 'service_record_write_call', `record write call ${call.name}()`);
        }
      } else if (UI_MUTATION_CALL_NAMES.has(method) || aliases.has(method)) {
        recordWrite(call.index, 'service_record_write_call', `record write call ${call.name}()`);
      }
    }
  }

  return { findings, unproven };
}

function isJsxValueDisabled(rawVal) {
  const expr = unwrap(rawVal ?? '');
  return !expr || ['undefined', 'null', 'false'].includes(expr);
}

// Resolve JSX spread object props strictly left-to-right (so later `onCellEditCommit: undefined`
// overrides an earlier spread, while object shorthand methods and static/dynamic computed props
// are properly recognized and post-declaration mutations use sound may-write merging).
function collectJsxObjectProps(ctx, rawObjExpr, at, tagName, spreadLabel, propMap, unprovens, depth = 0) {
  if (depth > 5) {
    if (RECORD_TABLE_SURFACE.test(tagName)) {
      unprovens.push({ index: at, detail: `<${tagName} {...${spreadLabel}}> exceeds bounded spread depth` });
    }
    return;
  }
  const resolved = resolveObjectExpressionWithDecl(ctx, rawObjExpr, at, depth);
  if (!resolved.expr) {
    if (RECORD_TABLE_SURFACE.test(tagName)) {
      unprovens.push({ index: at, detail: `<${tagName} {...${spreadLabel}}> has unresolved spread props on record surface` });
    }
    return;
  }

  const propNames = [
    ...ALWAYS_RECORD_JSX_WRITE_PROPS,
    ...(NON_RECORD_UI_COMPONENT.test(tagName) ? [] : [...GENERIC_JSX_WRITE_PROPS]),
  ];

  const obj = unwrap(resolved.expr);
  for (const entry of splitTopLevel(obj.slice(1, -1), ',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('...')) {
      const nestedExpr = trimmed.slice(3).trim();
      collectJsxObjectProps(ctx, nestedExpr, resolved.at, tagName, `${spreadLabel} -> ...${nestedExpr}`, propMap, unprovens, depth + 1);
      continue;
    }
    // Strip leading method/accessor modifiers (`async`, `get`, `set`, `*`) BEFORE parsing computed or identifier keys
    // (supports both spaced `get ['onCellEditCommit']()` and compact `get['onCellEditCommit']()`!).
    const strippedMod = trimmed.replace(/^(?:(?:async|get|set)(?:\s+|(?=\[|\*|['"]))|\*\s*)+/, '').trim();
    const hadModifier = strippedMod !== trimmed;

    // Computed property key: `['onCellEditCommit']: save`, `async ['onCellEditCommit'](v) {}`, `get ['onCellEditCommit']() {}`, `[key]: save`
    if (strippedMod.startsWith('[')) {
      const closeBracket = closingIndex(strippedMod, 0);
      const keyExpr = closeBracket > 0 ? strippedMod.slice(1, closeBracket) : '';
      const resolvedKey = resolveStringExpression(ctx, keyExpr, resolved.at);
      if (resolvedKey) {
        const rest = strippedMod.slice(closeBracket + 1).trim();
        const val = (!hadModifier && rest.startsWith(':')) ? unwrap(rest.slice(1)) : '<method>';
        propMap.set(resolvedKey, { disabled: isJsxValueDisabled(val), val, index: at, detail: `<${tagName} {...${spreadLabel}}> contains ${resolvedKey}` });
      } else if (RECORD_TABLE_SURFACE.test(tagName)) {
        unprovens.push({ index: at, detail: `<${tagName} {...${spreadLabel}}> contains unresolved computed property [${keyExpr}]` });
      }
      continue;
    }
    // Shorthand object method or getter/setter: `[async|get|set|*] onCellEditCommit(...) { ... }`
    const methodMatch = strippedMod.match(new RegExp(`^(${identifier})\\s*(?:<[^>\n]*>\\s*)?\\(`));
    if (methodMatch) {
      const key = methodMatch[1];
      propMap.set(key, { disabled: false, val: '<method>', index: at, detail: `<${tagName} {...${spreadLabel}}> contains ${key}()` });
      continue;
    }
    const pair = splitTopLevel(trimmed, ':');
    const rawKey = pair[0].trim();
    const key = rawKey.replace(/^['"`]|['"`]$/g, '');
    if (!isIdentifier(key) && !isSingleQuotedLiteral(rawKey)) {
      if (RECORD_TABLE_SURFACE.test(tagName)) {
        unprovens.push({ index: at, detail: `<${tagName} {...${spreadLabel}}> contains unrecognized property syntax (${rawKey})` });
      }
      continue;
    }
    const val = pair.length >= 2 ? unwrap(pair.slice(1).join(':')) : key;
    propMap.set(key, { disabled: isJsxValueDisabled(val), val, index: at, detail: `<${tagName} {...${spreadLabel}}> contains ${key}` });
  }

  // Monotonic post-declaration mutations on local props variable:
  // ONLY activate write props or emit UNPROVEN — NEVER disable an already-active write prop!
  if (resolved.decl) {
    for (const prop of [...propNames, 'editApplyMode']) {
      const events = inspectObjectMutations(ctx, resolved.decl, at, prop);
      for (const ev of events) {
        if (ev.candidate.state === 'unresolved') {
          if (RECORD_TABLE_SURFACE.test(tagName)) {
            unprovens.push({ index: at, detail: `<${tagName} {...${spreadLabel}}> mutates ${prop} dynamically before spread` });
          }
          continue;
        }
        const val = unwrap(ev.candidate.expr ?? '');
        if (!isJsxValueDisabled(val)) {
          propMap.set(prop, { disabled: false, val, index: at, detail: `<${tagName} {...${spreadLabel}}> mutates ${prop}` });
        }
      }
    }
  }
}

function scanJsxWriteSurfaces(ctx) {
  const { stripped, mask } = ctx;
  const writes = [];
  const unprovens = [];

  for (const match of mask.matchAll(new RegExp(`<(${identifier}(?:\\.${identifier})*)`, 'g'))) {
    const tagName = match[1];
    let index = match.index + match[0].length;
    if (mask[index] === '<') {
      const afterGeneric = skipTypeArguments(stripped, mask, index);
      if (afterGeneric >= 0) index = afterGeneric;
    }
    if (index < mask.length && !/[\s/>]/.test(mask[index])) continue;

    // Resolve all attributes and spreads on this JSX tag in exact left-to-right override order.
    const tagPropMap = new Map();
    while (index < mask.length && mask[index] !== '>') {
      if (mask[index] === '{') {
        const end = closingIndex(stripped, index);
        if (end < 0) break;
        const spreadInner = stripped.slice(index + 1, end).trim();
        if (spreadInner.startsWith('...')) {
          const spreadExpr = spreadInner.slice(3).trim();
          collectJsxObjectProps(ctx, spreadExpr, index, tagName, spreadExpr, tagPropMap, unprovens, 0);
        }
        index = end + 1;
        continue;
      }

      const attr = mask.slice(index).match(new RegExp(`^(${identifier})\\s*=\\s*`));
      if (attr) {
        const attrName = attr[1];
        const valueStart = index + attr[0].length;
        let valueEnd = valueStart;
        let rawVal = '';
        if (mask[valueStart] === '{') {
          const close = closingIndex(stripped, valueStart);
          if (close < 0) break;
          rawVal = stripped.slice(valueStart + 1, close);
          valueEnd = close + 1;
        } else if (stripped[valueStart] === '"' || stripped[valueStart] === "'") {
          const quote = stripped[valueStart];
          const close = stripped.indexOf(quote, valueStart + 1);
          if (close < 0) break;
          rawVal = stripped.slice(valueStart, close + 1);
          valueEnd = close + 1;
        } else {
          index++;
          continue;
        }

        const expr = unwrap(rawVal);
        tagPropMap.set(attrName, {
          disabled: isJsxValueDisabled(expr),
          val: expr,
          index,
          detail: attrName === 'editApplyMode' ? `<${tagName} editApplyMode=${expr}>` : `<${tagName} ${attrName}={...}>`,
        });
        index = valueEnd;
        continue;
      }
      index++;
    }

    for (const [propName, info] of tagPropMap) {
      if (info.disabled) continue;
      if (ALWAYS_RECORD_JSX_WRITE_PROPS.has(propName)) {
        writes.push({ index: info.index, detail: info.detail });
      } else if (GENERIC_JSX_WRITE_PROPS.has(propName) && !NON_RECORD_UI_COMPONENT.test(tagName)) {
        writes.push({ index: info.index, detail: info.detail });
      } else if (propName === 'editApplyMode' && /['"`](?:auto|controlled)['"`]/.test(info.val)) {
        writes.push({ index: info.index, detail: info.detail });
      }
    }
  }
  return { writes, unprovens };
}

function isReactStateSetterAt(ctx, name, at) {
  const decl = resolveLexicalBindingAt(ctx, name, at)?.decl;
  if (!decl?.patternText?.startsWith('[') || decl.kind !== 'const') return false;
  const slots = splitTopLevel(decl.patternText.slice(1, -1), ',');
  return slots[1]?.trim() === name && /^(?:React\.)?useState\b/.test(decl.rhsExpr);
}

function collectAliasedCanvasSetters(ctx) {
  const aliases = new Map();
  for (const decl of ctx.decls) {
    if (!/set(?:Cell|Row)Data/.test(decl.patternText ?? decl.expression)) continue;
    const member = stripTypeAssertion(decl.expression);
    const direct = /^[A-Za-z_$][\w$]*(?:\s*\??\.\s*[A-Za-z_$][\w$]*)*\s*(?:\??\.\s*set(?:Cell|Row)Data|\[\s*['"]set(?:Cell|Row)Data['"]\s*\])$/.test(member);
    const destructured = decl.patternText?.startsWith('{') && splitTopLevel(decl.patternText.slice(1, -1), ',').some(entry => {
      const pair = splitTopLevel(splitTopLevel(entry.trim(), '=')[0], ':');
      const key = pair[0].trim().replace(/^['"`]|['"`]$/g, '');
      return (key === 'setCellData' || key === 'setRowData') && (pair[1]?.trim() ?? key) === decl.name;
    });
    if (!direct && !destructured) continue;
    // The closure can copy a setter before calling it. Follow possible
    // aliases, while keeping unrelated same-name functions independent.
    const { start, end } = bindingExtentForDecl(ctx, decl);
    const { includes } = collectObjectAliasBindings(ctx, decl, start, end);
    for (const other of ctx.decls) {
      if (!includes({ decl: other })) continue;
      if (!aliases.has(other.name)) aliases.set(other.name, new Set());
      aliases.get(other.name).add(other.index);
    }
  }
  return aliases;
}

function isTypeOnlyImportClause(importClause) {
  const clause = importClause.trim();
  if (/^type\b/.test(clause)) return true;
  const named = clause.match(/^\{([^}]+)\}$/);
  if (!named) return false;
  const items = named[1].split(',').map(s => s.trim()).filter(Boolean);
  return items.length > 0 && items.every(item => /^type\s+/.test(item));
}

export function auditUiReadOnlySurface(uiEntries) {
  const contexts = uiEntries.map(buildFileContext);
  const findings = [];
  const unproven = [];

  for (const ctx of contexts) {
    const { file, stripped, runtimeSource, runtimeMask, mask } = ctx;
    const seen = new Set();
    const recordWrite = (index, kind, detail) => {
      const line = lineOf(stripped, index);
      const key = `W:${line}:${kind}:${detail}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push({ file, line, surface: 'ui', kind, detail });
    };
    const recordUnproven = (index, kind, detail) => {
      const line = lineOf(stripped, index);
      const key = `U:${line}:${kind}:${detail}`;
      if (seen.has(key)) return;
      seen.add(key);
      unproven.push({ file, line, surface: 'ui', kind, detail });
    };

    const aliases = collectAliasedMutationImports(ctx);

    // U1: Recognized record mutation calls (bare, dotted, optional-chained, generic, or imported under alias)
    const callNames = [...UI_MUTATION_CALL_NAMES, ...aliases.keys()];
    const callNamesPattern = `(?:${identifier}\\??\\.)*(?:${callNames.map(escapePattern).join('|')})`;
    for (const call of calls(runtimeSource, callNamesPattern)) {
      if (/\bfunction\s*$/.test(runtimeSource.slice(Math.max(0, call.index - 16), call.index))) continue;
      const parts = call.name.split('.');
      const receiver = parts.slice(0, -1).join('.');
      if (receiver && isLocalCollectionAt(ctx, receiver, call.index)) continue;
      const tail = parts.at(-1);
      const aliasInfo = aliases.has(tail) ? ` (alias of ${aliases.get(tail)})` : '';
      recordWrite(call.index, 'ui_record_write_call', `record mutation call ${call.name}()${aliasInfo}`);
    }

    // U2a: Shorthand HTTP client mutation calls (`auth.api.post<Order>(...)`, `auth.api.post?.(...)`, `api.patch(...)`)
    for (const call of calls(stripped, `(?:${identifier}\\??\\.)*(?:post|put|patch|delete|del)`)) {
      const parts = call.name.split('.');
      const method = parts.at(-1).toLowerCase();
      const receiver = parts.slice(0, -1).join('.');
      if (isLocalCollectionAt(ctx, receiver, call.index)) continue;
      const url = resolveStringExpression(ctx, call.args[0], call.index);
      if (url !== null) {
        const upstreamKind = classifyUpstreamMakePath(url);
        if (upstreamKind === 'data_record' || upstreamKind === 'workflow_submit' || upstreamKind === 'workflow_mixed') {
          const target = extractTargetFromOptions(ctx, call.args[2] ?? call.args[1], call.index);
          if (upstreamKind === 'workflow_submit' || target.state === 'write' || ['put', 'patch', 'delete', 'del'].includes(method)) {
            recordWrite(call.index, 'ui_direct_make_write_call', `${method.toUpperCase()} ${url}`);
          } else if (target.state !== 'read') {
            recordUnproven(call.index, 'ui_direct_make_call_unproven', `${method.toUpperCase()} ${url} has unresolved Make target`);
          }
        } else if (isBusinessRecordWritePath(method, url)) {
          recordWrite(call.index, 'ui_http_write_call', `${method.toUpperCase()} ${url}`);
        }
      } else if (HTTP_CLIENT_RECEIVER.test(receiver)) {
        if (method === 'delete' && call.args.length === 1 && !/\/|url|path|endpoint/i.test(call.args[0] ?? '')) continue;
        recordUnproven(call.index, 'ui_http_url_unproven', `${call.name}() has unresolved URL (${unwrap(call.args[0] ?? '')})`);
      }
    }

    // U2b: `fetch`, `request`, `axios` calls (supporting default GET when options omitted, local options, spreads, mutations, & direct Make Data calls)
    for (const call of calls(stripped, `(?:${identifier}\\??\\.)*(?:fetch|request|axios)`)) {
      if (isMethodOrFunctionDeclaration(stripped, mask, call)) continue;
      const arg0Obj = resolveObjectExpression(ctx, call.args[0], call.index);
      let urlExpr = call.args[0] ?? '';
      let optsExpr = call.args[1] ?? '';
      if (arg0Obj) {
        const uProp = extractObjectPropertyResolved(ctx, call.args[0], 'url', call.index);
        const pProp = uProp.state === 'missing' ? extractObjectPropertyResolved(ctx, call.args[0], 'path', call.index) : uProp;
        urlExpr = pProp.state === 'found' ? pProp.expr : '';
        optsExpr = call.args[0];
      }
      const url = resolveStringExpression(ctx, urlExpr, call.index);
      const method = extractMethodFromOptions(ctx, optsExpr, call.index);
      const target = extractTargetFromOptions(ctx, optsExpr, call.index);

      if (url !== null) {
        const upstreamKind = classifyUpstreamMakePath(url);
        if (upstreamKind === 'data_record' || upstreamKind === 'workflow_submit' || upstreamKind === 'workflow_mixed') {
          if (upstreamKind === 'workflow_submit' || target.state === 'write' || (method.state === 'resolved' && ['put', 'patch', 'delete'].includes(method.value))) {
            recordWrite(call.index, 'ui_direct_make_write_call', `${(method.value ?? 'POST').toUpperCase()} ${url}`);
          } else if (target.state !== 'read' || method.state === 'unresolved') {
            recordUnproven(call.index, 'ui_direct_make_call_unproven', `${call.name}(${url}) has unresolved Make target/options`);
          }
          continue;
        }
        if (method.state === 'resolved' && isBusinessRecordWritePath(method.value, url)) {
          recordWrite(call.index, 'ui_http_write_call', `${method.value.toUpperCase()} ${url}`);
        } else if (method.state === 'unresolved' && isBusinessRecordWritePath('post', url)) {
          recordUnproven(call.index, 'ui_http_method_unproven', `${call.name}(${url}) has unresolved request options/method`);
        }
      } else if (target.state === 'write') {
        recordWrite(call.index, 'ui_direct_make_write_call', `${call.name}() passes write target ${target.value}`);
      } else if (method.state === 'resolved' && ['post', 'put', 'patch', 'delete'].includes(method.value)) {
        recordUnproven(call.index, 'ui_http_url_unproven', `${call.name}() ${method.value.toUpperCase()} has unresolved URL`);
      } else if (method.state === 'unresolved' && unwrap(optsExpr)) {
        recordUnproven(call.index, 'ui_http_call_unproven', `${call.name}() has unresolved URL and request options`);
      }
    }

    // U3: Rendered JSX record write props & recursive spreads (supports `<CanvasTable<Order> ...>`)
    const jsx = scanJsxWriteSurfaces(ctx);
    for (const hit of jsx.writes) recordWrite(hit.index, 'ui_jsx_write_prop', hit.detail);
    for (const hit of jsx.unprovens) recordUnproven(hit.index, 'ui_jsx_spread_unproven', hit.detail);

    // U4: CanvasTable editing contract signals (`edit:end`, `editType: 'input'|'custom'`, `customEdit`, and dotted instance `setCellData`/`setRowData`)
    for (const call of calls(stripped, `(?:${identifier}\\??\\.)*(?:on|addEventListener)`)) {
      const evt = resolveStringExpression(ctx, call.args[0], call.index);
      if (evt === 'edit:end') {
        recordWrite(call.index, 'ui_canvas_edit_event', 'CanvasTable edit:end event listener');
      }
    }
    for (const match of runtimeSource.matchAll(/\beditType\s*:\s*(['"`])(input|custom)\1/g)) {
      recordWrite(match.index, 'ui_canvas_edit_column', `CanvasTable editable column editType: '${match[2]}'`);
    }
    for (const match of runtimeSource.matchAll(/\beditApplyMode\s*:\s*(['"`])(auto|controlled)\1/g)) {
      recordWrite(match.index, 'ui_canvas_edit_mode', `CanvasTable editApplyMode: '${match[2]}'`);
    }
    for (const match of runtimeSource.matchAll(/\bcustomEdit\s*(?::\s*[^,\n}]+|\([^)]*\)\s*\{)/g)) {
      if (!/\bcustomEdit\s*:\s*(?:undefined|null|false)\b/.test(match[0])) {
        recordWrite(match.index, 'ui_canvas_custom_edit', 'CanvasTable customEdit handler');
      }
    }
    // Catch member calls (`tableRef.current.setRowData(...)`), destructured calls (`const { setRowData } = table; setRowData(...)`),
    // AND lexically-scoped renamed destructuring (`const { setRowData: commit } = table; commit(...)`),
    // while skipping unshadowed React `useState` setters and unrelated functions defining their own `commit`.
    const setterAliases = collectAliasedCanvasSetters(ctx);
    const setterNames = ['setCellData', 'setRowData', ...setterAliases.keys()].map(escapePattern).join('|');
    const setterCalls = calls(runtimeSource, `(?:${identifier}\\??\\.)*(?:${setterNames})`);
    for (const ref of references(ctx, new Set(['setCellData', 'setRowData', ...setterAliases.keys()]), 0, runtimeMask.length)) {
      if (ref.keys.length || !ref.after.startsWith(')')) continue;
      let start = ref.pos;
      let end = ref.cursor;
      while (start > 0 && /\s/.test(runtimeMask[start - 1])) start--;
      while (start > 0 && runtimeMask[start - 1] === '(') {
        const close = closingIndex(runtimeSource, start - 1);
        if (close < end || runtimeMask.slice(end, close).trim()) break;
        start--;
        end = close + 1;
        if (/^\s*(?:\?\.\s*)?\(/.test(runtimeMask.slice(end)) && !/[\w$.)\]]$/.test(runtimeMask.slice(0, start))) {
          setterCalls.push({ name: ref.name, index: ref.pos, end });
          break;
        }
        while (start > 0 && /\s/.test(runtimeMask[start - 1])) start--;
      }
    }
    for (const call of setterCalls) {
      if (isMethodOrFunctionDeclaration(runtimeSource, ctx.runtimeMask, call)) continue;
      const tail = call.name.split('.').at(-1);
      if (tail !== 'setCellData' && tail !== 'setRowData') {
        if (call.name.includes('.')) continue;
        const binding = resolveLexicalBindingAt(ctx, call.name, call.index);
        if (!binding || binding.kind !== 'decl' || !setterAliases.get(call.name)?.has(binding.declIndex)) continue;
      } else if (!call.name.includes('.') && isReactStateSetterAt(ctx, call.name, call.index)) {
        continue;
      }
      recordWrite(call.index, 'ui_canvas_cell_write', `CanvasTable ${call.name}() mutation`);
    }

    // U5: Static, side-effect, CommonJS, & dynamic runtime imports of `@qfei-design/make-app-actions`
    const staticActionImports = /\bimport\s+([\w$,*{}\s]+?)\s+from\s*(['"])@qfei-design\/make-app-actions(?:\/[^'"]*)?\2/g;
    for (const match of stripped.matchAll(staticActionImports)) {
      if (mask.slice(match.index, match.index + 6) !== 'import') continue;
      if (isTypeOnlyImportClause(match[1])) continue;
      recordWrite(match.index, 'ui_actions_package_imported', 'runtime import of @qfei-design/make-app-actions');
    }
    // Side-effect import: `import '@qfei-design/make-app-actions'`
    const sideEffectActionImports = /\bimport\s*(['"])@qfei-design\/make-app-actions(?:\/[^'"]*)?\1/g;
    for (const match of stripped.matchAll(sideEffectActionImports)) {
      if (mask.slice(match.index, match.index + 6) !== 'import') continue;
      recordWrite(match.index, 'ui_actions_package_imported', 'side-effect import of @qfei-design/make-app-actions');
    }
    // Dynamic `import(...)` and CommonJS `require(...)` — run on `runtimeSource` so TS `type A = import(...).Props` is excluded!
    for (const call of calls(runtimeSource, '(?:import|require)')) {
      const spec = resolveStringExpression(ctx, call.args[0], call.index);
      if (spec && /^@qfei-design\/make-app-actions(?:\/|$)/.test(spec)) {
        recordWrite(call.index, 'ui_actions_package_imported', `${call.name} of ${spec}`);
      }
    }
  }

  return { findings, unproven };
}

export function auditReadOnlyWriteSurface(uiEntries, serviceEntries) {
  const ui = auditUiReadOnlySurface(uiEntries);
  const service = auditServiceReadOnlySurface(serviceEntries);
  const findings = [...ui.findings, ...service.findings];
  const unproven = [...ui.unproven, ...service.unproven];
  const status = findings.length > 0
    ? 'WRITE_FOUND'
    : unproven.length > 0
      ? 'UNPROVEN'
      : 'VERIFIED_READ_ONLY';
  return {
    status,
    verifiedReadOnly: status === 'VERIFIED_READ_ONLY',
    uiFindings: ui.findings,
    serviceFindings: service.findings,
    uiUnproven: ui.unproven,
    serviceUnproven: service.unproven,
    findings,
    unproven,
  };
}
