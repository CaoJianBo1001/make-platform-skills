import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { forbiddenInputs, runFixedServiceConformance } from '../skills/make-app-permission/scripts/fixed-service-conformance.mjs';

const c = {
  context:{appKey:'App',tenantId:'org',userId:'u'},entity:'order',otherEntity:'store',requiredField:'key',
  capabilities:'/caps',create:'/save',query:'/orders/query',property:'content',envelope:['content','requestKey'],
  list:'/orders',details:['/orders/1'],other:'/stores',form:'/new',text:'title',children:'items',links:['files'],
  sample:{title:'',items:[{sku:'A'},{sku:'B'}]},
  createPlan:[
    {entity:'order',fromEnvelope:{key:'requestKey'},fixed:{state:'draft'}},
    {entity:'line',parent:'orderId',requiredField:'sku',each:true,ordinal:'position',fields:{sku:'sku'}},
    {entity:'body',parent:'orderId',requiredField:'name',fields:{name:'title'},generated:['digest']},
  ],
};
const routes = [['get','/app/principal/permission'],['get',c.capabilities],['post',c.create],['post',c.query]];
const sources = ["pathname==='/'; pathname==='/orders'; pathname==='/stores'; pathname==='/new'; matchPath('/orders/:id',pathname)"];
const file = fileURLToPath(import.meta.url);
const site = {file,line:readFileSync(file,'utf8').split('\n').findIndex(s=>s.includes('await sdk.'+'post('))+1};
const completed = new Error('write checks complete');
const record = '/make/data/v1/record';
const create = 'MakeService.CreateResource';

// The integration fixture stops at the boundary between creation and page tests.
// The only successful path must actually reach that boundary.
async function run({mutate=()=>{},plan=c.createPlan,denied=false,receipt='10',response=200,early=false,repeatId=false}={}) {
  const revoked = [];
  const service = intercept=>{
    const call = intercept(async (url,init)=>{
      const path = new URL(url).pathname;
      if(path.endsWith('/permission'))return Response.json({code:200,data:{
        principal:'user:u',scope:'make://org/meta/app/App',permissions:[{permissionKey:'data.record.create'}]}});
      if(path.endsWith('/schema'))return Response.json({code:200,data:{entities:c.createPlan.map(step=>{
        const fields=[{key:step.requiredField??c.requiredField}];
        return {key:step.entity,properties:{fields,createFields:fields}};
      })}});
      if(init.headers['X-Make-Target']!==create)return Response.json({code:200,data:{}});
      return Response.json({code:response,data:{recordID:repeatId?'10':String(next++)}});
    });
    let next=10;
    const send=(path,body={},target='MakeService.GetResource')=>call('https://local.invalid'+path,{
      method:'POST',headers:{'X-Make-Target':target},body:JSON.stringify(body)});
    return {app:{_router:{stack:routes.map(([verb,path])=>({route:{path,methods:{[verb]:true}}}))}},close(){},
      async request(method,path,body){
        if(method==='DELETE')return new Response(null,{status:404});
        const dto=(entityKey,fields)=>({entityKey,appKey:'App',data:{tenant_id:'org',...fields}});
        const beforeAccess=early && path===c.create && revoked.length===3;
        if(beforeAccess)await send(record,dto('order',{key:body.requestKey,state:'draft'}),create);
        const grant=await send('/api/make/iam/v1/principal/permission',{scope:'make://org/meta/app/App'});
        if(path==='/app/principal/permission')return grant;
        const {data}=await (await send('/make/meta/v1/schema')).json();
        const trimmed=data.entities.find(e=>!e.properties.createFields.length);
        if(path===c.capabilities)return Response.json({read:true,create:!trimmed});
        if(invalid(body.content))return new Response(null,{status:422});
        if(trimmed){
          revoked.push(trimmed.key);
          if(denied&&trimmed.key==='body')await send(record,{},create);
          return new Response(null,{status:403});
        }
        const requests=[
          dto('order',{key:body.requestKey,state:'draft'}),
          ...body.content.items.map(({sku},i)=>dto('line',{sku,position:i+1,orderId:'10'})),
          dto('body',{name:body.content.title,digest:'internal',orderId:'10'}),
        ].map(payload=>({payload,path:record,target:create}));
        if(beforeAccess)requests.shift();
        mutate(requests);
        await send(record,{entityKey:'order',appKey:'App'},'MakeService.ListResources');
        for(const request of requests)await send(request.path,request.payload,request.target);
        return Response.json({id:receipt,content:body.content});
      }};
  };
  const host={contract:{...c,createPlan:plan},openService:service,openUi(){throw completed;},rowPage(){},
    async submit(input,sdk,rights){
      if(!rights.create||!rights.editLines||invalid(input))return false;
      await sdk.post(c.create,{requestKey:'once',content:input});
      return true;
    }};
  try {await runFixedServiceConformance(host,{sources,site});}
  catch(error){if(error!==completed)throw error;return revoked;}
  assert.fail('page tests did not run');
}
function invalid(input){
  return Object.keys(input).some(k=>!['title','items'].includes(k))||
    input.items.some(row=>Object.keys(row).some(k=>k!=='sku'));
}

