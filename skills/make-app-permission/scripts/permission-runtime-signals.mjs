// Additional, bounded static signals for context-driven hosts. These are not a
// JS interpreter: page/provider/hook behavior still needs production tests.
import { identifier as id, escapePattern as esc, stripComments, codeMask, calls, closingIndex, declarations, parseCall, requiresGate, deniesWithoutGate, splitTopLevel, unwrap } from './permission-source-expressions.mjs';
import { delegatedList, listGateForEntity } from './permission-list-signals.mjs';
import { guardSignals } from './permission-guard-signals.mjs';
import { bareName, blockEnd, containsScope, currentRowMap, importedSource, jsxTags, matchesTableEntity, memoCall, mountedRouter, mutated, rowBinding, scopeAt, tableTags } from './permission-source-bindings.mjs';
import { rowSurfaces } from './permission-row-surfaces.mjs';
const matches = (text, pattern) => [...text.matchAll(new RegExp(pattern, 'gs'))];
const has = (text, pattern) => new RegExp(pattern, 's').test(text);

// A configured method name can also belong to a paged record source. Require
// the receiver's hook, load handler and rows to agree. A shadow, unknown owner
// or any access signal keeps the alias subject to access review.
function recordReceivers(source, mask) {
  const bindings = declarations(source);
  const tables = tableTags(source);
  const owners = new Map();
  for (const {name,expression,index} of bindings) {
    const hook = parseCall(expression);
    if (!hook || !/^use[A-Z]/.test(hook.name) || /permission|schema|access|auth/i.test(hook.name)) continue;
    const owner = esc(name);
    if (bindings.filter(item=>item.name === name).length !== 1
      || has(mask, String.raw`\b${owner}\s*\??\.\s*(?:access|permissions?|schema|refreshPermissions)\b`)) continue;
    const values = new Set([name+'.items', name+'.rows']);
    for (const item of bindings) {
      if (item.index > index && has(codeMask(item.expression),String.raw`^(?:${id}\s*\?\s*)?${owner}\.(?:rows|items)(?:\s*:\s*\[\s*\])?$`)) values.add(item.name);
    }
    if (tables.some(tag=>tag.index > index && values.has(rowBinding(tag))
      && has(tag.props.get('onDataLoad') ?? '',String.raw`^(?:${id}\s*\?\s*)?${owner}\.loadPage(?:\s*:\s*undefined)?$`))) owners.set(name,index);
  }
  return owners;
}

export function normalizeRefreshAlias(source, alias) {
  if (!alias || alias === 'refreshPermissions' || !source.includes(alias)) return source;
  const mask = codeMask(source);
  const owners = recordReceivers(source,mask);
  return source.replace(/[A-Za-z_$][\w$]*/g,(word,index) => {
    if (word !== alias || !mask.startsWith(word,index)) return word;
    const before = mask.slice(0,index);
    const receiver = before.match(/(?:^|[^\w$.?])([\w$]+)\s*\??\.\s*$/)?.[1];
    if (owners.has(receiver)) {
      const from = owners.get(receiver);
      const shadow = String.raw`(?:function\s*(?:${id})?\s*\([^)]*\b${esc(receiver)}\b|\([^)]*\b${esc(receiver)}\b[^)]*\)\s*=>|\b${esc(receiver)}\s*=>)`;
      if (from < index && containsScope(scopeAt(mask,from),scopeAt(mask,index)) && !has(before.slice(from,index),shadow)) return word;
    }
    return 'refreshPermissions';
  });
}

