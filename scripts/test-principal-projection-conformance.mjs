import assert from 'node:assert/strict';
import test from 'node:test';
import * as verifier from '../skills/make-app-permission/scripts/principal-filter-conformance.mjs';

// Synthetic fixtures exercise the verifier only. The fully expanded request
// is independent of the generator used by the verifier and by the host.
const scope = 'make://sample/meta/app/books';
const gatewayOrigin = 'https://gateway.invalid';
const appOrigin = 'https://books.invalid';
const read = 'data.record.read', bulk = 'data.record.bulkCreate';
const keys = [read, bulk];
const expression = "permissionKey in ['data.record.read','data.record.*','data.*.read','data.*.*','*.record.read','*.record.*','*.*.read','*.*.*','data.record.bulkCreate','data.*.bulkCreate','*.record.bulkCreate','*.*.bulkCreate']";
const order = scope + '/entity/orders';
const row = (permissionKey, effect='allow', resource=order) => ({
  permissionKey, effect, resource, fieldAccess:{'*':['*']},
});
const masked = {...row(read),fieldAccess:{'*':['*'],cost:['hidden'],title:['readonly','partialMask']}};
const capture = (principal,permissions,filtered) => ({
  body:filtered?{scope,filter:{expression}}:{scope},
  response:{code:200,data:{scope,principal,permissions:structuredClone(permissions)}},
});
function pair(principal,rows){
  return {
    actorId:principal.slice('user:'.length),
    full:capture(principal,rows.concat(row('iam.role.read')),false),
    filtered:capture(principal,rows,true),
  };
}
const actor='user:active';
function sample(){
  const target = {appOrigin, gatewayOrigin, iamRevision:'iam-v1', policyRevision:'p1', scope, permissionKeys:[...keys]};
  const captures = {target:structuredClone(target),pairs:[
    pair(actor,[masked,row(bulk),row(bulk)]),
    pair('user:blocked',[row(read),row('data.*.read','deny',scope)]),
    {actorId:'none',full:capture('user:none',[],false),filtered:capture('user:none',[],true)},
  ]};
  const calls=[], actors=[];
  const adapter={
    currentTarget:()=>target,
    comparisons:()=>captures,
    decisions:({data})=>({
      [read]:[
        {consumer:'summary',entity:'orders',allowed:data.principal===actor},
        {consumer:'cost',entity:'orders',field:'cost',allowed:false},
        {consumer:'title',entity:'orders',field:'title',allowed:data.principal===actor},
      ],
      [bulk]:[{consumer:'insert rows',entity:'orders',allowed:data.principal===actor}],
    }),
    async exerciseRoute({headers,protocol,actorId},send){
      actors.push(actorId);
      const url = gatewayOrigin+'/api/make/iam/v1/principal/permission?appKey=books';
      const init = {
        method:'POST', body:JSON.stringify({scope,filter:{expression}}),
        headers:{
          'X-Forwarded-Host':headers.host,'X-Forwarded-Proto':protocol,'Cookie':headers.cookie,
          'X-Make-Target':'MakeService.GetResource','X-Make-App-Key':'books',
        },
      };
      if (adapter.mutateRequest) adapter.mutateRequest(init);
      const res=await send(adapter.mutateUrl?.(url)??url,init);
      calls.push(res.status);
      return res;
    },
  };
  return {target,captures,adapter,calls,actors};
}
const verify=({adapter})=>verifier.verifyFilterEvidence(adapter,expression,scope,keys);
const rowsOf=side=>side.response.data.permissions;
const fixture={code:200,data:{scope,principal:'user:fixture',permissions:[]}};

