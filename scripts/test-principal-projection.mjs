import test from 'node:test';
import assert from 'node:assert/strict';
import {projectionExpression} from '../skills/make-app-permission/scripts/principal-projection.mjs';

test('project exactly registered operations and all matching wildcard positions once',()=>{
  const expression=projectionExpression(['data.record.create','data.record.bulkCreate']);
  assert.equal(expression,"permissionKey in ['data.record.create','data.record.*','data.*.create','data.*.*','*.record.create','*.record.*','*.*.create','*.*.*','data.record.bulkCreate','data.*.bulkCreate','*.record.bulkCreate','*.*.bulkCreate']");
  const keys=['data.record.read','data.record.create','data.record.bulkCreate','data.record.update','data.file.download','meta.entity.read','meta.field.read'];
  assert.equal(new Set(projectionExpression(keys).match(/'[^']+'/g)).size,36);
});
test('wire patterns are generated only from a nonempty, unambiguous decision inventory',()=>{
  for(const keys of [[],null,['data.record.read','data.record.read'],['data.record.*'],['meta.unknown.read'],['make.platform.admin'],['iam.rolebinding.read'],['data.record.read',null]]){
    assert.throws(()=>projectionExpression(keys));
  }
});

import {verifyProjectionBinding,challengeConsumers} from '../skills/make-app-permission/scripts/principal-projection.mjs';
const permissionKeys=['data.record.read','data.file.download'];
const candidate={keys:permissionKeys,expression:projectionExpression(permissionKeys)};
const scope='make://tenant/meta/app/expense';
const proof={fixed:true,projectionObserved:true,projectionKeys:permissionKeys,scope};
const consumer="const decisions=['data.record.read','data.file.download'];";
const contract={permissionKeys,routeTarget:{scope}};
test('require independent inventories, one observed transport and a scope-matched host',()=>{
  verifyProjectionBinding(candidate,proof,contract,[consumer]);
  for(const change of [{fixed:false},{projectionObserved:false},{scope:'make://two/meta/app/expense'},{projectionKeys:['data.file.download']}]){
    assert.throws(()=>verifyProjectionBinding(candidate,{...proof,...change},contract,[consumer]));
  }
  assert.throws(()=>verifyProjectionBinding({...candidate,expression:'broken'},proof,contract,[consumer]));
  assert.throws(()=>verifyProjectionBinding(candidate,proof,{...contract,permissionKeys:permissionKeys.slice(1)},[consumer]));
  for(const source of ["const use='data.record.read'",consumer+"apply('meta.field.read')",consumer+"apply('data.record.unknown')"]){
    assert.throws(()=>verifyProjectionBinding(candidate,proof,contract,[source]));
  }
});

function evaluate(response){
  const rows=response.data.permissions;
  return Object.fromEntries(permissionKeys.map(key=>[key,[{consumer:'check',entity:'a',allowed:
    rows.some(r=>r.effect==='allow' && [key,'*.*.*'].includes(r.permissionKey)) &&
    !rows.some(r=>r.effect==='deny'&&[key.split('.')[0]+'.*.*','*.*.*'].includes(r.permissionKey))}]]));
}
test('synthetic controls reject no-op, always-allow and denial-blind consumers',async()=>{
  await challengeConsumers(permissionKeys,scope,evaluate);
  for(const decisions of [response=>{
    response.data.permissions=response.data.permissions.filter(row=>row.permissionKey.includes('*'));return evaluate(response);
  },()=>({}),()=>evaluate({data:{permissions:[]}}),response=>{
    response.data.permissions=response.data.permissions.filter(row=>row.effect==='allow');return evaluate(response);
  }])await assert.rejects(challengeConsumers(permissionKeys,scope,decisions));
});
