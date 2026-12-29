import assert from 'node:assert/strict';
import {isRegisteredPermission} from './permission-registry.mjs';

// The consumer inventory contains only exact, independent operation names.
// IAM "in" matches literally, including every overlapping wildcard pattern.
export function projectionExpression(keys) {
  assert.ok(Array.isArray(keys) && keys.length && new Set(keys).size===keys.length &&
    [...keys].every(isRegisteredPermission),'invalid permission projection');
  const patterns=new Set();
  for (const key of keys) {
    const [domain,resource,action]=key.split('.');
    for (const d of [domain,'*']) for (const r of [resource,'*']) for (const a of [action,'*']) {
      patterns.add([d,r,a].join('.'));
    }
  }
  return "permissionKey in ['"+[...patterns].join("','")+"']";
}

// Check the actual inventory, independently of the candidate transport. This
// literal scan is a drift detector, not proof that every consumer is covered.
export function verifyProjectionBinding(candidate,proof,adapter,consumerSources) {
  const {keys,expression}=candidate;
  assert.equal(expression,projectionExpression(keys));
  assert.ok(proof.fixed && proof.projectionObserved,'missing wire observation');
  assert.deepEqual(proof.projectionKeys,keys);
  assert.deepEqual(adapter.permissionKeys,keys);
  assert.ok(proof.scope && adapter.routeTarget.scope===proof.scope,'different application scope');
  const found=new Set();
  // Exclude the request's own key declaration, but keep all business
  // decisions in the same file, including unexpected new operations.
  if(candidate.keyRange)assert.ok(Object.hasOwn(consumerSources,candidate.sourceIndex));
  for(const [index,source] of consumerSources.entries()) {
    let text=source;
    if(candidate.keyRange && candidate.sourceIndex===index){
      const [start,end]=candidate.keyRange;
      assert.equal(source[start],'[');
      assert.equal(source[end-1],']');
      text=source.slice(0,start)+'[]'+source.slice(end);
    }
    for(const match of text.matchAll(/(['"\x60])((?:data|meta)\.[\w-]+\.[\w-]+)\1/g))found.add(match[2]);
  }
  assert.deepEqual(found,new Set(keys),'permission consumers differ from projected operations');
}

// Local counterexamples exercise actual consumers even with no captured pairs.
// They can reject a candidate but must never count towards checkPairs coverage.
export async function challengeConsumers(keys,scope,decisions) {
  const row=(permissionKey,effect)=>({permissionKey,effect,resource:scope,fieldAccess:{'*':['*']}});
  const all=row('*.*.*','allow');
  const extra=row('unrelated.operation.read','allow');
  const envelope=permissions=>({code:200,data:{principal:'user:fixture',scope,permissions}});
  const observe=async rows=>structuredClone(await decisions(structuredClone(envelope(rows))));
  const check=async(rows,denied)=>{
    const results=await observe(rows);
    assert.deepEqual(Object.keys(results).sort(),[...keys].sort());
    for(const key of keys){
      const obs=results[key];
      assert.ok(Array.isArray(obs)&&obs.length&&obs.every(o=>o.consumer&&typeof o.allowed==='boolean'));
      if(denied(key))assert.ok(obs.every(o=>!o.allowed),'ignored denial or empty grants');
      else assert.ok(obs.some(o=>o.allowed),'no positive control');
    }
    assert.deepEqual(results,await observe([extra,...rows]),'unrelated key affects consumer');
  };
  await check([],()=>true);
  await check([all],()=>false);
  await check(keys.map(key=>row(key,'allow')),()=>false);
  for(const family of new Set(keys.map(key=>key.split('.')[0]))){
    const deny=row(family+'.*.*','deny');
    const blocked=key=>key.startsWith(family+'.');
    // Other operations can depend on a denied family. Only assert negatives.
    const mixed=await observe([all,deny]);
    for(const key of keys.filter(blocked)){
      assert.ok(mixed[key]?.length&&mixed[key].every(o=>o.allowed===false),'ignored matching wildcard denial');
    }
    assert.deepEqual(mixed,await observe([all,extra,deny]),'unrelated row changed denial');
  }
}