test('independent consumer keys, wildcard combinations, ordered duplicates and a proven wildcard denial',async()=>{
  const f=sample();
  await verify(f);
  assert.deepEqual(f.calls,[200,200,200,401,403,503]);
  assert.deepEqual(f.actors,Array(6).fill('active'));
  await assert.rejects(verifier.verifyFilterEvidence(f.adapter,expression,scope));
});
test('the independent route probe does not require captures and accepts only the actual scoped endpoint',async()=>{
  const f=sample();
  const probe=()=>verifier.verifyProjectionRoute(f.adapter.exerciseRoute,f.target,expression,fixture);
  await probe();
  assert.deepEqual(f.calls,[200,200,200,401,403,503]);
  assert.deepEqual(f.actors,Array(6).fill('fixture'));
  for(const suffix of ['?appKey=other','?appKey=books&appKey=books','?appKey=books&filter=true','#books']){
    f.adapter.mutateUrl=url=>url.split('?')[0]+suffix;
    await assert.rejects(probe());
  }
  delete f.adapter.mutateUrl;
  f.adapter.mutateRequest=init=>init.headers['X-Make-App-Key']='other';
  await assert.rejects(probe());
});
test('declared keys, versions, target and expression must agree with independent inputs at both ends',async()=>{
  const f=sample();
  for(const args of [
    [expression,scope,[read]],
    [expression,scope,[bulk,read]],
    [expression.replace("'*.record.read',",''),scope,keys],
    [expression,'make://sample/meta/app/other',keys],
    [expression,scope,[]],
    [expression,scope,keys,{...f.target,policyRevision:'stale'}],
    [expression,scope,keys,{...f.target,appOrigin:'https://other.invalid'}],
  ])await assert.rejects(verifier.verifyFilterEvidence(f.adapter,...args));
  for(const field of ['iamRevision','policyRevision']){
    const g=sample();
    g.captures.target[field]=g.target[field]='';
    await assert.rejects(verify(g));
    g.captures.target[field]=g.target[field]='active';
    g.adapter.comparisons=()=>{g.target[field]='changed';return g.captures;};
    await assert.rejects(verify(g));
  }
});
for(const [label,alter] of [
  ['missing empty auth',p=>p.pop()],
  ['missing wildcard denial',p=>p.splice(1,1)],
  ['unrelated wildcard denial',p=>p[1]=pair('user:blocked',[row(read),row('data.*.read','deny',scope+'/entity/elsewhere')])],
  ['deny without a competing allow',p=>p[1]=pair('user:blocked',[row('data.*.read','deny')])],
  ['specific deny only',p=>p[1]=pair('user:blocked',[row(read),row(read,'deny')])],
  ['removed wildcard denial',p=>rowsOf(p[1].filtered).pop()],
  ['changed duplicate count',p=>rowsOf(p[0].filtered).pop()],
  ['changed field access',p=>rowsOf(p[0].filtered)[0].fieldAccess.cost=['readonly']],
  ['changed ordering',p=>rowsOf(p[0].filtered).reverse()],
  ['changed principal',p=>p[0].filtered.response.data.principal='user:other'],
  ['changed scope',p=>p[0].filtered.body.scope='make://sample/meta/app/other'],
  ['malformed omitted row',p=>rowsOf(p[0].full).at(-1).resource='outside'],
  ['unrelated invalid field',p=>rowsOf(p[0].full).at(-1).fieldAccess['bad/key']=['hidden']],
  ['missing multi-value fields',p=>{p[0]=pair(actor,[row(read),row(bulk)]);}],
  ['unobserved multi-value field',p=>{p[0]=pair(actor,[{...masked,fieldAccess:{missing:['readonly','hidden']}},row(bulk)]);}],
  ['multi-value field only on a different entity',p=>{
    p[0]=pair(actor,[row(read),{...masked,resource:scope+'/entity/other'},row(bulk)]);
  }],
  ['multi-value field only on operation without field observations',p=>{
    p[0]=pair(actor,[row(read),{...row(bulk),fieldAccess:masked.fieldAccess}]);
  }],
  ['multi-value field only on denied entity',p=>{
    p[0]=pair(actor,[row(read),row(bulk)]);
    p[1]=pair('user:blocked',[masked,row('data.*.read','deny',scope)]);
  }],
  ['different app resource in both captures',p=>{for(const s of [p[0].full,p[0].filtered])s.response.data.appResource=scope+'-other';}],
  ['no independent actor ID',p=>delete p[0].actorId],
  ['independent actor mismatch',p=>p[0].actorId='someone-else'],
  ['same actor and target with inconsistent full grants',p=>p.push(pair(actor,[masked,row(bulk)]))],
  ['same actor and target with different irrelevant rows',p=>{
    const other=structuredClone(p[0]);
    rowsOf(other.full).pop();
    p.push(other);
  }],
  ...['*','a/b','a b','','user:a'].map(id=>['invalid actor ID '+JSON.stringify(id),p=>{
    p[2].actorId=id;
    for(const side of [p[2].full,p[2].filtered])side.response.data.principal='user:'+id;
  }]),
  ['non-user principal',p=>{for(const side of [p[2].full,p[2].filtered])side.response.data.principal='service:none';}],
  ['no real reduction',p=>{for(const q of p)q.full.response.data.permissions=structuredClone(rowsOf(q.filtered));}],
]){
  test('projection rejects '+label,async()=>{
    const f=sample();
    alter(f.captures.pairs);
    await assert.rejects(verify(f));
  });
}
for(const [label,alter] of [
  ['denied operation accepted',(d,p)=>{if(p==='user:blocked')d[read][0].allowed=true;}],
  ['incorrect consumer entity',(d,p)=>{if(p===actor)d[read][0].entity='elsewhere';}],
  ['operation missing',d=>delete d[bulk]],
  ['missing field observations',(d,p)=>{if(p==='user:blocked')d[read].pop();}],
  ['always rejecting an operation',d=>d[bulk][0].allowed=false],
  ['empty grant accepted',(d,p)=>{if(p==='user:none')d[bulk][0].allowed=true;}],
  ['different actual field decisions',(d,p,rows)=>{if(p===actor && rows.length===3)d[read][1].allowed=true;}],
]){
  test('projection rejects '+label,async()=>{
    const f=sample(),decisions=f.adapter.decisions;
    f.adapter.decisions=response=>{
      const d=decisions(response);
      alter(d,response.data.principal,response.data.permissions);
      return d;
    };
    await assert.rejects(verify(f));
  });
}
test('a permanently disabled consumer cannot witness the wildcard denial', async()=>{
  const f=sample();
  const decisions=f.adapter.decisions;
  f.adapter.decisions=response=>{
    const d=decisions(response);
    d[read][0].allowed=false;
    d[read].push({consumer:'unrelated',entity:'invoices',allowed:response.data.principal===actor});
    return d;
  };
  f.captures.pairs[0]=pair(actor,[masked,row(read,'allow',scope+'/entity/invoices'),row(bulk)]);
  await assert.rejects(verify(f));
});
test('duplicate states do not count as independent multi-value evidence',async()=>{
  const f=sample();
  f.captures.pairs[0]=pair(actor,[{...masked,fieldAccess:{cost:['readonly','readonly']}},row(bulk)]);
  await assert.rejects(verify(f));
});
for (const [name,local,other,valid] of [
  ['named values on entity and app', 'title', {title:['partialMask']}, true],
  ['two applicable defaults', '*', {'*':['partialMask']}, true],
  ['named value shadows default', 'title', {'*':['partialMask']}, false],
  ['app named value shadows entity default', '*', {title:['partialMask']}, false],
  ['same value repeated across resources', 'title', {title:['readonly']}, false],
]) test('multi-value evidence: '+name, async()=>{
  const f=sample();
  f.captures.pairs[0]=pair(actor,[
    {...row(read),fieldAccess:{[local]:['readonly']}},
    {...row(read,'allow',scope),fieldAccess:other},row(bulk),
  ]);
  if (valid) await verify(f);
  else await assert.rejects(verify(f), /multi/);
});
test('route evidence rejects changed scope, fabricated payload, repeat sends and modified response bytes',async()=>{
  const f=sample();
  const probe=(exercise=f.adapter.exerciseRoute)=>verifier.verifyProjectionRoute(
    exercise,f.target,expression,fixture);
  await assert.rejects(probe(async (input,send)=>{
    const response=await f.adapter.exerciseRoute(input,send);
    await f.adapter.exerciseRoute(input,send);
    return response;
  }));
  await assert.rejects(probe(async (input,send)=>{
    const response=await f.adapter.exerciseRoute(input,send);
    return Response.json(await response.json(),{status:response.status});
  }));
  for(const change of [{scope:'make://sample/meta/app/other'},{filter:{expression:'bad'}}]){
    f.adapter.mutateRequest=init=>{init.body=JSON.stringify({...JSON.parse(init.body),...change});};
    await assert.rejects(probe());
  }
});

