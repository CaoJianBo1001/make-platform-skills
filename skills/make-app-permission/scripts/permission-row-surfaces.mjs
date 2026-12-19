// Identify what needs verification. A timeline match or a projected input
// supplies no positive authorization evidence. Both require a separate check.
import path from 'node:path';
import { closingIndex, codeMask, declarations, escapePattern as esc, identifier as id, parseCall, splitTopLevel, unwrap } from './permission-source-expressions.mjs';
import { bareName, blockEnd, containsScope, currentRowMap, hasRowProps, isTableTag, jsxTags, localDeclarations, memoCall, mutated, namedImports, rowBinding, sameBinding, scopeAt } from './permission-source-bindings.mjs';

function namedBindings({imports, mask}, module, exported) {
  const names = new Set();
  for (const entry of imports) {
    if (entry.specifier !== module || scopeAt(mask, entry.index).length) continue;
    for (const item of entry.names) {
      const [original, alias = original] = item.split(/\s+as\s+/);
      if (original === exported && bareName(alias)) names.add(alias);
    }
  }
  return names;
}

// Do not identify a local implementation by a public component's spelling.
export function shadowed(mask,name) {
  const symbol = esc(name);
  const declaration = new RegExp(String.raw`\b(?:function|class|const|let|var)\s+${symbol}\b|\b${symbol}\s*=>`);
  const destructured = new RegExp(String.raw`\b(?:const|let|var)\s*[\[{][^}\]]*\b${symbol}\b`);
  const parameter = new RegExp(String.raw`(?:\bfunction\s*[\w$]*\s*)?\([^()]*\b${symbol}\b[^()]*\)\s*(?:=>|\{)`);
  return declaration.test(mask) || destructured.test(mask) || parameter.test(mask);
}

export function platformImport(view, module, exported, local) {
  return namedBindings(view, module, exported).has(local) && !shadowed(view.mask, local);
}

const onlyProps = (tag,names)=>!tag.uncertain && [...tag.props.keys()].every(key=>names.includes(key));

function eventProjection(items) {
  const map = items && parseCall(items);
  if (!map?.name.endsWith('.map') || map.args.length!==1) return;
  const arrow = splitTopLevel(map.args[0],'=>');
  const row = unwrap(arrow[0]);
  if (arrow.length!==2 || !bareName(row)) return;
  const object = unwrap(arrow[1]);
  if (!object.startsWith('{') || closingIndex(object,0)!==object.length-1) return;
  const fields = splitTopLevel(object.slice(1,-1),',').filter(Boolean);
  if (fields.some(field=>!/^(?:key|title|result|meta|description)\s*:/.test(field))) return;
  for (const [key,property] of [['key','(?:eventId|id)'],['title','nodeName'],['result','actionResult']]) {
    const matches = fields.filter(field=>field.split(':')[0].trim()===key);
    if (matches.length!==1 || !new RegExp(String.raw`^${key}\s*:\s*${esc(row)}\.${property}$`).test(matches[0])) return;
  }
  return map.name.slice(0,-4);
}

// A shared desktop/mobile snapshot may reach the public timeline directly
// or through a single expression component forwarding one destructured prop.
function eventViews(view) {
  const {mask, tags} = view;
  const names = namedBindings(view,'@qfei-design/make-app-mobile/primitives','MobileTimeline');
  const views = [];
  for (const tag of tags) {
    if (!names.has(tag.name) || !onlyProps(tag,['items','ariaLabel']) || shadowed(mask,tag.name)) continue;
    const rows = eventProjection(tag.props.get('items'));
    if (!rows) continue;
    const wrapper = mask.slice(0,tag.index).match(new RegExp(
      String.raw`\bconst\s+(${id})\s*=\s*\(\s*\{\s*(${id})\s*\}\s*(?::[^()]*)?\)\s*=>\s*$`));
    if (wrapper && wrapper[2]===rows && !scopeAt(mask,wrapper.index).length) {
      for (const use of tags.filter(t=>t.name===wrapper[1] && onlyProps(t,[rows]))) {
        views.push({tag:use,rows:use.props.get(rows)});
      }
    } else views.push({tag,rows});
  }
  return views;
}

