// Bounded source reader. Start at a principal call or gateway request, never
// classify an arbitrary local object by the spelling of scope or filter.
import { calls, closingIndex, codeMask, escapePattern, identifier, parseCall, splitTopLevel, stripComments, unwrap } from './permission-source-expressions.mjs';
import { bareName, containsScope, namedImports, scopeAt } from './permission-source-bindings.mjs';

const principal = /(?:get|fetch|query)PrincipalPermission(?:s|Response)?/;
const transports = new Set(['fetch', 'send', 'post', 'request', 'Request', 'makeWirePost']);
const browser = /\b(?:req|request)\s*\??\.\s*(?:query|body|params|headers)\b/;
const endpoint = /\/iam\/v1\/principal\/permission\b|\b(?:[A-Z_]*PRINCIPAL_PERMISSION_(?:URL|PATH)|principalPermission(?:Url|Path))\b/;

function fieldsOf(value) {
  if (!value.startsWith('{') || closingIndex(value, 0) !== value.length - 1) return [];
  return splitTopLevel(value.slice(1, -1), ',').filter(Boolean).map(field => {
    const key = field.match(/^(?:["'](\w+)["']|(\w+))\s*(?::|$)/);
    if (!key) return { key: '?', value: field };
    return { key: key[1] ?? key[2], value: field.slice(key[0].length).trim() || field };
  });
}

// Only bindings in an enclosing block can supply an argument. Type annotations
// are skipped at the declaration, never confused with the function's body.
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
function requestOrigin(text, code, at, bindings, resolve) {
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
  function trustedScope(value) {
    const scope = stable(value);
    const parts = scope?.match(/^\x60make:\/\/\$\{([^{}]+)\}\/meta\/app\/\$\{([^{}]+)\}\x60$/);
    if (!parts) return false;
    const tenant = stable(parts[1])?.match(/^([\w$]+)\.verifiedIdentity\.tenantId$/);
    const app = stable(parts[2]);
    return Boolean(tenant && enclosingParameter(code, at, tenant[1]) && !bindings.has(tenant[1]) && !identityWrites(tenant[1]).length
      && (app === 'process.env.MAKE_APP_KEY' || /^(['"])[\w-]+\1$/.test(app)));
  }
  return {supplied, trustedScope, changes};
}

// A helper can place the body before or after options. Only a single, visible
// forwarding implementation can establish the slot. Never evaluate a host module.
function forwardedBody(text, code, call, urlIndex, imported, bindings) {
  if (/\.\s*$/.test(code.slice(0,call.index)) || bindings.has(call.name)) return;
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
  const body = owner.slice(start+1,stop).trim();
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
  if (fields.filter(f=>f.key==='method').length!==1 || !/^(['"])POST\1$/.test(fields.find(f=>f.key==='method').value)) return;
  if (fields.some(({key})=>key==='?') || fields.filter(f=>f.key==='body').length !== 1) return;
  const json = parseCall(fields.find(f=>f.key==='body').value);
  if (!json || json.args.length!==1) return;
  if (browser.test(inputMask(json.args[0]))) return 'untrusted';
  if (json.name!=='JSON.stringify' && !(json.name==='stringify' &&
    namedImports(owner, mask).some(m => m.specifier === 'lossless-json' && m.names.includes('stringify')))) return;
  const index = params.indexOf(json.args[0]);
  if (index < 0 || index === urlIndex) return;
  const usesBody = new RegExp(String.raw`\b${escapePattern(params[index])}\b`);
  if (fields.some(field=>field.key!=='body' && usesBody.test(codeMask(field.value)))) return;
  if (params.length===4) {
    const headers = parseCall(fields.find(f=>f.key==='headers')?.value ?? '');
    if (urlIndex!==1 || index!==3 || headers?.args.length!==2 ||
      headers.args[0]!==params[0] || headers.args[1]!==params[2]) return;
  }
  return index;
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

export function principalFilterSignals(source, resolveImport = () => undefined) {
  const results = [];
  if (!/principal[_/]?permission/i.test(source)) return results;
  const text = stripComments(source);
  const code = codeMask(text);
  const principalBodies = [];
  // Inspect custom transports only when the call points at the IAM path.
  // For computed URLs keep the narrower enclosing principal-method boundary.
  for (const invocation of calls(text,identifier)) {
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
    const {supplied, trustedScope, changes} = requestOrigin(text, code, call.index, bindings, resolve);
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
          if (supplied(field.value)) note('untrusted');
          else if (!trustedScope(field.value) || (merged && field.value !== 'scope')) {
            note('review', 'unresolved final IAM scope, verify the authenticated tenant and configured app');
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
      const rest = args.filter((_,index)=>index!==urlIndex);
      // Standard post(url, body, options) and makeWirePost(ctx, url, body)
      // retain their signatures. An ambiguous custom call is never scope proof.
      const explicit = [3,4].includes(args.length) && known && !args.some(arg=>arg.startsWith('...'));
      const imported = explicit ? resolveImport(call.name) : undefined;
      const shadowed = enclosingParameter(code,call.index,call.name);
      const local = explicit && !shadowed ? forwardedBody(text,code,call,urlIndex,imported,bindings) : undefined;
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
      if (args.length===4) {
        const target = resolve(args[2]);
        const scoped = fieldsOf(resolve(args[3])).filter(field=>field.key==='scope').length === 1;
        if (urlIndex!==1 || !/^(['"])(?:MakeService\.)?GetResource\1$/.test(target) || !scoped) body=undefined;
        else if (standard && !receiver && call.name==='makeWirePost') body=3;
      } else {
        if (standard && call.name==='makeWirePost' && urlIndex===1) body=2;
        if ((standard || injectedPost) && call.name==='post' && urlIndex===0 && fieldsOf(resolve(args[1])).some(f=>f.key==='scope')) body=1;
      }
      if (body !== undefined) {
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
        note('review','unverified '+args.length+'-argument transport binding');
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