test('scope-only 核对六次独立出站，拒绝错误目标、范围、租户头和额外过滤',async()=>{
  const run=async(change=()=>{})=>{
    const {adapter,target,calls}=sample();
    adapter.mutateRequest=init=>{
      init.headers['Content-Type']='application/json';
      const operation='GetResource';
      init.headers['X-Make-Target']='MakeService.'+operation;
      init.body=JSON.stringify({scope});
    };
    const route=(input,send)=>adapter.exerciseRoute(input,(url,init)=>{change(init,input);return send(url,init);});
    await verifier.verifyScopeRoute(route,{appOrigin,gatewayOrigin,scope:target.scope});
    assert.deepEqual(calls,[200,200,200,401,403,503]);
  };
  await run();
  await run(init=>init.headers['X-Tenant-Id']='sample');
  for(const trusted of [{},{'X-Tenant-Id':'sample'}]) {
    await assert.rejects(run((init,{headers})=>{
      if(headers['x-tenant-id']) Object.assign(init.headers,trusted,{'x-tenant-id':headers['x-tenant-id']});
    }),/X-Tenant-Id/);
  }
  for(const change of [
    (init,{query})=>init.body=JSON.stringify({scope:'make://'+(query.tenantId??'sample')+'/meta/app/books'}),
    (init,{body})=>init.body=JSON.stringify({scope:'make://sample/meta/app/'+(body.appKey??'books')}),
    init=>delete init.headers['X-Make-App-Key'],
    init=>init.headers['X-Make-Target']='MakeService.ListResources',
    init=>init.headers['Content-Type']='text/plain',
    init=>init.body=JSON.stringify({scope:scope.replace('sample','other')}),
    init=>init.body=JSON.stringify({scope,filter:{expression}}),
  ])await assert.rejects(run(change));
});
