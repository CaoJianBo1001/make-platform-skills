// Independent synthetic applications. No network, installed Skill or host source required.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { feedbackFixture, filteredRequestFixture, goodFiles, mixed } from '../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';
import { fixedHostSource as harness } from './lib/permission-fixed-host.mjs';
import { verifyScopeRoute } from '../skills/make-app-permission/scripts/principal-filter-conformance.mjs';
import { direct, expect, fixture, pageFile, serviceFile } from './lib/permission-audit-fixture.mjs';

test('参数解析拒绝重复值、选项冒充模块和未授权配置',t=>{
  const run = fixture(t,{'config.json':'{"fixedServiceAdapter":"test.mjs"}'});
  for (const args of [['--strict-warnings','--strict-warnings'], ['--fixed-service-adapter'],
    ['--fixed-service-adapter','a','--fixed-service-adapter','b'],['--config','config.json'],
    ...['--filter-adapter','--feedback-adapter','--fixed-service-adapter','--config'].map(opt=>[opt,'--strict-warnings'])]) {
    const result = run(...args);
    assert.equal(result.code,2,result.text);
    assert.match(result.text,/Usage:/);
    assert.doesNotMatch(result.text,/status: PASS/);
  }
});

const url = "'http://make-gateway.make-dev' + makeIamGatewayScope + PRINCIPAL_PERMISSION_PATH";
const iamDiagnostic = [undefined, /untrusted_permission_filter/, /permission_filter_requires_review/];
function wrapper(name, signature, args, headers) {
  return direct.replace(/return fetch\(.*?\);/,'return '+name+'('+args.replace('URL',url)+');')
    + '\nfunction '+name+'('+signature+'){return fetch(path,{method:"POST",headers:'+headers+',body:JSON.stringify(payload)});}';
}
const sender = wrapper('send','path, options, payload','URL, {headers}, body','options.headers');
// Same final request as the local function, with the receiver resolved at the call site.
const functionSender=wrapper('exchange','path, target, payload','URL, PRINCIPAL_PERMISSION_TARGET, body',"{'X-Make-Target':target,'Content-Type':'application/json'}");
const methodSender=functionSender
  .replace('return exchange(', 'return new Transport().exchange(')
  .replace('function exchange(', 'class Transport { exchange(')+'}';
const withHeaders=entries=>methodSender.replace("'X-Make-Target':target",entries+",'X-Make-Target':target");
const standardSender=withHeaders("Accept:'application/json','X-Make-Source':'app','X-Make-App-Key':process.env.MAKE_APP_KEY,'X-Log-Id':trace.id,traceparent:trace.parent");
const sessionSender=direct.replaceAll('getPrincipalPermissions','loadAccess').replace(/const headers = \{[^}]*\};[^;]*;/,
  `function exchange(path,target,payload){
    return fetch(path,{method:'POST',headers:{Cookie:req.headers.cookie,'X-Forwarded-Host':req.headers.host,
      'X-Forwarded-Proto':'https','X-Make-Target':target,'Content-Type':'application/json',
      Accept:'application/json','X-Make-Source':'app','X-Make-App-Key':process.env.MAKE_APP_KEY},body:JSON.stringify(payload)});
  }
  return exchange(${url},PRINCIPAL_PERMISSION_TARGET,body);`);
const configured=direct.replace('const appKey = process.env.MAKE_APP_KEY;',
  'const settings = Object.freeze({appKey:process.env.MAKE_APP_KEY}); const appKey = settings.appKey;');