// Require two actual arms of a returned view. Also allow one local JSX
// value consumed as a child in that return. An unused const, function value
// or callback in a different scope is not a rendered timeline.
function pairedView({source, mask, declarations: bindings}, first, second) {
  const [left, right] = first.index < second.index ? [first, second] : [second, first];
  const scopes = scopeAt(mask, left.index);
  if (scopes.at(-1) !== scopeAt(mask, right.index).at(-1)
    || /\b(?:false|true|null|undefined|0|1)\s*\)*\s*\?\s*\(*\s*$/.test(mask.slice(0, left.index))
    || !/\?\s*\(*\s*$/.test(mask.slice(0, left.index))
    || !/^\s*\)*\s*:\s*\(*\s*$/.test(mask.slice(left.end, right.index))) return false;
  const returns = [...mask.matchAll(/\breturn[ \t]+/g)].flatMap(match => {
    const start = match.index + match[0].length;
    const scope = scopeAt(mask, match.index);
    if (!containsScope(scope, scopes)) return [];
    const value = splitTopLevel(source.slice(start, blockEnd(source, scope.at(-1))), ';')[0];
    if (splitTopLevel(value, '=>').length !== 1) return [];
    return [{scope:scope.at(-1), start, end:start + value.length, value:unwrap(codeMask(value))}];
  });
  if (returns.some(result => result.start <= left.index && right.index < result.end)) return true;
  return bindings.some(binding => {
    if (binding.index >= left.index || binding.end <= right.index || !unwrap(binding.expression).startsWith('<')) return false;
    const scope = scopeAt(mask, binding.index).at(-1);
    const child = new RegExp(String.raw`>\s*\{\s*${esc(binding.name)}\s*\}\s*<`);
    return returns.some(result => binding.end < result.start && result.scope === scope
      && (result.value === binding.name || child.test(result.value)));
  });
}

export function rowSurfaces(source) {
  // Keep one source and one set of JSX positions for every consumer of this file.
  // In <Table rows={rows}/> only the attribute name is masked for write checks.
  const mask = codeMask(source);
  const writes = mask.split('');
  const tags = jsxTags(source, mask, writes);
  const view = {source, mask, writes: writes.join(''), tags, declarations: declarations(source), imports: namedImports(source, mask)};
  const names = namedBindings(view,'@qfei-design/make-app-mobile/shell','MobileWorkbenchGrid');
  const grids=tags.filter(tag=>names.has(tag.name));
  const records=[], timelines=[];
  const views = eventViews(view);
  for (const tag of tags) {
    if (!isTableTag(tag) || !hasRowProps(tag)) continue;
    if (grids.includes(tag) && !shadowed(mask,tag.name) && navigationProps(tag)) continue;
    const input=rowBinding(tag);
    if (input && onlyProps(tag,['rows','data','columns','title','context','kind','ariaLabel'])
      && /^(?:[\w$]+\.)*[\w$]+$/.test(input) && views.some(event =>
        sameBinding(event.rows,tag.props.has('data') ? input+'.rows' : input)
        && pairedView(view, event.tag, tag))) {
      timelines.push(tag);
    } else records.push(tag);
  }
  return {...view, grids, records, timelines};
}

export function navigationProps(tag) {
  return onlyProps(tag,['items','onSelect','title','ariaLabel']) && Boolean(tag.props.get('items') && tag.props.get('onSelect'));
}

function localConstant({declarations, writes: mask}, name, at) {
  const bindings = localDeclarations(declarations, mask, name, at);
  if (bindings.length === 1 && !mutated({mask}, name, bindings[0].end, at)) return bindings[0];
}

function memoProjection(view, value, at) {
  if (!bareName(value)) return;
  const binding = localConstant(view, value, at);
  const memo = binding && parseCall(binding.expression);
  if (memo?.args.length !== 2) return;
  const projection = memoCall(memo);
  if (projection) return {...projection, index: binding.index, end: binding.end};
}

function sameVirtualSource(view, tag, input) {
  if (!tag.props.has('virtualSource')) return true;
  const value=tag.props.get('virtualSource');
  const origin=input+'.virtualSource';
  if (value===origin) return true;
  const memo=memoProjection(view, value, tag.index);
  return memo?.call.args[0]===origin && memo.dependencies.includes(origin);
}

function projectedInput(view, tag) {
  const {source, writes: mask} = view;
  const memo = memoProjection(view, rowBinding(tag), tag.index);
  const input=memo?.call.name.match(/^([\w$]+)\.rows\.map$/)?.[1];
  if (!input || !memo.dependencies.includes(input+'.rows') || !currentRowMap(memo.call,mask) || tag.props.has('onDataLoad')) return;
  const start=scopeAt(mask,memo.index).at(-1);
  const end=blockEnd(source,start);
  if (start===undefined || mutated({mask},input,start,end) || mutated({mask},rowBinding(tag),memo.end,end)
    || !sameVirtualSource(view, tag, input)) return;
  const owner=mask.slice(0,start).match(/\bexport\s+default\s+function\s+[\w$]+\s*\(\s*\{([^}]*)\}\s*(?::\s*[\w$]+)?\s*\)\s*$/);
  if (!owner || !owner[1].split(',').some(part=>part.trim()===input)) return;
  return input;
}

