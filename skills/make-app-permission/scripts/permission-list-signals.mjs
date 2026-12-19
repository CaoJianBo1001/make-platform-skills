// A shared list may keep previous results while filtering. Revocation must
// independently stop reads, dispose page sources and hide the previous rows.
import { calls, codeMask, declarations, escapePattern as esc, identifier as id, parseCall, requiresGate, splitTopLevel, unwrap } from './permission-source-expressions.mjs';
import { bareName, blockEnd, functionParts, importedSource, mutated, scopeAt, singleReturn } from './permission-source-bindings.mjs';

const match = (source, pattern) => source.match(new RegExp(pattern, 's'));
const depends = (effect, ...keys) => {
  const value = effect.args[1] ?? '';
  return value.startsWith('[') && value.endsWith(']') && keys.every(k => splitTopLevel(value.slice(1,-1), ',').includes(k));
};

function guardedReturn(result, current) {
  if (!result?.startsWith('{') || !result.endsWith('}')) return false;
  const fields = splitTopLevel(result.slice(1,-1), ',').filter(Boolean).map(s => codeMask(s).replace(/\s+/g, ''));
  if (fields.some(field => !/^[\w$]+(?::|$)/.test(field))) return false;
  for (const [field, expected] of [['rows',current+'?.result?.records??[]'],['virtualSource',current+'?.virtualSource']]) {
    const props = fields.filter(item => item.split(':')[0] === field);
    if (props.length !== 1 || props[0] !== field + ':' + expected) return false;
  }
  return true;
}

// Derive both field names from the comparisons. The same fields must be
// published on the snapshot stored in state and in the active session.
function selectedSnapshot(source, query) {
  for (const {name,expression} of declarations(source)) {
    if (!guardedReturn(singleReturn(source),name)) continue;
    const choice = splitTopLevel(expression,'?');
    if (choice.length !== 2) continue;
    const [snapshot, fallback, extra] = splitTopLevel(choice[1],':');
    const gates = splitTopLevel(choice[0],'&&');
    if (!bareName(snapshot) || fallback !== 'undefined' || extra !== undefined || gates.length !== 4 || gates[0] !== query) continue;
    const subject = esc(snapshot);
    const scope = match(gates[1], String.raw`^${subject}\?\.(${id})\s*===\s*(${id})$`);
    const generation = match(gates[2], String.raw`^${subject}\.(${id})\s*===\s*(${id})\.current\?\.state\.\1$`);
    const key = match(gates[3], String.raw`^\(${id}\s*\|\|\s*${subject}\.query\s*===\s*${esc(query)}\s*&&\s*${subject}\.key\s*===\s*(${id})\s*\)$`);
    if (scope && generation && scope[1] !== generation[1] && key) {
      return {snapshot,scopeProp:scope[1],scope:scope[2],versionProp:generation[1],session:generation[2],key:key[1]};
    }
  }
}

function publishesSnapshot(body, query, signal, setter, selection) {
  const {scopeProp,scope,versionProp,session} = selection;
  const read = match(body,String.raw`\b${esc(query)}\(${id},\s*${signal}\.signal\)\.then\((${id})\s*=>\s*\{\s*if\s*\(${signal}\.signal\.aborted\)\s*return;\s*const\s+(${id})\s*=\s*\{([^{}]+)\};`);
  if (!read) return false;
  const [,result,next,raw] = read;
  const fields = splitTopLevel(raw,',').filter(Boolean);
  if (fields.length !== 3 || !fields.includes(result)
    || !fields.some(field => match(field,String.raw`^${esc(scopeProp)}\s*:\s*${esc(scope)}$`))
    || !fields.some(field => match(field,String.raw`^${esc(versionProp)}\s*:\s*\+\+${id}\.current$`))) return false;
  return match(body.slice(read.index + read[0].length),String.raw`^\s*${esc(session)}\.current\s*=\s*\{\s*controller:\s*new\s+AbortController\(\),\s*state:\s*${esc(next)}\s*\};\s*${esc(setter)}\(${esc(next)}\);`);
}

