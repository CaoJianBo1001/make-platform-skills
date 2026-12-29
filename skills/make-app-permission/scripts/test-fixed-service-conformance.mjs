import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixedSurface, verifyCreate, verifyGateway, verifyDeniedPage } from './fixed-service-conformance.mjs';

const route = (path, method) => ({route:{path,methods:{[method]:true}}});
const app = { _router:{stack:[route('/docs','post'),route('/docs/:id','get')]} };
test('fixed service without record deletion requires both a route inventory and bounded source',()=>{
  const minimal = 'const ids = new Set(); ids.delete(k);';
  assert.equal(fixedSurface(app,[minimal]).noDelete,true);
  for(const source of ["app.delete('/obj', go)", "api.delete(id)", "api['delete']('/docs')",
    "fetch(url,{method:'DELETE'})","gw.data(path, 'DeleteResource', dto)",'<Page onDelete={remove}/>','const removeRecord = async () => {}']) {
    assert.equal(fixedSurface(app,[minimal,source]).noDelete,false,source);
  }
  for (const method of ['delete','_all']) {
    assert.equal(fixedSurface({_router:{stack:[...app._router.stack,route('/docs/:id',method)]}},[minimal]).noDelete,false);
  }
  assert.throws(()=>fixedSurface({},[minimal]));
  for(const source of ['<Route path="/objects/:objectKey"/>','get("entityKey")','const {entityKey}=useParams()','matchPath("/entities/:key",path)']){
    assert.equal(fixedSurface(app,[source]).fixed,false,source);
  }
});
test('headers are checked on the actual IAM call, unrelated traffic cannot satisfy it',()=>{
  const iam={path:'/api/make/iam/v1/principal/permission',target:'MakeService.GetResource'};
  const schema={path:'/make/meta/v1/schema',target:'MakeService.GetResource'};
  verifyGateway([iam,schema]);
  for(const rows of [[schema],[iam],[{...iam,target:'MakeService.ListResources'},schema],[iam,schema,{...iam,target:undefined}]]) {
    assert.throws(()=>verifyGateway(rows));
  }
});
test('a successful result or a different create site cannot stand in for permission-filtered outgoing data',()=>{
  const input={title:'x', rows:[{value:5}]};
  const file=fileURLToPath(import.meta.url);
  const target={file,line:42};
  const call={path:'/api/docs',body:{data:input},stack:'at MyForm.save ('+file+':42:17)'};
  const contract={create:'/api/docs',property:'data',envelope:['data']};
  verifyCreate([call],input,contract,target);
  for(const rows of [[],[call,call],[{...call,path:'/api/other'}],[{...call,stack:'at save ('+file+':43:5)'}],
    [{...call,body:{...call.body,owner:1}}],[{...call,body:{data:{...input,owner:1}}}]]) {
    assert.throws(()=>verifyCreate(rows,input,contract,target));
  }
});
test('page denial must actually keep identity and navigation and discard protected DOM',()=>{
  assert.throws(()=>verifyDeniedPage({ok:true},'tester','/other','/blocked'));
});
test('an adapter without a production harness cannot replace static evidence',()=>{
  const file=fileURLToPath(new URL('audit-make-app-permission.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[file,'.','--fixed-service-adapter',fileURLToPath(new URL('permission-registry.mjs',import.meta.url))],{encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stdout,/fixed_service_conformance_failed/);
  assert.match(result.stdout,/no_ui_source/);
});
test('audit documents the strict warnings option',()=>{
  const cli=fileURLToPath(new URL('audit-make-app-permission.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'--help'],{encoding:'utf8'});
  assert.match(result.stdout,/--strict-warnings/u);
});
test('a second or ambiguous site cannot inherit the first create proof',async()=>{
  const {auditCreatePayloads}=await import('./create-payload-signals.mjs');
  const result=auditCreatePayloads(['api.save(input);api.save(also);'],[{name:'api.save',argument:0}]);
  assert.equal(result.sites.length,2);
  assert.notEqual(result.sites[0].index,result.sites[1].index);
});
test('ordinary object properties and route parameters are distinct',()=>{
  assert.equal(fixedSurface(app,['api.post(path,{headers:Object.fromEntries(h)})']).fixed,true);
  for(const source of ["matchPath('/list/:entity', path)","const route=':objectKey/detail'"]){
    assert.equal(fixedSurface(app,[source]).fixed,false);
  }
});
test('a newly discovered business route must be exercised',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const source="const list=pathname==='/list';const id=matchPath('/forms/:id',pathname);";
  const pages=['/list','/forms/44'];
  verifyRouteCoverage([source],pages);
  for(const extra of ["if (pathname==='/pay') return <Pay/>;",'<Route path="/extra"/>',"matchPath('/admin/:id',path)","{path:'/my-page'}"]){
    assert.throws(()=>verifyRouteCoverage([source+extra],pages),/untested route/);
  }
});
test('mounted router uncertainty cannot prove that deletion is absent',()=>{
  assert.throws(()=>fixedSurface({_router:{stack:[...app._router.stack,{name:'router'}]}},['']));
  for(const s of ["httpClient.delete(id)", "data.deleteRecord(id)", "const method = \`DELETE\`"]){
    assert.equal(fixedSurface(app,[s]).noDelete,false);
  }
});
test('backtick routes require coverage and interpolation cannot claim fixed routes',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const covered="const list=pathname==='/list';";
  for(const path of ['/billing','/billing/${id}']){
    assert.throws(()=>verifyRouteCoverage([covered+'const extra=pathname===`'+path+'`;'],['/list']),/untested route/);
  }
});
test('the same production create site through a symlink has the same identity',async t=>{
  const fs=await import('node:fs');
  const path=await import('node:path');
  const {tmpdir}=await import('node:os');
  const dir=fs.mkdtempSync(path.join(tmpdir(),'fixed-service-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=fs.realpathSync(fileURLToPath(import.meta.url));
  const link=path.join(dir,'workspace');
  fs.symlinkSync(path.dirname(source),link,'junction');
  const call={path:'/api/docs',body:{data:{x:1}},stack:'at save ('+source+':14:7)'};
  verifyCreate([call],{x:1},{create:call.path,property:'data',envelope:['data']},{file:path.join(link,path.basename(source)),line:14});
});
test('each disallowed field must be rejected without a second masking failure',async()=>{
  const {forbiddenInputs}=await import('./fixed-service-conformance.mjs');
  const input={label:'good',rows:[{value:'approved'}]};
  const cases=forbiddenInputs(input,'rows');
  assert.equal(cases.length,4);
  for (const field of ['tenant_id','ownerId']) {
    assert.equal(cases.filter(data=>Object.keys(data).length===3 && field in data && Object.keys(data.rows[0]).length===1).length,1);
    assert.equal(cases.filter(data=>Object.keys(data).length===2 && field in data.rows[0] && Object.keys(data.rows[0]).length===2).length,1);
  }
});
test('independent denies challenge the same authorized create route',async()=>{
  const {deniedRoutes}=await import('./fixed-service-conformance.mjs');
  const c={list:'/a',other:'/b',details:['/a/1'],form:'/a/new',entity:'source',otherEntity:'files'};
  const full={grant:{data:{permissions:[]}},caps:{read:true,create:true}};
  const trimmed={...full,caps:{read:true,create:false}};
  c.context={appId:'test',tenantId:'t'};
  const cases=deniedRoutes(c,full,trimmed).filter(row=>row.path===c.form);
  assert.equal(cases.filter(row=>row.access===trimmed).length,1);
  for(const key of ['data.record.create','meta.entity.read']) {
    assert.ok(cases.some(({access})=>access.caps.create && access.grant.data.permissions[0].permissionKey===key));
  }
  assert.deepEqual(full.grant.data.permissions,[]);
});

test('bounded type branch needs proof and every enumerated page',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const route="const form=matchPath('/forms/:type',pathname);";
  const guard="if (!form || !['invoice','receipt'].includes(form.params.type)) return null;";
  const pages=['/forms/invoice','/forms/receipt'];
  const source='function view(pathname){'+route+guard+'return render(form.params.type);}';
  verifyRouteCoverage([source],pages);
  for(const invalid of [source.replace(guard,''),source.replace('form.params','other.params'),source.replace('return null','report()'),
    source.replace(':type',':entity'),source.replace("'receipt'",'dynamic'),source.replace(guard,'function unused(){'+guard+'}')]){
    assert.throws(()=>verifyRouteCoverage([invalid],pages));
  }
  assert.throws(()=>verifyRouteCoverage([source],pages.slice(0,1)));
  assert.throws(()=>verifyRouteCoverage([source],[...pages,'/forms/other']));
});

test('path variables and data are separate from route declarations and references',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const source="const list=pathname==='/list';";
  for(const extra of ["const path=encodeURIComponent(id);", "const graphic={path:'/media/logo.svg'};",'<Icon path="/media/logo.svg"/>']){
    verifyRouteCoverage([source+extra],['/list']);
  }
  for(const extra of [
    '<Route path={dynamic}/>','<Route element={<Extra/>} path="/extra" />',
    '<Route element={<Extra/>} {...props}/>','const more={path:"/media/logo.svg",element:<Page/>};',
    'const more=[{path:"/media/logo.svg"}];','const page={path:"/media/logo.svg"}; createBrowserRouter([page]);',
    'if ("/inbox"===pathname) return null;','const path=compute();if(pathname===path)return null;',
    'const link={path:computed};','const route={path:"/extra"};',
  ]) assert.throws(()=>verifyRouteCoverage([source+extra],['/list']),undefined,extra);
});

test('typed local paths and custom route elements keep their distinct roles',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const source="const list=pathname==='/list';";
  verifyRouteCoverage([source+"function link(path: string) {const pathPart=encodeURIComponent(path);return pathPart;}"],['/list']);
  for (const extra of ['<PrivateRoute path="/extra" />','const tree=[{"path":"/extra"}];','<Route path={indirect} />','const x = {path:"/extra",element:<View/>};']) {
    assert.throws(()=>verifyRouteCoverage([source+extra],['/list']),undefined,extra);
  }
});

test('a file-like path used by a route and shorthand route values still require proof',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const source="const list=pathname==='/list';";
  for(const more of [
    ["const path=param; export const routes=[{path}];"],
    ["export const doc={path:'/export.pdf'};", "import {doc} from './doc';export const routes=[doc];"],
    ["export const doc={path:'/export.pdf'};", "import {doc as item} from './doc';createBrowserRouter([item]);"],
    ["const path='/extra'; const next={path,element:<Next/>};"],
  ])assert.throws(()=>verifyRouteCoverage([source,...more],['/list']));
});

