import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {verifyRouteCoverage} from '../skills/make-app-permission/scripts/fixed-service-conformance.mjs';

const map = "export const paths={base:'/review',task:'/work/:processInstanceId/:taskId',back:'/return/:id/:processInstanceId/:taskId'} as const;";
const links = "matchRoutes([{path:paths.task},{path:paths.back}],pathname)";
const owner = "import {paths} from './links'; if (pathname===paths.base && enabled) show();";
const addresses = ['/review','/work/w/t','/return/44/w/t'];
const files = ['/src/links.ts','/src/root.tsx'];
test('named route table, workflow identifiers, and compound pathname comparisons all require samples',()=>{
  const verify=(table,samples=addresses,render=owner)=>verifyRouteCoverage([table+links,render],samples,files);
  verify(map);
  for(const address of addresses)assert.throws(()=>verify(map,addresses.filter(p=>p!==address)));
  for(const suffix of [' && ready',' || ready','? yes() : no()']) {
    const source="const ok=pathname==='/home'"+suffix;
    verifyRouteCoverage([source],['/home']);
    assert.throws(()=>verifyRouteCoverage([source],['/other']));
  }
  for(const table of [
    map.replace(':taskId',':entity'),map.replace(':taskId',':type'),map.replace(':taskId',':taskId?'),
    map.replace("'/review'",'other'),map.replace('base:',"base:'/other',base:"),map.replace('base:','...defaults,base:'),
    map+'paths.task=other;',map.replace("'/review'","'/review'+query"),
  ])assert.throws(()=>verify(table));
  for(const render of [
    owner.replace('./links','./missing'),owner.replace('paths.base','paths.base+trailer'),
    owner+'paths.base=next;',owner+'const stale={path:dynamic};',
    owner+'const routes=[{path:paths.base||dynamic}];',
    owner+"matchPath('/work/:processInstanceId/:taskId',pathname);",
    owner+"const routes=[{path:paths.task}];",
    owner.replace('if (','function showWith(paths){if (')+'}',
  ])assert.throws(()=>verify(map,addresses,render));
});

const catalog = "export const types: Model[] = [{id:'invoice',label:'New'},{id:'receipt',tags:['x','y']},]\n";
const form = "function open(pathname){const m=matchPath('/new/:type',pathname); if (m){const kind=types.find(row=>row.id===m.params.type);if(!kind) mark({state:'missing'});else if(!access.create) mark({state:'forbidden'});else start(kind,pathname);return;}}";
const forms = ['/new/invoice','/new/receipt'];
test('封闭枚举按匹配和打开页面的同一形参核对，改名不影响结果',()=>{
  const renamed=form.replaceAll('pathname','p');
  verifyRouteCoverage([catalog+renamed],forms);
  for(const changed of [
    renamed.replace('start(kind,p)','start(kind,other)'),
    renamed.replace('open(p)','open(other)'),
    renamed.replace('open(p){','open(){if(p){')+'}',
    renamed.replace('open(p){','open(p){{const p=other;')+'}',
    renamed.replace('if (m)','p=other;if (m)'),
    renamed.replace('return;',''),
    renamed.replace('if (m)', 'const selected=m && ref.current.get(key);if (m)'),
    renamed.replace('!access.create','access.create'),
  ]) assert.throws(()=>verifyRouteCoverage([catalog+changed],forms));
  assert.throws(()=>verifyRouteCoverage([catalog+renamed],forms.slice(1)));
});
test('a gated lookup expands every source literal, rejecting open types and unbound lookups',()=>{
  verifyRouteCoverage([catalog+form],forms);
  assert.throws(()=>verifyRouteCoverage([catalog+form],forms.slice(1)));
  for(const text of [
    catalog.replace("'invoice'",'other'),catalog.replace("tags:","...options,tags:"),catalog.replace("tags:","id:'other',tags:"),
    catalog+"types.push({id:'third'});",catalog.replace('[{','[...rest,{'),
  ])assert.throws(()=>verifyRouteCoverage([text+form],forms));
  for(const body of [
    form.replace('m.params','other.params'),form.replace('!kind','!other'),form.replace('row.id','row.key'),
    form.replace('!access.create','access.create'),form.replace('start(kind','start(other'),
    form.replace('open(pathname)','open(pathname,types)'),
    form.replace('if (m)','m&&start(other,pathname);if(m)'),
    form.replace('if (m)','send(m.params.type);if(m)'),form.replace('if (m)','function unused(){if(m)')+'}',
    form.replace('state:\'missing\'','state:\'visible\''),
  ])assert.throws(()=>verifyRouteCoverage([catalog+body],forms));
});
test('workspace array must resolve via a declared entry and an exact local re-export',t=>{
  const dir=mkdtempSync(join(tmpdir(),'route-table-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(join(dir,'src'));
  const files=['src/index.ts','src/options.ts','ui/App.tsx'].map(f=>join(dir,f));
  const entry="export {types} from './options.js';";
  const page="import {types} from '@demo/options';"+form;
  const verify=(reexport=entry,consumer=page)=>verifyRouteCoverage([reexport,catalog,consumer],forms,files);
  assert.throws(()=>verify());
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'@demo/options',exports:{'.':{import:'./dist/index.js'}}}));
  verify();
  assert.throws(()=>verify(entry.replace('options','other')));
  assert.throws(()=>verify(entry,page.replace('@demo/options','@demo/other')));
});

