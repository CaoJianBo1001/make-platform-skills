import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkRefresh, readAccess, checkPageReload, deniedRoutes, observedLinks, pageMount, verifyEndpointCalls, workflowBindings} from '../skills/make-app-permission/scripts/fixed-service-conformance.mjs';

const iam='/api/make/iam/v1/principal/permission', schema='/make/meta/v1/schema';
const get=path=>({path,target:'MakeService.GetResource',method:'POST'});
const context={method:'GET',path:'/make/auth/current-context',target:null};
const binding=get('/make/workflow/v1/bpm-entity-definitions');
const principal='/app/principal/permission';
const c={list:'/list',other:'/other',form:'/new',capabilities:'/caps',query:'/query',filter:'button.filter',entity:'invoice',
  context:{name:'user',appId:'app',tenantId:'10',userId:'11'},pageHandoff:{header:'X-Page-Access'}};
test('页面交接只允许本轮凭据、一次模型与受限的只读辅助查询',()=>{
  verifyEndpointCalls([context,get(iam)],true,true);
  verifyEndpointCalls([context,get(schema),binding],false,true);
  verifyEndpointCalls([get(iam),get(schema)],false,false);
  for(const calls of [[get(schema)],[get(iam),get(schema),get(schema)],[get(schema),{...context,method:'POST'}],
    [get(schema),get('/make/data/v1/record')],[get(schema),{...binding,target:'MakeService.CreateResource'}],
    [get(schema),context,context],[get(schema),binding,binding],[get(schema),{...context,path:context.path+'/other'}]]) {
    assert.throws(()=>verifyEndpointCalls(calls,false,false));
  }
  for(const calls of [[get(iam),get(schema)],[get(schema),get(schema)],[get(schema),binding,binding],[get(schema),{...binding,target:'MakeService.UpdateResource'}],[get(schema),{...context,method:'POST'}]]){
    assert.throws(()=>verifyEndpointCalls(calls,false,true));
  }
});

const deniedRead={permissionKey:'data.record.read',resource:'make://10/*/app/app/entity/invoice',effect:'deny',fieldAccess:{}};

