import test from 'node:test';
import assert from 'node:assert/strict';
import {runFixedServiceConformance} from '../skills/make-app-permission/scripts/fixed-service-conformance.mjs';

// Exercise the real request monitor. Stop at the outbound boundary so no
// simulated downstream responses can be mistaken for an equivalence proof.
const scope='make://tenant/meta/app/expenses';
const keys=['data.record.read','data.record.create'];
const pattern="permissionKey in ['data.record.read','data.record.*','data.*.read','data.*.*','*.record.read','*.record.*','*.*.read','*.*.*','data.record.create','data.*.create','*.record.create','*.*.create']";
const reached=new Error('expected IAM request reached transport');
const principal='/app/principal/permission';
async function challenge(projection,body,expression) {
  const c={
    context:{tenantId:'tenant',appId:'expenses',userId:'employee'},
    entity:'order',otherEntity:'person',details:['/order/123'],links:['attachment'],
    list:'/order',other:'/person',form:'/new',capabilities:'/capabilities',query:'/list',create:'/create',
    permissionProjection:projection,
  };
  const routes=['/',c.list,c.other,c.form,'/order/:id'];
  const sources=[routes.map(path=>"if(pathname==='"+path+"')show();").join('')];
  const route=(method,path)=>({route:{path,methods:{[method]:true}}});
  const app={_router:{stack:[route('get',principal),route('get',c.capabilities),route('post',c.query),route('post',c.create)]}};
  const host={contract:c,openUi:assert.fail,submit:assert.fail,rowPage:assert.fail,
    async openService(intercept){
      const send=intercept(async()=>{throw reached;});
      return {app,close(){},request(method,path){
        assert.equal(method,'GET');
        assert.equal(path,principal);
        return send('https://example.test/api/make/iam/v1/principal/permission',{
          method:'POST',headers:{'X-Make-Target':'MakeService.GetResource'},body:JSON.stringify(body),
        });
      }};
    }};
  return runFixedServiceConformance(host,{sources,site:{},expression});
}

test('fixed pages compare the complete wildcard expansion, including overlaps',async()=>{
  await assert.rejects(challenge({keys},{scope,filter:{expression:pattern}}),e=>e===reached);
  for(const body of [
    {scope}, {scope,filter:{expression:pattern.replace("'*.record.*',",'')}},
    {scope,filter:{expression:pattern.replace('data.record.read','data.record.update')}},
    {scope:'make://other/meta/app/expenses',filter:{expression:pattern}},
    {scope,filter:{expression:pattern},permissionKeys:keys},
  ])await assert.rejects(challenge({keys},body),/unexpected IAM payload/);
});

test('a fixed projection cannot replace a literal proof or supply raw filter text',async()=>{
  for(const projection of [null, {}, {keys:[]}, {keys,expression:pattern}, {keys:[...keys,keys[0]]},
    {keys:['*.*.*']}, {keys:['make.platform.read']}, {keys:['meta.field']}, {keys:['data.record.']},
    {keys:[true]}, {keys:"data.record.read"}]){
    await assert.rejects(challenge(projection,{scope}),/invalid permission projection/);
  }
  await assert.rejects(challenge({keys},{scope,filter:{expression:pattern}},pattern),/ambiguous permission projection/);
});

test('unprojected and literal IAM payloads retain their exact original constraints',async()=>{
  await assert.rejects(challenge(undefined,{scope}),e=>e===reached);
  await assert.rejects(challenge(undefined,{scope,filter:{expression:pattern}},pattern),e=>e===reached);
  await assert.rejects(challenge(undefined,{scope,filter:{expression:pattern}}),/unexpected IAM payload/);
  await assert.rejects(challenge(undefined,{scope},pattern),/unexpected IAM payload/);
});