function verifiedList(source, name) {
  const fn = functionParts(source, name);
  if (!fn) return false;
  const query = (fn.args[0] ?? '').split(':')[0].trim();
  if (!bareName(query)) return false;
  const code = codeMask(fn.body);
  const selection = selectedSnapshot(code,query);
  if (!selection) return false;
  const {snapshot,scope,session,key} = selection;
  const setter = match(code, String.raw`\bconst\s*\[\s*${esc(snapshot)}\s*,\s*(${id})\s*\]\s*=\s*useState\b`)?.[1];
  const enabled = match(code, String.raw`\bconst\s+(${id})\s*=\s*Boolean\(${esc(query)}\)\s*;`)?.[1];
  if (!setter || !enabled || !match(code, String.raw`\b${esc(session)}\s*=\s*useRef\b`)) return false;
  const effects = calls(code, 'useEffect');
  const reset = effects.some(effect => {
    const release = match(effect.args[0], String.raw`^\(\)\s*=>\s*\(\)\s*=>\s*\{\s*(${id})\(${esc(session)}\.current\);\s*${esc(session)}\.current\s*=\s*undefined;?\s*\}$`)?.[1];
    return release && depends(effect,scope,enabled)
      && match(codeMask(source), String.raw`\bconst\s+${esc(release)}\s*=\s*\((${id})(?:\s*:[^)]*)?\)\s*=>\s*\{\s*\1\?\.controller\.abort\(\);\s*\1\?\.state\.virtualSource\?\.dispose\(\);?\s*\}`);
  });
  return reset && effects.some(effect => {
    const body = effect.args[0];
    if (!depends(effect,query,key)) return false;
    const controller = match(body, String.raw`if\s*\(!${esc(query)}\)\s*\{\s*${esc(setter)}\(undefined\);\s*return;\s*\}\s*const\s+(${id})\s*=\s*new\s+AbortController\(\);`);
    const reads = calls(body,esc(query));
    if (!controller || reads.length !== 1 || reads[0].index < controller.index || calls(body,esc(setter)).length !== 2) return false;
    const signal = esc(controller[1]);
    return Boolean(publishesSnapshot(body,query,signal,setter,selection)
      && match(body, String.raw`return\s*\(\)\s*=>\s*\{\s*${signal}\.abort\(\);`));
  });
}

function readsSubject(callback, key) {
  if (callback?.name !== 'useCallback' || !depends(callback,key)) return false;
  const arrow = splitTopLevel(callback.args[0],'=>');
  if (arrow.length !== 2) return false;
  const params = splitTopLevel(unwrap(arrow[0].replace(/^async\s+/,'')),',').map(arg=>arg.split(':')[0].trim());
  if (params.length !== 2 || !params.every(bareName) || new Set([key,...params]).size !== 3) return false;
  // Only the returned call can bind the request. A log, nested call or comma
  // expression mentioning the key cannot prove the actual read target.
  const result = arrow[1].startsWith('{') ? arrow[1].match(/^\{\s*return[ \t]+([^;]+);?\s*\}$/)?.[1] : arrow[1];
  const reader = parseCall((result ?? '').replace(/^await\s+/,''));
  return reader?.args.length === 3 && [key,...params].every((arg,index) => unwrap(reader.args[index]) === arg);
}

export function delegatedList(sources, files, owner, hookExpression, enabled) {
  const block = splitTopLevel(hookExpression, '=>')[1]?.trim();
  if (!block?.startsWith('{') || !block.endsWith('}')) return false;
  const call = parseCall(singleReturn(block.slice(1,-1)) ?? '');
  if (!call || !bareName(call.name)) return false;
  const condition = splitTopLevel(unwrap(call.args[0] ?? ''), '?');
  const choices = splitTopLevel(condition[1] ?? '', ':');
  if (condition.length !== 2 || condition[0] !== enabled || choices.length !== 2
    || choices[1] !== 'null' || !bareName(choices[0])) return false;
  const key = unwrap(splitTopLevel(hookExpression, '=>')[0]).split(/[:,]/)[0].trim();
  const queries = declarations(block).filter(item => item.name === choices[0]);
  if (!bareName(key) || queries.length !== 1) return false;
  const callback = parseCall(queries[0].expression);
  if (!readsSubject(callback,key)) return false;
  return verifiedList(importedSource(sources, files, owner, call.name), call.name);
}

// The gate must be for the entity passed to the hook. A wrapper also has to
// forward the subject and operation rather than deciding for a fixed object.
export function listGateForEntity({source: page, writes: mask, declarations: constants}, gate, key, knownTrue) {
  if (!bareName(key)) return false;
  const guards = constants.filter(item => item.name === gate);
  if (guards.length !== 1) return false;
  const end = blockEnd(page, scopeAt(mask, guards[0].index).at(-1));
  const principals = new Set();
  const recordPrincipal = access => {
    const root = access?.match(/^([\w$]+)(?:\.[\w$]+)*$/)?.[1];
    if (!root || mutated({mask}, root, guards[0].index, end)) return false;
    principals.add(access);
    return true;
  };
  if (mutated({mask}, key, guards[0].index, end)) return false;
  const forwards = call => {
    if (call.name === 'canUseEntityOperation') return call.args.length === 3 && recordPrincipal(call.args[0]);
    const helpers = constants.filter(item => item.name === call.name);
    if (helpers.length !== 1 || call.args.length !== 2) return false;
    const arrow = splitTopLevel(helpers[0].expression, '=>');
    if (arrow.length !== 2) return false;
    const params = splitTopLevel(unwrap(arrow[0]), ',').map(p => p.split(':')[0].trim());
    return params.length === 2 && params.every(bareName) && requiresGate(arrow[1], value => {
      const inner = parseCall(value);
      return inner?.name === 'canUseEntityOperation' && inner.args.length === 3
        && inner.args[1] === params[0] && inner.args[2] === params[1] && recordPrincipal(inner.args[0]);
    }, knownTrue);
  };
  return ['meta.entity.read', 'data.record.read'].every(permission => requiresGate(guards[0].expression, value => {
    const call = parseCall(value);
    return call && call.args.at(-2) === key && [JSON.stringify(permission), "'" + permission + "'"].includes(call.args.at(-1))
      && forwards(call);
  }, knownTrue)) && principals.size === 1;
}
