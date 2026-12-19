// Additional evidence for a router that mounts a guarded child instead of
// rendering an empty table. Require the actual local imports and the same key.
import { calls, codeMask, declarations, escapePattern as esc, identifier as id, parseCall, splitTopLevel, unwrap } from './permission-source-expressions.mjs';
import { bareName, functionParts, importedSource, matchesTableEntity, mountedRouter, rowBinding, singleReturn, tableTags } from './permission-source-bindings.mjs';

const match = (text, pattern) => text.match(new RegExp(pattern, 's'));
const compact = text => text.replace(/\s+/g, '');

function refreshEffect(effect, version, setter) {
  if (compact(effect.args[1] ?? '') !== '[' + version + ']') return false;
  const body = effect.args[0];
  const mask = codeMask(body);
  const controller = match(mask, String.raw`^\(\)\s*=>\s*\{\s*const\s+(${id})\s*=\s*new\s+AbortController\(\);\s*${esc(setter)}\(undefined\);`)?.[1];
  if (!controller || !compact(mask).endsWith('return()=>'+controller+'.abort();}')) return false;
  const pending = calls(body,id).filter(call => /^(['"])\/(?:principal\/permission|schema)\1$/.test(call.args[0] ?? ''));
  if (pending.length !== 2 || pending[0].name !== pending[1].name) return false;
  const [permission, schema] = pending;
  if (!permission.args[0].includes('principal/permission') || !/^(['"])\/schema\1$/.test(schema.args[0])) return false;
  if (!pending.every(call => /^(['"])GET\1$/.test(call.args[1]) && call.args[3] === controller + '.signal')) return false;
  const raw = match(mask.slice(0,permission.index), String.raw`\bconst\s+(${id})\s*=\s*await\s*$`)?.[1];
  const between = compact(mask.slice(permission.end,schema.index));
  if (!raw || !between.startsWith(';if(!isPrincipalPermissionResultValid('+raw+'))thrownewError(')
    || !between.endsWith(';constaccess=normalizePrincipalPermissionAccess('+raw+');constschema=normalizeSchema(await')) return false;
  const writes = calls(mask,esc(setter));
  if (writes.length !== 2 || writes[1].index < schema.end) return false;
  const publish = compact(mask.slice(schema.end, writes[1].index));
  const props = writes[1].args[0] ?? '';
  const fields = splitTopLevel(props.slice(1,-1),',').filter(Boolean);
  return match(publish, String.raw`if\(!${esc(controller)}\.signal\.aborted\)\{(?:document\.title=schema\.app\.name;)?$`) !== null
    && props.startsWith('{') && fields.includes('schema') && fields.includes('access')
    && fields.every(field=>/^\w+(\s*:|$)/.test(field) && !/^(?:schema|access)\s*:/.test(field));
}

function freshProvider(source) {
  const fn = functionParts(source,'PermissionProvider');
  if (!fn) return false;
  const mask = codeMask(fn.body);
  const revision = match(mask, String.raw`\[(${id}),\s*(${id})\]\s*=\s*useState\(0\)`);
  const state = match(mask, String.raw`\bconst\s*\[(${id}),\s*(${id})\]\s*=\s*useState\b`);
  if (!state || !revision) return false;
  const [, value, setter] = state;
  const [, version, advance] = revision;
  if (calls(mask,esc(setter)).length !== 3 || (mask.match(/\bchildren\b/g) ?? []).length !== 1) return false;
  const context = match(compact(mask), String.raw`if\(!${esc(value)}\)return<\w+[^>]*\/>;return<(${id})\.Providervalue=\{\{\.\.\.${esc(value)},${esc(version)},refreshPermissions:\(\)=>\{${esc(setter)}\(undefined\);${esc(advance)}\((${id})=>\2\+1\);\}\}\}>\{children\}<\/\1\.Provider>;?$`);
  return Boolean(context && calls(fn.body,'useEffect').some(effect => refreshEffect(effect,version,setter)));
}

function bindsNames(pattern, ...names) {
  const fields = pattern?.match(/^\{\s*([^{}]+)\s*\}(?:\s*:\s*[\w.<>]+)?$/)?.[1];
  if (!fields) return false;
  const keys = splitTopLevel(fields, ',').filter(Boolean);
  return keys.every(bareName) && new Set(keys).size === keys.length && names.every(name => keys.includes(name));
}

function guardChecks(source, name) {
  const fn = functionParts(source,name);
  if (!fn || !bindsNames(fn.args[0], 'entity', 'children')) return false;
  const checks = calls(fn.body,'if');
  if (checks.length !== 1) return false;
  const code = codeMask(fn.body);
  const binding = match(code.slice(0,checks[0].index), String.raw`^\s*const\s*(\{[^{}]+\})\s*=\s*(${id})\(\);\s*$`);
  if (!binding || !bindsNames(binding[1], 'access', 'schema')) return false;
  const context = match(codeMask(source),String.raw`export\s+const\s+${esc(binding[2])}\s*=\s*\(\)\s*=>\s*useContext\((${id})\)\s*;`)?.[1];
  if (!context || !codeMask(functionParts(source,'PermissionProvider').body).includes('<'+context+'.Provider')) return false;
  const tests = splitTopLevel(checks[0].args[0],'||');
  const requires = key => tests.some(expr => {
    const [call] = calls(expr, 'canUseEntityOperation');
    return call && expr === '!' + expr.slice(call.index,call.end) && call.args.length === 3
      && call.args[0] === 'access' && call.args[1] === 'entity'
      && ["'" + key + "'", '"' + key + '"'].includes(call.args[2]);
  });
  return tests.length === 3 && tests.some(expr => /^!schema\.entities\.some\((\w+)\s*=>\s*\1\.key\s*===\s*entity\)$/.test(expr))
    && requires('meta.entity.read') && requires('data.record.read')
    && /^\s*return\s+<(?:Forbidden|Denied)\b[^>]*\/>;\s*return\s+children;\s*$/.test(code.slice(checks[0].end));
}

function abortsOnUnmount(source, hook) {
  const fn = functionParts(source,hook);
  if (!fn) return false;
  const key = (fn.args[0] ?? '').split(':')[0].trim();
  const state = match(codeMask(fn.body),String.raw`^\s*const\s*\[(${id}),\s*(${id})\]\s*=\s*useState\b`);
  if (!bareName(key) || !state || singleReturn(fn.body) !== state[1]) return false;
  return calls(fn.body,'useEffect').some(effect => {
    if (!splitTopLevel((effect.args[1] ?? '').slice(1,-1),',').includes(key)) return false;
    const body = codeMask(effect.args[0]);
    const signal = match(body,String.raw`const\s+(${id})\s*=\s*new\s+AbortController\(\);\s*${esc(state[2])}\(\{\s*rows:\s*\[\]`)?.[1];
    if (!signal || !compact(body).endsWith('return()=>'+signal+'.abort();}')) return false;
    const reads = calls(effect.args[0],id).filter(call => call.args.includes(signal+'.signal'));
    if (reads.length !== 1 || !/^(['"])GET\1$/.test(reads[0].args[1])
      || unwrap(reads[0].args[0]) !== key || reads[0].args[3] !== signal+'.signal') return false;
    const result = body.slice(reads[0].end);
    const record = match(result,String.raw`^\.then\((${id})\s*=>\s*\{\s*if\s*\(!${esc(signal)}\.signal\.aborted\)\s*${esc(state[2])}\(`)?.[1];
    if (!record) return false;
    const updates = calls(body,esc(state[2]));
    const published = updates.filter(update => update.index > reads[0].end);
    return published.length > 0 && updates.every(update => {
      const props = update.args[0] ?? '';
      const fields = splitTopLevel(props.slice(1,-1),',').filter(Boolean);
      const rows = fields.filter(field => /^rows\b/.test(field));
      return props.startsWith('{') && props.endsWith('}') && fields.every(field => /^\w+\s*:/.test(field))
        && rows.length === 1 && compact(rows[0]) === (update === published[0] ? 'rows:'+record+'.data' : 'rows:[]');
    });
  });
}

function guardedPage(sources, files, router, {pageName, param}, provider) {
  const page = importedSource(sources,files,router,pageName);
  const fn = functionParts(page,pageName);
  if (!fn) return;
  // Bind the router parameter to both the guard and its one protected child.
  // The child's prop can be named independently of the path parameter.
  const result = singleReturn(fn.body);
  const wrapped = result?.match(/^<(\w+)\s+entity=\{([^{}]+)\}>\s*<(\w+)\s+(?:key=\{[^{}]+\}\s+)?(\w+)=\{([^{}]+)\}\s*\/>\s*<\/\1>$/);
  if (!wrapped || !match(codeMask(fn.body), String.raw`^\s*const\s*\{\s*${esc(param)}\s*\}\s*=\s*useParams\(\);\s*return\b`)) return;
  const [, guard, subject, child, prop, field] = wrapped;
  if (subject.trim() !== param || field.trim() !== param || ['key','ref'].includes(prop)) return;
  if (importedSource(sources,files,page,guard) !== provider || !guardChecks(provider,guard)) return;
  const content = functionParts(page,child,true);
  if (!content || !bindsNames(content.args[0],prop)) return;
  const table = singleReturn(content.body);
  const tables = tableTags(table ?? '');
  const denied = {route:true,rows:false};
  if (tables.length !== 1 || !unwrap(table).startsWith('<') || !tables[0].props.has('rows')) return denied;
  const rows = rowBinding(tables[0]);
  const declarationsInChild = declarations(content.body);
  const list = declarationsInChild.filter(item=>rows === item.name+'.rows');
  const hook = list.length === 1 && parseCall(list[0].expression);
  if (!hook || !/^use\w+$/.test(hook.name) || hook.args[0] !== prop || calls(content.body,esc(hook.name)).length !== 1
    || declarationsInChild.some(item=>item.name === hook.name)) return denied;
  const source = importedSource(sources,files,page,hook.name);
  if (!matchesTableEntity(tables[0],prop) || !abortsOnUnmount(source,hook.name)) return denied;
  const start = content.body.lastIndexOf(table);
  if (start<0 || sources.indexOf(page)!==sources.lastIndexOf(page)) return denied;
  return {route:true,rows:true,site:{file:sources.indexOf(page),index:content.bodyStart+start+tables[0].index}};
}

function objectRoute(definition, router) {
  const factories = calls(definition,'createBrowserRouter').filter(call =>
    match(codeMask(definition).slice(0,call.index),String.raw`\bexport\s+const\s+${esc(router)}\s*=\s*$`));
  if (factories.length !== 1) return;
  const tree = factories[0].args[0] ?? '';
  const mask = codeMask(tree);
  if (!tree.startsWith('[') || !tree.endsWith(']') || mask.includes('...')) return;
  const routes = [...tree.matchAll(/\bpath\s*:\s*(['"])([^'"]*:[^'"]*)\1/g)]
    .filter(route => mask.startsWith('path',route.index));
  if (routes.length !== 1) return;
  const [route] = routes;
  const param = route[2].match(/^\/?(?:[\w-]+\/)*:([A-Za-z_]\w*)$/)?.[1];
  const pageName = mask.slice(route.index + route[0].length)
    .match(/^\s*,\s*element:\s*<(\w+)\s*\/>\s*(?:\}|,\s*children:)/)?.[1];
  if (param && pageName) return {param,pageName};
}

export function guardSignals(sources, files) {
  const absent = {route:false, rows:false, refresh:false};
  if (!files.length) return absent;
  for (const root of sources) {
    const router = mountedRouter(root);
    if (!router) continue;
    const provider = importedSource(sources,files,root,'PermissionProvider');
    const definition = importedSource(sources,files,root,router);
    if (!provider || !definition || !freshProvider(provider)) continue;
    const target = objectRoute(definition,router);
    if (!target) return {...absent,refresh:true};
    const proof = guardedPage(sources,files,definition,target,provider);
    return {...absent,refresh:true,...proof};
  }
  return absent;
}
