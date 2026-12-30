import { projectionExpression } from './principal-projection.mjs';
import { verifyIamBinding } from './principal-filter-conformance.mjs';
import assert from 'node:assert/strict';
import { createChallenges, observeRecord, observeReceipt, verifyPlannedCreates } from './fixed-service-create.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { closingIndex, escapePattern, splitTopLevel, stripComments } from './permission-source-expressions.mjs';
import { jsxTags, mutated, scopeAt } from './permission-source-bindings.mjs';
import { cataloguePaths, comparisonPaths, localPath, replacementPath, routeLiteral, routeUnits, sessionPath } from './fixed-route-bindings.mjs';

import { liveTable, observeFixedRows } from './fixed-service-rows.mjs';

const principal = '/app/principal/permission';
const iam = '/api/make/iam/v1/principal/permission';
const schema = '/make/meta/v1/schema';
const appKey = c => c.context.appKey ?? c.context.appId;
const appScope = c => 'make://'+c.context.tenantId+'/meta/app/'+appKey(c);

// No self-reported feature flags. Check both the mounted Express 4 routes and the source.
export function fixedSurface(app, sources) {
  const stack = app?._router?.stack;
  assert.ok(Array.isArray(stack) && sources.length, 'mounted routes and source required');
  const routes = stack.filter(layer => layer.route).map(layer => layer.route);
  assert.ok(routes.some(r => r.methods.get) && routes.some(r => r.methods.post), 'incomplete route inventory');
  assert.ok(!stack.some(layer => layer.name === 'router' || layer.handle?.stack), 'nested routers require review');
  const paths = routes.flatMap(route => route.path);
  const source = sources.map(stripComments).join('\n');
  const dynamic = /(?:\/(?:objects?|entities)\/[:$*]|[/'"\x60]:(?:object|entity)(?:Key|Id)?\b|\buseParams\s*\(|\.?\bget\s*\(\s*['"](?:entity|object)(?:Key|Id)['"])/iu;
  const deletion = /\b(?:onDelete\w*|(?:delete|remove)Records?\w*|\w*DeleteResources?)\b|['"\x60]delete['"\x60]|\w*(?:app|router|api|client|gateway|http|axios|service|sdk)\s*\.\s*delete\s*\(|\.\s*delete\s*\(\s*['"\x60]\//iu;
  const bounded = paths.every(p => typeof p === 'string' && !dynamic.test(p) && !/[*?()]|:(?!id\b)/u.test(p));
  return {
    fixed: bounded && !dynamic.test(source),
    noDelete: bounded && routes.every(route => Object.keys(route.methods).every(method => /^(?:get|post|put|patch|head)$/u.test(method))) && !deletion.test(source),
  };
}