test('local UI state paths are distinct from computed or omitted router addresses',()=>{
  const base="const ok=pathname==='/one' || location.pathname==='/two';";
  const samples=['/one','/two'];
  for(const extra of [
    'type State={data:object;path:string};',
    'const state=useRef({scope:key,path:source.pathname});state.current={path:source.pathname};',
    "const settings={pathname:'/two'}; if(location.pathname===settings.pathname) enter();",
    'const card=<Chooser current={{id:person,path:person?group?.name:fallback}}/>;',
    'const card=<Chooser close={()=>hide(false)} current={{id:person,path:person?group?.name:fallback}}/>;',
    'const route=read(); const prepare=useCallback((path:string)=>{const item={key:uuid(),path,session:new Session()}; ref.current=item;},[]);',
  ])verifyRouteCoverage([base+extra],samples);
  for(const extra of [
    'const routes=[{path:source.pathname}];','const route={path:computed};',
    'const routes=[{path,element:<X/>}];', 'const routes=[{path:paths.hidden}];',
    'if(pathname===dynamic.pathname) enter();',
    'if(location.pathname===settings.pathname) enter();',
    "const settings={pathname:'/private'}; if(location.pathname===settings.pathname) enter();",
    'const changing=old.pathname!==next.pathname;',
    'const same=old.mask?.pathname===pathname ? old.mask : null;',
    "if(pathname==='/one'+suffix) enter();", "const routes=[{path:'/one'||dynamic}];",
    "const data=useRef({path:source.pathname,element:<X/>});",
    "const routes=[useRef({path:source.pathname}).current];",
    "const page=<PrivateRouter entry={{path:other}}/>;",
    'route.path=path;', 'const node=<PrivateRoute path={other}/>',
  ])assert.throws(()=>verifyRouteCoverage([base+extra],samples),undefined,extra);
});

test('address replacement must use a local record builder whose route is covered',()=>{
  const replace="const path=address(id);if(next.path===path)return;next.path=path;void navigate({pathname:path},{replace:true});";
  const source="import {useNavigate} from 'react-router-dom'; const address=(id:string)=>'/entries/'+encodeURIComponent(id);"+
    "function useSave(){const navigate=useNavigate();return function save(id,next){"+replace+"}}";
  verifyRouteCoverage([source],['/entries/44']);
  for(const text of [source.replace('/entries/','/other/'),source.replace('address(id)','unknown(id)'),source.replace('encodeURIComponent(id)','random()'),
    source.replace('const navigate=useNavigate();',''),source.replace('useNavigate();','report;')]){
    assert.throws(()=>verifyRouteCoverage([text],['/entries/44']));
  }
});

test('固定目录按封闭取值和两个拒绝分支绑定，不依赖某个页面的状态对象写法',()=>{
  const guarded=form.replace("mark({state:'missing'});","{ return null; }")
    .replace("mark({state:'forbidden'});","{ return null; }")
    .replace('!access.create','!canCreate').replace('start(kind,pathname);return;', '{ start(kind,pathname); } return;');
  verifyRouteCoverage([catalog+guarded],forms);
  verifyRouteCoverage([catalog+guarded.replaceAll('; }',';\n}')],forms);
  for(const bad of [guarded.replace('!canCreate','canCreate'),guarded.replace('!canCreate','!false'),
    guarded.replace('return null;','return start(kind,pathname);'),guarded.replace('row.id','row.other'),
    guarded.replace('return null;','start(kind,pathname);')]){
    assert.throws(()=>verifyRouteCoverage([catalog+bad],forms));
  }
});

test('callbacks and lookalike function names cannot stand in for a refusal',()=>{
  for (const action of ['return open();','returnAll();','return editEverything();']){
    const changed=form.replace("mark({state:'forbidden'});",action);
    assert.throws(()=>verifyRouteCoverage([catalog+changed],forms));
  }
});
