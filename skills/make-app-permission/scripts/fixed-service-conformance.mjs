import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { closingIndex, codeMask, escapePattern, splitTopLevel, stripComments } from './permission-source-expressions.mjs';
import { jsxTags } from './permission-source-bindings.mjs';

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
// example. Expand only an immediate, fail-closed guard on this match result.
function enumeratedPaths(text, mask, match, path) {
  const result = mask.slice(0,match.index).match(/\bconst\s+(\w+)\s*=\s*$/)?.[1];
  const start = match.index + match[0].lastIndexOf('(');
  const end = closingIndex(text,start);
  const args = splitTopLevel(text.slice(start+1,end),',');
  assert.ok(result && end>start && args.length===2 && args[1]==='pathname' &&
    /^\/(?:[\w-]+\/)*:type(?:\/[\w-]+)*$/.test(path),'unbounded route parameter');
  const name = escapePattern(result);
  const guard = new RegExp(String.raw`^\s*;\s*if\s*\(\s*!\s*${name}\s*\|\|\s*!\s*\[([^\]]+)\]\.includes\(\s*${name}\.params\.type\s*\)\s*\)\s*return\s+null\s*;`);
  const values = guard.exec(text.slice(end+1))?.[1];
  assert.ok(values,'unbounded route parameter');
  return splitTopLevel(values,',').map(value=>{
    const key = value.match(/^(['"])([\w-]+)\1$/)?.[2];
    assert.ok(key,'nonliteral route parameter');
    return path.replace(':type',key);
  });
}

function routePaths(source,imports) {
  const text = stripComments(source);
  const mask = codeMask(text);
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
      assert.fail('shorthand route requires independent verification');
    }
  }
  const add = (path,match) => {
    assert.ok(path,'computed route requires independent verification');
    if (path.includes(':type') && match?.[0].startsWith('matchPath')) paths.push(...enumeratedPaths(text,mask,match,path));
    else {
      assert.ok(!/(?:^|\/):(?!id(?:\/|$))/.test(path),'unbounded route parameter');
      paths.push(path);
    }
  };
  for (const tag of jsxTags(text).filter(tag=>/Route$/.test(tag.name))) {
    assert.ok(!tag.uncertain,'computed route requires independent verification');
    if (!tag.props.has('path')) continue;
    const literal = tag.props.get('path') ?? tag.literals.get('path');
    add(literal?.match(/^(['"\x60])([^'"\x60]+)\1$/)?.[2]);
  }
  const starts = mask.matchAll(/(?:\bpathname\s*[!=]==?|\bmatchPath\s*\(|\bpath\s*:|\.\s*path\s*=(?!=|>))\s*/gu);
  for (const m of starts) {
    if (/^path\s*:/.test(m[0]) && (!members.has(m.index) || /\b(?:const|let|var)\s*$/.test(mask.slice(0,m.index)))) continue;
    const value = text.slice(m.index+m[0].length);
    const path = value.match(/^(['"\x60])([^'"\x60]+)\1(?=\s*(?:[,;)}\/>]|$))/u)?.[2];
    // Only a standalone asset descriptor with no routing attributes or
    // consumer can be excluded. Inline route arrays remain in the inventory.
    if (/^path\s*:/.test(m[0]) && path && /^\/[^?*:$]+[.][\w]+$/.test(path)
      && /^\s*_\s*,?\s*\}/.test(mask.slice(m.index+m[0].length))) {
      const binding = mask.slice(0,m.index).match(/\bconst\s+(\w+)\s*=\s*\{\s*$/)?.[1];
      if (binding && !imports.has(binding) && !imports.has('*')
        && !new RegExp(String.raw`\b${escapePattern(binding)}\b`).test(mask.slice(m.index))) continue;
    }
    add(path,m);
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

export function verifyRouteCoverage(sources, pages) {
  const imports = new Set();
  for (const source of sources) {
    const mask=codeMask(source);
    for (const [,names] of mask.matchAll(/\b(?:import|export)\s*\{([^}]+)\}\s*from\b/g)) {
      for (const name of names.split(',')) imports.add(name.trim().split(/\s+/)[0]);
    }
    if (/\b(?:import|export)\s*\*/.test(mask) && /\b(?:routes?|create\w*Router|useRoutes)\b/.test(mask)) imports.add('*');
  }
  const paths = sources.flatMap(source=>routePaths(source,imports));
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

function verifyServiceRoutes(app,c) {
  const routes = app._router.stack.filter(layer=>layer.route).map(layer=>layer.route);
  for (const [method,path] of [['get',principal],['get',c.capabilities],['post',c.query],['post',c.create]]) {
    assert.ok(routes.some(route=>route.methods[method] && [route.path].flat().some(candidate=>
      candidate===path || candidate==='/api/make'+path)), 'unmounted Service route');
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
  const locations = [...new Set([site.file,realpathSync(site.file)])].flatMap(file=>[file,pathToFileURL(file).href]);
  assert.ok(locations.some(file => stack.split('\n').some(frame =>
    ['(', ' '].some(prefix => frame.includes(prefix+file+':'+site.line+':')))), 'create site was not executed');
}

export function verifyDeniedPage(root, name, visible, blocked) {
  assert.ok(root.querySelector('header')?.textContent.includes(name), 'identity lost');
  const links = [...root.querySelectorAll('nav a')].map(a => a.getAttribute('href'));
  assert.ok(links.includes(visible) && !links.includes(blocked), 'navigation does not match grants');
  assert.ok(root.querySelector('[data-scope="resource"]'), 'missing resource denial');
  assert.ok(!root.querySelector('main h1, main table, main form, main textarea, main input, [role=dialog]'), 'protected content retained');
}

function monitor(c,expression) {
  const trace = [];
  const control = {trim:false, trace};
  control.intercept = transport => async (url, init) => {
    const path = new URL(url).pathname;
    const event={path,target:new Headers(init.headers).get('X-Make-Target')};
    trace.push(event);
    if (path===iam || path===schema) {
      assert.equal(init.method,'POST');
      assert.equal(event.target,'MakeService.GetResource');
      if (path===iam) {
        const expected={scope:appScope(c)};
        if (expression) expected.filter={expression};
        assert.deepEqual(JSON.parse(init.body),expected,'unexpected IAM payload');
      }
    }
    const response = await transport(url, init);
    if (path !== schema || !control.trim) return response;
    const value = await response.json();
    const props = value.data.entities.find(e => e.key === c.entity).properties;
    assert.ok(props.fields.some(f => f.key === c.requiredField));
    assert.ok(props.createFields.some(f => f.key === c.requiredField));
    props.createFields = props.createFields.filter(f => f.key !== c.requiredField);
    return Response.json(value, {status:response.status});
  };
  return control;
}

function noWrites(trace) {
  assert.ok(trace.every(call => call.target==='MakeService.GetResource' && [iam,schema].includes(call.path)), 'unexpected gateway operation');
}

// A different endpoint or a previous generation cannot supply this evidence.
async function readEndpoint(service,c,control,path) {
  const start = control.trace.length;
  const response = await service.request('GET',path);
  assert.equal(response.status,200,'permission or capability endpoint failed');
  const value = await response.json();
  const calls = control.trace.slice(start);
  if (path===principal) {
    verifyIam(calls);
    assert.equal(value.code,200);
    assert.ok(Array.isArray(value.data.permissions) && value.data.permissions.length);
    assert.equal(value.data.principal,'user:'+c.context.userId);
    assert.equal(value.data.scope,appScope(c));
  } else {
    verifyGateway(calls);
    assert.equal(calls.length,2,'duplicate or unexpected capability request');
    assert.equal(value.read,true);
    assert.equal(value.create,!control.trim,'create capability did not follow independent createFields');
  }
  return value;
}

async function readAccess(service,c,control,trim) {
  control.trim = trim;
  const grant = await readEndpoint(service,c,control,principal);
  const caps = await readEndpoint(service,c,control,c.capabilities);
  return {grant,caps};
}

function verifyIam(calls) {
  assert.ok(calls.length===1 && calls[0].path===iam && calls[0].target==='MakeService.GetResource',
    'principal endpoint did not use the required IAM target');
}

export function forbiddenInputs(input, children) {
  return ['ownerId','tenant_id'].flatMap(field => {
    const extra = {[field]:randomUUID()};
    return [{...input,...extra}, {...input,[children]:[{...input[children][0],...extra}]}];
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
  const child = input[c.children][0];
  const nested = extra => ({...input,[c.children]:[{...child,...extra}]});
  const malformed = forbiddenInputs(input,c.children);
  for (const [data,rights] of [
    [input,{...granted,create:false}], [input,{...granted,editLines:false}],
    ...malformed.map(data => [data,granted]),
    ...c.links.map(field => [nested({[field]:['123']}),granted]),
  ]) {
    assert.equal(await host.submit(structuredClone(data),sdk,rights,c.context),false,'unauthorized create accepted');
    assert.equal(calls.length,0,'unauthorized create reached the SDK');
  }
  const start = control.trace.length;
  for (const data of malformed) {
    const response = await service.request('POST',c.create,{...envelope,[c.property]:data});
    assert.ok([400,422].includes(response.status),'unexpected fields accepted by Service');
  }
  noWrites(control.trace.slice(start));
  const beforeDenied = control.trace.length;
  const denied = await service.request('POST',c.create,envelope);
  assert.equal(denied.status,403,'trimmed createFields did not block direct submission');
  verifyGateway(control.trace.slice(beforeDenied));
  noWrites(control.trace.slice(beforeDenied));
  control.trim = false;
  const resume = control.trace.length;
  const saved = await service.request('POST',c.create,envelope);
  assert.equal(saved.status,200,'create failed after restoring createFields');
  assert.deepEqual((await saved.json())[c.property],input);
  const writes = control.trace.slice(resume);
  verifyGateway(writes);
  const isCreate = row => row.target === 'MakeService.CreateResource';
  assert.equal(writes.filter(isCreate).length,1,'expected one production create');
  noWrites(writes.filter(row=>!isCreate(row)));
}

function deny(grant,c,entity,key) {
  const result = structuredClone(grant);
  result.data.permissions.unshift({permissionKey:key,effect:'deny',fieldAccess:{},
    resource:'make://'+c.context.tenantId+'/*/app/'+appKey(c)+'/entity/'+entity});
  return result;
}

async function until(page,predicate,message) {
  for (let retry=0; retry<80; retry++) {
    if (predicate()) return;
    await page.flush();
  }
  assert.fail(message);
}

export function deniedRoutes(c,full,trimmed) {
  const denied = (entity,key='meta.entity.read') => ({...full,grant:deny(full.grant,c,entity,key)});
  const form = {path:c.form,visible:c.list,blocked:c.form};
  return [
    ...[c.list,...c.details].map(path=>({path,visible:c.other,blocked:c.list,access:denied(c.entity)})),
    ...[c.list,...c.details].map(path=>({path,visible:c.list,access:denied(c.entity,'data.record.read')})),
    {path:c.other,visible:c.list,blocked:c.other,access:denied(c.otherEntity)},
    {...form,access:trimmed},
    {...form,access:denied(c.entity,'data.record.create')},
    {...form,visible:c.other,blocked:c.list,access:denied(c.entity)},
  ];
}

async function checkPages(host,ui,service,control,full,trimmed) {
  const c = host.contract;
  const context = {...c.context,name:randomUUID()};
  const mount = async (path,access,check,query) => {
    const reads = [], business = [];
    let pending = false, ready = false, ordered = true;
    const api = {
      async get(url) {
        if (url === principal || url === c.capabilities) {
          if (pending || url !== (reads.length%2 ? c.capabilities : principal)) ordered = false;
          pending = true;
          ready = false;
          reads.push(url);
          const current = await access(url);
          pending = false;
          ready = url === c.capabilities;
          return structuredClone(url === principal ? current.grant : current.caps);
        }
        business.push(url);
        throw new Error('unexpected business read');
      },
      async post(url) {
        if (!ready || pending) ordered = false;
        business.push(url);
        if (query && url === c.query) return query();
        throw new Error('unexpected business request');
      },
    };
    const page = await ui.mount(path,api,context);
    try {
      await page.flush();
      await check(page,reads,business);
      const count = reads.length + business.length;
      await page.flush();
      assert.equal(reads.length + business.length,count,'unexpected late request');
      assert.ok(ordered && !pending,'access checks did not precede protected requests');
    } finally { await page.unmount(); }
  };
  for (const {path,visible,blocked,access} of deniedRoutes(c,full,trimmed)) {
    await mount(path,()=>access,(page,reads,business)=>{
      verifyDeniedPage(page.root,context.name,visible,blocked);
      assert.deepEqual(reads,[principal,c.capabilities]);
      assert.deepEqual(business,[],'denied route requested business data');
    });
  }
  const empty = structuredClone(full);
  empty.grant.data.permissions = [];
  await mount('/',()=>empty,(page,reads,business)=>{
    assert.ok(page.root.querySelector('[data-scope="app"]') && !page.root.querySelector('nav,form'));
    assert.deepEqual(reads,[principal]);
    assert.deepEqual(business,[]);
  });
  const createOnly = {...full,grant:deny(full.grant,c,c.entity,'data.record.read')};
  for (const access of [full,createOnly]) {
    await mount(c.form,()=>access,(page,reads,business)=>{
      assert.ok(page.root.querySelector(c.editor),'independently authorized form did not appear');
      assert.deepEqual(reads,[principal,c.capabilities]);
      assert.deepEqual(business,[]);
    });
  }
  for (const revokeRead of [true,false]) {
    await checkRefresh(host,service,control,full,context,mount,revokeRead);
  }
}

async function checkRefresh(host,service,control,full,context,mount,revokeRead) {
  const c = host.contract;
  const marker = randomUUID();
  let queries = 0;
  const start = control.trace.length;
  await mount(c.list,async url=>{
    if (queries<2) return full;
    const value = await readEndpoint(service,c,control,url);
    if (url === principal) return {grant:revokeRead ? deny(value,c,c.entity,'data.record.read') : value};
    return {caps:value};
  },async (page,reads,business)=>{
    const root = page.root;
    await until(page,()=>root.textContent.includes(marker),'authorized row missing');
    const filter = root.querySelector(c.filter);
    assert.ok(filter,'list filter missing');
    await page.click(filter);
    await until(page,()=>root.querySelector('[data-scope="resource"]') && root.querySelector('nav'),'no denial after 403');
    // An ordinary 403 latches denial. Neither a retry nor a navigation may
    // silently refresh access. Keep authorized navigation through a read revoke.
    verifyDeniedPage(root,context.name,c.list);
    verifyDeniedPage(root,context.name,c.other);
    assert.ok(!root.textContent.includes(marker) && !root.querySelector(c.filter),'row or controls survived revocation');
    assert.deepEqual(reads,[principal,c.capabilities]);
    assert.deepEqual(business,[c.query,c.query]);
    assert.equal(control.trace.length,start);
    const retry = c.recheck ? root.querySelector(c.recheck)
      : [...root.querySelectorAll('[data-scope="resource"] button')].find(node=>node.textContent.trim()==='重新检查');
    assert.ok(retry,'explicit access recovery control missing');
    await page.click(retry);
    await until(page,()=>reads.length>=4,'missing explicit recovery');
    await page.flush();
    assert.deepEqual(reads,[principal,c.capabilities,principal,c.capabilities]);
    verifyGateway(control.trace.slice(start));
    noWrites(control.trace.slice(start));
    if (revokeRead) verifyDeniedPage(root,context.name,c.list);
    assert.ok(!root.textContent.includes(marker),'stale result after recovery');
    await page.navigate(revokeRead ? c.list : c.form);
    await page.flush();
    verifyDeniedPage(root,context.name,c.list,revokeRead ? undefined : c.form);
    assert.ok(!root.textContent.includes(marker),'cached row came back');
    assert.deepEqual(reads,[principal,c.capabilities,principal,c.capabilities]);
    assert.deepEqual(business,[c.query,c.query,...(queries===3 && !revokeRead ? [c.query] : [])],'unexpected protected retry');
  },()=>{
    if (++queries === 1) return host.rowPage(marker);
    if (queries===3 && !revokeRead && control.trace.slice(start).some(row=>row.path===schema)) return host.rowPage(randomUUID());
    control.trim = !revokeRead;
    throw {status:403,payload:{code:'PERMISSION_DENIED'}};
  });
}

export async function runFixedServiceConformance(host,{sources,pages=sources,site,expression}) {
  assert.ok(host.contract && host.openService && host.openUi && host.submit && host.rowPage,'missing fixed-service adapter bindings');
  assert.ok(site,'expected one unambiguous production create site');
  const c = host.contract;
  assert.ok(c.details.length && c.links.length && c.entity !== c.otherEntity);
  assert.ok([appKey(c),c.context.tenantId,c.context.userId,c.entity,c.otherEntity].every(v=>v && !/[/\s*]/u.test(v)));
  assert.ok(!site.property || site.property===c.property,'mismatched create payload binding');
  const routes = ['/',c.list,c.other,c.form,...c.details];
  assert.ok(new Set(routes).size===routes.length && routes.every(p=>typeof p==='string' && /^\/[^:*]*$/.test(p)));
  verifyRouteCoverage(pages,routes);
  const control = monitor(c,expression);
  const service = await host.openService(control.intercept);
  try {
    const surface = fixedSurface(service.app,sources);
    assert.ok(surface.fixed,'unsupported dynamic route or incomplete route proof');
    verifyServiceRoutes(service.app,c);
    const full = await readAccess(service,c,control,false);
    const trimmed = await readAccess(service,c,control,true);
    assert.deepEqual(full.grant,trimmed.grant,'IAM must be held constant during field challenges');
    if (surface.noDelete) {
      const start = control.trace.length;
      const response = await service.request('DELETE',c.create+'/44');
      assert.equal(response.status,404,'unexpected record deletion endpoint');
      noWrites(control.trace.slice(start));
    }
    await checkWrites(host,service,control,site);
    const restored = await readAccess(service,c,control,false);
    assert.deepEqual(restored,full,'access did not recover');
    const ui = await host.openUi();
    try { await checkPages(host,ui,service,control,full,trimmed); }
    finally { await ui.close(); }
    verifyGateway(control.trace);
    return {...surface, scope:appScope(c), gateway:true, createFields:true, createSite:site,
      routes:true, navigation:true, revoke:true, schemaRefresh:true};
  } finally { await service.close(); }
}
