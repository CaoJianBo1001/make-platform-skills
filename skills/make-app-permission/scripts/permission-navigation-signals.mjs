// Bounded navigation evidence: local boolean gates/filters and one imported or
// local function component forwarding a destructured collection prop unchanged.
import path from 'node:path';
import { closingIndex, codeMask, escapePattern as esc, identifier as id, parseCall, requiresGate, splitTopLevel, stripComments, unwrap } from './permission-source-expressions.mjs';
import { bareName as isIdentifier, blockEnd, containsScope, localDeclarations, mutated, scopeAt } from './permission-source-bindings.mjs';
import { navigationProps, platformImport, rowSurfaces, shadowed } from './permission-row-surfaces.mjs';

const collectionProps = new Set(['objects', 'entities', 'items', 'menuItems', 'navigationItems']);
const isNavigation = name => /Navigation|Sidebar|SideBar|Menu/.test(name);
const ownerAt = (context, at) => context.functions.findLast(fn => fn.start < at && at < fn.end);

function functions(view) {
  const {source, mask} = view;
  if (!view.tags.length) return [];
  return [...mask.matchAll(new RegExp(`\\bfunction\\s+(${id})\\s*\\(`, 'g'))].flatMap(match => {
    const open = match.index + match[0].length - 1, end = closingIndex(source, open);
    const body = /^\s*(?::\s*[\w.<>]+\s*)?\{/.exec(mask.slice(end + 1));
    if (end < 0 || !body) return [];
    const start = end + body[0].length, close = closingIndex(source, start);
    if (close < 0) return [];
    const fn = {name: match[1], index: match.index, params: source.slice(open + 1, end), start, end: close};
    fn.rendered = view.tags.some(tag => start < tag.index && tag.index < close) ? renderedTags(view, fn) : [];
    return [fn];
  });
}

function localDeclaration(context, name, at) {
  const declaration = localDeclarations(context.declarations, context.mask, name, at).at(-1);
  if (!declaration || mutated(context, name, declaration.end, at)) return null;
  // A function parameter cannot borrow evidence from an outer const of the same name.
  if (parameterShadow(context, name, declaration.end, at)) return null;
  return declaration;
}

function parameterShadow(context, name, start, at) {
  const binding = new RegExp(`\\b${esc(name)}\\b`);
  if (context.functions.some(fn => fn.index > start && fn.start < at && at < fn.end && binding.test(fn.params))) return true;
  // Do not borrow an outer binding through a callback parameter. This bounded
  // check deliberately leaves more complex callback flow to production tests.
  return [...context.mask.slice(start, at).matchAll(new RegExp(`(${id}|\\([^()]*\\))\\s*=>`, 'g'))]
    .some(match => binding.test(match[1]));
}

function permissionCall(value, item, context, at) {
  const call = parseCall(value);
  if (call?.name !== 'canUseEntityOperation' || call.args.length !== 3 || shadowed(context.mask,'canUseEntityOperation')) return false;
  if (unwrap(call.args[2]) === 'META_ENTITY_READ' && shadowed(context.mask,'META_ENTITY_READ')
    && !/^(['"])meta\.entity\.read\1$/.test(localDeclaration(context,'META_ENTITY_READ',at)?.expression)) return false;
  return ['META_ENTITY_READ', '"meta.entity.read"', "'meta.entity.read'"].includes(unwrap(call.args[2]))
    && (!item || [`${item}.entityKey`, `${item}.key`].includes(unwrap(call.args[1])));
}

function gateProof(context, expression, at) {
  return requiresGate(expression, atom => {
    if (permissionCall(atom, undefined, context, at)) return true;
    if (!isIdentifier(atom)) return false;
    const declaration = localDeclaration(context, atom, at);
    return Boolean(declaration && requiresGate(declaration.expression, value => permissionCall(value, undefined, context, declaration.index)));
  });
}

// In a mixed navigation a missing entity may bypass the gate only for fixed
// links. Do not assume this about externally supplied or mergeable objects.
function literalLinks(array) {
  if (!array.startsWith('[') || closingIndex(array, 0) !== array.length - 1) return null;
  const links = [];
  for (const entry of splitTopLevel(array.slice(1,-1), ',').filter(Boolean)) {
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
    if (!entry.startsWith('{') || closingIndex(entry,0) !== entry.length - 1) return null;
    const fields = splitTopLevel(entry.slice(1,-1), ',').filter(Boolean);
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
    links.push({key,entity});
  }
  return links;
}

function mixedLinks(context, binding, value, at) {
  if (!isIdentifier(binding) || !value.startsWith('[')) return false;
  const end = closingIndex(value,0);
  const links = literalLinks(value.slice(0,end+1));
  if (!links?.some(link => link.entity)) return false;
  const filter = parseCall('items' + value.slice(end+1).trim());
  if (filter?.name !== 'items.filter' || filter.args.filter(Boolean).length !== 1) return false;
  const arrow = splitTopLevel(filter.args[0], '=>');
  const item = unwrap(arrow[0]);
  if (arrow.length !== 2 || !isIdentifier(item)) return false;
  const alternatives = splitTopLevel(unwrap(arrow[1]), '||');
  if (alternatives.length !== 2 || alternatives[0] !== '!' + item + '.entity') return false;
  const condition = alternatives[1];
  const permission = atom => {
    const call = parseCall(atom);
    return permissionCall(atom, undefined, context, at) && isIdentifier(call.args[0])
      && call.args[1] === item + '.entity' && /^(?:META_ENTITY_READ|(['"])meta\.entity\.read\1)$/.test(call.args[2]);
  };
  const schema = new RegExp(String.raw`^${id}\.entities\.some\(\s*\(?(${id})\)?\s*=>\s*\1\.key\s*===\s*${esc(item)}\.entity\s*\)$`);
  if (!requiresGate(condition,permission) || !requiresGate(condition,atom => schema.test(atom))) return false;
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

function collectionProof(context, expression, at) {
  if (!expression) return false;
  const owner = ownerAt(context, at);
  const open = owner?.start ?? scopeAt(context.mask, at).at(-1);
  const end = owner?.end ?? blockEnd(context.source, open);
  const arrowParams = open !== undefined && context.mask.slice(0,open).match(/\(\s*(\{[^{}]*\})\s*(?::\s*[\w$]+)?\s*\)\s*=>\s*$/)?.[1];
  const caller = arrowParams ? {params:arrowParams} : owner;
  let value = unwrap(expression);
  if (isIdentifier(value)) {
    const declaration = localDeclaration(context, value, at);
    if (!declaration || mutated(context, value, declaration.end, end)) return false;
    value = unwrap(declaration.expression);
  }
  if (value.startsWith('[')) return mixedLinks(context, expression, value, at);
  const filter = parseCall(value);
  if (!filter?.name.endsWith('.filter') || filter.args.filter(Boolean).length !== 1) return false;
  const arrow = splitTopLevel(filter.args[0], '=>'), item = unwrap(arrow[0] ?? '');
  const collection = filter.name.slice(0, -7);
  if (mutated(context, collection.split('.')[0], open ?? 0, end)) return false;
  return arrow.length === 2 && isIdentifier(item) && requiresGate(arrow[1], atom => {
    if (!permissionCall(atom, item, context, at)) return false;
    const [access] = parseCall(atom).args;
    if (access === item || !boundAuthority(caller, access, collection)) return false;
    const binding = localDeclaration(context, access, at);
    return !mutated(context, access, binding?.end ?? open ?? 0, end);
  });
}

function importedComponent(context, name, contexts) {
  for (const {specifier, names} of context.imports) {
    if (!specifier.startsWith('.')) continue;
    const binding = names.map(part => part.split(/\s+as\s+/)).find(parts => parts.at(-1) === name);
    if (!binding) continue;
    const target = path.resolve(path.dirname(context.file), specifier);
    const candidates = contexts.filter(candidate => [target, ...['.tsx', '.jsx', '.ts', '.js', '/index.tsx', '/index.jsx', '/index.ts', '/index.js'].map(suffix => target + suffix)].includes(candidate.file));
    if (candidates.length !== 1) return null;
    const definition = candidates[0].functions.find(fn => fn.name === binding[0] && /\bexport\s*$/.test(candidates[0].mask.slice(0, fn.index)));
    return definition ? { context: candidates[0], definition } : null;
  }
  return null;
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

function renderedTags(context, definition) {
  // Only direct component returns and one local JSX slot are supported. Merely
  // constructing a navigation element inside an unused const is not evidence.
  const returns = [...context.mask.matchAll(/\breturn\s+/g)]
    .filter(match => definition.start < match.index && match.index < definition.end && scopeAt(context.mask, match.index).at(-1) === definition.start)
    .map(match => {
      const start = match.index + match[0].length;
      const expression = splitTopLevel(context.source.slice(start, definition.end), ';')[0];
      return { start, end: start + expression.length, expression: codeMask(expression) };
    });
  return context.tags.filter(tag => definition.start < tag.index && tag.index < definition.end
    && returns.some(result => (result.start <= tag.index && tag.index < result.end)
      || context.declarations.some(declaration => definition.start < declaration.index && declaration.index < tag.index && tag.index < declaration.end && declaration.end < result.start
        && splitTopLevel(declaration.expression, '=>').length === 1
        && (unwrap(declaration.expression).startsWith('<') || splitTopLevel(declaration.expression, '?').length === 2)
        && scopeAt(context.mask, declaration.index).at(-1) === definition.start
        && (new RegExp(`\\{\\s*${esc(declaration.name)}\\s*\\}`).test(result.expression)
          || unwrap(result.expression) === declaration.name))));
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
function workspaceGate(context,tag) {
  if (!navigationProps(tag) || shadowed(context.mask,tag.name)) return false;
  const owner=ownerAt(context, tag.index);
  const props=owner?.params.match(/^\s*\{([^}]+)\}\s*(?::\s*[\w$]+)?\s*$/)?.[1];
  if (!props || !owner.rendered.includes(tag)
    || !platformImport(context,'react-router-dom','useNavigate','useNavigate')
    || shadowed(context.mask,'canUseEntityOperation')) return false;
  const inputs=splitTopLevel(props,',');
  let items = tag.props.get('items');
  if (isIdentifier(items)) {
    const list=localDeclaration(context,items,tag.index);
    if (!list || list.index<owner.start || mutated(context,items,list.end,owner.end)
      || new RegExp(String.raw`\b${esc(items)}\b`).test(context.mask.slice(list.end,tag.index))) return false;
    items=list.expression;
  }
  const filter=items && parseCall(items);
  const collection=filter?.name.slice(0,-7);
  if (!filter?.name.endsWith('.filter') || filter.args.filter(Boolean).length!==1 || !inputs.includes(collection)
    || mutated(context,collection,owner.start,owner.end)) return false;
  const predicate=splitTopLevel(filter.args[0],'=>');
  const item=unwrap(predicate[0]);
  if (predicate.length!==2 || !isIdentifier(item) || !permissionCall(predicate[1],item,context,tag.index)) return false;
  const [access,entity,permission]=parseCall(predicate[1]).args;
  if (!inputs.includes(access) || !boundAuthority(owner, access, collection) || access===item || access===collection || entity!==item+'.key'
    || mutated(context,access,owner.start,owner.end)) return false;
  if (unwrap(permission)==='META_ENTITY_READ'
    && !/^(['"])meta\.entity\.read\1$/.test(localDeclaration(context,'META_ENTITY_READ',tag.index)?.expression)) return false;
  const select=splitTopLevel(tag.props.get('onSelect'),'=>');
  const key=unwrap(select[0]);
  if (select.length!==2 || !isIdentifier(key)) return false;
  const go=parseCall(select[1]);
  if (!go || go.args.length!==1 || !isIdentifier(go.name) || go.name===key
    || localDeclaration(context,go.name,tag.index)?.expression!=='useNavigate()') return false;
  const target=splitTopLevel(go.args[0],'+');
  return target.length===2 && /^(['"])\/(?:[\w-]+\/)+\1$/.test(target[0]) &&
    (target[1]===key || (target[1]==='encodeURIComponent('+key+')' && !shadowed(context.mask,'encodeURIComponent')));
}

export function navigationEvidence(entries) {
  const unverified = [];
  const contexts = entries.map(entry => {
    const view = entry.surfaces ?? rowSurfaces(stripComments(entry.source));
    return { ...view, file: path.resolve(entry.file), functions: functions(view) };
  });
  // Check every caller of a forwarding component. Its internal JSX consumes
  // parameters and is accounted for at each call site, never as a second root.
  const forwarded = new Set();
  const evidence = new Map();
  const missing = new Map();
  for (const context of contexts) {
    for (const tag of context.tags) {
      if (context.grids.some(grid=>grid.index===tag.index)) {
        const verified=workspaceGate(context,tag);
        if (!verified) {
          unverified.push({file:context.file,line:context.source.slice(0,tag.index).split('\n').length,props:['items','onSelect']});
        }
        evidence.set(tag,verified);
        continue;
      }
      const owner = ownerAt(context, tag.index);
      if (owner && !owner.rendered.includes(tag)) continue;
      let proof;
      if (isNavigation(tag.name)) {
        if (!tag.uncertain && ![...tag.props.keys()].some(prop => collectionProps.has(prop) || ['visible', 'enabled'].includes(prop))) continue;
        const collections = [...tag.props].filter(([prop]) => collectionProps.has(prop));
        const unresolved = collections.filter(([,value]) => !collectionProof(context,value,tag.index));
        if (unresolved.length && unresolved.length < collections.length) {
          unverified.push({file: context.file, line: context.source.slice(0,tag.index).split('\n').length,
            props: unresolved.map(([prop]) => prop)});
          evidence.set(tag,false);
          continue;
        }
        proof = !tag.uncertain && (collections.length
          ? !unresolved.length
          : ['visible', 'enabled'].some(prop => tag.props.get(prop) && gateProof(context, tag.props.get(prop), tag.index)));
      } else {
        const local = context.functions.find(fn => fn.name === tag.name && containsScope(scopeAt(context.mask, fn.index), scopeAt(context.mask, tag.index)));
        const target = local ? { context, definition: local } : importedComponent(context, tag.name, contexts);
        if (!target) continue;
        const consumed = renderedNavigation(target.definition);
        if (!consumed.length) continue;
        for (const consumer of consumed) forwarded.add(consumer);
        const props = forwardedProps(target.context, target.definition, consumed);
        proof = !tag.uncertain && props.length > 0 && props.every(prop => collectionProof(context, tag.props.get(prop), tag.index));
      }
      evidence.set(tag, Boolean(proof));
      if (!proof) missing.set(tag,{file:context.file,line:context.source.slice(0,tag.index).split('\n').length});
    }
  }
  const roots = [...evidence.keys()].filter(tag => !forwarded.has(tag));
  const verified = !unverified.length && roots.length > 0 && roots.every(tag=>evidence.get(tag));
  const missingGates=roots.filter(tag=>missing.has(tag)).map(tag=>missing.get(tag));
  return {verified, unverified, hasEntries:evidence.size > 0, missingGates};
}