test('unrelated file function arguments in a router module do not register pages',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const router="const routes=[{path:'/one'}];";
  for (const helper of [
    "function uploadFile(item, path, config){return save(item,path,config);}",
    "function uploadFile(item: Item, path: string, config: Config){return save(item,path,config);}",
    "const path = getFile(); const info = encodeURI(path);",
  ])verifyRouteCoverage([router+helper],['/one']);
});

test('仅识别可证明的路由比较，拒绝冒名、遮蔽、计算表达式和未覆盖选项',async()=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const router="const routes=[{path:'/box'},{path:'/people'}];";
  const move="import {useBlocker} from 'react-router'; useBlocker(({currentLocation,nextLocation})=>currentLocation.pathname !== nextLocation.pathname);";
  const select="const target=ok?'/box':'/people'; const keep=location.pathname===target;";
  const verify=source=>verifyRouteCoverage([router,source],['/box','/people']);
  verify(move+select);
  for(const source of [
    move.replace('react-router','other'), move.replace(' useBlocker(', ' function alternate(useBlocker){useBlocker(')+'}',
    move.replace('!== nextLocation','!== other'), move.replace('nextLocation.pathname','nextLocation.pathname+extra'),
    move+'if (pathname===dynamic.pathname) enter();', move+"if (pathname==='/extra') enter();",
    select.replace("'/people'","'/private'"),select.replace("'/people'",'config.path'),
    select.replace('const target','let target'),select.replace('===target','===target+id'),
    select.replace('const keep','const keep=target=>target && location.pathname===target; const other'),
    select.replace('const keep','function go(target){const keep')+'}',
    select.replace('const keep','for(const target of routes) if(location.pathname===target) enter();const keep'),
    select.replace('const keep=location.pathname===target;','function go(target,active=location.pathname===target){}'),
  ]) assert.throws(()=>verify(source),undefined,source);
});