async function run(fault,createRequiresRead=false){
  const grant={code:200,data:{principal:'user:11',scope:'make://10/meta/app/app',permissions:[{effect:'allow'}]}};
  const full={grant,caps:{read:true,create:true}};
  const control={trace:[],trim:false};
  const epochs=new Map();
  let mounts=0,active=false,old,next;
  const service={async request(method,path,body,headers){
    assert.equal(method,'GET');
    const epoch=headers['X-Page-Access'];
    assert.equal(headers['X-Log-Id'],path===principal?'d'.repeat(32):'e'.repeat(32),'use original per-request log id');
    assert.equal(headers.traceparent,'00-'+headers['X-Log-Id']+'-0123456789abcdef-01');
    assert.equal(new Headers(headers).has('authorization'),false);
    assert.equal(epoch,next,'must use the freshly mounted page identity');
    assert.match(epoch,/^[a-f0-9]{32}$/);
    if(path===principal){
      assert.ok(!epochs.has(epoch));
      epochs.set(epoch,control.denyRead);
      control.trace.push(get(iam));
      const current=structuredClone(grant);
      if(control.denyRead)current.data.permissions.unshift(fault==='wrongEntity'
        ? {...deniedRead,resource:'make://10/*/app/app/entity/other'} : deniedRead);
      return Response.json(current);
    }
    assert.ok(epochs.has(epoch));
    control.trace.push(get(schema));
    if(fault==='extraSchema')control.trace.push(get(schema));
    const read=fault==='oldGrant'||!epochs.get(epoch);
    return Response.json({read,create:!control.trim && (read||!createRequiresRead||fault==='dependentCreate')});
  }};
  const host={contract:{...c,createRequiresRead},rowPage:marker=>({marker})};
  const mount=async(path,access,check,query)=>{
    assert.equal(path,c.list);
    assert.ok(!active);
    active=true;
    const first=++mounts===1;
    const reads=[],business=[];
    const load=async url=>{
      reads.push(url);
      const log=(url===principal?'d':'e').repeat(32);
      const headers=new Headers({'x-page-access':first?'a'.repeat(32):next,'x-log-id':log,
        traceparent:'00-'+log+'-0123456789abcdef-01',Authorization:'fixture'});
      if (fault==='missingLog') headers.delete('x-log-id');
      if (fault==='mixedTrace') headers.set('x-log-id','b'.repeat(32));
      return access(url,{headers});
    };
    const {grant:actual}=await load(principal);
    const {caps}=await load(c.capabilities);
    let denied=actual.data.permissions[0].effect==='deny',text='';
    if(!denied){
      business.push(c.query);
      text=(await query()).marker;
      if(first)old=text;
    }
    if(!first&&fault==='stale')text=old;
    if(!first&&fault==='retry')business.push(c.query);
    const root={
      isConnected:fault==='mounted',
      get textContent(){return text;},
      querySelector(key){
        if(key==='header')return {textContent:'user'};
        if(key==='nav'||key==='[data-scope="resource"]'&&denied||key===c.filter&&!denied)return {};
        return null;
      },
      querySelectorAll:()=>[c.other,c.list,...(caps.create && (!denied || !createRequiresRead || first && fault==='staleCreateLink') ? [c.form] : [])]
        .map(path=>({getAttribute:()=>path})),
    };
    await check({root,flush:async()=>{},click:async()=>{
      business.push(c.query);
      await assert.rejects(async()=>query());
      denied=true;
      if(fault!=='cached')text='';
      if(fault==='auto')reads.push(principal);
    },navigate:async url=>{
      if(url===c.form)denied=!caps.create;
    }},reads,business);
    active=false;
  };
  for(const revoked of [true,false]){
    mounts=0;
    next=(revoked?'b':'c').repeat(32);
    await checkPageReload(host,service,control,full,c.context,mount,revoked);
    assert.equal(mounts,2);
  }
}
test('403 后旧页卸载，新页依次读取权限和字段，分别验证读权与创建字段撤销',()=>run());
test('交接保留当页拒绝，不能借用别的对象、旧页读权或放行依赖读取的创建',async()=>{
  await run(undefined,true);
  await assert.rejects(run('wrongEntity'),/read denial missing/);
  await assert.rejects(run('oldGrant'),/read capability/);
  await assert.rejects(run('dependentCreate',true),/create capability/);
  await assert.rejects(run('staleCreateLink',true),/navigation/);
});
for(const fault of ['cached','auto','stale','retry','extraSchema','mounted','missingLog','mixedTrace'])test('整页刷新不接受 '+fault,()=>assert.rejects(run(fault)));


test('每个创建入口受同一字段、对象、创建权限约束，列表额外依赖读取时隐藏',()=>{
  const config={...c,details:['/view'],otherEntity:'person',listRequiresRead:true,forms:['/new/other']};
  const full={grant:{data:{permissions:[]}}},trimmed={};
  const rows=deniedRoutes(config,full,trimmed);
  for(const form of [config.form,...config.forms]){
    assert.equal(rows.filter(r=>r.path===form).length,3);
    assert.ok(rows.some(r=>r.path===form&&r.access===trimmed));
  }
  assert.equal(rows.filter(r=>r.path===config.list&&r.blocked===config.list&&r.visible===config.other).length,2);
});

test('独立审批只能使用对应的只读操作，不能借用业务路由',()=>{
  const item={path:'/bpm/tasks/wf1/task1',query:'/app/approvals/task'};
  assert.deepEqual(workflowBindings({...c,workflow:[item]}),[item]);
  for(const change of [{path:'/new'},{query:'/app/approvals/query'},{query:'/app/approvals/action'}])
    assert.throws(()=>workflowBindings({...c,workflow:[{...item,...change}]}));
  assert.throws(()=>workflowBindings({...c,create:item.query,workflow:[item]}));
});