const concatenated=direct.replace(/const scope = .*?;/,"const scope = 'make://' + tenantId + '/meta/app/' + appKey;");
const condition="if (path === '/iam/v1/principal/permission')";
for (const [label,service] of [
  ['类方法', methodSender], ['方法改名',methodSender.replaceAll('exchange(', 'call(')],
  ['JSON 协商头',withHeaders("Accept:'application/json'")],
  ['来源头',withHeaders("'X-Make-Source':'app'")],
  ['完整标准头',standardSender],
  ['会话与来源转发头',sessionSender],
  ['只读配置',configured], ['拼接范围',concatenated],
  ['独立路径条件',direct+'\nfunction accepts(path){'+condition+'return true;return false;}'],
  ['options',sender],
  ['target',wrapper('request','path, target, payload','URL, PRINCIPAL_PERMISSION_TARGET, body',"{'X-Make-Target':target}")],
  ['context',wrapper('relay','context, path, payload','req, URL, body',"{'X-Make-Target':PRINCIPAL_PERMISSION_TARGET}")],
  ['standard post',wrapper('post','path, payload, options','URL, body, {headers}','options.headers')],
  ['wire post',wrapper('makeWirePost','ctx, path, payload','req, URL, body',"{'X-Make-Target':PRINCIPAL_PERMISSION_TARGET}")],
]) for (const browser of [false,true]) {
  test('三参数实际发送 '+label+' '+(browser?'浏览器过滤':'可信范围'), async t=>{
    const source = browser ? service.replace('const body = { scope };','const body = {scope}; const ref=body; Object.assign(ref,{filter:req.body.filter});') : service;
    const captured = source.replaceAll('process.env.MAKE_APP_KEY','"Widget"').replace('return fetch(', 'return observe(');
    assert.doesNotMatch(captured,/\bfetch\(/);
    const trace={id:'1'.repeat(32),parent:'00-'+'1'.repeat(32)+'-'+'2'.repeat(16)+'-01'};
    const api = await import('data:text/javascript,'+encodeURIComponent('const trace='+JSON.stringify(trace)+',observe=(url,init)=>({url,init});\n'+captured));
    let handler;
    api.registerPrincipalPermissionRoutes({get(_,cb){handler=cb;}});
    const filter = {expression:'INPUT'};
    const {url:actual,init} = await handler({headers:{cookie:'fixture',host:'ui.invalid'},verifiedIdentity:{tenantId:'tenant'},body:{filter}});
    assert.ok(actual.endsWith('/api/make/iam/v1/principal/permission'));
    assert.equal(init.method,'POST');
    assert.equal(init.headers['X-Make-Target'],'MakeService.GetResource');
    if(service===sessionSender)assert.deepEqual(init.headers,{
      Cookie:'fixture','X-Forwarded-Host':'ui.invalid','X-Forwarded-Proto':'https',
      'X-Make-Target':'MakeService.GetResource','Content-Type':'application/json',Accept:'application/json',
      'X-Make-Source':'app','X-Make-App-Key':'Widget',
    });
    if(service===standardSender)assert.deepEqual(init.headers,{
      'X-Make-Target':'MakeService.GetResource','Content-Type':'application/json',Accept:'application/json',
      'X-Make-Source':'app','X-Make-App-Key':'Widget','X-Log-Id':trace.id,traceparent:trace.parent,
    });
    assert.deepEqual(JSON.parse(init.body),{scope:'make://tenant/meta/app/Widget',...(browser ? {filter} : {})});
    const run = fixture(t,{[serviceFile]:source});
    expect(run('--strict-warnings'),browser ? 1 : 0,browser ? /untrusted_permission_filter/ : undefined);
  });
}
const unknown = sender.split('\nfunction send(')[0];
const optionPost = unknown.replace('send(','client.post(').replace('{headers}, body','body, options')
  .replace('return client.post(','const options={headers}; return client.post(');
for (const [name,source,code] of [
  ['未知选项',unknown,2],
  ['无法确定接收者',methodSender.replace('new Transport()','factory()'),2],
  ['实例覆盖发送方法',methodSender.replace('class Transport {','class Transport { constructor(){ this.exchange = other; }'),2],
  ['类方法改写请求体',methodSender.replace('JSON.stringify(payload)','JSON.stringify(other)'),2],
  ['类方法发送浏览器请求体',methodSender.replace('JSON.stringify(payload)','JSON.stringify(req.body)'),1],
  ['标准头重复目标',standardSender.replace('Accept:',"'x-make-target':target,Accept:"),2],
  ['标准头动态键',standardSender.replace('Accept:', '[name]:'),2],
  ['标准头来源改写',standardSender.replace("'app'","'other'"),2],
  ['标准头应用不明',standardSender.replace("Key':process.env.MAKE_APP_KEY","Key':other.appKey"),2],
  ['标准头与范围使用不同应用来源',standardSender.replace('const appKey = process.env.MAKE_APP_KEY;', "const appKey = 'DifferentApp';"),2],
  ['标准头不可改写请求体',standardSender.replace('trace.id','rewrite(payload)'),2],
  ['会话头不能使用浏览器参数',sessionSender.replace('req.headers.cookie','req.query.cookie'),2],
  ['转发头不能动态改写请求',sessionSender.replace('req.headers.host','rewrite(payload)'),2],
  ['转发协议来源不明',sessionSender.replace("'https'","req.headers.proto"),2],
  ['标准头不代替权限来源',standardSender.replace('req.verifiedIdentity.tenantId','req.body.tenantId'),1],
  ['类方法接收浏览器范围',methodSender.replace('{ scope };','{scope:req.query.scope};'),1],
  ['只读配置包含浏览器输入',configured.replace('process.env.MAKE_APP_KEY','req.body.appKey'),1],
  ['同名未知配置',configured.replace('process.env.MAKE_APP_KEY','applicationFromElsewhere'),2],
  ['拼接中含其他路径',concatenated.replace("'/meta/app/'","'/meta/app/other/'"),2],
  ['条件中的真实请求',direct+"\nfunction accepts(req){if (post('/iam/v1/principal/permission',{scope:req.body.scope})) return true;}",1],
  ['未知选项第三参来自浏览器',unknown.replace('{ scope };','{scope,filter:req.body.filter};'),1],
  ['自定义请求第二参是端点',unknown.replace('send('+url+', {headers}, body)','relay(req, '+url+', body)').replace('{ scope };','{scope,filter:req.query.filter};'),1],
  ['三参数固定过滤未对照',sender.replace('{ scope };','{scope,filter:{expression:"test"}};'),2],
  ['错误的请求绑定',sender.replace('JSON.stringify(payload)','JSON.stringify(other)'),2],
  ['请求体展开',unknown.replace(', body);',', ...parts);'),2],
  ['业务自定义三参',direct+'\nrelay(req,"/records",{filter:req.query.filter});',0],
  ['标准请求尾逗号',direct.replace('JSON.stringify(body) });','JSON.stringify(body) },);'),0],
  ['标准三参选项来自浏览器',unknown.replace('send(','client.post(').replace('{headers}, body','body, req.body'),1],
  ['标准三参选项未核实',unknown.replace('send(','client.post(').replace('{headers}, body','body, options'),2],
  ['标准三参可信选项',optionPost,0],
  ['三参选项重写最终请求体',optionPost.replace('return client.post(','options.data=req.body;return client.post('),1],
  ['三参选项动态变换',optionPost.replace('return client.post(','options.body=configured;return client.post('),2],
  ['局部同名函数不能直接套用标准签名',optionPost.replace('client.post(', 'post(')
    .replace('const options={headers};','const post=(...args)=>other(...args); const options={headers};'),2],
  ['请求被其他作用域的同名函数冒认',unknown+'\nfunction nested(){'+sender.slice(sender.indexOf('function send('))+'}',2],
  ['未知三参有尾逗号',unknown.replace(', body);',', body,);'),2],
  ['不能从其他方法借用参数位置',sender.replace('return send(','return api.send('),2],
  ['双重端点不等于可信',unknown.replace('{headers}, body','PRINCIPAL_PERMISSION_PATH, body'),2],
  ['无法证明三参封装为 POST',sender.replace('method:"POST"','method:"GET"'),2],
  ['封装内以新对象重写请求体',sender.replace('JSON.stringify(payload)','JSON.stringify({...payload,filter:req.body.filter})'),1],
]) test(name,t=>{
  const run=fixture(t,{[serviceFile]:source});
  const result=run('--strict-warnings');
  expect(result,code,iamDiagnostic[code]);
  if (source===unknown) assert.doesNotMatch(result.text,/prove IAM decisions/);
});

for(const [kind,service] of [['普通函数',functionSender],['类方法',methodSender]]) {
  for(const [label,source,code] of [
    ['头名大小写',service.replace("Target':target","TARGET':target"),0],
    ['更换操作头',service.replace("Target':target","Target':'MakeService.UpdateResource'"),2],
    ['重复操作头',service.replace("'Content-Type'","'x-make-target':'other','Content-Type'"),2],
    ['展开覆盖',service.replace("Target':target","Target':target,...extra"),2],
    ['动态覆盖',service.replace("Target':target","Target':target,[key]:'other'"),2],
    ['发送格式不符',service.replace('application/json','text/plain'),2],
    ['目标参数改写',service.replace('const body = { scope };',"const body = {scope};let op='MakeService.GetResource';op='MakeService.ListResources';")
      .replace(', PRINCIPAL_PERMISSION_TARGET, body',', op, body'),2],
  ])test('三参目标头 '+kind+' '+label,t=>{
    assert.notEqual(source,service);
    expect(fixture(t,{[serviceFile]:source})('--strict-warnings'),code,iamDiagnostic[code]);
  });
}


const save=`export async function submit(input,sdk,rights) {
  if(!rights.create || !rights.editLines) return false;
  if(Object.keys(input).some(key=>!['label','rows'].includes(key)))return false;
  if(input.rows.some(row=>Object.keys(row).some(key=>key!=='value')))return false;
  await sdk.post('/items',{data:input});
  return true;
}`;
const fixedRouter="export const paths = [{path:'/list'},{path:'/list/:id'},{path:'/new'},{path:'/teams'}];";
const fixedPage=goodFiles.page
  .replace(/^.*(?:canDeleteRecord|onDelete=|ObjectNavigation|MasterDataCanvasTable|return createRecord).*$/gm,'')
  .replace('await refreshSchema();','await loadCapabilities();')
  .replaceAll('createFields','authorizedInputs')+'\n<Editor onEdit={canUpdateRecord ? openEdit : undefined}/>';
const service=goodFiles.service.replace("'X-Make-Target': PRINCIPAL_PERMISSION_TARGET,","...gatewayHeaders,");
const cli=['--strict-warnings','--config','audit.json','--fixed-service-adapter','host.mjs'];
function fixed(t,{fault='none',router=fixedRouter,page=fixedPage,create=save,api=service,host=harness,modules={}}={}) {
  const config=JSON.stringify({createCalls:[{name:'sdk.post',argument:1,property:'data'}]});
  return fixture(t,{
    'apps/ui/src/router/AppRouter.jsx':router,
    [pageFile]:page,
    'apps/ui/src/save.mjs':create,
    [serviceFile]:api,
    'host.mjs':host.replace("fault = 'none'","fault = '"+fault+"'"),
    'audit.json':config,
    'test/permission-audit.json':config,
    'test/adapters/fixed-service.mjs':"export * from '../../host.mjs';",
    ...modules,
  });
}

for (const [name,change,code] of [
  ['同一应用',source=>source,0],
  ['其他租户',source=>source.replace("tenantId:'test'","tenantId:'other'"),1],
  ['其他应用',source=>source.replace("appId:'App'","appId:'Other'"),1],
]) test('固定页面、三参数过滤与反馈证据必须同时成立 '+name,t=>{
  const {filtered,adapter,expression}=filteredRequestFixture(direct,'const body = { scope };');
  const host=change(harness.replace('const projection = null;', 'const projection = '+JSON.stringify(expression)+';'));
  const api=filtered.replace('req, send) {','req, post) {').replace('return send(', 'return post(')
    .replace("{ method: 'POST', headers, body: JSON.stringify(body) }",'body, {headers}');
  assert.ok(api.includes('return post(') && api.includes('body, {headers}'));
  const compare=adapter.replace('}, send);', "}, (url,body,{headers})=>send(url,{method:'POST',headers,body:JSON.stringify(body)}));");
  const run=fixed(t,{host,api,modules:{'package.json':'{"type":"module"}','compare.mjs':compare,'feedback.mjs':feedbackFixture}});
  const result=run('--filter-adapter','compare.mjs',...cli,'--feedback-adapter','feedback.mjs');
  expect(result,code,code ? /permission_filter_evidence_failed/ : /permission filter conformance: PASS/);
  assert.match(result.text,/^fixed-service conformance: .+ passed$/m);
  assert.match(result.text,/administrator feedback conformance: .*passed/);
  assert.doesNotMatch(result.text,/make:\/\/|rules-1|user:test/);
});

for(const [name,url,header,code] of [
  ['认证指南的原始装饰器','withMakeAppContext(url,{appKey:"App"})','App',0],
  ['其他应用','url+"?appKey=Other"','App',1],
  ['重复应用','url+"?appKey=App&appKey=App"','App',1],
  ['额外参数','url+"?appKey=App&filter=true"','App',1],
  ['应用头与范围不一致','url','Other',1],
]) test('字面量过滤核对实际应用标识 '+name,t=>{
  const guide=fs.readFileSync(new URL('../skills/make-app-auth/references/auth-app-context.md',import.meta.url),'utf8');
  const decorator=guide.match(/<!-- executable-app-key-context -->\s*```js\n([\s\S]*?)\n```/u)[1];
  const {filtered,adapter}=filteredRequestFixture(direct,'const body = { scope };');
  const compare=decorator+'\n'+adapter.replace('}, send);',
    `},(url,init)=>{init.headers['X-Make-App-Key']='${header}';return send(${url},init);});`);
  const run=fixture(t,{[serviceFile]:filtered,'compare.mjs':compare});
  expect(run('--strict-warnings','--filter-adapter','compare.mjs'),code,
    code ? /permission_filter_evidence_failed/ : /permission filter conformance: PASS/);
});

test('安装指南的严格验收命令在含空格的路径与标准网关前缀下可直接执行',t=>{
  const guide=fs.readFileSync(new URL('../skills/make-app-permission/references/fixed-service-verification.md',import.meta.url),'utf8');
  const command=guide.match(/```bash\n([^`]+)\n```/)[1].replace(/\\\n/g,' ');
  const args=command.trim().replaceAll('"','').split(/\s+/);
  assert.deepEqual(args.slice(0,4),['node','--enable-source-maps','<skill-dir>/scripts/audit-make-app-permission.mjs','<project-root>']);
  expect(fixed(t,{fault:'prefix'})(...args.slice(4)),0,/fixed-service conformance: .*passed/);
});

test('固定页面的完整证据只补同一作用域内缺少的静态证据',t=>{
  const run=fixed(t);
  const baseline=run('--config','audit.json');
  expect(baseline,1,/entity_route_not_gated_by_meta_entity_read/);
  assert.match(baseline.text,/delete_surface_unverified/);
  assert.match(baseline.text,/create_payload_unverified_call/);
  const result=run(...cli);
  expect(result,0,/fixed-service conformance: .*passed/);
  assert.match(result.text,/behavioral=1/);
  const combined=run('--feedback-adapter','absent.mjs',...cli,'--filter-adapter','absent.mjs');
  expect(combined,1,/permission_filter_not_bound/);
  assert.match(combined.text,/administrator_feedback_adapter_missing/);
  assert.match(combined.text,/fixed-service conformance: .*passed/);
});

// The mounted list exposes the correct links. It cannot prove a different render site.
const reloadHost=harness+"\ncontract.recovery='reload';";
const menuHost=reloadHost.replace('...(canCreate?[c.form]:[])',"'/'");
const menuView=view=>({
  'apps/ui/src/Panel.jsx':`import {Menu} from 'antd'; import {Link} from 'react-router-dom';
    export function Panel({read,files}) {
      const items=[{key:'/',label:<Link to="/">首页</Link>},
        ...(read?[{key:'/list',label:<Link to="/list">列表</Link>}]:[]),
        ...(files?[{key:'/teams',label:<Link to="/teams">团队</Link>}]:[])];
      return <nav><Menu items={items}/></nav>;
    }`,
  'apps/ui/src/View.jsx':`import {Panel} from './Panel'; import {Link} from 'react-router-dom';
    export function View({mobile,path,read,files}){return ${view};}`,
});
for (const [name,modules,code] of [
  ['手机按权限过滤，桌面同址菜单始终显示',menuView(`mobile
    ? <nav><Link to="/">首页</Link>{read&&<Link to="/list">列表</Link>}{files&&<Link to="/teams">团队</Link>}</nav>
    : <Panel read={true} files={true}/>`),1],
  ['同一菜单只在目标页检查该对象的权限',
    menuView('<Panel read={read} files={path==="/teams"?files:(files||read)}/>'),1],
  ['当前菜单按对象元数据权限逐项过滤',{
    'apps/ui/src/View.jsx':`import {Menu} from 'antd'; export function View({items,access}){
      const allowed=items.filter(item=>canUseEntityOperation(access,item.key,META_ENTITY_READ));
      return <nav><Menu items={allowed}/></nav>;}`},0],
]) test('固定页面导航独立验收 '+name,t=>{
  const result=fixed(t,{host:menuHost,modules})(...cli);
  assert.match(result.text,/fixed-service conformance: .*passed/);
  expect(result,code);
  assert.deepEqual(result.diagnostics,code ? ['entity_navigation_not_gated_by_meta_entity_read'] : []);
  if(code)assert.match(result.text,/unproven menu binding.*meta\.entity\.read/);
});

const rowTable="contract.rowTable={id:'grid-pane',component:'OrderTable',instance:canvas=>canvas.grid};";
const dualHost=source=>source.replace('mount(initial,api,context)','mount(initial,api,context,{desktop=false}={})')+rowTable;
for(const [name,source,links,code] of [
  ['新建入口和其他授权入口保持一致',reloadHost,'links',0],
  ['同一批入口仅顺序不同',reloadHost,'desktop?[...links].reverse():links',0],
  ['新建页未列入菜单',menuHost,'links',0],
  ['首页入口只在默认挂载可见',menuHost,"links.filter(x=>!desktop||x!=='/')",1],
  ['保留新建入口但桌面缺少其他授权入口',reloadHost,'links.filter(x=>!desktop||denied||x!==c.other)',1],
]) test('同一授权下核对桌面与默认挂载 '+name,t=>{
  const host=dualHost(source).replace("return selector==='nav a'?links.map",`return selector==='nav a'?(${links}).map`);
  expect(fixed(t,{host})(...cli),code,code ? /fixed_service_conformance_failed/ : /fixed-service conformance: .*passed/);
});

for (const [name,change] of [
  ['撤对象权限后仍显示列表入口','if(!item) links.push(c.list);'],
  ['撤对象权限后仅保留新建入口','if(!item) links.push(c.form);'],
  ['详情页缺少拒绝反馈','if(!item && path===c.details[0]) denied=false;'],
  ['直达新建页仍开放表单','if(!item && path===c.form){form=true;denied=false;}'],
  ['拒绝反馈旁仍显示编辑器','if(!item && path===c.form) form=true;'],
  ['撤创建权限后仍保留新建入口',"if(blocked(c.entity,'data.record.create')) links.push(c.form);"],
  ['没有记录读权时错误阻断独立创建','if(item && !canRead && path===c.form) form=false;'],
  ['错误要求 Service 读能力才能创建','if(!caps.read && path===c.form) form=false;'],
]) for(const desktop of [false,true]) test(`固定页面拒绝场景 ${desktop?'桌面':'默认'}端${name}`,t=>{
  const host=dualHost(reloadHost).replace('if(!denied && path===c.list)',
    `if(desktop===${desktop}){${change}} if(!denied && path===c.list)`);
  const result=fixed(t,{host})(...cli);
  expect(result,1,/fixed_service_conformance_failed/);
  assert.match(result.text,/entity_route_not_gated_by_meta_entity_read/);
});

const desktopHost=dualHost(reloadHost);
const projectedHost=(source,asyncAdapter=false)=>source.replace('marker=>({marker})',asyncAdapter
  ? "async (marker,{body}={})=>{if(body?.view!=='summary')return {marker};await new Promise(setImmediate);return {count:1}}"
  : "(marker,{body}={})=>body?.view==='summary'?{count:1}:{marker}");
for(const [mode,source] of [['原页',harness],['双端重载',desktopHost]]){
  for(const [name,adapter,code] of [
    ['旧单参 async','async marker=>({marker})',0],
    ['旧单参 Promise','marker=>Promise.resolve({marker})',0],
    ['异步响应缺行标记','async marker=>({})',1],
  ])test(`列表异步适配 ${mode}${name}`,t=>{
    const host=source.replace('marker=>({marker})',adapter);
    expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/status: PASS/);
  });
  test(`列表异步适配 ${mode}被捕获的异常不能充当汇总`,t=>{
    const host=projectedHost(source,true).replace('await new Promise(setImmediate);return {count:1}',"throw Error('summary failed')")
      .replace('row=(await api.post(c.query)).marker;',`
        row=(await api.post(c.query)).marker;
        if(queries===2 && caps.create)await api.post(c.query,{view:'summary'}).catch(()=>{});`);
    expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
  });
  for(const [phase,step] of [['筛选',2],['返回',3]])for(const view of ['list','summary']){
    test(`列表响应数量 ${mode}${phase}后另查 ${view}`,t=>{
      const host=projectedHost(source).replace('row=(await api.post(c.query)).marker;',`
        row=(await api.post(c.query,{view:'list',filter:'open'})).marker;
        if(queries===${step} && caps.create){
          await api.post(c.query,{view:'${view}',filter:'closed'});
          console.log('second projection delivered');
        }`);
      const result=fixed(t,{host})(...cli);
      assert.match(result.text,/second projection delivered/);
      expect(result,view==='list'?1:0,view==='list'?/fixed_service_conformance_failed/:/status: PASS/);
    });
  }
}
for(const [name,condition,restore,round=2] of [
  ['对象入口','path===c.other && denied','links.push(c.other)'],
  ['受保护编辑器','path===c.other && denied','form=true'],
  ['应用无授权','!grant.data.permissions.length','form=true'],
  ['撤权后重新导航','path===c.list && denied && queries===2','form=true',3],
]) for(const desktop of [false,true]) test(`拒绝页尾轮渲染 ${desktop?'桌面':'默认'}端${name}`,t=>{
  const host=desktopHost.replace('let path=initial','let rounds=0;let path=initial')
    .replace('flush(){}',`flush(){if(desktop===${desktop} && ${condition} && ++rounds===${round}){${restore}}}`);
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});

for(const [name,read,code,asyncAdapter=false] of [
  ['汇总先到','await summary();row=(await list()).marker;',0],
  ['列表先到','row=(await list()).marker;await summary();',0],
  ['列表与汇总并发','row=(await Promise.all([list(),summary()]))[0].marker;',0],
  ['并发汇总晚于列表 403 返回','row=(await Promise.all([list(),summary()]))[0].marker;',0,true],
  ['仅其他对象被拒时首屏先查汇总',"if(!blocked(c.entity,'meta.entity.read') && blocked(c.otherEntity,'meta.entity.read') && queries===1)await summary();row=(await list()).marker;",0],
  ['首屏重复列表','row=(await list()).marker;await list();',1],
  ['首屏重复汇总','await summary();await summary();row=(await list()).marker;',1],
  ['403 后补查汇总','try{row=(await list()).marker;}catch(error){await summary();throw error;}',1],
  ['异步 403 后补查汇总','try{row=(await list()).marker;}catch(error){await summary();throw error;}',1,true],
]) for(const [mode,source] of [['原页',harness],['双端重载',desktopHost]]) test(`列表分投影 ${mode}${name}`,t=>{
  const host=projectedHost(source,asyncAdapter)
    .replace('row=(await api.post(c.query)).marker;',`
      const list=()=>api.post(c.query,{view:'list'});
      const summary=()=>api.post(c.query,{view:'summary'});
      ${read}`);
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/status: PASS/);
});
for(const [name,more] of [
  ['追加响应外记录',"{id:9,title:'unrelated'}"],
  ['重复当前记录',"{title:row}"],
]) test('成功更新桌面行集 '+name,t=>{
  const host=desktopHost.replace('[{title:row}]',`(queries>1?[{title:row},${more}]:[{title:row}])`);
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});
for(const [name,after,code] of [
  ['汇总在列表之后','await api.post(c.query,{view:"summary"})',0],
  ['同一操作重复读取相同列表','await api.post(c.query)',1],
  ['同参数重复请求被宿主捕获','try{await api.post(c.query)}catch{}',1],
]) test('列表请求归属 '+name,t=>{
  const host=projectedHost(desktopHost).replace('path=next;await resolve();',
    'path=next;await resolve();if(queries===3&&!denied){'+after+'}');
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/status: PASS/);
});

// A summary issued alongside the list may settle after the list's 403.
// The old row must already be gone, and must stay gone until user recovery.
for(const [mode,source] of [['原页',harness],['整页',desktopHost]]) {
  for (const [name,clear,late,code] of [
    ['拒绝后丢弃旧结果',"row='';",'',0],
    ['等到旧请求完成才清行','',"row='';",1],
    ['旧请求回填已拒绝的行',"row='';",'row=previous;',1],
  ]) test('固定列表在途请求 '+mode+name,t=>{
    const host=projectedHost(source,true)
      .replace('let path=initial','let pending;let path=initial')
      .replace('row=(await api.post(c.query)).marker;',`
        const previous=row;
        if(queries===2)pending=api.post(c.query,{view:'summary'}).then(()=>{
          if(denied){console.log('late summary delivered');${late}}
        });
        row=(await api.post(c.query,{view:'list'})).marker;`)
      .replace("if(fault!=='stale') row='';",clear)
      .replace('flush(){}','async flush(){await pending;}')
      .replace('if(node===c.recheck) await access();',"if(node===c.recheck){row='';await access();}");
    const result=fixed(t,{host})(...cli);
    expect(result,code,code?/fixed_service_conformance_failed/:/fixed-service conformance: .*passed/);
    if(clear)assert.match(result.text,/late summary delivered/);
  });
}
test('固定列表在途请求 桌面拒绝时必须先销毁旧表',t=>{
  const host=desktopHost.replace("row='',form=false","row='',disposed=false,form=false")
    .replace('path===c.list && !denied;', 'path===c.list && (!denied || desktop && queries===2 && !disposed);')
    .replace('flush(){}','flush(){if(denied)disposed=true;}');
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});
for(const [name,second,code] of [
  ['省略 undefined 后重复','{view:"list",filter:{status:"open",type:undefined}}',1],
  ['仅对象属性顺序不同仍重复','{filter:{status:"open"},view:"list"}',1],
  ['相同筛选的不同投影','{filter:{status:"open"},view:"summary"}',0],
]) test('固定列表 JSON 请求 '+name,t=>{
  const host=projectedHost(desktopHost).replace('api.post(c.query)','api.post(c.query,{view:"list",filter:{status:"open"}})')
    .replace('path=next;await resolve();',`path=next;await resolve();if(queries===3&&!denied)await api.post(c.query,${second});`);
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/status: PASS/);
});
for(const [name,late,code] of [
  ['手机恢复旧行','if(!desktop)row=first;',1],
  ['仅画布恢复旧行','if(desktop)canvas.grid.getTableData=()=>[{title:first}];',1],
  ['重新显示被拒入口',"if(blocked(c.otherEntity,'meta.entity.read'))links.push(c.other);",1],
  ['仅调整菜单顺序','links.reverse();',0],
]) test('固定列表尾轮刷新 '+name,t=>{
  const host=desktopHost.replace("row='',form=false","row='',first,flushes=0,form=false")
    .replace('row=(await api.post(c.query)).marker;', 'row=(await api.post(c.query)).marker;first ||= row;')
    .replace('flush(){}',`flush(){if(queries===3&&!denied&&++flushes===2){${late}}}`);
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/status: PASS/);
});
for(const [name,condition] of [
  ['拒绝页隐藏入口，已授权列表却仍显示', '!other && path===c.list'],
  ['仅桌面已授权列表重新显示被拒入口','desktop && !other && path===c.list'],
  ['仅手机已授权列表重新显示被拒入口','!desktop && !other && path===c.list'],
]) test('同一授权在不同页面的菜单 '+name,t=>{
  const host=desktopHost.replace('if(!denied && path===c.list)',`if(${condition})links.push(c.other); if(!denied && path===c.list)`);
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});

// Keep the record id and a visible field. A later successful response may
// remove or mask a value without returning 403. Neither view may restore it.
for(const desktop of [false,true])test('固定列表成功收窄 汇总完成前不得保留旧字段 '+(desktop?'桌面':'手机'),t=>{
  const host=projectedHost(desktopHost,true)
    .replace("row='',form=false","row='',note,form=false")
    .replace('row=(await api.post(c.query)).marker;',`
      if(queries===2 && desktop===${desktop}){
        note=row;
        void api.post(c.query,{view:'summary'}).then(()=>{note=undefined;});
      }
      row=(await api.post(c.query,{view:'list'})).marker;`)
    .replace('denied=true;', 'denied=true;note=undefined;')
    .replace('return row;', "return row+(!desktop && note || '');")
    .replace('[{title:row}]','[{title:row,note}]');
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});
for(const [name,update,code,navigate=''] of [
  ['字段移除后使用新行','current=result',0],
  ['手机端合并旧字段','current=desktop ? result : {...current,...result}',1],
  ['只在画布中保留旧值','current=desktop ? {...current,...result} : result',1],
  ['完整授权分支仍合并旧字段','current=grant.data.permissions.some(p=>p.effect==="deny") ? result : {...current,...result}',1],
  ['脱敏后仍取此前明文','current={...result,phone:first.phone}',1],
  ['重新导航恢复旧行','current=queries===3 ? first : result',1],
  ['重新查询却仍显示第二次结果','if(queries!==3)current=result',1],
  ['重用已更新的结果','current=result',0,'if(path===next && queries===2 && !denied)return;'],
  ...[false,true].map(desktop=>['返回复用后末帧恢复旧字段 '+(desktop?'桌面':'手机'),'current=result',1,
    `if(path===next && queries===2 && !denied){
      let frames=0;
      this.flush=()=>{if(++frames===2 && desktop===${desktop}){
        if(desktop) current.note=first.note; else row+=first.note;
      }};
      return;
    }`]),
  ['返回只补汇总并复用已更新行','current=result',0,'if(path===next && queries===2 && !denied){await api.post(c.query,{view:"summary"});return;}'],
  ['汇总范围变化时独立补查','current=result',0,'if(path===next && queries===2 && !denied)await api.post(c.query,{view:"summary"});'],
  ['重复查同一列表只显示最后一次','current=result',1,'if(path===next && queries===2 && !denied)await query();'],
  ['再导航重复查权限','current=result',1,'if(path===next && queries===2 && !denied)await access();'],
]) test('固定列表成功收窄 '+name,t=>{
  const host=desktopHost.replace('marker=>({marker})',
    "(marker,{narrowed,body}={})=>body?.view==='summary'?{count:1}:({id:1,title:marker,...(narrowed?{phone:'****'}:{phone:marker,note:marker})})")
    .replace("row='',form=false","row='',first,current,form=false")
    .replace('row=(await api.post(c.query)).marker;',`const result=await api.post(c.query);first ||= result;
      ${update};row=desktop?current.title:Object.values(current).join(' ');`)
    .replace('path=next;',navigate+'path=next;')
    .replace('[{title:row}]','[current]');
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/fixed-service conformance: .*passed/);
});

for(const origin of ['https://TEST.invalid','https://test.invalid:443'])test('IAM 等价地址 '+origin,t=>{
  const host=harness.replace('https://test.invalid',origin);
  expect(fixed(t,{host})(...cli),0);
});
for(const [name,query,headers,code] of [
  ['同一部署','?appKey=App',"'X-Make-App-Key':'App','X-Tenant-Id':'test'",0],
  ['其他应用参数','?appKey=Other','',1],
  ['相同应用参数重复','?appKey=App&appKey=App','',1],
  ['其他参数','?appKey=App&filter=x','',1],
  ['应用头不一致','?appKey=App',"'x-make-app-key':'Other'",1],
  ['租户头不一致','',"'X-Tenant-Id':'other'",1],
]) test('固定页实际 IAM 出站 '+name,t=>{
  const host=harness.replace("wire('https://test.invalid'+url,",`wire('https://test.invalid'+url+(url===iam?'${query}':''),`)
    .replace("headers:{'X-Make-Target'",`headers:{${headers}${headers?',':''}'X-Make-Target'`);
  expect(fixed(t,{host})(...cli),code,code?/fixed_service_conformance_failed/:/fixed-service conformance: .*passed/);
});

for(const [mode,host] of [['原页重试',harness],['双端重载',desktopHost]]) {
  for(const [name,from,to] of [
    ['读取 403 后仅在恢复前丢失独立新建','denied=true;', 'denied=true;links=links.filter(x=>x!==c.form);'],
    ['只撤创建字段却移除其他对象','other?[c.other]','other && caps.create?[c.other]'],
  ]) test('固定页面撤权菜单 '+mode+name,t=>{
    const changed=host.replace(from,to);
    assert.notEqual(changed,host);
    expect(fixed(t,{host:changed})(...cli),1,/fixed_service_conformance_failed/);
  });
}
for(const [name,host,condition] of [
  ['桌面撤创建字段后仅在表单页隐藏新建',desktopHost,'canCreate || desktop && !caps.create && path!==c.form'],
  ['原页重试后仅在表单页隐藏新建',harness,'canCreate || !caps.create && path!==c.form'],
  ['桌面仅撤记录读权却隐藏独立新建',desktopHost,'canCreate && (!desktop || canRead)'],
  ['两端新建菜单都错误依赖读取能力',desktopHost,'canCreate && caps.read'],
  ['仅桌面其他对象拒绝时丢失新建',desktopHost,'canCreate && (!desktop || other)'],
  ['双端其他对象拒绝时同时丢失新建',desktopHost,'canCreate && other'],
  ['原页重试其他对象拒绝时丢失新建',harness,'canCreate && other'],
]) test('固定页面撤权菜单 '+name,t=>{
  const changed=host.replace('canCreate?[c.form]',condition+'?[c.form]');
  assert.notEqual(changed,host);
  expect(fixed(t,{host:changed})(...cli),1,/fixed_service_conformance_failed/);
});

for(const [name,host] of [
  ['直达桌面拒绝页仍保留表格和行数据',desktopHost
    .replace('path===c.list && !denied;', "path===c.list && (!denied || desktop && blocked(c.entity,'meta.entity.read'));")
    .replace('title:row',"title:row || 'retained-row'")],
  ['应用拒绝仍保留编辑器',desktopHost.replace('if(!grant.data.permissions.length) return;', 'if(!grant.data.permissions.length){form=desktop;return;}')],
  ['原页恢复后进入拒绝页仍保留编辑器',harness.replace('path=next;await resolve();','path=next;await resolve();if(path===c.form && denied) form=true;')],
  ['桌面刷新后进入拒绝页仍保留编辑器',desktopHost.replace('path=next;await resolve();','path=next;await resolve();if(desktop && path===c.form && denied) form=true;')],
  ['原页错误要求 Service 读能力才能创建',harness.replace('item && caps.create','item && caps.read && caps.create')],
]) test('固定页面拒绝场景 '+name,t=>{
  expect(fixed(t,{host})(...cli),1,/fixed_service_conformance_failed/);
});

// A disposed canvas says nothing about the parent's cached fields or rows.
for (const [name,expression,code] of [
  ['按读权清空','canReadRecord ? recordState.items : []',0],
  ['独立缓存','cachedRows',1],
  ['可变引用','lastRows.current',1],
  ['空列表回退','tableRows.length ? tableRows : lastRows.current',1],
  ['合并历史字段','tableRows.map(row=>({...row,...cachedFields[row.id]}))',1],
]) test('固定页面实例已销毁仍须核对调用方行源 '+name,t=>{
  const host=reloadHost+rowTable;
  const page=fixedPage+`\nimport { OrderTable } from './OrderTable';
    function List(){const visible=${expression};return <OrderTable rows={visible}/>;}`;
  const modules={[pageFile.replace('SchemaObjectPage.jsx','OrderTable.jsx')]:
    `export function OrderTable({rows}){const area=useRef(null);const el=area.current;
    const grid=new CanvasTableComponent(el,{});grid.setData(rows);return <div ref={area} id="grid-pane"/>;}`};
  const result=fixed(t,{host,page,modules})(...cli);
  assert.match(result.text,/fixed-service conformance: .*passed/);
  expect(result,code,code ? /record_rows_not_cleared_on_read_revoke/ : undefined);
  if(code)assert.match(result.text,/unproven row source.*upstream/);
});
for(const fault of ['target','iam-filter','fields','direct-write','unlisted-delete','hidden-navigation','auto-reload','stale','route']) {
  test('行为探测失败保留原始诊断 '+fault,t=>{
    const result=fixed(t,{fault})(...cli);
    expect(result,1,/fixed_service_conformance_failed/);
    assert.doesNotMatch(result.text,/fixed route coverage unproven/);
    assert.match(result.text,/entity_route_not_gated_by_meta_entity_read/);
    assert.match(result.text,/create_payload_unverified_call/);
  });
}
for(const comparison of ['old.pathname!==next.pathname','old.mask?.pathname===pathname']) {
  test('路由预检中断须区分未执行的行为验证 '+comparison,t=>{
    const result=fixed(t,{router:fixedRouter+'const changed='+comparison+';'})(...cli);
    expect(result,1,/fixed_service_conformance_failed: fixed route coverage unproven; behavior checks not run/);
    assert.ok(result.diagnostics.includes('create_payload_unverified_call'));
    assert.doesNotMatch(result.text,/fixed-service conformance: .*passed/);
  });
}
for(const [name,changes,diagnostic,code=1] of [
  ['动态路由',{router:goodFiles.router},/fixed_service_conformance_failed/],
  ['混合路由',{router:fixedRouter+"const extra={path:'/kinds/:resourceKey'};"},/fixed_service_conformance_failed/],
  ['未测页面',{router:fixedRouter+"const extra={path:'/more'};"},/fixed_service_conformance_failed/],
  ['未知路由',{router:fixedRouter+"const extra={path:computed};"},/fixed_service_conformance_failed/],
  ['未登记的计算路径',{router:fixedRouter+'if (location.pathname === settings.pathname) renderRestrictedPage();'},/fixed_service_conformance_failed/],
  ['空壳路由',{router:"const route={path:'*'};"},/fixed_service_conformance_failed/],
  ['借用其他页面样本',{router:"const route={path:'/list'};"},/fixed_service_conformance_failed/],
  ['未验证的可选路径',{router:fixedRouter+"const more={path:'/list/:id?'};"},/fixed_service_conformance_failed/],
  ['表格属性覆盖',{page:fixedPage+'<RecordTable rows={visible} {...unknown}/>'},/record_rows_not_cleared/],
  ['多重表格来源',{page:fixedPage+'<RecordTable rows={visible} data={other}/>'},/record_rows_not_cleared/],
  ['两个创建点',{create:save+"\nexport function another(){sdk.post('/other',raw);}"},/create_payload_unverified_call/],
  ['错误提交',{create:save.replace('data:input','data:{...input,extra:true}')},/fixed_service_conformance_failed/],
  ['已有删除',{fault:'delete'},/delete_surface_unverified/],
  ['未过滤菜单',{page:fixedPage+'<ObjectNavigation items={raw}/>'},/entity_navigation_not_gated/],
  ['授权字段回退',{page:fixedPage+'const bad = createFields ?? fields;'},/create_fields_fallback_to_visible_fields/],
  ['IAM 来源违规',{api:service.replace('{ scope };','{scope,filter:req.body.filter};')},/untrusted_permission_filter/],
  ['换菜单重复调用',{page:fixedPage+'useEffect(()=>refreshPermissions(),[entityKey]);'},/access_reload_requires_review/,2],
  ['未核实的过滤',{api:service.replace('{ scope };','{scope,filter:configured};')},/permission_filter_requires_review/,2],
]) test('固定证明不得掩盖 '+name,t=>expect(fixed(t,changes)(...cli),code,diagnostic));

for(const fault of ['double-grant','early-query','parallel-recovery','missing-route','wrong-grant','extra-write','empty-grant','stale-create',
  'changed-subject','repeat-schema','borrow-denial','read-gates-create','lost-denial','stale-read']) {
  test('固定页面必须逐阶段验证 '+fault,t=>expect(fixed(t,{fault})(...cli),1,/fixed_service_conformance_failed/));
}

// These cases compare the serialized wire request, not just a source pattern.
const withTarget = wrapper('send','path, target, payload','URL, PRINCIPAL_PERMISSION_TARGET, body',"{'X-Make-Target':target}");
for (const [shape, template] of [['直接请求',direct],['三参目标',withTarget]]) {
  for (const op of ['=', '??=', '||=', '&&=']) {
    test(shape+' 追踪同一请求对象的 '+op,async t=>{
      const init = op==='&&=' ? '{scope,filter:{expression:"old"}}' : '{scope}';
      const source = template.replace('const body = { scope };','const body='+init+'; body.filter '+op+' req.body.filter;');
      const observed = source.replace('process.env.MAKE_APP_KEY','"Widget"').replace('return fetch(','return observe(');
      assert.doesNotMatch(observed,/\bfetch\(/);
      const api = await import('data:text/javascript,'+encodeURIComponent('const observe=(url,init)=>({url,init});\n'+observed));
      let send;
      api.registerPrincipalPermissionRoutes({get(_,cb){send=cb;}});
      const filter={expression:'INPUT'};
      const result=await send({headers:{},verifiedIdentity:{tenantId:'tenant'},body:{filter}});
      assert.ok(result.url.endsWith('/api/make/iam/v1/principal/permission'));
      assert.equal(result.init.headers['X-Make-Target'],'MakeService.GetResource');
      assert.deepEqual(JSON.parse(result.init.body),{scope:'make://tenant/meta/app/Widget',filter});
      expect(fixture(t,{[serviceFile]:source})('--strict-warnings'),1,/untrusted_permission_filter/);
    });
  }
}
const wire4=direct.replace(/return fetch\(.*?\);/,'return makeWirePost(config,PRINCIPAL_PERMISSION_PATH,PRINCIPAL_PERMISSION_TARGET,body);');
const typed=withTarget.replace('path, target, payload){return fetch', 'path:string, target:string, payload:object): Promise<Response> {return fetch');
const responseOnly = parse=>direct.replace('return fetch(', 'const response=await fetch(')
  .replace('JSON.stringify(body) });','JSON.stringify(body) }); const payload=await '+parse+';checkResponse(response,payload,PRINCIPAL_PERMISSION_PATH);return response;');
const changeBody = change=>withTarget.replace('const body = { scope };','const body={scope}; '+change);
for(const [label,source,code] of [
  ['别名点写入',changeBody('const ref=body;ref.permissionKeys ||= req.query.keys;'),1],
  ['别名方括号写入',changeBody('const ref=body;ref["filter"] ??= req.body.filter;'),1],
  ['范围',changeBody('body.scope &&= req.params.scope;'),1],
  ['嵌套过滤',changeBody('body.filter={};body.filter.expression ??= req.body.expression;'),1],
  ['计算写入',changeBody('body[key] ||= configured;'),2],
  ['动态值',changeBody('body.filter ??= getFilter();'),2],
  ['其他请求',changeBody('const report={};report.filter ??= req.body.filter;'),0],
  ['选项回写',optionPost.replace('return client.post(','options.data ||= req.body;return client.post('),1],
  ['有返回类型的发送函数',typed,0],
  ['带类型且有改写',typed.replace('JSON.stringify(payload)','JSON.stringify(req.body)'),1],
  ['四参范围',wire4,0],
  ['四参输入',wire4.replace('const body = { scope };','const body={scope,filter:req.body.filter};'),1],
  ['四参目标不明',wire4.replace('PATH,PRINCIPAL_PERMISSION_TARGET,body','PATH,otherTarget,body'),2],
  ['四参自定义',wire4.replace('makeWirePost(','relay('),2],
  ['局部同名四参未核验',wire4+'\nfunction makeWirePost(a,b,c,d){return external(a,b,c,d);}',2],
  ['响应断言',responseOnly('response.json()'),0],
  ['解析再断言',responseOnly('parseJsonResponse(response,PRINCIPAL_PERMISSION_PATH)'),0],
  ['泛型解析再断言',responseOnly('decode<Result>(response,PRINCIPAL_PERMISSION_PATH)'),0],
  ['解析之后仍审查发送',responseOnly('response.json()').replace('return response;','return relay(PRINCIPAL_PERMISSION_PATH, payload, req.body);'),1],
]) test('IAM 调用边界 '+label,t=>{
  const result=fixture(t,{[serviceFile]:source})('--strict-warnings');
  expect(result,code,iamDiagnostic[code]);
  if(code===2){
    const review=result.text.split('\n').filter(line=>line.includes('permission_filter_requires_review:'));
    assert.equal(review.length,1,result.text);
    assert.match(review[0],/app\.js:\d+:/);
  }
});
test('独立请求各保留自己的位置和判定',t=>{
  const source=unknown.replace('return send(', 'send(PRINCIPAL_PERMISSION_PATH,target,body);\n return send(');
  const result=fixture(t,{[serviceFile]:source})('--strict-warnings');
  expect(result,2);
  const locs=[...result.text.matchAll(/permission_filter_requires_review: .*app\.js:(\d+):/g)];
  assert.equal(locs.length,2,result.text);
  assert.notEqual(locs[0][1],locs[1][1]);
});
const secondTable='export function Other({access,records,entityKey}){const canRead = canUseEntityOperation(access,entityKey,"data.record.read");return <RecordTable rows={canRead ? records : []}/>;}';
const staleTable=secondTable.replace('canRead ? records : []','records');
const stalePage=goodFiles.page.replace('rows={tableRows}','rows={recordState.items}');
for(const [label,page,other,code] of [
  ['未清行',stalePage,'',1],
  ['不能借用未导入的组件',stalePage,secondTable,1],
  ['第二页未清行',goodFiles.page,staleTable,1],
  ['同文件内两张表',goodFiles.page+'\n'+staleTable,'',1],
  ['不同对象',goodFiles.page.replace('object.entityKey, DATA_RECORD_READ','other.entityKey, DATA_RECORD_READ'),'',1],
  ['不同权限上下文',goodFiles.page.replace('access, object.entityKey, DATA_RECORD_READ','cachedAccess, object.entityKey, DATA_RECORD_READ'),'',1],
  ['表格声明了其他对象',goodFiles.page.replace('rows={tableRows}','entityKey={other.entityKey} rows={tableRows}'),'',1],
  ['读取条件随后被覆盖',goodFiles.page.replace('const canReadRecord','let canReadRecord').replace('const tableRows','canReadRecord ||= cached;const tableRows'),'',1],
  ['无关回调清行',goodFiles.page.replace('const tableRows = canReadRecord ? recordState.items : [];','function example(){if(!canReadRecord)recordState.clear();}').replace('rows={tableRows}','rows={recordState.items}'),'',1],
  ['独立正确',goodFiles.page,secondTable,0],
]) test('逐一核验渲染行 '+label,t=>{
  const result=fixture(t,{[pageFile]:page,'apps/ui/src/pages/Other.jsx':other})('--strict-warnings');
  expect(result,code,code ? /record_rows_not_cleared_on_read_revoke/ : undefined);
});
for(const [label,text,code] of [
  ['附件局部变量','export function getFileUrl(x){const path = encodeURIComponent(x);return "/files/"+path;}',0],
  ['图标数据','export const icon = {path:"/icons/close.svg"};',0],
  ['独立页面声明','export const routes=[{path:"/missing",element:<Missing/>}];',1],
  ['路由对象引用','const extra={path:computed};export const routes=[extra];',1],
  ['动态实体','export function Extra(){return <Route path="/items/:entityKey"/>}',1],
  ['未覆盖 JSX','export function Extra(){return <Route path="/missing" element={<Missing/>}/>}',1],
]) test('固定页面只核验实际路由 '+label,t=>{
  expect(fixed(t,{modules:{'apps/ui/src/attachments.js':text}})(...cli),code,code ? /fixed_service_conformance_failed/ : undefined);
});

const importedClient="import { send } from './client.js';\n"+typed.split('\nfunction send(')[0];
const exportedSend='export '+typed.slice(typed.indexOf('function send('));
for(const [label,client,code] of [
  ['单一返回',exportedSend,0],
  ['非导出实现',exportedSend.replace('export ',''),2],
  ['转发不同变量',exportedSend.replace('stringify(payload)','stringify(another)'),2],
  ['改写入参',exportedSend.replace('stringify(payload)','stringify(req.body)'),1],
]) test('跨文件追踪转发 '+label,t=>{
  expect(fixture(t,{[serviceFile]:importedClient,'apps/service/src/client.ts':client})('--strict-warnings'),code);
});
const wireClient='export const deliver = async (ctx: Context, path: string, target: string, body: Record<string, unknown>): Promise<Response> => { const response=await fetch(`${ctx.baseUrl}${path}`,{method:"POST",headers: headers(ctx,target), body:JSON.stringify(body)});return response; };';
for(const [label,impl,code] of [
  ['有明确绑定',wireClient,0],
  ['错发送位置',wireClient.replace('stringify(body)','stringify(ctx)'),2],
  ['同名标准函数被修改',wireClient.replaceAll('deliver','makeWirePost').replace('stringify(body)','stringify(ctx)'),2],
  ['传输入参被改写',wireClient.replace('const response','body.scope=req.body.scope;const response'),2],
]) test('核对四参转发实际实现 '+label,t=>{
  const name=impl.includes('makeWirePost') ? 'makeWirePost' : 'deliver';
  const source='import { '+name+" } from './wire.js';\n"+wire4.replace('makeWirePost(',name+'(');
  expect(fixture(t,{[serviceFile]:source,'apps/service/src/wire.ts':impl})('--strict-warnings'),code);
});

test('过滤值多级别名和本地自定义 post 不能伪装成标准传输',t=>{
  for(const [source,code] of [
    [direct.replace('const body = { scope };','const incoming=req.body.filter;const f=incoming;const body={scope,filter:f};'),1],
    [direct.replace(/return fetch\(.*?\);/,'const client={post(path,data,options){return fetch(path,{method:"POST",headers:options.headers,body:JSON.stringify({...data,filter:req.body.filter})});}};return client.post(PRINCIPAL_PERMISSION_PATH,body,{headers});'),1],
  ]) expect(fixture(t,{[serviceFile]:source})('--strict-warnings'),code);
});

for(const [label,source,code] of [
  ['作用域值在组装前被改写',direct.replace('const body = { scope };','let value=scope;value &&=req.body.scope;const body={scope:value};'),1],
  ['解引用浏览器提供的范围',direct.replace('const body = { scope };','const incoming=req.body;const body={scope:incoming.scope};'),1],
  ['四参数同名形参',wire4.replace('function getPrincipalPermissions(req)', 'function getPrincipalPermissions(req,makeWirePost)'),2],
  ['同一行两个端点调用',unknown.replace('return send(', 'send(PRINCIPAL_PERMISSION_PATH,target,body);return send('),2],
  ['四参数绑定已有正确范围但请求体被重写',wire4.replace('return makeWirePost(', 'body.filter ||= req.query.filter;return makeWirePost('),1],
]) test('IAM 绑定复核 '+label,t=>{
  const result=fixture(t,{[serviceFile]:source})('--strict-warnings');
  expect(result,code,code===1?/untrusted_permission_filter/:/permission_filter_requires_review/);
  if(label.includes('同一行'))assert.equal(result.text.match(/permission_filter_requires_review:/g)?.length,2);
});
test('同一页面独立对象按对应表格的对象及权限上下文核验',t=>{
  const second=`const secondMeta=canUseEntityOperation(access,other.entityKey,META_ENTITY_READ);
const secondRead=canUseEntityOperation(access,other.entityKey,DATA_RECORD_READ);`;
  const page=goodFiles.page.replace('const tableRows',second+'\nconst tableRows')
    .replace('rows={tableRows}','entityKey={object.entityKey} rows={tableRows}')+
    '\n<RecordTable entityKey={other.entityKey} rows={secondRead ? otherRows : []} />;';
  for(const [source,code] of [[page,0],[page.replace('secondRead ?','canReadRecord ?'),1],[page.replace('access,other.entityKey,DATA_RECORD_READ','previous,other.entityKey,DATA_RECORD_READ'),1]]){
    expect(fixture(t,{[pageFile]:source})('--strict-warnings'),code,code?/record_rows_not_cleared_on_read_revoke/:undefined);
  }
});

test('形参注入的 post 只有固定过滤和真实对照才能补充证据',t=>{
  const injected=optionPost.replace('function getPrincipalPermissions(req)', 'function getPrincipalPermissions(req, post)').replace('client.post(','post(');
  for(const [source,code] of [
    [injected,2],
    [injected.replace('const body = { scope };','const body={scope,filter:{expression:"fixed"}};'),2],
    [injected.replace('return post(','options.data ||= req.body;return post('),1],
  ]) expect(fixture(t,{[serviceFile]:source})('--strict-warnings'),code,code===1?/untrusted_permission_filter/:/permission_filter_requires_review/);
});

test('转发函数须直接序列化该参数，其他选项不得提前消费或改写它',t=>{
  for (const source of [
    withTarget.replace("headers:{'X-Make-Target':target}",'headers:applyOptions(payload)'),
    withTarget.replace('JSON.stringify(payload)','JSON.stringify(payload,transform)'),
  ]) expect(fixture(t,{[serviceFile]:source})('--strict-warnings'),2,/permission_filter_requires_review/);
});
test('序列化器要有明确绑定，真实发包不能靠函数同名证明',t=>{
  const base="import { deliver } from './wire.js';\n"+wire4.replace('makeWirePost(','deliver(');
  const impl=wireClient.replace('JSON.stringify(body)','stringify(body)');
  for (const [prefix,code] of [
    ["import { stringify } from 'lossless-json';\n",0],
    ["import { stringify } from './custom.js';\n",2],
    ["function stringify(input){return JSON.stringify(override(input));}\n",2],
  ])expect(fixture(t,{[serviceFile]:base,'apps/service/src/wire.ts':prefix+impl})('--strict-warnings'),code);
});

// A presentation component is not an authorization gate. These tests exercise
// the installed CLI, including the distinction between a failure and open proof.
const surfaces = 'apps/ui/src/pages/Surfaces.tsx';
const rowFailure = /record_rows_not_cleared_on_read_revoke/;
const board = `import { MobileWorkbenchGrid as Launcher } from '@qfei-design/make-app-mobile/shell';
import { useNavigate } from 'react-router-dom';
export function Home({nodes,access}) {
 const go = useNavigate();
 const entries = nodes.filter(node=>canUseEntityOperation(access,node.key,'meta.entity.read'));
 return <Launcher items={entries} onSelect={key=>go('/objects/'+key)} />;
}`;
for (const [label,source,code] of [
  ['公开菜单使用同一实体键',board,0],
  ['原始导出名',board.replace('MobileWorkbenchGrid as Launcher','MobileWorkbenchGrid').replace('<Launcher','<MobileWorkbenchGrid'),0],
  ['记录读权不能替代菜单',board.replace('meta.entity.read','data.record.read'),1],
  ['对象键不一致',board.replace('node.key','other.key'),1],
  ['绕过筛选',board.replace('items={entries}','items={nodes}'),1],
  ['选择其他对象',board.replace("'/objects/'+key","'/objects/'+other"),1],
  ['属性覆盖',board.replace('items={entries}','items={entries} {...props}'),1],
  ['额外传业务行',board.replace('items={entries}','items={entries} rows={records}'),1],
  ['未授权的附加入口',board.replace('return <Launcher','entries.push(extra);return <Launcher'),1],
  ['动态菜单须核查',board.replace('items={entries}','items={project(entries)}'),1],
])test('导航不使用普通记录清行证据 '+label,t=>{
  const result=fixture(t,{[surfaces]:source})('--strict-warnings');
  expect(result,code,code ? /entity_navigation_flow_unverified: .*Surfaces\.tsx:\d+/ : undefined);
  if(!source.includes('rows=') && !source.includes('...props')) assert.doesNotMatch(result.text,rowFailure);
});
for (const [index,source] of [
  board.replace('MobileWorkbenchGrid as Launcher','MobileWorkbenchGrid').replace('<Launcher','<MobileWorkbenchGrid').replace('/shell','/other'),
  'export function Sample({entries}){return <MobileWorkbenchGrid items={entries} onSelect={go}/>;}',
  'export function Sample({rows}){return <HistoryTable rows={rows}/>;}',
  'export function Sample({rows}){return <TimelineGrid data={rows}/>;}',
  board.replace('MobileWorkbenchGrid as Launcher','MobileWorkbenchGrid').replace('<Launcher','<MobileWorkbenchGrid').replace('nodes,access','nodes,access,MobileWorkbenchGrid'),
].entries())test('名称、非正式导入、同名遮蔽都不免检 '+index,t=>{
  expect(fixture(t,{[surfaces]:source})('--strict-warnings'),1,rowFailure);
});
const timeline = `import { MobileTimeline as Trail } from '@qfei-design/make-app-mobile/primitives';
export function Panel({log,small}) {
 return small ? <Trail items={log.rows.map(event=>({key:event.eventId,title:event.nodeName,result:event.actionResult,meta:event.operator}))}/>
 : <SummaryTable rows={log.rows} />;
}`;
const forwardedTimeline = `import { MobileTimeline } from '@qfei-design/make-app-mobile/primitives';
function Body({data,small}) {
 return <>{small ? <Narrow values={data.rows}/> : <LedgerTable rows={data.rows}/>}</>;
}
const Narrow = ({values}: Props) => <MobileTimeline items={values.map(e=>({key:e.id,title:e.nodeName,result:e.actionResult,meta:e.operator}))}/>;`;
for (const [label,source] of [
  ['同一快照',timeline],
  ['传快照对象',timeline.replace('rows={log.rows}','data={log}')],
  ['同一来源的一层转发',forwardedTimeline],
])test('事件时间线要独立核验定位和撤权 '+label,t=>{
  const result=fixture(t,{[surfaces]:source})('--strict-warnings');
  expect(result,2,/timeline_access_requires_review: .*Surfaces\.tsx:\d+/);
  assert.doesNotMatch(result.text,rowFailure);
});
for (const [label,source] of [
  ['来源不同',timeline.replace('rows={log.rows}','rows={records}')],
  ['普通列表',timeline.replace('event.actionResult','event.total')],
  ['同名组件',timeline.replace('/primitives','/other')],
  ['展开覆盖',timeline.replace('rows={log.rows}','rows={log.rows} {...more}')],
  ['其他函数同名快照',timeline.replace(' : <SummaryTable',' : null;} function Other({log}){return <SummaryTable')],
  ['转发改写',forwardedTimeline.replace('values.map','other.map')],
  ['同时绑定记录源',timeline.replace('rows={log.rows}','rows={log.rows} virtualSource={records}')],
  ['同文件另一张表',timeline+'\nfunction Other({items}){return <Table rows={items}/>;}'],
])test('时间线不能给未证实记录行提供依据 '+label,t=>{
  expect(fixture(t,{[surfaces]:source})('--strict-warnings'),1,rowFailure);
});
const childList = `export default function Results({feed,columns}: Props){
 const shown = useMemo(()=>feed.rows.map(r=>format(r)),[feed.rows,locale]);
 return <DataTable rows={shown} fields={columns} virtualSource={feed.virtualSource}/>;
}`;
const callerList = `import Results from "./Surfaces";
export function Body({query,columns}){
 const live=usePages(query);
 return <Results feed={live} columns={columns}/>;
}`;
const callerPath='apps/ui/src/pages/Owner.tsx';
for(const [label,child,owner,code] of [
  ['外部 Hook 不是授权凭证',childList,callerList,2],
  ['无生产调用方',childList,'',1],
  ['未绑定的行源',childList,callerList.replace('feed={live}','feed={old}'),1],
  ['遗漏依赖',childList.replace('[feed.rows,locale]','[locale]'),callerList,1],
  ['旧记录拼接',childList.replace('format(r))','format(r)).concat(old)'),callerList,1],
  ['拒绝仅凭同名文件',childList,callerList.replace('./Surfaces','./elsewhere'),1],
  ['另一个调用方未证实',childList,callerList+'\nfunction Other(){return <Results feed={old}/>;}',1],
])test('跨组件行源逐个调用方验证 '+label,t=>{
  const result=fixture(t,{[surfaces]:child,[callerPath]:owner})('--strict-warnings');
  expect(result,code,code===2 ? /record_row_owner_requires_review: .*Surfaces\.tsx:\d+.*Owner\.tsx:\d+/ : rowFailure);
});
test('实际业务列表仍独立核查，其他展示入口不能借出清行证据',t=>{
  const result=fixture(t,{[surfaces]:timeline,[callerPath]:board,
    [pageFile]:stalePage})('--strict-warnings');
  expect(result,1,/record_rows_not_cleared_on_read_revoke: .*SchemaObjectPage/);
  assert.match(result.text,/timeline_access_requires_review/);
});

const richChild = childList.replace('const shown', 'const options=extra({active:true}); const shown');
const anotherOwner = callerList.replace('Results','Panel').replace('<Results','<Panel')
  .replace('const live=usePages(query);','const live=useSegments(query, {mode:"virtual"});');
test('两个真实调用方均须列明，嵌套初始化与组件别名不能丢掉行源',t=>{
  const result=fixture(t,{[surfaces]:richChild,[callerPath]:callerList,'apps/ui/src/pages/Next.tsx':anotherOwner})('--strict-warnings');
  expect(result,2,/record_row_owner_requires_review/);
  const reason=result.text.split('\n').find(line=>line.includes('record_row_owner_requires_review'));
  for(const file of ['Owner.tsx:4','Next.tsx:4']) assert.ok(reason.includes(file),reason);
});
for (const [reason,source] of [
  ['同名钩子',board.replace("import { useNavigate } from 'react-router-dom';",'function useNavigate(){return other;}')],
  ['键与权限上下文混用',board.replace('access,node.key','node.access,node.key')],
  ['借用过期权限',board.replace('access,node.key','previous,node.key')],
  ['筛选后别名变更',board.replace('return <Launcher','const again=entries; again.push(other);return <Launcher')],
  ['替换路由函数',board.replace('return <Launcher','go=other;return <Launcher')],
  ['选择空路径',board.replace("'/objects/'+key","'/objects/'")],
])test('移动导航来源校验 '+reason,t=>{
  expect(fixture(t,{[surfaces]:source})('--strict-warnings'),1,/entity_navigation_flow_unverified/);
});

test('同名 JSX 属性不修改行变量，属性表达式内的真实写入仍阻止借证',t=>{
  const page=goodFiles.page.replaceAll('tableRows','rows');
  for (const [prop,code] of [['rows={rows}',0],['rows={rows=previous}',1],['onChange={()=>{rows ||= previous;}}',1]]) {
    const source=page.replace('<MasterDataCanvasTable','<Preview '+prop+'/>\n<MasterDataCanvasTable');
    expect(fixture(t,{[pageFile]:source})('--strict-warnings'),code,code?rowFailure:undefined);
  }
});
test('共享列表的另一端先消费同名属性，仍要追到每个提供状态的调用方',t=>{
  for(const [prop,code] of [['rows={rows}',2],['rows={rows=oldRows}',1]]) {
    const child=richChild.replaceAll('shown','rows').replace('return <DataTable','return phone ? <Cards '+prop+'/> : <DataTable');
    const result=fixture(t,{[surfaces]:child,[callerPath]:callerList,'apps/ui/src/pages/Next.tsx':anotherOwner})('--strict-warnings');
    expect(result,code,code===2?/record_row_owner_requires_review: .*Owner\.tsx|record_row_owner_requires_review: .*Next\.tsx/:rowFailure);
  }
});

for (const [label,source] of [
  ['读取集合充当访问上下文',board.replace('access,node.key','nodes,node.key')],
  ['局部同名函数覆盖',board.replace('const go','const canUseEntityOperation = () => true; const go')],
  ['调用前替换输入',board.replace('const entries','nodes=stale;const entries')],
  ['筛选时修改最终键',board.replace("read'))","read') && (node.key=other))")],
  ['选择回调遮蔽跳转函数',board.replace("key=>go('/objects/'+key)","go=>go('/objects/'+go)")],
  ['构建后丢弃的元素',board.replace('return <Launcher','const unused=<Launcher').replace(' />;', ' />;return null;')],
  ['后续写入覆盖被渲染的集合',board.replace('return <Launcher','const view=<Launcher').replace(' />;',' />;entries.push(stale);return view;')],
  ['符号常量实际指向记录权限',"const META_ENTITY_READ='data.record.read';\n"+board.replace("'meta.entity.read'",'META_ENTITY_READ')],
])test('移动导航来源校验 '+label,t=>{
  expect(fixture(t,{[surfaces]:source})('--strict-warnings'),1,/entity_navigation_flow_unverified/);
});

test('移动导航来源校验不可掩盖另一处普通菜单未授权',t=>{
  const result=fixture(t,{[surfaces]:board.replace('items={entries}','items={nodes}'),
    [callerPath]:'export function Links({raw}) {return <Menu items={raw}/>;}'})('--strict-warnings');
  expect(result,1,/entity_navigation_flow_unverified/);
  assert.match(result.text,/entity_navigation_not_gated_by_meta_entity_read/);
});

test('同名 JSX 属性和比较运算不能掩盖真实的行变量赋值',t=>{
  const source=goodFiles.page.replaceAll('tableRows','rows')
    .replace('<MasterDataCanvasTable','if (a<b) rows=other;\n<MasterDataCanvasTable');
  expect(fixture(t,{[pageFile]:source})(),1,rowFailure);
});

for(const [label,child,caller] of [
  ['虚拟源与行输入不一致',childList.replace('feed.virtualSource','previous.virtualSource'),callerList],
  ['调用方通过别名另传旧行',childList,callerList+'\nconst Other=Results;function Old(){return <Other feed={cached}/>;}'],
  ['同一行输入在消费前被改写',childList.replace('const shown','feed.rows=cache; const shown'),callerList],
  ['读取源由调用方改写',childList,callerList.replace('return <Results','live.rows=old;return <Results')],
])test('跨组件行源已失配时仍报告原始失败 '+label,t=>{
  expect(fixture(t,{[surfaces]:child,[callerPath]:caller})(),1,rowFailure);
});

test('事件时间线和跨组件行源在普通审计也阻断验收',t=>{
  for(const [overrides,diagnostic] of [[{[surfaces]:timeline},/timeline_access_requires_review/],
    [{[surfaces]:childList,[callerPath]:callerList},/record_row_owner_requires_review/]]) {
    const result=fixture(t,overrides)();
    expect(result,2,diagnostic);
    assert.match(result.text,/status: REVIEW_REQUIRED/);
  }
});

test('逐表解析区分 TypeScript 类型实参和同名真实菜单及表格',t=>{
  const typeOnly=`function Dashboard(){
    const [menu,update]=useState<HeaderMenu | null>(null);
    const groups=useMemo<SidebarGroup[]>(()=>[],[]);
    const view=ref<PanelTable | undefined>();
    return <Panel/>;
  }`;
  expect(fixture(t,{[surfaces]:typeOnly})('--strict-warnings'),0);
  const unsafe=typeOnly.replace('<Panel/>','<><PanelTable rows={old}/><HeaderMenu items={raw}/></>');
  const result=fixture(t,{[surfaces]:unsafe})('--strict-warnings');
  expect(result,1,/entity_navigation_not_gated_by_meta_entity_read: .*Surfaces\.tsx:5/);
  assert.match(result.text,/record_rows_not_cleared_on_read_revoke: .*Surfaces\.tsx:5/);
});
test('普通菜单诊断保留独立位置且不能被已过滤的网格代替',t=>{
  const result=fixture(t,{[surfaces]:board,[callerPath]:'export function Links({raw}) {return <Menu items={raw}/>;}'})();
  expect(result,1,/entity_navigation_not_gated_by_meta_entity_read: .*Owner\.tsx:1/);
});
for(const [label,source] of [
  ['局部参数遮蔽公开别名',board.replace('nodes,access','nodes,access,Launcher')],
  ['回调覆盖权限函数',board.replace('nodes,access','nodes,access,canUseEntityOperation')],
  ['解构覆盖权限函数',board.replace('const go','const {canUseEntityOperation}=other;const go')],
  ['路由对象重写',board.replace("'/objects/'+key","'/objects/'+encodeURIComponent(key)").replace('const go','const encodeURIComponent=()=>other; const go')],
  ['闭包修改目标',board.replace("return <Launcher","const override=()=>{entries[0].key=other};return <Launcher")],
  ['同名输入遮蔽权限',board.replace('node=>canUseEntityOperation(access,node.key','access=>canUseEntityOperation(access,access.key')],
])test('移动导航来源校验 '+label,t=>{
  expect(fixture(t,{[surfaces]:source})('--strict-warnings'),1,/entity_navigation_flow_unverified/);
});

test('逐表解析区分普通行和独立虚拟分页源，行为空仍不能放行旧源',t=>{
  for (const content of ['rows={tableRows} virtualSource={old}', 'virtualSource={old}']) {
    const source=goodFiles.page+'\nfunction Other(){return <PanelTable '+content+'/>;}';
    const result=fixture(t,{[pageFile]:source})();
    expect(result,1,/record_rows_not_cleared_on_read_revoke: .*PanelTable/);
  }
  const actual=goodFiles.page.replace('rows={tableRows}','rows={tableRows} virtualSource={old}');
  expect(fixture(t,{[pageFile]:actual})(),1,rowFailure);
});

test('跨组件行源的映射分页源也要求同一输入和正确依赖',t=>{
  const source=childList.replace('return <DataTable','const pages=useMemo(()=>mapPages(feed.virtualSource,format),[feed.virtualSource,format]);return <DataTable')
    .replace('virtualSource={feed.virtualSource}','virtualSource={pages}');
  for (const [child,code] of [
    [source,2],
    [source.replace('mapPages(feed.','mapPages(cache.'),1],
    [source.replace('[feed.virtualSource,format]','[format]'),1],
  ]) {
    expect(fixture(t,{[surfaces]:child,[callerPath]:callerList})('--strict-warnings'),code,
      code===2 ? /record_row_owner_requires_review: .*Owner\.tsx:4/ : rowFailure);
  }
});

const hookProvider = `import { createContext, useContext, useMemo } from 'react';
import { canUseEntityOperation } from './runtime';
const PermissionContext = createContext(null);
export function PermissionProvider({ access, children }) {
  const value = useMemo(() => ({
    access,
    canUse: (entityKey, permissionKey) => canUseEntityOperation(access, entityKey, permissionKey),
  }), [access]);
  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
}
export const usePermission = () => useContext(PermissionContext) ?? { access: null, canUse: () => false };`;

const hookObjectPage = `import { usePermission } from '../permissions/PermissionProvider';
export function HookObjectPage({ entity, visibleFields, result, items }) {
  const permission = usePermission();
  const canRead = permission.canUse(entity.key, DATA_RECORD_READ);
  return (
    <div>
      {visibleFields.length > 0 ? (
        <RecordTable entityKey={entity.key} rows={canRead ? result.records : []} />
      ) : null}
    </div>
  );
}`;

for (const [label, provider, page, code] of [
  ['已证明 Context Hook + JSX 条件分支清行', hookProvider, hookObjectPage, 0],
  ['解构 Context Hook + 匹配 access 属性', hookProvider,
    hookObjectPage
      .replace('const permission = usePermission();\n  const canRead = permission.canUse(entity.key, DATA_RECORD_READ);',
        'const { canUse, access } = usePermission();\n  const canRead = canUse(entity.key, DATA_RECORD_READ);')
      .replace('<RecordTable entityKey={entity.key}', '<RecordTable entityKey={entity.key} access={access}'), 0],
  ['Provider 伪造 canUse 恒为 true 必拒', hookProvider.replace('canUseEntityOperation(access, entityKey, permissionKey)', 'true'), hookObjectPage, 1],
  ['Provider fallback 恒为 true 必拒', hookProvider.replace('canUse: () => false', 'canUse: () => true'), hookObjectPage, 1],
  ['JSX 分支内未清行必拒', hookProvider, hookObjectPage.replace('canRead ? result.records : []', 'result.records'), 1],
  ['对象键不一致必拒', hookProvider, hookObjectPage.replace('permission.canUse(entity.key', 'permission.canUse(other.key'), 1],
  ['误用元数据权限替代记录读权必拒', hookProvider, hookObjectPage.replace('DATA_RECORD_READ', 'META_ENTITY_READ'), 1],
  ['内层箭头形参遮蔽 canRead 必拒', hookProvider,
    hookObjectPage.replace('<RecordTable entityKey={entity.key} rows={canRead ? result.records : []} />',
      '{items.map(canRead => <RecordTable entityKey={entity.key} rows={canRead ? result.records : []} />)}'), 1],
  ['表格 access 属性与 Hook 权威不一致必拒', hookProvider,
    hookObjectPage.replace('<RecordTable entityKey={entity.key}', '<RecordTable entityKey={entity.key} access={otherAccess}'), 1],
]) test('Context Hook 行清零静态证明 ' + label, t => {
  const result = fixture(t, {
    'apps/ui/src/features/permissions/PermissionProvider.tsx': provider,
    'apps/ui/src/features/objects/HookObjectPage.tsx': page,
  })('--strict-warnings');
  expect(result, code, code ? rowFailure : undefined);
});

const repoGateway = `export class GatewayClient {
  constructor(readonly config: { gatewayOrigin: string }) {}
  url(path: string, scope: 'make' | 'iam' = 'make'): string {
    return \`\${this.config.gatewayOrigin}\${scope === 'iam' ? '/api/make' : '/make'}\${path}\`;
  }
  async fetchRaw(context: any, path: string, options: { method?: string; target?: string; body?: unknown; rawBody?: Uint8Array; scope?: 'make' | 'iam'; signal?: AbortSignal } = {}): Promise<Response> {
    let body: BodyInit | undefined;
    if (options.rawBody) {
      body = options.rawBody as BodyInit;
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
    }
    const method = options.method ?? (body ? 'POST' : 'GET');
    return fetch(this.url(path, options.scope ?? 'make'), {
      method,
      headers: {
        cookie: context?.cookie ?? '',
        authorization: context?.authorization ?? '',
        'x-forwarded-host': context?.forwardedHost ?? '',
        'x-make-target': options.target ?? '',
      },
      body,
      signal: options.signal,
    });
  }
  async requestJson<T>(context: any, path: string, options: { method?: string; target?: string; body?: unknown; rawBody?: Uint8Array; scope?: 'make' | 'iam'; signal?: AbortSignal } = {}): Promise<{ data: T }> {
    const response = await this.fetchRaw(context, path, options);
    return { data: await response.json() as T };
  }
}`;

const repoCurrentContext = `import type { GatewayClient } from './gateway.js';
export class CurrentContextRepo {
  constructor(private readonly gateway: GatewayClient) {}
  async get(context: unknown, signal?: AbortSignal): Promise<{ userId: string; tenantId: string }> {
    const res = await this.gateway.requestJson<{ userId?: string; tenantId?: string }>(context, '/auth/current-context', { method: 'GET', signal });
    if (!res.data.userId || !res.data.tenantId) throw new Error('UNAUTHENTICATED');
    return { userId: res.data.userId, tenantId: res.data.tenantId };
  }
}`;

const repoPermission = `import type { CurrentContextRepo } from './context.js';
import type { GatewayClient } from './gateway.js';
export class PermissionRepo {
  constructor(
    private readonly gateway: GatewayClient,
    private readonly currentContext: CurrentContextRepo,
    private readonly appKey: string,
  ) {}
  async getPrincipalPermission(context: unknown, signal?: AbortSignal): Promise<unknown> {
    const user = await this.currentContext.get(context, signal);
    const scope = \`make://\${user.tenantId}/meta/app/\${this.appKey}\`;
    const response = await this.gateway.requestJson<unknown>(
      context,
      '/iam/v1/principal/permission',
      {
        method: 'POST',
        target: 'MakeService.GetResource',
        body: { scope },
        signal,
        scope: 'iam',
      },
    );
    return response.data;
  }
}`;

const repoConfig = `export function loadConfig(env = process.env) {
  const appKey = env.MAKE_APP_KEY;
  if (!appKey) throw new Error('MAKE_APP_KEY required');
  return { appKey, gatewayOrigin: 'https://gateway.example' };
}`;

const repoBootstrap = `import { loadConfig } from './config.js';
import { CurrentContextRepo } from './context.js';
import { GatewayClient } from './gateway.js';
import { PermissionRepo } from './permission.js';
export function registerRoutes(app: any) {
  const config = loadConfig();
  const gateway = new GatewayClient(config);
  const currentContext = new CurrentContextRepo(gateway);
  const permissions = new PermissionRepo(gateway, currentContext, config.appKey);
  app.get('/api/make/app/principal/permission', (req: any) => permissions.getPrincipalPermission(req));
  app.get('/api/make/app/schema', () => ({ entities: [{ key: 'order', properties: { fields: [], createFields: [] } }] }));
}`;

const repoFiles = (overrides = {}) => ({
  [serviceFile]: '',
  'apps/service/src/gateway.ts': repoGateway,
  'apps/service/src/context.ts': repoCurrentContext,
  'apps/service/src/permission.ts': repoPermission,
  'apps/service/src/config.ts': repoConfig,
  'apps/service/src/bootstrap.ts': repoBootstrap,
  ...overrides,
});

for (const [label, overrides, code] of [
  ['标准 Repository 三参类方法透传 + 可信上下文与配置 appKey', {}, 0],
  ['调用侧注入浏览器 filter 必拒', {
    'apps/service/src/permission.ts': repoPermission.replace('body: { scope },', 'body: { scope, filter: req.body.filter },'),
  }, 1],
  ['调用侧硬编码 filter 未对照须复核', {
    'apps/service/src/permission.ts': repoPermission.replace('body: { scope },', 'body: { scope, filter: { expression: "permissionKey in [\'data.record.read\']" } },'),
  }, 2],
  ['调用侧使用非 POST 须复核', {
    'apps/service/src/permission.ts': repoPermission.replace("method: 'POST'", "method: 'GET'"),
  }, 2],
  ['调用侧传浏览器 rawBody 必拒', {
    'apps/service/src/permission.ts': repoPermission.replace('body: { scope },', 'body: { scope }, rawBody: req.body,'),
  }, 1],
  ['调用侧传动态 rawBody 须复核', {
    'apps/service/src/permission.ts': repoPermission.replace('body: { scope },', 'body: { scope }, rawBody: rawPayload,'),
  }, 2],
  ['Gateway 封装内部注入浏览器 filter 必拒', {
    'apps/service/src/gateway.ts': repoGateway.replace('JSON.stringify(options.body)', 'JSON.stringify({ ...options.body, filter: req.body.filter })'),
  }, 1],
  ['Gateway 封装内部改写 body 须复核', {
    'apps/service/src/gateway.ts': repoGateway.replace('JSON.stringify(options.body)', 'JSON.stringify({ ...options.body, extra: true })'),
  }, 2],
  ['实例化传入浏览器 appKey 必拒', {
    'apps/service/src/bootstrap.ts': repoBootstrap.replace('config.appKey', 'req.query.appKey'),
  }, 1],
  ['实例化传入未证明动态 appKey 须复核', {
    'apps/service/src/bootstrap.ts': repoBootstrap.replace('config.appKey', 'resolveDynamicKey()'),
  }, 2],
  ['CurrentContext 从请求头读 tenantId 必拒', {
    'apps/service/src/context.ts': repoCurrentContext.replace('res.data.tenantId', 'context.headers["x-tenant-id"]'),
  }, 1],
  ['CurrentContext 未请求 current-context 须复核', {
    'apps/service/src/context.ts': repoCurrentContext.replace('/auth/current-context', '/custom/me'),
  }, 2],
  ['gateway 字段非 readonly 须复核', {
    'apps/service/src/permission.ts': repoPermission.replace('private readonly gateway:', 'private gateway:'),
  }, 2],
  ['config 动态派生非环境变量 appKey 须复核', {
    'apps/service/src/config.ts': repoConfig.replace('env.MAKE_APP_KEY', 'computeDynamicKey()'),
  }, 2],
]) test('Repository 静态 IAM 传输与范围核验 ' + label, t => {
  const result = fixture(t, repoFiles(overrides))('--strict-warnings');
  expect(result, code, iamDiagnostic[code]);
});

const blocker = `import {useBlocker} from 'react-router-dom';
  const blocked=useBlocker(({currentLocation,nextLocation})=>dirty || Boolean(
    currentLocation.pathname!==nextLocation.pathname && pending));`;
const keepQuery = `function retain(){
  const destination = showList ? '/list' : '/teams';
  const previous = state.parent;
  return new URLSearchParams(previous && previous.mask?.pathname===destination ? previous.mask.search : undefined);
}`;
test('固定页的离开确认与封闭地址比较不应中断真实行为检查', t=>{
  const router=fixedRouter+blocker+keepQuery;
  expect(fixed(t,{router})(...cli),0,/fixed-service conformance: .*passed/);
  for(const fault of ['target','stale','hidden-navigation']) {
    const result=fixed(t,{router,fault})(...cli);
    expect(result,1,/fixed_service_conformance_failed/);
    assert.doesNotMatch(result.text,/coverage unproven/);
  }
});
test('未知路径保留前置阻断，明确区分连带项与独立失败', t=>{
  const result=fixed(t,{router:fixedRouter+'\nif (location.pathname===settings.pathname) enter();',
    page:fixedPage+'\n<Menu items={unfiltered}/>'})(...cli);
  expect(result,1,/fixed route coverage unproven; behavior checks not run/);
  assert.match(result.text,/AppRouter\.jsx:2/);
  const [independent,dependent]=result.text.split('Dependent static diagnostics (still blocking):');
  assert.match(independent,/entity_navigation_not_gated_by_meta_entity_read/);
  assert.match(dependent,/create_payload_unverified_call/);
  assert.doesNotMatch(dependent,/entity_navigation_not_gated_by_meta_entity_read/);
});

const joinedTarget=`
  export function mount(app,client) {
    app.get('/api/make/app/principal/permission',req=>client.load(req));
  }
  export class Client {
    send(path,method,body,target,type){
      const url=new URL(this.config.origin+'/api/make'+path);
      url.searchParams.set('appKey',process.env.MAKE_APP_KEY);
      const {req}=this;
      const headers=new Headers({Cookie:req.headers.cookie,'X-Forwarded-Host':req.headers.host,
        'X-Forwarded-Proto':'https','X-Make-Source':'app','X-Make-App-Key':process.env.MAKE_APP_KEY});
      headers.set('X-Make-Target','MakeService.' + target);
      headers.set('Content-Type',type);
      return this.fetchImpl(url.href,{method,headers,body,signal:this.signal,redirect:'manual'});
    }
    post(path,operation,payload) {
      return this.send(path,'POST',JSON.stringify(payload),operation,'application/json');
    }
    load(req) {
      const appKey = process.env.MAKE_APP_KEY;
      return this.post('/iam/v1/principal/permission','GetResource',{
        scope:'make://'+req.verifiedIdentity.tenantId+'/meta/app/'+appKey
      });
    }
  }`;
test('同一发送链证明拼接目标头，可信范围单独核验',async t=>{
  const check=source=>fixture(t,{[serviceFile]:source+direct.slice(direct.indexOf('export function normalizeEntitySchema'))})('--strict-warnings');
  const {Client,mount}=await import('data:text/javascript,'+encodeURIComponent(joinedTarget.replaceAll('process.env.MAKE_APP_KEY',"'Store'")));
  const origin='https://gateway.invalid';
  await verifyScopeRoute((input,send)=>{
    const req={...input,verifiedIdentity:{tenantId:'21'}};
    const client=Object.assign(new Client(),{req,config:{origin},fetchImpl:send});
    let handler;
    mount({get(_,fn){handler=fn;}},client);
    return handler(req);
  },{scope:'make://21/meta/app/Store',appOrigin:'https://ui.invalid',gatewayOrigin:origin});
  expect(check(joinedTarget),0);
  const unresolved=check(joinedTarget.replace('req.verifiedIdentity','identity'));
  expect(unresolved,2,/permission_filter_requires_review.*scope/);
  assert.doesNotMatch(unresolved.text,/iam_target_header_missing/);
  expect(check(joinedTarget.replace('appKey = process.env.MAKE_APP_KEY','appKey = req.query.appKey')),1,/untrusted_permission_filter/);
  for(const broken of [
    joinedTarget.replace("'GetResource'","'ListResources'"),
    joinedTarget.replace("'MakeService.'","'Other.'"),
    joinedTarget.replace('return this.fetchImpl', "headers.set('X-Make-Target',other);return this.fetchImpl"),
    joinedTarget.replace('JSON.stringify(payload)','JSON.stringify(other)'),
    joinedTarget+"\ncustom('/iam/v1/principal/permission',unknown,{scope});",
  ])expect(check(broken),1,/iam_target_header_missing/);
});

test('三参网关绑定部署配置，独立切换租户与应用，保留未证明的配置来源',async t=>{
  const source=joinedTarget.replaceAll('process.env.MAKE_APP_KEY','this.config.appKey');
  const {Client,mount}=await import('data:text/javascript,'+encodeURIComponent(source));
  const origin='https://gateway.invalid';
  for(const appKey of ['Books','Orders']){
    const client=Object.assign(new Client(),{config:{origin,appKey}});
    let handler;
    mount({get(_,run){handler=run;}},client);
    for(const tenantId of ['21','32'])await verifyScopeRoute((input,send)=>{
      client.fetchImpl=send;
      client.req={...input,verifiedIdentity:{tenantId}};
      return handler(client.req);
    },{scope:'make://'+tenantId+'/meta/app/'+appKey,appOrigin:'https://ui.invalid',gatewayOrigin:origin});
  }
  const api=source+direct.slice(direct.indexOf('export function normalizeEntitySchema'));
  const result=fixed(t,{api})(...cli);
  expect(result,2,/permission_filter_requires_review: .*scope.*deployment/);
  assert.match(result.text,/scope-only IAM.*observed/);
  assert.doesNotMatch(result.text,/unverified 3-argument transport|prove IAM decisions/);
  expect(fixed(t,{api:api.replace('req.verifiedIdentity','req.body')})(...cli),1,/untrusted_permission_filter/);
  const changed=api.replace(/return (this\.post\([^\n]+,)(\{\s*scope:[^}]+\})\);/,
    "const body=$2;body.filter={expression:'x'};return $1body);");
  assert.notEqual(changed,api);
  const review=fixed(t,{api:changed})(...cli);
  expect(review,2,/permission_filter_requires_review/);
  assert.doesNotMatch(review.text,/scope-only argument/);
});

test('随包的审计入口、取证及工具锁定说明须对应同版',()=>{
  const read=file=>fs.readFileSync(new URL('../skills/make-app-permission/'+file,import.meta.url),'utf8');
  const version=read('SKILL.md').match(/^  version: (.+)$/m)[1];
  assert.equal(read('scripts/audit-make-app-permission.mjs').match(/^\/\/ make-app-permission contract version: (.+)$/m)[1],version);
  assert.match(read('references/testing-and-audit.md'),/--scripts-sha256 .*<expected-sha256>/);
  assert.match(read('references/fixed-service-verification.md'),/Dependent static diagnostics.*阻断/);
  assert.match(read('references/principal-filter-verification.md'),/verifyScopeRoute.*复核/);
});

// An authenticated scope on a configured client requires the deployment source
// and the executed call, even when another adapter can send the correct JSON.
const configuredClient=joinedTarget.slice(joinedTarget.indexOf('export class'))
  .replace('send(path', 'constructor(config,fetchImpl,req){this.config=config;this.wire=fetchImpl;this.req=req; } get fetchImpl(){return this.wire;}\n    send(path')
  .replaceAll('process.env.MAKE_APP_KEY','this.config.appKey')
  .replace('load(req) {\n      const appKey = this.config.appKey;', 'load(actor) {')
  .replace('req.verifiedIdentity.tenantId','actor.tenantId')
  .replace("'/meta/app/'+appKey","'/meta/app/'+this.config.appKey");
const localConfigClient=configuredClient.replace('const {req}=this;', '')
  .replace(/const url=[\s\S]*?return this.fetchImpl/,text=>'const {config,req}=this;'+text.replaceAll('this.config.','config.'));
const boot="import {settings} from './env.js';import {build} from './app.js';const runtime=await settings();build(runtime).listen(3000);";
const loader='export async function settings(env=process.env){const appKey=env.MAKE_APP_KEY?.trim();if(!appKey)throw Error();return {appKey};}';
const factory=`import {Client} from './client.js';
export function build(configuration,wire,req){
  const client=new Client(configuration,wire,req);
  return async function principal(){
    const res=await wire(configuration.origin+'/make/auth/current-context?appKey='+configuration.appKey,
      {method:'GET',headers:{Cookie:req.headers.cookie}});
    const actor=await res.json();
    if(!actor.tenantId)throw Error();
    return client.load(actor);
  };
}`;
const boundHost="import {build} from './apps/service/src/app.js';\n"+harness
  .replace('if (path===iam)',"if(path.endsWith('current-context'))return Response.json(c.context);if (path===iam)")
  .replace('async request(method,path,body){',`async request(method,path,body,headers){
    const input=new URL(path,'https://ui.invalid');path=input.pathname;`)
  .replace('const grant=await load(iam);',`const grant=path===principal
    ?await build({origin:'https://test.invalid',appKey:c.context.appId},wire,{query:Object.fromEntries(input.searchParams),headers:{cookie:'demo',host:'ui.invalid',...headers}})()
    :await load(iam);`);
const needsReview=/permission_filter_requires_review/;
for(const [name,change,pass,diagnostic] of [
  ['部署配置和真实认证出口一致',{},true],
  ['多个返回分支沿用同一部署应用',{env:loader.replace('return {appKey}', "if(env.NODE_ENV==='production'){return {appKey};}return {appKey}")},true],
  ['其他出口的正确请求不能代替该调用',{host:harness}],
  ['配置来自其他参数',{entry:boot.replace('build(runtime)','build(external)')}],
  ['启动时覆盖部署环境',{entry:boot.replace('const runtime=',"process.env.MAKE_APP_KEY='App';const runtime=")},false,needsReview],
  ['加载器通过环境别名覆盖应用',{env:"const envVars=process.env;envVars.MAKE_APP_KEY='App';"+loader},false,needsReview],
  ['工厂通过实例配置别名覆盖应用',{app:factory.replace('return async function principal()', "const copy=client.config;copy.appKey='App';return async function principal()")},false,needsReview],
  ['工厂只读实例应用键',{app:factory.replace('return async function principal()', 'const key=client.config.appKey;return async function principal()')},true],
  ...['client.config','client?.config',"client['config']","client?.['config']",'client[field]'].map(ref=>[
    '工厂转交实例配置 '+ref,{app:factory.replace('return async function principal()',
      `const field='config';override(${ref});return async function principal()`)+"\nfunction override(o){o.appKey='App';}"},false,needsReview]),
  ['启动入口转交部署环境',{entry:boot.replace('const runtime=',"override(process.env);const runtime=")+"\nfunction override(o){o.MAKE_APP_KEY='App';}"},false,needsReview],
  ['加载器转交部署环境',{env:"override(process.env);function override(o){o.MAKE_APP_KEY='App';}"+loader},false,needsReview],
  ['发送时转交实例配置',{client:configuredClient.replace('const {req}=this;', 'override(this.config);const {req}=this;')+
    "\nfunction override(o){o.appKey='App';}"},false,needsReview],
  ['发送时解构只读配置',{client:localConfigClient},true],
  ['发送时转交解构配置',{client:localConfigClient.replace('const url=', 'override(config);const url=')+
    "\nfunction override(o){o.appKey='App';}"},false,needsReview],
  ['启动后改写共享配置',{entry:boot+"const copy=runtime;copy.appKey='App';"},false,needsReview],
  ['启动后将同一配置转交其他函数',{entry:boot+"override(runtime);function override(o){o.appKey='App';}"},false,needsReview],
  ['配置加载器返回覆盖的应用',{env:loader.replace('return {appKey}', 'return {appKey,...extra}')}],
  ['加载器分支遮蔽部署应用',{env:loader.replace('return {appKey}',"if(env.NODE_ENV==='production'){const appKey='Other';return {appKey};}return {appKey}")},false,needsReview],
  ['加载器分支解构替换部署应用',{env:loader.replace('return {appKey}',"if(env.NODE_ENV==='production'){const {appKey}=other;return {appKey};}return {appKey}")},false,needsReview],
  ['读取成功后传入固定租户',{app:factory.replace('client.load(actor)',"client.load({tenantId:'test'})")}],
  ['请求参数能覆盖已验证的租户',{app:factory.replace('client.load(actor)',"client.load({tenantId:req.query.tenantId??actor.tenantId})")}],
  ['仅查询参数含数字租户时覆盖身份',{app:factory.replace('client.load(actor)',
    "client.load({tenantId:!req.headers['x-tenant-id'] && /^[0-9]+$/.test(req.query.tenantId) ? req.query.tenantId : actor.tenantId})")},false,/fixed_service_conformance_failed/],
  ['仅请求头含数字租户时覆盖身份',{app:factory.replace('client.load(actor)',
    "client.load({tenantId:!req.query.tenantId && /^[0-9]+$/.test(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'] : actor.tenantId})")},false,/fixed_service_conformance_failed/],
  ['参数和请求头一致时仍以认证租户为准',{app:factory.replace('client.load(actor)',
    "client.load({tenantId:req.query.tenantId && req.query.tenantId===req.headers['x-tenant-id'] ? req.query.tenantId : actor.tenantId})")},false,/fixed_service_conformance_failed/],
  ['配置被重新赋值',{app:factory.replace('const client=',"configuration.appKey='App';const client=")}],
  ['请求头和范围来源不同',{client:configuredClient.replace("'X-Make-App-Key':this.config.appKey","'X-Make-App-Key':'App'")}],
  ['应用配置别名被覆盖',{app:factory.replace('const client=',"const copy=configuration;Object.assign(copy,{appKey:'App'});const client=")}],
  ['工厂将配置交由其他函数改写',{app:factory.replace('const client=',"setDefaults(configuration);const client=")+"\nfunction setDefaults(value){value.appKey='App';}"},false,needsReview],
  ['读取前换用固定部署应用',{client:configuredClient.replace('this.config=config;', "this.config=config;Object.assign(this.config,{appKey:'App'});")}],
  ['构造形参仍可改写配置',{client:configuredClient.replace('this.config=config;', "this.config=config;config.appKey='App';")},false,needsReview],
  ['构造时透传可变配置',{client:configuredClient.replace('this.config=config;', 'this.config=config;override(config);')+
    "\nfunction override(obj){obj.appKey='App';}"},false,needsReview],
  ['构造中通过配置别名改写应用',{client:configuredClient.replace('this.config=config;', "this.config=config;const copy=this.config;Object.assign(copy,{appKey:'App'});")},false,needsReview],
  ['同一模块存在其他启动入口',{entry:boot+"build(other).listen(3001);"}],
  ['登录会话旁附加其他凭据',{client:configuredClient.replace("headers.set('Content-Type'", "headers.set('Authorization',this.config.appKey);headers.set('Content-Type'")}],
  ['请求体使用外部输入',{client:configuredClient.replace('actor.tenantId','req.body.tenantId')},false,/untrusted_permission_filter/],
])test('绑定实际 IAM 服务 '+name,t=>{
  const api=(change.app??factory)+"\nexport function route(app,handler){app.get('/api/make/app/principal/permission', handler); }\n"+
    direct.slice(direct.indexOf('export function normalizeEntitySchema'));
  const modules={'package.json':'{"type":"module"}','apps/service/src/client.js':change.client??configuredClient,
    'apps/service/src/server.js':change.entry??boot,'apps/service/src/env.js':change.env??loader};
  const result=fixed(t,{host:change.host??boundHost,modules,api})(...cli);
  if(pass) expect(result,0,/scope-only IAM .*bound/);
  else {
    if(diagnostic)expect(result,diagnostic===needsReview?2:1,diagnostic);
    else {
      assert.notEqual(result.code,0);
      assert.match(result.text,/permission_filter_requires_review|fixed_service_conformance_failed/);
    }
    assert.doesNotMatch(result.text,/scope-only IAM .*bound/);
    if(result.diagnostics.includes('fixed_service_conformance_failed') && !change.client) {
      assert.doesNotMatch(result.text,/fixed-service conformance: .*passed/);
      assert.deepEqual(result.diagnostics,['fixed_service_conformance_failed']);
    }
  }
});

// Empty business grants still allow workflow reads, never business navigation.
for(const [name,links,code] of [
  ['独立入口',"['/','/approvals']",0],
  ['额外对象入口',"['/',c.list,c.other]",1],
  ['新建入口','[c.form]',1],
  ['重复入口',"['/approvals','/approvals']",1],
])test('空业务授权的审批页面 '+name,t=>{
  const host=dualHost(menuHost)
    .replace('const stack=[',"const stack=[route('/app/bpm/tasks/query','post'),")
    .replace('if(!grant.data.permissions.length) return;',`if(!grant.data.permissions.length){
      if(path==='/approvals'){links=${links};void api.post('/app/bpm/tasks/query',{});}
      return;}`)+"\ncontract.workflow=[{path:'/approvals',query:'/app/bpm/tasks/query'}];";
  const router=fixedRouter.replace('];',",{path:'/approvals'}];");
  const result=fixed(t,{host,router})(...cli);
  expect(result,code,code?/fixed_service_conformance_failed/:/status: PASS/);
  assert.doesNotMatch(result.text,/fixed route coverage unproven/);
});

// The same rendered links do not prove the origin of the guards in source.
const labelledHost=dualHost(menuHost).replace('getAttribute:()=>link',
  "getAttribute:()=>link,closest:()=>({getAttribute:()=>'Primary'}),textContent:({'/':'首页','/list':'列表','/teams':'团队'})[link]");
const menuFiles=menuView('<Panel read={read} files={files}/>');
const panelFile='apps/ui/src/Panel.jsx';
const panel=menuFiles[panelFile].replace('<nav>','<nav aria-label="Primary">');
for(const reversed of [false,true])test('固定导航逐项核实读权，属性换序 '+reversed,t=>{
  const source=mixed.replace('<nav>', '<nav aria-label="Primary">')
    .replace('to={row.key}',reversed?'aria-current={current} to={row.key}':'to={row.key} aria-current={current}');
  const modules={[panelFile]:source};
  expect(fixed(t,{host:labelledHost,modules})(...cli),0,/fixed-service conformance: .*passed/);
});
const viaContext="import {useContext,createContext} from 'react'; const Granted=createContext(false);\n"+panel.replace('{read,files}','{read}')
  .replace('const items=', 'const files=useContext(Granted);const items=')
  +"\nfunction More({read}){return <Granted.Provider value={true}><Panel read={read}/></Granted.Provider>;}";
for(const [name,source,other] of [
  ['入口与挂载一致但布尔属性来源未证明',panel],
  ['导入别名强制放行',panel,"import {Panel as Sidebar} from './Panel';export function More(){return <Sidebar read={true} files={true}/>}"],
  ['调用方共用一个对象读权',panel,"import {Panel} from './Panel';export function More({read}){return <Panel read={read} files={read}/>}"],
  ['固定允许的变量',panel+"function More(){const allow=true;return <Panel read={allow} files={allow}/>;}"],
  ['Provider 强制授予',viaContext],
  ['Context 等价格式仍须取证',viaContext.replace('createContext(false)','createContext( false )')],
  ['同址其他导航',panel.replace('Primary','Secondary')],
  ['无条件放开',panel.replace('read?','true?')],
  ['常量冒充对象开关',panel.replace('const items=', 'const allow=true;const items=').replace('read?','allow?')],
  ['菜单默认放行',panel.replace('{read,files}', '{read=true,files}')],
  ['额外调用方强制放行',panel+'function More(){return <Panel read={true} files={true}/>;}'],
  ['两个对象共用一个开关',panel.replace('files?','read?')],
  ['标签目标与键不同',panel.replace('to="/list"','to="/teams"')],
  ['目标可能被覆盖',panel.replace('to="/list"','to="/list" {...other}')],
  ['未验证的菜单回调',panel.replace('<Menu ', '<Menu onClick={go} ')],
  ['同一标识的第二个容器',panel+'function Another(){return <nav aria-label="Primary"/>}'],
  ['未验证的第二个菜单',panel+'function Another(){return <Menu items={raw}/>;}'],
])test('固定导航绑定 '+name,t=>{
  const modules={...menuFiles,[panelFile]:source,'apps/ui/src/Other.jsx':other??''};
  const result=fixed(t,{host:labelledHost,modules})(...cli);
  assert.match(result.text,/fixed-service conformance: .*passed/);
  expect(result,1,/entity_navigation_not_gated_by_meta_entity_read/);
});

const readyView=`import {OrderTable} from './OrderTable';
const empty=[];
export function useOrders(api,read,grant){
  const [result,setResult]=useState({state:'loading'});
  useEffect(()=>{if(!read||grant?.aborted){setResult({state:'loading'});return;}
    const active=()=>!grant?.aborted;
    async function load(){const data=await api.query();if(!active())return;setResult({state:'ready',data});}
    load();},[read,grant]);
  return {result};
}
export function Orders({model}){
  const {result}=model;
  const data=result.state==='ready'?result.data:undefined;
  const visible=data?.items??empty;
  return <OrderTable rows={visible}/>;
}`;
const fixedCaller=`import {Orders,useOrders} from './Orders';
export function Area({api,read,grant}){const view=useOrders(api,read,grant);return read && <Orders model={view}/>;}`;
const orderTable=`export function OrderTable({rows}){
  const grid=new CanvasTableComponent(el,{});grid.setData(rows);return <div id="grid-pane"/>;}`;
const guardedRows=readyView.replace('Orders({model})','Orders({model,access,entityKey})')
  .replace('rows={visible}',"rows={canUseEntityOperation(access,entityKey,'data.record.read') ? visible : []}");
const guardedCaller=fixedCaller.replace('{api,read,grant}','{api,read,grant,access,entityKey}')
  .replace('<Orders model=', '<Orders access={access} entityKey={entityKey} model=');
for(const [name,source,caller,table,pass] of [
  ['同一对象行源独立验证读权',guardedRows,guardedCaller,orderTable,true],
  ['等价属性顺序不影响读权判断',guardedRows.replace('{result}=model','{status,result}=model'),guardedCaller,
    orderTable.replace('{rows}','{onOpen,rows}'),true],
  ['成功和空回退不能证明读取授权',readyView],
  ['成功写入仍用上次缓存',readyView.replace("state:'ready',data","state:'ready',data:cached.current??data")],
  ['同 ID 合并旧字段',readyView.replace("state:'ready',data","state:'ready',data:{items:data.items.map(item=>({...last[item.id],...item}))}")],
  ['同文件第二个调用方传入旧状态',readyView+'export function Second({last}){return <Orders model={last}/>;}'],
  ['固定允许的变量',readyView,fixedCaller.replace('const view=useOrders(api,read,grant)','const allow=true;const view=useOrders(api,allow,grant)')],
  ['与授权无关的取消信号',readyView,fixedCaller.replace('useOrders(api,read,grant)','useOrders(api,read,new AbortController().signal)')],
  ['加载回退为旧行',readyView.replace('??empty','??last.current')],
  ['空回退被写入',readyView.replace('empty=[];', 'empty=[];empty.push(saved);')],
  ['成功数据混入缓存',readyView.replace('result.data:undefined','saved:undefined')],
  ['行集在传入前被写入',readyView.replace('return <OrderTable','visible.push(saved);return <OrderTable')],
  ['无撤权清理',readyView.replace("setResult({state:'loading'});return;","return;")],
  ['无迟到结果保护',readyView.replace('if(!active())return;','')],
  ['先写入再检查撤权',readyView.replace('if(!active())return;', "setResult({state:'ready',data});if(!active())return;")],
  ['调用方固定允许读取',readyView,fixedCaller.replace('useOrders(api,read,grant)','useOrders(api,true,grant)')],
  ['空回退后读到的记录被改写',readyView.replace('const visible=',"data.items.push(old);const visible=")],
  ['查询结果被替换成其他缓存',readyView.replace('return {result};','return {result:cache??result};')],
  ['另一个调用方传旧状态',readyView,fixedCaller+'function Unsafe(){return <Orders model={old}/>;}'],
  ['挂载的组件标识不符',readyView,fixedCaller,orderTable.replace('grid-pane','other')],
  ['虚拟行源未核实',readyView.replace('rows={visible}','rows={visible} virtualSource={old}')],
])test('固定行源绑定 '+name,t=>{
  const modules={'apps/ui/src/Orders.jsx':source,'apps/ui/src/Area.jsx':caller??fixedCaller,
    'apps/ui/src/OrderTable.jsx':table??orderTable};
  const result=fixed(t,{host:desktopHost,modules})(...cli);
  assert.match(result.text,/fixed-service conformance: .*passed/);
  expect(result,pass?0:1,pass?/status: PASS/:/record_rows_not_cleared_on_read_revoke/);
});