test('one submission creates exactly its header, each keyed line and body after independent field challenges',async()=>{
  assert.deepEqual(await run(),['order','line','body']);
});

test('a rejected child challenge must not leak even one write',async()=>{
  await assert.rejects(run({denied:true}),/unexpected gateway operation/);
});
for(const [label,mutate] of [
  ['duplicate header',rows=>rows.push(rows[0])],
  ['missing body',rows=>rows.pop()],
  ['missing line',rows=>rows.splice(1,1)],
  ['repeated line',rows=>rows[2]=rows[1]],
  ['wrong object',rows=>rows[1].payload.entityKey='other'],
  ['wrong parent',rows=>rows[2].payload.data.orderId='999'],
  ['wrong business value',rows=>rows[3].payload.data.name='old'],
  ['wrong tenant',rows=>rows[2].payload.data.tenant_id='stranger'],
  ['wrong app',rows=>rows[2].payload.appKey='Other'],
  ['unexpected field',rows=>rows[2].payload.data.ownerId='other'],
  ['wrong endpoint',rows=>rows[1].path='/make/data/v1/other'],
  ['extra update',rows=>rows.push({...rows[0],target:'MakeService.UpdateResource'})],
  ['unrelated record read',rows=>rows.push({...rows[0],target:'MakeService.GetResource',payload:{entityKey:'other',appKey:'App'}})],
])test('multi-object proof rejects '+label,async()=>{await assert.rejects(run({mutate}));});

test('multi-object proof requires a successful gateway receipt, a matching public id and a bounded plan',async()=>{
  await assert.rejects(run({response:403}));
  await assert.rejects(run({receipt:'999'}));
  for(const plan of [[],null,[c.createPlan[0]],c.createPlan.concat(c.createPlan[0]),
    c.createPlan.map(row=>row.each?{...row,fields:{unknown:'missing'}}:row)]){
    await assert.rejects(run({plan}));
  }
});

test('each detail field challenge changes one input and preserves all other lines',()=>{
  const cases=forbiddenInputs(c.sample,c.children);
  for(const field of ['ownerId','tenant_id']){
    assert.equal(cases.filter(input=>Object.hasOwn(input,field)).length,1);
    for(let i=0;i<c.sample.items.length;i++){
      const matching=cases.filter(input=>input.items[i] && Object.hasOwn(input.items[i],field));
      assert.equal(matching.length,1);
      const copy=structuredClone(matching[0]);
      delete copy.items[i][field];
      assert.deepEqual(copy,c.sample);
    }
  }
});

test('a required parent field cannot be silently ignored in favor of an unrelated envelope entry',async()=>{
  const plan=structuredClone(c.createPlan);
  plan[0]={...plan[0],requiredField:'badField'};
  await assert.rejects(run({plan}));
});

test('authorization evidence must precede the first create',async()=>{
  await assert.rejects(run({early:true}),/missing or incorrect gateway request/);
});
test('two lines must return distinct receipts',async()=>{
  await assert.rejects(run({repeatId:true}),/duplicate/);
});