// An unconstrained parameter must never be covered by a single arbitrary
// example. Expand only an immediate whitelist or a guarded static catalogue.
function enumeratedPaths(units,unit,match,path) {
  const {text,mask}=unit;
  const result = mask.slice(0,match.index).match(/\bconst\s+(\w+)\s*=\s*$/)?.[1];
  const start = match.index + match[0].lastIndexOf('(');
  const end = closingIndex(text,start);
  const args = splitTopLevel(text.slice(start+1,end),',');
  const input=args[1];
  assert.ok(result && end>start && args.length===2 &&
    /^\/(?:[\w-]+\/)*:type(?:\/[\w-]+)*$/.test(path),'unbounded route parameter');
  if(input!=='pathname'){
    const open=scopeAt(mask,match.index).at(-1);
    const param=mask.slice(0,open).match(/\bfunction\s+\w+\s*\(\s*([A-Za-z_]\w*)\s*\)\s*$/)?.[1];
    assert.ok(open!==undefined && param===input && !mutated(unit,input,open,closingIndex(text,open)),
      'unverified route input');
  }
  const name = escapePattern(result);
  const guard = new RegExp(String.raw`^\s*;\s*if\s*\(\s*!\s*${name}\s*\|\|\s*!\s*\[([^\]]+)\]\.includes\(\s*${name}\.params\.type\s*\)\s*\)\s*return\s+null\s*;`);
  const values = guard.exec(text.slice(end+1))?.[1];
  if(!values)return cataloguePaths(units,unit,path,name,end,input);
  return splitTopLevel(values,',').map(value=>{
    const key = value.match(/^(['"])([\w-]+)\1$/)?.[2];
    assert.ok(key,'nonliteral route parameter');
    return path.replace(':type',key);
  });
}

function routePaths(units,unit,imports) {
  const {text,mask}=unit;
  const paths = [];
  // A comma alone cannot distinguish an object member from an argument.
  const members = new Set();
  const containers = [];
  for (const match of mask.matchAll(/[()\[\]{}]|\bpath\b/g)) {
    const token = match[0];
    if (token==='path') {
      if (containers.at(-1)==='{') members.add(match.index);
    } else if ('{[('.includes(token)) containers.push(token);
    else containers.pop();
  }
  if (/\b(?:routes?|create\w*Router|useRoutes)\b|(?:element|Component|loader|children)\s*:/.test(mask)) {
    const shorthand = /(?:\{|,)\s*path\s*(?=,|\})/g;
    for (const site of mask.matchAll(shorthand)) {
      if (!members.has(site.index+site[0].indexOf('path'))) continue;
      if (/\b(?:import|export)\s*$/.test(mask.slice(0,site.index))) continue;
      if(sessionPath(mask,scopeAt(mask,site.index+site[0].indexOf('path')).at(-1)))continue;
      assert.fail('shorthand route requires independent verification');
    }
  }
  const add = (path,match) => {
    assert.ok(path,'computed route requires independent verification');
    if (path.includes(':type') && match?.[0].startsWith('matchPath')) paths.push(...enumeratedPaths(units,unit,match,path));
    else {
      assert.ok(!/(?:^|\/):(?!id(?:\/|$))/.test(path),'unbounded route parameter');
      paths.push(path);
    }
  };
  const tags=jsxTags(text,mask);
  for (const tag of tags.filter(tag=>/Route$/.test(tag.name))) {
    assert.ok(!tag.uncertain,'computed route requires independent verification');
    if (!tag.props.has('path')) continue;
    const literal = tag.props.get('path') ?? tag.literals.get('path');
    add(literal?.match(/^(['"\x60])([^'"\x60]+)\1$/)?.[2]);
  }
  const starts = mask.matchAll(/(?:\bpathname\s*[!=]==?|\bmatchPath\s*\(|\bpath\s*:|\.\s*path\s*=(?!=|>))\s*/gu);
  for (const m of starts) {
    if (/^path\s*:/.test(m[0]) && (!members.has(m.index) || /\b(?:const|let|var)\s*$/.test(mask.slice(0,m.index)))) continue;
    const value = text.slice(m.index+m[0].length);
    if (/^path\s*:/.test(m[0]) && localPath(unit,tags,scopeAt(mask,m.index).at(-1),m.index))continue;
    if (m[0].startsWith('.')) {
      const path=replacementPath(unit,m.index);
      if(path){add(path);continue}
    }
    const path = value.match(/^(['"\x60])([^'"\x60]+)\1(?=\s*(?:[,;)}\/>]|$))/u)?.[2];
    // Only a standalone asset descriptor with no routing attributes or
    // consumer can be excluded. Inline route arrays remain in the inventory.
    if (/^path\s*:/.test(m[0]) && path && /^\/[^?*:$]+[.][\w]+$/.test(path)
      && /^\s*_\s*,?\s*\}/.test(mask.slice(m.index+m[0].length))) {
      const binding = mask.slice(0,m.index).match(/\bconst\s+(\w+)\s*=\s*\{\s*$/)?.[1];
      if (binding && !imports.has(binding) && !imports.has('*')
        && !new RegExp(String.raw`\b${escapePattern(binding)}\b`).test(mask.slice(m.index))) continue;
    }
    const comparison=/^pathname/.test(m[0]);
    const literal=comparison?value.match(/^(['"\x60])([^'"\x60]+)\1(?=\s*(?:&&|\|\||\?(?![?.])))/)?.[2]:undefined;
    if(comparison&&!literal&&!path){
      const choices=comparisonPaths(unit,m.index,value);
      if(choices){for(const choice of choices)add(choice,m);continue;}
    }
    try {
      const route=path??literal??(comparison||/^path\s*:/.test(m[0])?routeLiteral(units,unit,value,comparison,m.index):undefined);
      add(route,m);
    } catch (error) {
      error.site={file:unit.file,line:text.slice(0,m.index).split('\n').length};
      throw error;
    }
  }
  for (const m of text.matchAll(/(['"])path\1\s*:\s*/g)) {
    if (mask[m.index]==='_' && /^\s*:\s*$/.test(mask.slice(m.index+6,m.index+m[0].length))) {
      add(text.slice(m.index+m[0].length).match(/^(['"\x60])([^'"\x60]+)\1(?=\s*[,}])/)?.[2]);
    }
  }
  for (const m of mask.matchAll(/\b_\s*[!=]==?\s*(?:\w+\.)*pathname\b/g)) {
    add(text.slice(m.index).match(/^(['"\x60])([^'"\x60]+)\1/)?.[2]);
  }
  return paths;
}

export function verifyRouteCoverage(sources, pages, pageFiles) {
  const units=routeUnits(sources,pageFiles);
  const imports = new Set();
  for (const {mask} of units) {
    for (const [,names] of mask.matchAll(/\b(?:import|export)\s*\{([^}]+)\}\s*from\b/g)) {
      for (const name of names.split(',')) imports.add(name.trim().split(/\s+/)[0]);
    }
    if (/\b(?:import|export)\s*\*/.test(mask) && /\b(?:routes?|create\w*Router|useRoutes)\b/.test(mask)) imports.add('*');
  }
  const paths = units.flatMap(unit=>routePaths(units,unit,imports));
  assert.ok(paths.some(p=>p!=='*' && p!=='/'),'no verifiable fixed routes');
  const declared = new Set(paths);
  const matched = new Set(['/']);
  for (const path of declared) {
    if (path === '*') continue; // Router shell. The concrete pathname branches are checked below.
    const parts = path.split('/');
    const covered = pages.filter(page=>{
      const pathname = page.split('?')[0];
      if (pathname !== path && declared.has(pathname)) return false;
      const values = pathname.split('/');
      return values.length === parts.length && parts.every((part,i)=>
        part === ':id' ? Boolean(values[i]) : part === values[i]);
    });
    assert.ok(covered.length && !/\$\{/u.test(path),'untested route '+path);
    for (const page of covered) matched.add(page);
  }
  assert.ok(pages.every(page=>matched.has(page)),'sample missing from production routes');
}

// Read-only contracts, keyed by operation. SDK and mounted Service paths
// describe the same call. Keep the earlier approval adapter names compatible.
const workflowReads = new Map([
  ['/app/bpm/tasks/query','list'], ['/app/bpm/process/query','list'],
  ['/app/bpm/tasks/form','task'], ['/app/bpm/process/form','instance'],
  ['/app/approvals/query','list'], ['/app/approvals/task','task'], ['/app/approvals/instance','instance'],
]);
const sdkPath = path => path?.replace(/^\/api\/make(?=\/app\/)/,'');
const workflowOperation = query => workflowReads.get(sdkPath(query));

export function workflowBindings(c) {
  const routes = c.workflow ?? [];
  assert.ok(Array.isArray(routes));
  const business = [c.list,c.other,c.form,...(c.forms??[]),...(c.details??[]),...(c.resources??[]).map(r=>r.path)];
  for (const {path,query} of routes) {
    const op = /^\/bpm\/tasks\/[\w-]+\/[\w-]+$/.test(path) ? 'task'
      : /^\/bpm\/instances\/[\w-]+$/.test(path) ? 'instance'
      : /^\/(?!bpm\/(?:tasks|instances)\b)[\w-]+(?:\/[\w-]+)*$/.test(path) ? 'list' : null;
    assert.ok(op && workflowOperation(query)===op && !business.includes(path) &&
      ![c.create,c.query,c.capabilities].some(value=>sdkPath(value)===sdkPath(query)),'unknown workflow read');
  }
  return routes;
}

function verifyServiceRoutes(app,c) {
  const routes = app._router.stack.filter(layer=>layer.route).map(layer=>layer.route);
  for (const [method,path] of [['get',principal],['get',c.capabilities],['post',c.query],['post',c.create],...workflowBindings(c).map(w=>['post',w.query])]) {
    assert.ok(routes.some(route=>route.methods[method] && [route.path].flat().some(candidate=>
      candidate===path || candidate==='/api/make'+sdkPath(path))), 'unmounted Service route');
  }
}

export function verifyGateway(trace) {
  for (const path of [iam, schema]) {
    const calls = trace.filter(item => item.path === path);
    assert.ok(calls.length > 0 && calls.every(c => c.target === 'MakeService.GetResource'), 'missing or incorrect gateway request '+path);
  }
}

export function verifyCreate(calls, input, contract, site) {
  assert.equal(calls.length, 1, 'expected exactly one create');
  const [{path, body, stack}] = calls;
  assert.equal(path, contract.create);
  assert.deepEqual(Object.keys(body).sort(), [...contract.envelope].sort(), 'unexpected create envelope');
  assert.deepEqual(body[contract.property], input, 'outgoing create fields differ');
  assert.ok(executed(stack,site), 'create site was not executed');
}

function executed(stack,site) {
  const locations = [...new Set([site.file,realpathSync(site.file)])].flatMap(file=>[file,pathToFileURL(file).href]);
  return locations.some(file => stack.split('\n').some(frame =>
    ['(', ' '].some(prefix => frame.includes(prefix+file+':'+site.line+':'))));
}

const menuLinks=root=>observedLinks([...root.querySelectorAll('nav a')].map(a=>a.getAttribute('href')));

// Compare only observations of the same grant challenge. A href cannot prove static coverage.
function sameMenu(menus,state,links) {
  if(menus.has(state)) assert.deepEqual(links,menus.get(state),'inconsistent navigation: '+state);
  else menus.set(state,links);
}

export function verifyDeniedPage(root, name, visible, ...blocked) {
  assert.ok(root.querySelector('header')?.textContent.includes(name), 'identity lost');
  const links = menuLinks(root);
  assert.ok(links.has(visible) && blocked.every(path=>!links.has(path)), 'navigation does not match grants');
  assert.ok(root.querySelector('[data-scope="resource"]'), 'missing resource denial');
  assert.ok(!root.querySelector('main h1, main table, main form, main textarea, main input, [role=dialog]'), 'protected content retained');
  return links;
}

function checkDenied(root,context,c,visible,...blocked) {
  assert.ok(!root.querySelector(c.editor),'editor retained on denied route');
  if(c.rowTable) assert.equal(root.querySelectorAll('#'+c.rowTable.id).length,0,'row table retained on denied route');
  if(visible!==undefined) return verifyDeniedPage(root,context.name,visible,...blocked);
  assert.ok(root.querySelector('[data-scope="app"]') && !root.querySelector('nav,form'));
}

// Independent expected wire format for hosts using a literal "in" filter
// expanded over every wildcard position. This does not prove IAM equivalence.
function expectedProjection(projection,expression) {
  if (projection === undefined) return expression;
  assert.equal(expression,undefined,'ambiguous permission projection');
  assert.ok(projection && Object.keys(projection).length===1 &&
    Object.hasOwn(projection,'keys'),'invalid permission projection');
  return projectionExpression(projection.keys);
}

function monitor(c,expression) {
  const trace = [];
  const control = {trim:false, trace};
  const projection = c.permissionProjection;
  const expected = {scope:appScope(c)};
  const requested = expectedProjection(projection,expression);
  if (projection) control.projectionKeys = [...projection.keys];
  if (requested) expected.filter={expression:requested};
  control.intercept = transport => async (url, init) => {
    const endpoint=new URL(url), path=endpoint.pathname;
    const headers=new Headers(init.headers);
    if (control.scopeProbe) return control.scopeProbe(endpoint,init,headers,new Error().stack);
    const event={path,method:init.method,target:headers.get('X-Make-Target')};
    trace.push(event);
    if (c.createPlan) observeRecord(control,event,init);
    if (path===iam || path===schema) {
      assert.equal(init.method,'POST');
      assert.equal(event.target,'MakeService.GetResource');
      if (path===iam) {
        verifyIamBinding(endpoint,headers,expected.scope);
        assert.deepEqual(JSON.parse(init.body),expected,'unexpected IAM payload');
        if (projection !== undefined) control.projectionObserved = true;
      }
    }
    const response = await transport(url, init);
    if (path===iam || path===schema) {
      if (response.ok && (await response.clone().json())?.code===200) event.confirmedAt=trace.length;
    }
    if (c.createPlan) await observeReceipt(control,event,response,c.entity);
    if (path===iam && control.denyRead) {
      return Response.json(deny(await response.json(),c,c.entity,'data.record.read'),{status:response.status});
    }
    if (path !== schema || !control.trim) return response;
    const value = await response.json();
    const {entity,requiredField}=control.challenge??c;
    const props = value.data.entities.find(e => e.key === entity).properties;
    assert.ok(props.fields.some(f => f.key === requiredField));
    assert.ok(props.createFields.some(f => f.key === requiredField));
    props.createFields = props.createFields.filter(f => f.key !== requiredField);
    return Response.json(value, {status:response.status});
  };
  return control;
}

// Auth context and Workflow binding are independent reads, never proof of IAM or Schema.
const identityRead = call=>call.method==='GET' && call.path==='/make/auth/current-context' && call.target===null;
const bindingRead = call=>call.method==='POST' && call.path==='/make/workflow/v1/bpm-entity-definitions' &&
  call.target==='MakeService.GetResource';
function noWrites(trace) {
  assert.ok(trace.every(call=>identityRead(call)||bindingRead(call)||
    (call.method==='POST' && call.target==='MakeService.GetResource' && [iam,schema].includes(call.path))),
    'unexpected gateway operation');
}

export function verifyEndpointCalls(calls,forPrincipal,handoff) {
  noWrites(calls);
  assert.ok(calls.filter(identityRead).length<=1 && calls.filter(bindingRead).length<=(forPrincipal?0:1),
    'duplicate or misplaced auxiliary request');
  const core=calls.filter(call=>!identityRead(call)&&!bindingRead(call));
  if(forPrincipal)return verifyIam(core);
  if(handoff){
    assert.deepEqual(core.map(call=>call.path),[schema],'capability must reuse the page IAM response');
  }else{
    verifyGateway(core);
    assert.equal(core.length,2,'duplicate or unexpected capability request');
  }
}

// Only the values emitted for this request may cross the UI / Service boundary.
function handoffHeaders(c,init) {
  if (!c.pageHandoff) return;
  const {header}=c.pageHandoff;
  const headers=new Headers(init?.headers);
  const epoch=headers.get(header), log=headers.get('X-Log-Id'), parent=headers.get('traceparent');
  assert.match(epoch,/^[a-f0-9]{32}$/,'missing page identity');
  assert.match(log,/^(?!0{32})[a-f0-9]{32}$/,'missing log identity');
  const span=/^00-([a-f0-9]{32})-(?!0{16})[a-f0-9]{16}-[a-f0-9]{2}$/.exec(parent);
  assert.equal(span?.[1],log,'inconsistent request trace');
  return {[header]:epoch,'X-Log-Id':log,traceparent:parent};
}

// A different endpoint or a previous generation cannot supply this evidence.
async function readEndpoint(service,c,control,path,headers) {
  const start = control.trace.length;
  const response = await service.request('GET',path,undefined,headers);
  assert.equal(response.status,200,'permission or capability endpoint failed');
  const value = await response.json();
  const calls = control.trace.slice(start);
  verifyEndpointCalls(calls,path===principal,!!headers);
  if (path===principal) {
    assert.equal(value.code,200);
    assert.ok(Array.isArray(value.data.permissions) && value.data.permissions.length);
    assert.equal(value.data.principal,'user:'+c.context.userId);
    assert.equal(value.data.scope,appScope(c));
    if (control.denyRead) assert.deepEqual(value.data.permissions[0],denial(c,c.entity,'data.record.read'),
      'read denial missing from principal response');
  } else {
    assert.equal(value.read,!control.denyRead,'read capability did not follow current IAM');
    assert.equal(value.create,!control.trim && !(control.denyRead && c.createRequiresRead),
      'create capability did not follow independent createFields and declared read dependency');
  }
  return value;
}

export async function readAccess(service,host,control,trim,mount) {
  const c=host.contract;
  control.trim = trim;
  if (!c.pageHandoff) {
    const grant = await readEndpoint(service,c,control,principal);
    const caps = await readEndpoint(service,c,control,c.capabilities);
    return {grant,caps};
  }
  // A page-scoped handoff cannot be rehearsed with runner-generated headers.
  const snapshot={};
  const list=listInteraction(host);
  await mount(c.list,async (url,init)=>{
    const key=url===principal?'grant':'caps';
    snapshot[key]=await readEndpoint(service,c,control,url,handoffHeaders(c,init));
    return snapshot;
  },async (page,reads,business)=>{
    await until(page,()=>list.markers.length>0,'page access did not complete');
    assert.deepEqual(reads,[principal,c.capabilities]);
    await list.verify(business);
  },list.query);
  return snapshot;
}

function verifyIam(calls) {
  assert.ok(calls.length===1 && calls[0].path===iam && calls[0].target==='MakeService.GetResource',
    'principal endpoint did not use the required IAM target');
}

function detailInputs(input,children,extra){
  const rows=input[children];
  return rows.map((row,i)=>({...input,[children]:rows.with(i,{...row,...extra})}));
}

export function forbiddenInputs(input, children) {
  return ['ownerId','tenant_id'].flatMap(field => {
    const extra = {[field]:randomUUID()};
    return [{...input,...extra}, ...detailInputs(input,children,extra)];
  });
}

async function checkWrites(host, service, control, site) {
  const c = host.contract;
  const input = {...structuredClone(c.sample), [c.text]:randomUUID()};
  const granted = {create:true,editLines:true};
  const calls = [];
  const sdk = {post:async (path,body) => {
    calls.push({path,body:structuredClone(body),stack:new Error().stack});
    return {id:'44',revision:1,[c.property]:input};
  }};
  assert.equal(await host.submit(structuredClone(input),sdk,granted,c.context),true,'positive create failed');
  verifyCreate(calls,input,c,site);
  const envelope = calls[0].body;
  calls.length = 0;
  assert.ok(Array.isArray(input[c.children]) && input[c.children].length,'missing detail sample');
  const malformed = forbiddenInputs(input,c.children);
  for (const [data,rights] of [
    [input,{...granted,create:false}], [input,{...granted,editLines:false}],
    ...malformed.map(data => [data,granted]),
    ...c.links.flatMap(field => detailInputs(input,c.children,{[field]:['123']}).map(data=>[data,granted])),
  ]) {
    assert.equal(await host.submit(structuredClone(data),sdk,rights,c.context),false,'unauthorized create accepted');
    assert.equal(calls.length,0,'unauthorized create reached the SDK');
  }
  const start = control.trace.length;
  for (const data of malformed) {
    const response = await service.request('POST',c.create,structuredClone({...envelope,[c.property]:data}));
    assert.ok([400,422].includes(response.status),'unexpected fields accepted by Service');
  }
  noWrites(control.trace.slice(start));
  for (const challenge of createChallenges(c)) {
    control.challenge = challenge;
    const beforeDenied = control.trace.length;
    const denied = await service.request('POST',c.create,structuredClone(envelope));
    assert.equal(denied.status,403,'trimmed createFields did not block direct submission');
    verifyGateway(control.trace.slice(beforeDenied));
    noWrites(control.trace.slice(beforeDenied));
  }
  control.challenge = undefined;
  control.trim = false;
  if (c.createRequiresRead) {
    assert.ok(c.createPlan?.length>1,'dependent create requires a multi-object plan');
    control.denyRead=true;
    const begin=control.trace.length;
    const rejected=await service.request('POST',c.create,structuredClone(envelope));
    control.denyRead=false;
    assert.equal(rejected.status,403,'dependent create accepted without record read');
    verifyGateway(control.trace.slice(begin));
    noWrites(control.trace.slice(begin));
  }
  const resume = control.trace.length;
  const saved = await service.request('POST',c.create,structuredClone(envelope));
  assert.equal(saved.status,200,'create failed after restoring createFields');
  const receipt = await saved.json();
  assert.deepEqual(receipt[c.property],input);
  const writes = control.trace.slice(resume);
  const firstCreate = writes.findIndex(row=>row.target==='MakeService.CreateResource');
  // A subsequent read-back or an in-flight check cannot authorize the first write.
  verifyGateway(writes.filter(row=>row.confirmedAt<=resume+firstCreate));
  if (c.createPlan) noWrites(verifyPlannedCreates(c,envelope,receipt,writes));
  else {
    const isCreate = row => row.target === 'MakeService.CreateResource';
    assert.equal(writes.filter(isCreate).length,1,'expected one production create');
    noWrites(writes.filter(row=>!isCreate(row)));
  }
  return structuredClone(envelope);
}

function denial(c,entity,key) {
  return {permissionKey:key,effect:'deny',fieldAccess:{},
    resource:'make://'+c.context.tenantId+'/*/app/'+appKey(c)+'/entity/'+entity};
}
function deny(grant,c,entity,key) {
  const result = structuredClone(grant);
  result.data.permissions.unshift(denial(c,entity,key));
  return result;
}

async function until(page,predicate,message) {
  for (let retry=0; retry<80; retry++) {
    if (predicate()) return;
    await page.flush();
  }
  assert.fail(message);
}

const readDenial = c => c.listRequiresRead ? {visible:c.other,blocked:c.list} : {visible:c.list};
function verifyReadDenial(root,context,c) {
  const {visible,blocked}=readDenial(c);
  const dependent=c.createRequiresRead ? [c.form,...(c.forms??[])] : [];
  const links=checkDenied(root,context,c,visible,blocked,...dependent);
  assert.ok(links.has(c.other),'authorized navigation missing');
  return links;
}

function checkDeniedList(root,context,c,menus,marker,table) {
  sameMenu(menus,'latched',verifyReadDenial(root,context,c));
  table?.denied(root);
  assert.ok(!root.textContent.includes(marker) && !root.querySelector(c.filter),'stale list after 403');
}

export function deniedRoutes(c,full,trimmed) {
  const denied = (entity,key='meta.entity.read') => ({...full,grant:deny(full.grant,c,entity,key)});
  const nav=readDenial(c);
  const forms=[c.form,...(c.forms??[])];
  const entityDenied={state:'entity',visible:c.other,blocked:c.list,alsoBlocked:[...c.details,...forms],access:denied(c.entity)};
  return [
    ...[c.list,...c.details,...forms].map(path=>({path,...entityDenied})),
    ...[c.list,...c.details].map(path=>({path,state:'iam-read',...nav,access:denied(c.entity,'data.record.read')})),
    ...[...(c.resources??[]),{path:c.other,entity:c.otherEntity}].map(({path,entity})=>({
      path,visible:c.list,blocked:path,access:denied(entity),sibling:entity!==c.entity,
    })),
    ...forms.flatMap(path=>[
      {path,state:'trimmed',visible:c.list,blocked:path,access:trimmed},
      {path,state:'create',visible:c.list,blocked:path,access:denied(c.entity,'data.record.create')},
    ]),
  ];
}

export function pageMount(mountUi,c,context) {
  const epochs=new Set();
  return async (path,access,check,query,workflowQuery,viewport) => {
    let epoch;
    const checkEpoch=init=>{
      if (!c.pageHandoff) return;
      const current=new Headers(init?.headers).get(c.pageHandoff.header);
      if(!epoch){
        assert.match(current,/^[a-f0-9]{32}$/,'missing page identity');
        assert.ok(!epochs.has(current),'page identity reused across mounts');
        epoch=current;
        epochs.add(current);
      } else assert.equal(current,epoch,'page identity changed during handoff');
    };
    const reads = [], business = [];
    // A mounted page may catch a rejected request. Keep its failure for the verifier.
    let pending = false, ready = false, valid = true;
    const unexpected = async () => {
      valid = false;
      throw new Error('unexpected business request');
    };
    const api = {
      put:unexpected, patch:unexpected, delete:unexpected, request:unexpected,
      async get(url,init) {
        if (url === principal || url === c.capabilities) {
          if (pending || url !== (reads.length%2 ? c.capabilities : principal)) valid = false;
          pending = true;
          ready = false;
          reads.push(url);
          checkEpoch(init);
          const current = await access(url,init);
          pending = false;
          ready = url === c.capabilities;
          return structuredClone(url === principal ? current.grant : current.caps);
        }
        business.push(url);
        return unexpected();
      },
      async post(url,body,init) {
        business.push(url);
        if (workflowQuery && url===workflowQuery && business.length===1 && !pending && reads.length===1 && reads[0]===principal) {
          // Observe dispatch only. The workflow contract verifies the response and its authorization.
          return new Promise(()=>{});
        }
        if (!workflowQuery && ready && !pending && query && url === c.query) return query(body);
        return unexpected();
      },
    };
    const page = await mountUi(path,api,context,viewport);
    try {
      await page.flush();
      const recheck = await check(page,reads,business);
      const count = reads.length + business.length;
      await page.flush();
      assert.equal(reads.length + business.length,count,'unexpected late request');
      assert.ok(valid && !pending,'unexpected request method, route or incomplete access checks');
      // A late render can restore old rows or links without issuing another request.
      if (typeof recheck === 'function') recheck();
    } finally { await page.unmount(); }
  };
}

// Compare actual JSON within one interaction. Only row responses carry a marker.
// Verify outside the request so a host catching an error cannot hide a retry.
function listInteraction(host,{marker,narrowed=false,deny=false}={}) {
  const requests=[],markers=[],pending=[];
  let closed=false,valid=true,completed=0;
  return {
    markers,
    query(body) {
      const json=JSON.stringify(body);
      const payload=json===undefined ? undefined : JSON.parse(json);
      if(closed || requests.some(other=>isDeepStrictEqual(payload,other)))valid=false;
      requests.push(payload);
      const id=marker??randomUUID();
      const finish=response=>{
        const row=JSON.stringify(response)?.includes(id);
        completed++;
        if(!row)return response;
        markers.push(id);
        if(!deny)return response;
        queueMicrotask(()=>{closed=true;});
        throw {status:403,payload:{code:'PERMISSION_DENIED'}};
      };
      const page=host.rowPage(id,{narrowed,body:structuredClone(payload)});
      if(typeof page?.then!=='function')return finish(page);
      const result=Promise.resolve(page).then(finish);
      pending.push(result);
      return result;
    },
    async verify(business,rows=1) {
      // A parallel summary can finish after the UI has received the list 403.
      // Only classified results count, including our own deliberate denial.
      if(pending.length)await Promise.allSettled(pending);
      assert.ok(valid,'duplicate query or retry after denial');
      assert.deepEqual(business,requests.map(()=>host.contract.query),'unexpected protected request');
      assert.equal(completed,requests.length,'incomplete query response');
      assert.equal(markers.length,rows,'unexpected list count');
    },
  };
}

function throughFinalFlush(verify) {
  verify();
  return verify;
}

async function checkSiblingList(host,mount,access,links,desktop,checkRows) {
  const c=host.contract;
  const markers=[];
  let visible,list=listInteraction(host);
  await mount(c.list,()=>access,async(page,reads,business)=>{
    const {root}=page;
    const table=desktop && c.rowTable;
    const row=()=>table && root.querySelector('#'+table.id+' canvas') && liveTable(root,table).row;
    const rendered=()=>table ? Object.values(row() || {}) : root.textContent;
    const checkVisible=()=>{
      const content=root.textContent+(table ? JSON.stringify(row()) : '');
      assert.ok(visible && rendered().includes(visible) &&
        markers.every(marker=>marker===visible || !content.includes(marker)),'stale row after successful read');
      assert.deepEqual(menuLinks(root),links,'inconsistent sibling navigation');
    };
    for(const step of checkRows ? ['list','filter','return'] : ['list']) {
      const start=step==='list' ? 0 : business.length;
      if(step!=='list')list=listInteraction(host,{narrowed:true});
      if(step==='filter')await page.click(root.querySelector(c.filter));
      if(step==='return')await page.navigate(c.list);
      await page.flush();
      const current=()=>list.markers[0] ?? (step==='return' ? visible : undefined);
      await until(page,()=>current() && rendered().includes(current()),'current list row missing');
      markers.push(...list.markers);
      visible=current();
      // A later summary must not hide stale fields in the first visible row.
      checkVisible();
      await list.verify(business.slice(start),step==='return' && !list.markers.length ? 0 : 1);
      checkVisible();
      assert.deepEqual(reads,[principal,c.capabilities]);
    }
    return checkVisible;
  },body=>list.query(body));
}

async function checkRoutes(host,mount,context,full,trimmed,menus,desktop) {
  const c=host.contract;
  for (const {path,state=path,visible,blocked,alsoBlocked=[],access,sibling} of deniedRoutes(c,full,trimmed)) {
    await mount(path,()=>access,(page,reads,business)=>throughFinalFlush(()=>{
      sameMenu(menus,state,checkDenied(page.root,context,c,visible,blocked,...alsoBlocked));
      assert.deepEqual(reads,[principal,c.capabilities]);
      assert.deepEqual(business,[],'denied route requested business data');
    }));
    if(sibling)await checkSiblingList(host,mount,access,menus.get(state),desktop,path===c.other);
  }
  const empty = structuredClone(full);
  empty.grant.data.permissions = [];
  await mount('/',()=>empty,(page,reads,business)=>throughFinalFlush(()=>{
    checkDenied(page.root,context,c);
    assert.deepEqual(reads,[principal]);
    assert.deepEqual(business,[]);
  }));
  const workflow=workflowBindings(c);
  const independent=new Set(['/',...workflow.map(route=>route.path)]);
  for(const {path,query} of workflow) {
    await mount(path,()=>empty,async(page,reads,business)=>{
      await until(page,()=>business.length>0,'independent workflow query missing');
      assert.deepEqual(reads,[principal]);
      assert.deepEqual(business,[query]);
      return throughFinalFlush(()=>{
        assert.ok(!page.root.querySelector(c.editor),'unexpected draft editor on workflow route');
        for(const link of menuLinks(page.root))assert.ok(independent.has(link),'business link without business grants');
      });
    },undefined,query);
  }
  // Exercise the IAM denial both alone and with the corresponding Service decision.
  const deniedRead = {...full,grant:deny(full.grant,c,c.entity,'data.record.read')};
  const withoutRead = {...deniedRead,caps:{...full.caps,read:false,create:!c.createRequiresRead}};
  for (const form of [c.form,...(c.forms??[])]) for (const [state,access] of [['full',full],['iam-read',deniedRead],['no-read',withoutRead]]) {
    await mount(form,()=>access,async(page,reads,business)=>{
      const denied=access!==full && c.createRequiresRead;
      if(!denied)await until(page,()=>page.root.querySelector(c.editor),'independently authorized form did not appear');
      assert.deepEqual(reads,[principal,c.capabilities]);
      assert.deepEqual(business,[]);
      return throughFinalFlush(()=>sameMenu(menus,state,denied?verifyReadDenial(page.root,context,c):menuLinks(page.root)));
    });
  }
}

async function checkPages(host,mount,context,service,control,full,trimmed) {
  const c=host.contract;
  const menus=new Map();
  for(const desktop of c.rowTable?[false,true]:[false]){
    const render=desktop ? (path,access,check,query,workflow)=>mount(path,access,check,query,workflow,{desktop}) : mount;
    await checkRoutes(host,render,context,full,trimmed,menus,desktop);
    for(const revoked of [true,false]){
      if(c.recovery==='reload') await checkPageReload(host,service,control,full,context,render,revoked,desktop,menus);
      else await checkRefresh(host,service,control,full,context,render,revoked,menus);
    }
    await checkSiblingList(host,render,full,menus.get('full'),desktop,true);
  }
  // A consistent omission on both devices is only visible against the granted menu.
  const retain=(path,states)=>{
    if(menus.get('full').has(path)) for(const state of states)
      assert.ok(menus.get(state).has(path),'authorized navigation missing: '+state);
  };
  const readStates=['latched','iam-read','no-read'];
  const other=[{entity:c.otherEntity,path:c.other},...(c.resources??[])].filter(r=>r.entity!==c.entity);
  const formStates=other.map(r=>r.path);
  if(!c.createRequiresRead) formStates.push(...readStates);
  for(const form of [c.form,...(c.forms??[])]) retain(form,formStates);
  for(const {entity,path} of other) retain(path,[
    ...readStates,'trimmed','create','entity',...other.filter(r=>r.entity!==entity).map(r=>r.path),
  ]);
}

export function observedLinks(targets) {
  const links=new Set(targets);
  assert.ok(links.size===targets.length && targets.every(path=>typeof path==='string' && path.trim()),
    'duplicate or empty navigation link');
  return links;
}

// Challenge each input alone and together, outside the page request counts.
async function challengeScope(service,c,control,site) {
  try {
    for (const source of ['query','headers','both']) {
      const tenant=BigInt('0x'+randomUUID().replaceAll('-','').slice(0,15))+1n;
      const tenantId=String(tenant), conflict=String(tenant+1n);
      const cookie='session='+randomUUID(), scope='make://'+tenantId+'/meta/app/'+appKey(c);
      const reply={code:200,data:{principal:'user:'+c.context.userId,scope,permissions:[]}};
      let origin, calls=0, bound=false;
      control.scopeProbe=(url,init,headers,stack)=>{
        calls++;
        assert.equal(headers.get('cookie'),cookie);
        assert.ok(!headers.has('Authorization') && !headers.has('X-Operator-Id'));
        if (calls===1) {
          assert.ok(!headers.has('X-Make-Target') && !headers.has('X-Tenant-Id'));
          assert.ok(!url.username && !url.password && !url.href.includes('#'));
          assert.equal(init.method,'GET');
          assert.equal(url.pathname,'/make/auth/current-context');
          assert.deepEqual([...url.searchParams],[['appKey',appKey(c)]]);
          origin=url.origin;
          return Response.json({tenantId,userId:c.context.userId,appId:appKey(c)});
        }
        assert.equal(calls,2);
        assert.ok(origin && executed(stack,site));
        verifyIamBinding(url,headers,scope,origin,true);
        assert.equal(init.method,'POST');
        assert.equal(headers.get('X-Make-Target'),'MakeService.GetResource');
        assert.match(headers.get('Content-Type')??'',/^application\/json(?:;\s*charset=utf-8)?$/i);
        assert.deepEqual(JSON.parse(init.body),{scope});
        bound=true;
        return Response.json(reply);
      };
      const path=source==='headers' ? principal : principal+'?tenantId='+conflict+'&appKey=Other&scope=other&filter=other';
      const headers=source==='query' ? {cookie} : {cookie,'x-tenant-id':conflict,'x-make-app-key':'Other'};
      const response=await service.request('GET',path,undefined,headers);
      assert.ok(bound && calls===2);
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),reply);
    }
    return true;
  } catch {
    // Keep an independent IAM failure from invalidating unrelated page evidence.
    return false;
  } finally { delete control.scopeProbe; }
}

// Challenge the gateway before either endpoint runs. Deliver the Service responses unchanged.
function recoveryAccess(service,c,control,revokeRead) {
  control.denyRead=revokeRead;
  control.trim=!revokeRead;
  return async (url,init)=>{
    const value=await readEndpoint(service,c,control,url,handoffHeaders(c,init));
    return url===principal?{grant:value}:{caps:value};
  };
}

// A browser reload destroys the first page. Only the audit initiates this second mount.
// Keep the same list URL: recovery must not silently redirect to a different resource.
export async function checkPageReload(host,service,control,full,context,mount,revokeRead,desktop=false,menus=new Map()) {
  const c=host.contract;
  const marker=randomUUID(), fresh=randomUUID();
  const table=desktop?observeFixedRows(c):undefined;
  let links;
  const start=control.trace.length;
  let list=listInteraction(host,{marker}),oldRoot;
  const visibleRow=async(page,expected)=>{
    const {root}=page;
    if (!table) return until(page,()=>root.textContent.includes(expected),'authorized row missing');
    await until(page,()=>root.querySelector('#'+c.rowTable.id+' canvas'),'table not mounted');
    await page.flush();
    table.visible(root,expected);
  };
  await mount(c.list,()=>full,async(page,reads,business)=>{
    const root=oldRoot=page.root;
    await visibleRow(page,marker);
    links=menuLinks(root);
    sameMenu(menus,'full',links);
    if(c.listRequiresRead) assert.ok(links.has(c.list),'authorized list navigation missing');
    const filter=root.querySelector(c.filter);
    assert.ok(filter,'list filter missing');
    await list.verify(business);
    const initial=business.length;
    list=listInteraction(host,{deny:true});
    await page.click(filter);
    await until(page,()=>root.querySelector('[data-scope="resource"]')&&root.querySelector('nav'),'no denial after 403');
    const deniedCount=business.length;
    const checkLatched=()=>{
      checkDeniedList(root,context,c,menus,marker,table);
      assert.deepEqual(reads,[principal,c.capabilities]);
      assert.equal(business.length,deniedCount,'unexpected protected retry');
      assert.equal(control.trace.length,start,'automatic access recovery');
    };
    checkLatched();
    await list.verify(business.slice(initial));
    await page.flush();
    checkLatched();
    await page.navigate(c.list);
    await page.flush();
    return throughFinalFlush(checkLatched);
  },body=>list.query(body));
  assert.equal(oldRoot.isConnected,false,'old page still mounted');
  assert.equal(control.trace.length,start);
  const restored=listInteraction(host,{marker:fresh});
  await mount(c.list,recoveryAccess(service,c,control,revokeRead),async(page,reads,business)=>{
    const root=page.root;
    assert.notEqual(root,oldRoot,'reused page after reload');
    if(revokeRead){
      await until(page,()=>root.querySelector('[data-scope="resource"]')&&root.querySelector('nav'),'missing denial after reload');
      assert.deepEqual(business,[],'unexpected protected retry');
    }
    else {
      await visibleRow(page,fresh);
      assert.ok(!root.textContent.includes(marker),'old row after reload');
      sameMenu(menus,'trimmed',menuLinks(root));
      await restored.verify(business);
      const count=business.length;
      await page.navigate(c.form);
      await until(page,()=>root.querySelector('[data-scope="resource"]')&&root.querySelector('nav'),'trimmed form still accessible');
      assert.equal(business.length,count,'unexpected protected retry');
    }
    assert.deepEqual(reads,[principal,c.capabilities]);
    verifyGateway(control.trace.slice(start));
    noWrites(control.trace.slice(start));
    return throughFinalFlush(()=>{
      sameMenu(menus,revokeRead?'no-read':'trimmed',revokeRead?verifyReadDenial(root,context,c):checkDenied(root,context,c,c.list,c.form));
      table?.denied(root);
      assert.ok(!root.textContent.includes(marker)&&!root.querySelector(c.filter),'stale result after recovery');
    });
  },restored.query);
  table?.finish();
  return links;
}

export async function checkRefresh(host,service,control,full,context,mount,revokeRead,menus=new Map()) {
  const c = host.contract;
  const marker = randomUUID();
  let list=listInteraction(host,{marker});
  const start = control.trace.length;
  let access=()=>full;
  await mount(c.list,url=>access(url),async (page,reads,business)=>{
    const root = page.root;
    await until(page,()=>root.textContent.includes(marker),'authorized row missing');
    const links=menuLinks(root);
    sameMenu(menus,'full',links);
    if (c.listRequiresRead) assert.ok(links.has(c.list),'authorized list navigation missing');
    const filter = root.querySelector(c.filter);
    assert.ok(filter,'list filter missing');
    await list.verify(business);
    const initial=business.length;
    list=listInteraction(host,{deny:true});
    await page.click(filter);
    await until(page,()=>root.querySelector('[data-scope="resource"]') && root.querySelector('nav'),'no denial after 403');
    // Check as soon as denial is visible and again after concurrent responses.
    const beforeRetry=business.length;
    checkDeniedList(root,context,c,menus,marker);
    await list.verify(business.slice(initial));
    await page.flush();
    checkDeniedList(root,context,c,menus,marker);
    assert.deepEqual(reads,[principal,c.capabilities]);
    assert.equal(business.length,beforeRetry,'unexpected protected retry');
    assert.equal(control.trace.length,start);
    const retry = c.recheck ? root.querySelector(c.recheck)
      : [...root.querySelectorAll('[data-scope="resource"] button')].find(node=>node.textContent.trim()==='重新检查');
    assert.ok(retry,'explicit access recovery control missing');
    const recover=recoveryAccess(service,c,control,revokeRead);
    access=async url=>{
      const response=await recover(url);
      // recover has verified this response's own Schema and read decision.
      if(url===c.capabilities && response.caps.read)list=listInteraction(host);
      return response;
    };
    await page.click(retry);
    await until(page,()=>reads.length>=4,'missing explicit recovery');
    await page.flush();
    assert.deepEqual(reads,[principal,c.capabilities,principal,c.capabilities]);
    verifyGateway(control.trace.slice(start));
    noWrites(control.trace.slice(start));
    const state=revokeRead?'no-read':'trimmed';
    sameMenu(menus,state,revokeRead?verifyReadDenial(root,context,c):menuLinks(root));
    assert.ok(!root.textContent.includes(marker),'stale result after recovery');
    const count=business.length;
    if(revokeRead)assert.equal(count,beforeRetry,'unexpected protected retry');
    else await list.verify(business.slice(beforeRetry),count===beforeRetry?0:1);
    await page.navigate(revokeRead ? c.list : c.form);
    await page.flush();
    assert.deepEqual(reads,[principal,c.capabilities,principal,c.capabilities]);
    assert.equal(business.length,count,'unexpected protected retry');
    return throughFinalFlush(()=>{
      sameMenu(menus,state,revokeRead?verifyReadDenial(root,context,c):checkDenied(root,context,c,c.list,c.form));
      assert.ok(!root.textContent.includes(marker),'cached row came back');
    });
  },body=>list.query(body));
}

export class RouteCoverageError extends Error {}

export async function runFixedServiceConformance(host,{sources,pages=sources,pageFiles,site,expression,scopeSite}) {
  assert.ok(host.contract && host.openService && host.openUi && host.submit && host.rowPage,'missing fixed-service adapter bindings');
  assert.ok(site,'expected one unambiguous production create site');
  const c = host.contract;
  assert.ok(c.details.length && c.links.length && c.entity !== c.otherEntity);
  assert.ok([appKey(c),c.context.tenantId,c.context.userId,c.entity,c.otherEntity].every(v=>v && !/[/\s*]/u.test(v)));
  assert.ok(!site.property || site.property===c.property,'mismatched create payload binding');
  assert.ok(c.recovery===undefined||['reload','refresh'].includes(c.recovery),'invalid recovery mode');
  if (c.pageHandoff) {
    assert.ok(c.recovery==='reload','handoff requires the reload contract');
    assert.match(c.pageHandoff.header,/^X-[\w-]+-Access$/i,'invalid page access header');
  }
  assert.ok(!c.rowTable||c.recovery==='reload','table verification requires the reload contract');
  for(const {entity} of c.resources??[]) assert.ok(entity&&!/[/\s*]/u.test(entity),'invalid navigation entity');
  const routes = ['/',c.list,c.other,c.form,...c.details,...(c.resources??[]).map(r=>r.path),...(c.forms??[]),...workflowBindings(c).map(w=>w.path)];
  assert.ok(new Set(routes).size===routes.length && routes.every(p=>typeof p==='string' && /^\/[^:*]*$/.test(p)));
  try { verifyRouteCoverage(pages,routes,pageFiles); }
  catch (cause) { throw new RouteCoverageError('fixed route coverage unproven',{cause}); }
  const control = monitor(c,expression);
  const service = await host.openService(control.intercept);
  let ui;
  try {
    const surface = fixedSurface(service.app,sources);
    assert.ok(surface.fixed,'unsupported dynamic route or incomplete route proof');
    verifyServiceRoutes(service.app,c);
    const context = {...c.context,name:randomUUID()};
    const mount = pageMount(async (...args)=>{
      ui ??= await host.openUi();
      return ui.mount(...args);
    },c,context);
    const full = await readAccess(service,host,control,false,mount);
    const trimmed = await readAccess(service,host,control,true,mount);
    assert.deepEqual(full.grant,trimmed.grant,'IAM must be held constant during field challenges');
    if (surface.noDelete) {
      const start = control.trace.length;
      const response = await service.request('DELETE',c.create+'/44');
      assert.equal(response.status,404,'unexpected record deletion endpoint');
      noWrites(control.trace.slice(start));
    }
    await checkWrites(host,service,control,site);
    const restored = await readAccess(service,host,control,false,mount);
    assert.deepEqual(restored,full,'access did not recover');
    await checkPages(host,mount,context,service,control,full,trimmed);
    verifyGateway(control.trace);
    const scopeBound=scopeSite && !control.projectionObserved && await challengeScope(service,c,control,scopeSite);
    return {...surface, scopeBound, scope:appScope(c), gateway:true, createFields:true, createSite:site,
      projectionObserved:control.projectionObserved===true,projectionKeys:control.projectionKeys,
      routes:true, navigation:true, revoke:true, schemaRefresh:true};
  } finally {
    try { await ui?.close(); }
    finally { await service.close(); }
  }
}