// Follow relative ESM imports and explicit re-exports, including aliases of
// default. A namespace, duplicate module target or non-JSX use is unresolved.
const modulePath = file => path.resolve(file).replace(/\.[cm]?[jt]sx?$/, '');
function moduleEdges(surfaces, files) {
  const paths = files.map(modulePath);
  const edges = new Map();
  const reference = /\b(import|export)\s+((?:[\w$]+\s*,?\s*)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)?)\s*from\s*(['"])(\.[^'"]+)\3/g;
  for (const [index, {source, mask}] of surfaces.entries()) {
    for (const match of source.matchAll(reference)) {
      if (!mask.startsWith(match[1], match.index)) continue;
      const target = modulePath(path.resolve(path.dirname(files[index]), match[4]));
      const candidates = paths.flatMap((file, i) => file === target || file === path.join(target, 'index') ? [i] : []);
      const clause = match[2].trim();
      const names = [];
      const direct = clause.match(/^([\w$]+)(?:\s*,|$)/)?.[1];
      if (direct) names.push(['default', direct]);
      const list = clause.match(/\{([^}]*)\}/)?.[1] ?? '';
      for (const part of list.split(',').map(value => value.trim()).filter(Boolean)) {
        const [original, alias = original] = part.split(/\s+as\s+/);
        names.push([original, alias]);
      }
      for (const targetIndex of candidates) {
        if (!edges.has(targetIndex)) edges.set(targetIndex, []);
        edges.get(targetIndex).push({index, start:match.index, end:match.index + match[0].length,
          exported:match[1] === 'export', names, uncertain:candidates.length !== 1 || clause.includes('*')});
      }
    }
  }
  return edges;
}

function hookedInput(view, use, input) {
  const {source, writes: mask} = view;
  const prop = use.props.get(input);
  if (use.uncertain || !bareName(prop)) return false;
  const binding = localConstant(view, prop, use.index);
  const hook = binding && parseCall(binding.expression);
  if (!hook || !/^use[A-Z]\w*$/.test(hook.name) || /^use(?:Memo|Callback|Ref|State|Reducer|Context)$/.test(hook.name)) return false;
  const open = scopeAt(mask, binding.index).at(-1);
  return !mutated({mask}, prop, binding.end, blockEnd(source, open));
}

// The review diagnostic is only available for a complete set of supported
// callers. Keep all conflicting locations for the original row failure.
export function rowOwnerLookup(surfaces, files) {
  let edges;
  return (index, tag) => {
    const input = projectedInput(surfaces[index], tag);
    if (!input) return;
    edges ??= moduleEdges(surfaces, files);
    return rowOwners(surfaces, edges, index, input);
  };
}

function rowOwners(surfaces, edges, index, input) {
  const visited = new Set(), owners = [], unresolved = [];
  const visit = (target, symbol) => {
    const key = target + ':' + symbol;
    if (visited.has(key)) return;
    visited.add(key);
    for (const edge of edges.get(target) ?? []) {
      const {index, start, end} = edge;
      const {source, writes: mask, tags} = surfaces[index];
      const location = offset => ({index, line:source.slice(0,offset).split('\n').length});
      if (edge.uncertain) unresolved.push(location(start));
      for (const [original, name] of edge.names) {
        if (original !== symbol) continue;
        if (edge.exported) {
          visit(index, name);
          continue;
        }
        const uses = tags.filter(use => use.name === name);
        const mentions = [...mask.matchAll(new RegExp(String.raw`\b${esc(name)}\b`, 'g'))];
        if (!uses.length || shadowed(mask,name) || mentions.some(({index:at}) =>
          !(start <= at && at < end) && !uses.some(use => use.index + 1 === at))) {
          unresolved.push(location(start));
        }
        for (const use of uses) {
          const group = hookedInput(surfaces[index], use, input) ? owners : unresolved;
          group.push(location(use.index));
        }
      }
    }
  };
  visit(index, 'default');
  return {owners, unresolved};
}