// Only flag recognizable business controls. A refusal page or a separate
// permission check may intentionally restart access and is not a list refresh.
function businessRefreshLoadsAccess(source) {
  if (!/refresh/i.test(source)) return false;
  const code = codeMask(source);
  if (/refresh(?:Records|List|Rows)/i.test(code) && declarations(source).some(({name,expression}) =>
    /^(?:handle|on)?refresh(?:Records|List|Rows)$/i.test(name)
      && calls(expression,'refreshPermissions|refreshSchema').length)) return true;
  for (const button of code.matchAll(/<(button|Button)\b/g)) {
    const start = button.index, end = code.indexOf('</' + button[1] + '>', start);
    if (end < 0 || /<(?:button|Button)\b/.test(code.slice(start+button[0].length,end))) continue;
    const element = source.slice(start,end);
    if (!/aria-label\s*=\s*["']刷新["']|>\s*刷新\s*$/.test(element)) continue;
    const owner = code.slice(start,end).match(/\bonClick\s*=\s*\{\s*(\w+)\s*\??\.\s*refresh(?:Permissions)?(?:\s*\?\?\s*\w+)?\s*\}/)?.[1];
    if (owner && has(code, String.raw`\b${esc(owner)}\s*=\s*use\w+\(\)`)
      && has(code, String.raw`\b${esc(owner)}\.access\b`)) return true;
  }
  return false;
}

// A refresh can be authorized and still happen on every navigation. Report
// recognizable risks separately without changing any authorization signal.
export function accessReloadRisks(input, alias) {
  const source = normalizeRefreshAlias(input,alias);
  const navigation = /\b(?:pathname|location|route|routeKey|(?:active|selected)?(?:menu|entity|object|tab)(?:key|id)?)\b/i;
  const loader = '(?:refresh|load|fetch|get|reload)(?:PrincipalPermissions?|Permissions?|(?:Make|App)?Schema)';
  const directLoader = new RegExp('^' + loader + '$');
  const risks = new Set();
  if (businessRefreshLoadsAccess(stripComments(source))) risks.add('business refresh may restart access; verify permission and Schema stay at zero');
  for (const effect of calls(source, 'useEffect|useLayoutEffect')) {
    const callback = effect.args[0] ?? '';
    const loads = calls(callback, loader);
    if (!loads.length && !directLoader.test(codeMask(callback).trim())) continue;
    const deps = codeMask(effect.args[1] ?? '').trim();
    if (!deps || navigation.test(deps)) risks.add('access effect depends on navigation or has no dependency list');
    if (new Set(loads.map(call => call.name)).size < loads.length) risks.add('repeated access loader in one effect');
  }
  for (const [, key] of codeMask(source).matchAll(/<\w*(?:Permission|Schema|Access)Provider\b[^<>]*?\skey\s*=\s*\{([^{}]*)\}/g)) {
    if (navigation.test(key)) risks.add('navigation key can remount access provider');
  }
  return [...risks];
}

function generationRefresh(source) {
  return matches(source, String.raw`\[(${id}),\s*(${id})\]\s*=\s*useState\(0\)`).some(([, generation, setter]) => {
    const key = matches(source, String.raw`const\s+(${id})\s*=\s*[^;\n]*\b${esc(generation)}\b`)[0]?.[1];
    if (!key) return false;
    return has(source, String.raw`refresh\s*:\s*\(\)\s*=>\s*${esc(setter)}\((${id})\s*=>\s*\1\s*\+\s*1\)`)
      && calls(source,'useEffect').some(effect => {
        const dependencies = unwrap(effect.args[1] ?? '');
        return dependencies.startsWith('[') && closingIndex(dependencies,0) === dependencies.length - 1
          && splitTopLevel(dependencies.slice(1,-1),',').includes(key)
          && has(effect.args[0] ?? '', String.raw`\.then\(async\b[\s\S]*?const\s+schema\s*=\s*await\s+${id}\([^;]*refresh\s*:\s*true[^;]*\);[\s\S]*?value\s*:\s*\{[^}]*\bschema\s*:`);
      })
      && has(source, String.raw`\.key\s*===\s*${esc(key)}\s*&&\s*${id}\.value\s*\?[^;]*:\s*null`)
      && has(source, String.raw`if\s*\(!(${id})\)\s*return\s+<[^;]+;[\s\S]*?<${id}\.Provider\s+value=\{\1\}>[^;]*key=\{${esc(key)}\}`);
  });
}

// A nullable context can be treated as present only when this provider
// actually owns the router and the page imports the matching context hook.
function mountedProviders(sources, files) {
  const providers = sources.filter(generationRefresh);
  if (!files.length || !providers.length) return providers;
  const mounted = new Set();
  for (const root of sources) {
    if (!mountedRouter(root)) continue;
    const provider = importedSource(sources, files, root, 'PermissionProvider');
    if (providers.includes(provider) && /\bexport\s+function\s+PermissionProvider\s*\(/.test(codeMask(provider))) mounted.add(provider);
  }
  return [...mounted];
}

function providerHook(source) {
  const context = matches(source, String.raw`<(${id})\.Provider\s+value=`)[0]?.[1];
  const hook = context && matches(source, String.raw`(?:const|function)\s+(${id})\s*=\s*\(\)\s*=>\s*useContext\(${esc(context)}\)`)[0]?.[1];
  return {source, hook};
}

function contextConsumers(sources, files, providers, source) {
  return providers.flatMap(({source: provider, hook}) => {
    if (!hook || (files.length && importedSource(sources, files, source, hook) !== provider)) return [];
    return matches(codeMask(source),String.raw`\b(${id})\s*=\s*${esc(hook)}\(\)`).map(([,name])=>name);
  });
}

function permissionCall(value, helpers, permission) {
  const call = parseCall(value);
  return call && helpers.includes(call.name) && (!permission || [JSON.stringify(permission), `'${permission}'`].includes(call.args.at(-1)));
}

function readGates(bindings, permission, knownTrue) {
  const helpers = ['canUseEntityOperation'];
  for (const declaration of bindings) {
    const arrow = splitTopLevel(declaration.expression,'=>');
    if (arrow.length === 2 && requiresGate(arrow[1], value=>permissionCall(value,helpers),knownTrue)) helpers.push(declaration.name);
  }
  return bindings
    .filter(({expression}) => requiresGate(expression,value=>permissionCall(value,helpers,permission),knownTrue))
    .map(({name})=>name);
}

function contentGuard({source, declarations: bindings}, knownTrue) {
  return readGates(bindings, 'meta.entity.read', knownTrue).some(name =>
    calls(source,'if').some(call => deniesWithoutGate(call.args[0],name,knownTrue)
      && /^\s*(?:\{\s*)?return\s+<[^>]+\bresourceDenied\b/.test(source.slice(call.end))));
}

// Follow the provider's projection and the consumer's filter separately.
// Merely finding a permission call inside another expression is insufficient.
function filtersByItem(call, check) {
  if (call?.args.filter(Boolean).length !== 1) return false;
  const arrow = splitTopLevel(call.args[0],'=>');
  const item = unwrap(arrow[0]);
  return arrow.length === 2 && bareName(item) && requiresGate(arrow[1],atom=>check(parseCall(atom),item));
}

function projectsAuthorizedEntities(expression) {
  const arrow = splitTopLevel(expression,'=>');
  if (arrow.length !== 2) return false;
  const params = splitTopLevel(unwrap(arrow[0]),',');
  if (params.length !== 2 || !params.every(bareName)) return false;
  const [schema,access] = params;
  const result = unwrap(arrow[1]);
  if (!result.startsWith('{') || !result.endsWith('}')) return false;
  const fields = splitTopLevel(result.slice(1,-1),',').filter(Boolean);
  if (fields.length !== 2 || fields[0] !== '...'+schema || !/^entities\s*:/.test(fields[1])) return false;
  const filter = parseCall(fields[1].replace(/^entities\s*:/,''));
  return filter?.name === schema+'.entities.filter' && filtersByItem(filter,(gate,item)=>
    gate?.name === 'canUseEntityOperation' && gate.args.length === 3
      && gate.args[0] === access && gate.args[1] === item+'.key'
      && /^(['"])meta\.entity\.read\1$/.test(gate.args[2]));
}

function contextMenu(consumer,access) {
  const mask = codeMask(consumer);
  for (const {name,expression,end} of declarations(consumer)) {
    const conditional = splitTopLevel(expression,'?');
    if (conditional.length !== 2 || conditional[0] !== access) continue;
    const choices = splitTopLevel(conditional[1],':');
    const filter = parseCall(choices[0]);
    if (choices.length !== 2 || !filter?.name.endsWith('.filter')) continue;
    const authorized = filtersByItem(filter,(some,item) => {
      if (some?.name !== access+'.schema.entities.some' || some.args.length !== 1) return false;
      return has(some.args[0],String.raw`^\(?(${id})\)?\s*=>\s*\1\.key\s*===\s*${esc(item)}\.entityKey$`);
    });
    if (!authorized) continue;
    const render = calls(consumer,esc(name)+'\\.map');
    if (!render.length || render.some(call=>call.index < end || mutated({mask},name,end,call.index))) continue;
    if (render.every(call=>{
      const arrow = splitTopLevel(call.args[0],'=>');
      if (arrow.length !== 2 || !bareName(unwrap(arrow[0]))) return false;
      const jsx = unwrap(arrow[1]);
      const entries = jsxTags(jsx).filter(tag=>tag.name.endsWith('.Item'));
      return entries.length === 1 && entries[0].index === 0 && !entries[0].uncertain
        && entries[0].props.get('key') === unwrap(arrow[0])+'.entityKey'
        && /<[\w.]+[^>]*>\s*\{\s*$/.test(mask.slice(0,call.index));
    })) return true;
  }
  return false;
}

function contextNavigation(sources, files, providers) {
  for (const {source, hook} of providers) {
    if (!hook) continue;
    const trim = declarations(source).find(({expression}) => projectsAuthorizedEntities(expression))?.name;
    if (!trim || !has(source, String.raw`schema\s*:\s*${esc(trim)}\(schema,\s*access\)`)) continue;
    for (const consumer of sources) {
      const access = matches(consumer, String.raw`const\s+(${id})\s*=\s*${esc(hook)}\(\)`)[0]?.[1];
      if (!access || (files.length && importedSource(sources, files, consumer, hook) !== source)) continue;
      if (contextMenu(consumer,access)) return true;
    }
  }
  return false;
}

function mapsOnlyRows(expression, mask) {
  let call = parseCall(expression);
  if (call?.name === 'useMemo') {
    const memo = memoCall(call);
    if (!memo?.dependencies.includes('rows')) return false;
    call = memo.call;
  }
  return call?.name === 'rows.map' && currentRowMap(call, mask);
}

function clearedTables({source: page, writes: mask, records: tables, declarations: bindings}, start, virtualBound) {
  const scope = scopeAt(mask,start).at(-1);
  const end = blockEnd(page, scope);
  const returns = [...mask.matchAll(/\breturn[ \t]+/g)]
    .filter(m=>m.index > start && scopeAt(mask,m.index).at(-1) === scope)
    .map(m=>{
      const from = m.index + m[0].length;
      return [from,from + splitTopLevel(page.slice(from),';')[0].length];
    });
  return tables.filter(tag => {
    if (!returns.some(([from,end])=>from <= tag.index && tag.index < end)) return false;
    const rows = rowBinding(tag);
    if (!rows || !tag.props.has('rows') || tag.props.has('onDataLoad') || mutated({mask},'rows',start,end)) return false;
    // Clearing the visible rows does not dispose a second paging store.
    if (tag.props.has('virtualSource') && (!virtualBound
      || tag.props.get('virtualSource')!=='virtualSource' || mutated({mask},'virtualSource',start,end))) return false;
    if (rows === 'rows') return true;
    const sources = bindings.filter(item=>item.name === rows && start < item.index && item.end < tag.index
      && scopeAt(mask,item.index).at(-1) === scope);
    return sources.length === 1 && mapsOnlyRows(sources[0].expression, mask)
      && !mutated({mask},rows,sources[0].end,end);
  });
}

function collectHookEvidence(sources, files, providers, surfaces, proven) {
  for (const {source: hookSource, declarations: bindings} of surfaces) {
    for (const [, hook, enabled] of matches(hookSource, String.raw`export\s+const\s+(${id})\s*=\s*\([^)]*,\s*(${id})\s*=\s*true(?:\s*,[^)]*)?\s*\)\s*=>`)) {
      const hookExpression = bindings.find(item=>item.name === hook)?.expression ?? '';
      const guards = [enabled, ...bindings.filter(({expression})=>requiresGate(expression,value=>value===enabled)).map(({name})=>name)];
      const direct = has(hookExpression, String.raw`if\s*\(!${esc(enabled)}\)\s*\{[^}]*set${id}\(\{[^}]*rows\s*:\s*\[\s*\][^}]*\}\);\s*return;`)
        && guards.some(gate => has(hookExpression, String.raw`return\s*\{\s*rows\s*:\s*${esc(gate)}\s*\?\s*${id}\.rows\s*:\s*\[\s*\]`));
      const delegated = !direct && delegatedList(sources, files, hookSource, hookExpression, enabled);
      if (!direct && !delegated) continue;
      const enabledIndex = splitTopLevel(unwrap(splitTopLevel(hookExpression,'=>')[0]),',').findIndex(arg=>new RegExp(`^${esc(enabled)}\\s*=`).test(arg));
      if (enabledIndex < 0) continue;
      for (const view of surfaces) {
        const page = view.source;
        if (!view.records.length || !page.includes(hook)) continue;
        if (files.length && page!==hookSource && importedSource(sources, files, page, hook) !== hookSource) continue;
        if (files.length && sources.indexOf(page)!==sources.lastIndexOf(page)) continue;
        const active = contextConsumers(sources,files,providers,page);
        const gates = readGates(view.declarations, 'data.record.read', active);
        if (!gates.length) continue;
        for (const call of calls(page,esc(hook))) {
          const binding = /const\s*\{\s*rows\s*((?:,\s*\w+\s*)*)\}\s*=\s*$/.exec(view.mask.slice(0,call.index));
          if (!binding || !gates.some(gate =>
            requiresGate(call.args[enabledIndex] ?? '', value => value === gate)
            && listGateForEntity(view, gate, call.args[0], active))) continue;
          const virtualBound = delegated && /\bvirtualSource\b/.test(binding[1]);
          for (const tag of clearedTables(view, call.end, virtualBound)) {
            if (matchesTableEntity(tag,call.args[0])) proven.add(tag);
          }
        }
      }
    }
  }
}

// Keep the identity of each rendered tag. The caller can still prove an
// individual pending site via its own inline read gate or bound store clear.
export function runtimeEvidence(rawSources, files = []) {
  const sources = rawSources.map(stripComments);
  const guarded = guardSignals(sources, files);
  const providers = mountedProviders(sources, files).map(providerHook);
  const surfaces = sources.map(rowSurfaces);
  const tables = surfaces.map(surface=>surface.records);
  const proven = new Set();
  if (guarded.site) {
    const tag=tables[guarded.site.file].find(item=>item.index===guarded.site.index);
    if (tag && !tag.props.has('virtualSource') && !tag.props.has('onDataLoad')) proven.add(tag);
  }
  collectHookEvidence(sources,files,providers,surfaces,proven);
  const pending=tables.map(tags=>tags.filter(tag=>!proven.has(tag)));
  const signals = {
    refresh: guarded.refresh || providers.length > 0,
    route: guarded.route || surfaces.some(view=>contentGuard(view,contextConsumers(sources,files,providers,view.source))),
    navigation: contextNavigation(sources, files, providers),
    rows: proven.size>0 && pending.every(tags=>!tags.length),
  };
  return {signals,pending,surfaces};
}

export function runtimeSignals(rawSources, files = []) {
  return runtimeEvidence(rawSources,files).signals;
}
