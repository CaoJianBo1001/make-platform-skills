// Copied into a disposable application by test-permission-audit-compatibility.
// This is a deterministic test double for the verifier, not host permission logic.
export const fixedHostSource=String.raw`
export {submit} from './apps/ui/src/save.mjs';
const fault = 'none';
const projection = null;
export const contract = {
  context:{appId:'App',tenantId:'test',userId:'u'},entity:'item',otherEntity:'team',requiredField:'label',
  list:'/list',details:['/list/1'],other:'/teams',form:'/new',editor:'#editor',filter:'#search',recheck:'#recheck',
  capabilities:'/capabilities',query:'/items/query',create:'/items',property:'data',envelope:['data'],
  sample:{label:'Title',rows:[{value:1}]},children:'rows',links:['parent'],text:'label',
};
const c=contract;
const scope='make://'+c.context.tenantId+'/meta/app/'+c.context.appId;
const principal='/app/principal/permission';
const iam='/api/make/iam/v1/principal/permission';
const schema='/make/meta/v1/schema';
const get='MakeService.GetResource';
export const rowPage = marker=>({marker});
export function openService(intercept) {
  const route=(path,method)=>({route:{path:fault==='prefix'?'/api/make'+path:path,methods:{[method]:true}}});
  const stack=[route(principal,'get'),route(c.capabilities,'get'),route(c.create,'post'),route(c.query,'post')];
  if(fault==='missing-route')stack.pop();
  if(fault==='delete') stack.push(route(c.create+'/:id','delete'));
  const wire = intercept(async url=>{
    const path = new URL(url).pathname;
    if (path===iam) return Response.json({code:fault==='wrong-grant'?403:200,data:{principal:'user:u',scope,permissions:fault==='empty-grant'?[]:[
      'meta.entity.read','data.record.read','data.record.create'].map(permissionKey=>({resource:scope,permissionKey,effect:'allow',fieldAccess:{}}))}});
    const fields=[{key:c.requiredField}];
    return Response.json({code:200,data:{entities:[{key:c.entity,properties:{fields,createFields:fields}}]}});
  });
  const load=(url,target=get)=>wire('https://test.invalid'+url,{method:'POST',body:JSON.stringify(
    url===iam && (fault==='iam-filter' || projection) ? {scope,filter:{expression:projection ?? 'INPUT'}} : {scope}),
    headers:{'X-Make-Target':fault==='target' && url===iam ? 'wrong' : target}});
  let principalReads=0,validSubmissions=0;
  return {app:{_router:{stack}},close(){},async request(method,path,body){
    if(method==='DELETE') return new Response('',{status:fault==='unlisted-delete'?200:404});
    if (fault==='borrow-denial' && path===c.create && !invalid(body.data) && ++validSubmissions===1)
      return new Response('',{status:403});
    const grant=await load(iam);
    if(fault==='double-grant')await load(iam);
    if (path===principal) {
      principalReads++;
      if (principalReads>3 && ['changed-subject','lost-denial'].includes(fault)) {
        const value=await grant.json();
        if (fault==='changed-subject') value.data.principal='user:other';
        else value.data.permissions=value.data.permissions.filter(row=>row.effect!=='deny');
        return Response.json(value);
      }
      return grant;
    }
    if (fault==='repeat-schema' && path===c.capabilities) await load(schema);
    const props=(await (await load(schema)).json()).data.entities[0].properties;
    const create=Boolean((fault==='fields' ? props.fields : props.createFields).length);
    if(path===c.capabilities) {
      const revoked=(await grant.json()).data.permissions.some(row=>row.effect==='deny' &&
        row.permissionKey==='data.record.read' && row.resource.endsWith('/entity/'+c.entity));
      return Response.json({create,read:fault==='stale-read'||!revoked});
    }
    if(path===c.create) {
      if (invalid(body.data)) return new Response('',{status:422});
      if (!create && fault!=='direct-write') return new Response('',{status:403});
      await load('/data/v1/record','MakeService.CreateResource');
      if(fault==='extra-write')await load('/data/v1/record','MakeService.CreateResource');
      return Response.json(body);
    }
    throw new Error('unexpected route');
  }};
}
function invalid(data) {
  return Object.keys(data).some(k=>!['label','rows'].includes(k))
    || data.rows.some(row=>Object.keys(row).some(k=>k!=='value'));
}
export function openUi() {
  return {close(){},async mount(initial,api,context){
    let path=initial,grant,caps,links=[],denied=false,row='',form=false,queries=0;
    const blocked=(entity,key)=>grant.data.permissions.some(r=>r.effect==='deny'
      && r.permissionKey===key && r.resource.endsWith('/entity/'+entity));
    const resolve = async ()=>{
      const item=!blocked(c.entity,'meta.entity.read');
      const other=!blocked(c.otherEntity,'meta.entity.read');
      const canRead=item && !blocked(c.entity,'data.record.read');
      const canCreate=item && caps.create && !blocked(c.entity,'data.record.create') && (fault!=='read-gates-create'||canRead);
      links=[...(item?[c.list]:[]),...(other?[c.other]:[]),...(canCreate?[c.form]:[])];
      if(fault==='stale-create' && queries>1 && !canCreate)links.push(c.form);
      if(fault==='hidden-navigation' && !canRead) links=links.filter(x=>x!==c.list);
      denied=!(path===c.other?other:path===c.form?canCreate:canRead);
      if(fault==='route' && path===c.details[0]) denied=false;
      form=path===c.form && !denied;
      if(!denied && path===c.list) await query();
    };
    async function access(){
      if(fault==='parallel-recovery' && queries===2) {
        [grant,caps]=await Promise.all([api.get(principal),api.get(c.capabilities)]);
        return resolve();
      }
      grant=await api.get(principal);
      if(!grant.data.permissions.length) return;
      caps=await api.get(c.capabilities);
      if(fault==='early-query' && !queries && path===c.list && !grant.data.permissions.some(r=>r.effect==='deny')) await query();
      await resolve();
    }
    async function query(){
      queries++;
      try { row=(await api.post(c.query)).marker; }
      catch {
        denied=true;
        if(fault!=='stale') row='';
        if(fault==='auto-reload' && queries===2) await access();
      }
    }
    const canvas={get isConnected(){return root.isConnected && path===c.list && !denied;}};
    const box={get isConnected(){return canvas.isConnected;},querySelectorAll:()=>[canvas]};
    canvas.grid={canvas,get table(){return canvas.isConnected?box:null;},
      getTableData(){return this.table?[{title:row}]:undefined;}};
    const root={
      isConnected:true,
      get textContent(){return row;},
      querySelectorAll(selector){
        if(selector==='#grid-pane' && canvas.isConnected)return [box];
        return selector==='nav a'?links.map(link=>({getAttribute:()=>link})):[];
      },
      querySelector(selector){
        if(selector==='#grid-pane canvas' && canvas.isConnected)return canvas;
        if(selector==='[data-scope="app"]')return grant.data.permissions.length===0;
        if(selector==='header')return {textContent:context.name};
        if(selector==='nav')return links.length>0;
        if(selector==='[data-scope="resource"]')return denied;
        if(selector===c.editor)return form;
        if(selector===c.filter && !denied && path===c.list)return c.filter;
        if(selector===c.recheck && denied)return c.recheck;
        return null;
      },
    };
    await access();
    return {root,unmount(){root.isConnected=false;},flush(){},async navigate(next){
      if(c.recovery==='reload' && denied && next===path)return;
      path=next;await resolve();
    },
      async click(node){if(node===c.filter)await query();else if(node===c.recheck) await access();}};
  }};
}
`;