test('独立导航必须按对应实体拒绝，不借主单的拒绝作证',()=>{
  const config={...c,details:['/view'],otherEntity:'person',resources:[{path:'/directory',entity:'company'}]};
  const rows=deniedRoutes(config,{grant:{data:{permissions:[]}}},{});
  const denied=rows.find(row=>row.path==='/directory');
  assert.equal(denied.blocked,'/directory');
  assert.ok(denied.access.grant.data.permissions[0].resource.endsWith('/entity/company'));
  assert.equal(denied.access.grant.data.permissions[0].permissionKey,'meta.entity.read');
});

test('导航保留实际目标，不能把未分类的链接丢掉或将无效快照当作相同',()=>{
  const links=['/',c.list,c.other,c.form,'/uncovered'];
  assert.deepEqual(observedLinks(links),new Set(links));
  for(const extra of [null,'','  ',c.other]) assert.throws(()=>observedLinks([...links,extra]));
});

test('平台只读审批映射可使用独立列表路径，不接受写入、普通业务查询或错配',()=>{
  const workflow=[
    {path:'/work/inbox',query:'/app/bpm/tasks/query'},
    {path:'/bpm/tasks/id/t',query:'/app/bpm/tasks/form'},
    {path:'/bpm/instances/id',query:'/app/bpm/process/form'},
  ];
  assert.deepEqual(workflowBindings({...c,workflow}),workflow);
  assert.deepEqual(observedLinks(['/','/work/inbox',c.list]),new Set(['/','/work/inbox',c.list]));
  for(const query of ['/app/bpm/tasks/action','/app/bpm/process/form','/app/orders/query',c.query,
    '/app/bpm/tasks/query?next=post','/app/bpm/tasks/../query']){
    assert.throws(()=>workflowBindings({...c,workflow:[{...workflow[0],query}]}));
  }
  assert.throws(()=>workflowBindings({...c,workflow:[{...workflow[0],path:c.form}]}));
});

test('原页恢复和同址跳转只保留授权入口，读权撤销和创建字段撤销分开检查',async()=>{
  async function run(listRequiresRead, revoke, fault) {
    const contract={...c,listRequiresRead,recheck:'retry',pageHandoff:undefined};
    const control={trace:[]};
    const service={async request(method,url){
      const grant=url===principal;
      control.trace.push(get(iam));
      if (!grant) control.trace.push(get(schema));
      return Response.json(grant?{code:200,data:{scope:'make://10/meta/app/app',principal:'user:11',permissions:control.denyRead?[deniedRead]:[{}]}}
        :{read:!control.denyRead,create:!control.trim});
    }};
    const mount=async(path,access,check,query)=>{
      const reads=[principal,c.capabilities],business=[c.query];
      let phase='start';
      const root={textContent:query(),querySelector(selector){
        if(selector==='header')return {textContent:c.context.name};
        if(selector===c.filter)return phase==='start'?{}:null;
        return ['[data-scope="resource"]','nav','retry'].includes(selector)?{}:null;
      },querySelectorAll(){
        const hidden=listRequiresRead&&(phase==='denied'||(phase!=='start'&&revoke));
        return ((hidden&&phase!==fault||phase==='start'&&fault==='start')?[c.other]:[c.list,c.other]).map(href=>({getAttribute:()=>href}));
      }};
      await check({root,flush:async()=>{},navigate(){phase='navigate';},async click(){
        if(phase==='start'){
          phase='denied';root.textContent='';business.push(c.query);assert.throws(query);
        }else{
          phase='checked';
          for(const url of [principal,c.capabilities]){reads.push(url);await access(url);}
        }
      }},reads,business);
    };
    await checkRefresh({contract,rowPage:v=>v},service,control,{},c.context,mount,revoke);
  }
  for(const required of [false,true])for(const revoked of [false,true])await run(required,revoked);
  await assert.rejects(run(true,false,'start'),/authorized list navigation missing/);
  for(const phase of ['denied','checked','navigate'])await assert.rejects(run(true,true,phase),/navigation/);
});

