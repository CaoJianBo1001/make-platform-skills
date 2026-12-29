import assert from 'node:assert/strict';

const record = '/make/data/v1/record';
const create = 'MakeService.CreateResource';
const reads = new Set(['MakeService.GetResource','MakeService.ListResources']);
const scalar = value => ['string','boolean'].includes(typeof value) || Number.isFinite(value);
const key = name => typeof name==='string' && /^[a-zA-Z][a-zA-Z_0-9]*$/.test(name);
const object = value => value && typeof value==='object' && !Array.isArray(value);
const options = new Set(['entity','requiredField','each','ordinal','parent','fields','fromEnvelope','fixed','generated']);

// Only direct children of one root are supported. The plan never supplies counts,
// record ids, arbitrary endpoint patterns or predicates for deciding which writes count.
export function createChallenges(c){
  if (c.createPlan===undefined) return [c];
  const plan = c.createPlan;
  assert.ok(Array.isArray(plan) && plan.length>=2 && plan.length<=16,'expected a bounded create plan');
  assert.equal(plan[0].entity,c.entity,'first create must be the primary entity');
  assert.ok(plan[0].requiredField===undefined || plan[0].requiredField===c.requiredField,'conflicting primary field');
  assert.equal(new Set(plan.map(step=>step.entity)).size,plan.length,'duplicate entity in create plan');
  assert.equal(plan.filter(step=>step.each).length,1,'expected one detail collection');
  return plan.map((step,i)=>{
    assert.ok(key(step.entity) && Object.keys(step).every(name=>options.has(name)),'unknown create plan entry');
    assert.ok(i ? key(step.parent) : step.parent===undefined && !step.each,'invalid parent key');
    assert.ok(step.each===undefined || step.each===true,'invalid detail binding');
    assert.ok(step.ordinal===undefined || step.each && key(step.ordinal),'invalid line number binding');
    assert.ok(['fields','fromEnvelope','fixed'].every(name=>step[name]===undefined || object(step[name])));
    assert.ok(step.generated===undefined || Array.isArray(step.generated));
    const requiredField=i ? step.requiredField : c.requiredField;
    assert.ok(key(requiredField) && (Object.hasOwn(step.fields??{},requiredField) ||
      Object.hasOwn(step.fromEnvelope??{},requiredField)),'required create field must be bound to input');
    return {entity:step.entity,requiredField};
  });
}

// Observe the serialized body and the gateway receipt, independently of the
// public Service result. Capture the parent receipt available at request time.
export function observeRecord(control,event,init){
  if(event.path!==record)return;
  event.request={method:init.method,body:JSON.parse(init.body),parent:control.createdId};
}
export async function observeReceipt(control,event,response,entity){
  if(event.path!==record || event.target!==create || response.status!==200)return;
  const result=await response.clone().json();
  if(result?.code!==200)return;
  event.id=result.data?.recordID;
  if(event.request.body.entityKey===entity)control.createdId=event.id;
}

function verifyFields(step,request,context,source,envelope,used,index,root){
  const expected=new Map([['tenant_id',context.tenantId]]);
  const put=(field,value)=>{
    assert.ok(key(field) && field!=='ownerId' && !expected.has(field) && scalar(value),'invalid or duplicate output binding');
    expected.set(field,value);
  };
  if(step.parent){
    assert.equal(request.parent,root,'child created before primary receipt');
    put(step.parent,root);
  }
  if(step.ordinal)put(step.ordinal,index+1);
  for(const [target,name] of Object.entries(step.fields??{})){
    assert.ok(key(name) && Object.hasOwn(source,name),'missing business binding');
    put(target,source[name]);
    used.add(name);
  }
  for(const [target,name] of Object.entries(step.fromEnvelope??{})){
    assert.ok(key(name) && Object.hasOwn(envelope,name),'missing envelope binding');
    put(target,envelope[name]);
  }
  for(const [field,value] of Object.entries(step.fixed??{}))put(field,value);
  for(const field of step.generated??[]){
    const value=request.body.data[field];
    assert.ok(typeof value==='string' && value.trim(),'missing generated field');
    put(field,value);
  }
  // Do not print payloads, identifiers or unexpected field values on failure.
  const data=request.body.data;
  assert.ok(object(data) && Object.keys(data).length===expected.size &&
    [...expected].every(([k,v])=>Object.hasOwn(data,k) && data[k]===v),'incorrect record fields');
}

export function verifyPlannedCreates(c,envelope,receipt,trace){
  const input=envelope[c.property], lines=input[c.children];
  assert.ok(Array.isArray(lines) && lines.length>0,'expected detail samples');
  const entities=new Set(c.createPlan.map(step=>step.entity));
  const writes=[];
  for(const event of trace){
    if(event.path!==record)continue;
    const {method,body}=event.request;
    assert.ok(method==='POST' && body.appKey===(c.context.appKey??c.context.appId) &&
      entities.has(body.entityKey),'record outside declared scope');
    if(reads.has(event.target))continue;
    assert.ok(event.target===create && Object.keys(body).length===3 && object(body.data),'unexpected record operation');
    assert.ok(typeof event.id==='string' && /^[1-9]\d*$/.test(event.id),'missing create receipt');
    writes.push(event);
  }
  const root=writes[0]?.id;
  assert.ok(root && receipt.id===root,'public id differs from primary receipt');
  const bound=new Set([c.children]);
  let cursor=0;
  for(const step of c.createPlan){
    const ids=new Set();
    const rows=step.each?lines:[input];
    for(const [i,source] of rows.entries()){
      const event=writes[cursor++];
      assert.ok(event && event.request.body.entityKey===step.entity && !ids.has(event.id),'missing, duplicate or unexpected create');
      ids.add(event.id);
      const used=step.each?new Set():bound;
      verifyFields(step,event.request,c.context,source,envelope,used,i,root);
      if(step.each)assert.ok(Object.keys(source).every(name=>used.has(name)),'unverified detail input');
    }
  }
  assert.ok(Object.keys(input).every(name=>bound.has(name)),'unverified business input');
  assert.equal(cursor,writes.length,'extra create');
  return trace.filter(event=>event.path!==record);
}