test('固定记录地址按调用处的绑定和实际跳转核对',async t=>{
  const {verifyRouteCoverage}=await import('./fixed-service-conformance.mjs');
  const builder="const url=(id:string)=>'/items/'+encodeURIComponent(id);";
  const setup="import {useNavigate} from 'react-router-dom'; function useEditor(){const next=useNavigate();";
  const body="const path=url(id);if(view.path===path)return;view.path=path;";
  const base=setup+builder+'function change(){'+body;
  const go='void next({pathname:path},{replace:true});';
  const verify=(middle='',end=go,prefix=base)=>verifyRouteCoverage([prefix+middle+end+'}}'],['/items/1']);
  for(const code of ['function change(){'+builder+body+go+'}', 'function change(){'+body+go+'}'+builder])
    verifyRouteCoverage([setup+code+'}'],['/items/1']);
  const saved='const pos=offset();if(active) remember(pos);';
  await t.test('无关函数的同名参数不遮蔽地址或跳转',()=>{
    verify(saved,go,'function format(url:string,next,useNavigate){return url.trim();}'+base);
  });
  for(const middle of ['',saved]) {
    verify(middle);
    for(const extra of [',search:location.search,hash:location.hash',',search:""',',search,hash,'])
      await t.test((middle?'保存状态后':'直接')+extra,()=>verify(middle,go.replace('pathname:path','pathname:path'+extra)));
    for(const src of [base.replace('react-router-dom','fake'),base.replace('useEditor()','useEditor(useNavigate)'),
      base.replace('change()','change(url)'),base.replace('change()','change(next)')])
      assert.throws(()=>verify(middle,go,src));
    assert.throws(()=>verify(middle,go.replace('next','report'),'function report(value){}'+base));
  }
  for(const change of ['path=other;', 'view.path=other;', 'if(ok)return;', 'send(path);','navigate(other);','if(ready) ']) {
    assert.throws(()=>verify(change),undefined,change);
  }
  for(const field of ['pathname:other','pathname:path,...extra','pathname:path,pathname:other','pathname:path,[key]:other'])
    assert.throws(()=>verify('',go.replace('pathname:path',field)));
});