test('仅授权交接使用页标识，普通查询和独立审批无此头仍须遵守顺序',async()=>{
  const init=id=>({headers:{'X-Page-Access':id.repeat(32)}});
  const workflow='/app/bpm/tasks/query';
  async function exercise(mode,fault) {
    const mount=pageMount(async(_,api)=>{
      if(fault!=='early')await api.get(principal,init('a'));
      if(mode==='list')await api.get(c.capabilities,fault==='missing'?undefined:init(fault==='changed'?'b':'a'));
      void api.post(mode==='list'?c.query:workflow,{}).catch(()=>{});
      return {flush(){},unmount(){}};
    },c,c.context);
    const run=()=>mount('/',()=>({grant:{},caps:{}}),(_,reads,business)=>{
      assert.deepEqual(business,[mode==='list'?c.query:workflow]);
    },()=>({}),mode==='list'?undefined:workflow);
    await run();
    await assert.rejects(run(),/page identity reused/);
  }
  for(const mode of ['list','workflow']){
    await exercise(mode);
    await assert.rejects(exercise(mode,'early'),/access checks/);
  }
  for(const fault of ['missing','changed'])await assert.rejects(exercise('list',fault),/page identity/);
});

test('审批仅接受 IAM 完成后的一次正确 POST，宿主捕获请求错误也不能通过',async()=>{
  const workflow='/app/bpm/tasks/query';
  async function run(method,phase,extra) {
    const mount=pageMount(async(_,api)=>{
      const request=()=>{void api[method](workflow).catch(()=>{});};
      if(phase==='before')request();
      const loading=api.get(principal);
      if(phase==='pending')request();
      await loading;
      if(extra==='duplicate')request();
      else if(extra) {
        try { await api[extra]('/app/records/1',{method:'DELETE'}); } catch {}
      }
      if(phase==='after')request();
      return {flush(){},unmount(){}};
    },{...c,pageHandoff:undefined},c.context);
    await mount('/inbox',()=>({grant:{permissions:[]}}),()=>{},undefined,workflow);
  }
  await run('post','after');
  for(const phase of ['before','pending','after']){
    if(phase!=='after')await assert.rejects(run('post',phase),/access checks/);
    await assert.rejects(run('get',phase),/access checks/);
  }
  for(const method of ['duplicate','post','put','patch','delete','request'])
    await assert.rejects(run('post','after',method),/access checks/,method);
});

test('启用按页交接后，首次加载与恢复都使用页面当次发出的请求头',async()=>{
  const log='b'.repeat(32);
  const headers={'X-Page-Access':'a'.repeat(32),'X-Log-Id':log,traceparent:'00-'+log+'-0123456789abcdef-01'};
  const control={trace:[]};
  const service={async request(method,url,body,actual){
    assert.deepEqual(actual,headers);
    control.trace.push(get(url===principal?iam:schema));
    return Response.json(url===principal?
      {code:200,data:{scope:'make://10/meta/app/app',principal:'user:11',permissions:[{}]}}:
      {read:true,create:!control.trim});
  }};
  const mount=async(path,read,check,query)=>{
    const reads=[principal,c.capabilities];
    for(const url of reads)await read(url,{headers});
    const business=[];
    const send=view=>{
      business.push(c.query);
      assert.equal(query({view}).view,view);
    };
    send(control.trim?'summary':'list');
    await check({flush:()=>send('list')},reads,business);
    assert.equal(business.length,control.trim?2:1);
  };
  const host={contract:c,rowPage:(marker,{body:{view}})=>view==='list'?{view,marker}:{view,count:1}};
  for(const trimmed of [false,true]){
    const {caps}=await readAccess(service,host,control,trimmed,mount);
    assert.equal(caps.create,!trimmed);
  }
  delete headers['X-Log-Id'];
  await assert.rejects(readAccess(service,host,control,false,mount),/log identity/);
  assert.deepEqual(control.trace.map(v=>v.path),[iam,schema,iam,schema]);
});
