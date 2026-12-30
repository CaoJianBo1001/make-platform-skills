// Optional audit of a single fixed IAM projection. No runtime grants, policy
// engine or network client. Host code supplies current, trusted paired captures.
import assert from 'node:assert/strict';
import { isRegisteredPermission, matchesRegisteredPermission } from './permission-registry.mjs';
import { projectionExpression } from './principal-projection.mjs';

const standard = ['meta.entity.read', 'meta.field.read', 'data.record.read', 'data.record.create',
  'data.record.update', 'data.record.delete', 'data.record.bulkUpdate'];
const members = new Set(['*', 'creatable', 'editable', 'readonly', 'partialMask', 'fullMask', 'hidden']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const literalExpression = keys => "permissionKey in ['" + keys.join("', '") + "']";

function checkOrigins({scope, appOrigin, gatewayOrigin}) {
  assert.match(scope, /^make:\/\/[^/*\s]+\/meta\/app\/[^/*\s]+$/);
  for (const origin of [appOrigin, gatewayOrigin]) {
    const url = new URL(origin);
    assert.ok(['http:', 'https:'].includes(url.protocol));
    assert.equal(url.origin, origin);
  }
}

function checkTarget(target, expression, projectionKeys) {
  checkOrigins(target);
  const {iamRevision, policyRevision, permissionKeys:keys} = target;
  assert.ok(nonempty(iamRevision) && nonempty(policyRevision));
  assert.ok(Array.isArray(keys) && keys.every(isRegisteredPermission));
  assert.equal(new Set(keys).size, keys.length);
  if (projectionKeys !== undefined) {
    assert.deepEqual(keys, projectionKeys, 'independent consumer inventory differs from the bound projection');
    assert.equal(expression, projectionExpression(keys));
    return;
  }
  assert.ok(standard.every(key => keys.includes(key)));
  assert.equal(expression, literalExpression(keys));
}

// A malformed row cannot disappear behind a narrower query. This test takes
// only canonical captures; legacy shapes remain on the normal scope-only path.
const concrete = value => nonempty(value) && !/[\s/*]/.test(value);

function checkRow(row, scope, projected) {
  assert.ok(object(row));
  const { permissionKey, resource, effect, fieldAccess } = row;
  assert.match(permissionKey, /^(?:[A-Za-z][\w-]*|\*)(?:\.(?:[A-Za-z][\w-]*|\*)){2}$/);
  assert.ok(resource === '*' || [scope, scope.replace('/meta/app/', '/*/app/')].some(app =>
    resource === app || (resource.startsWith(app) && /^\/entity\/(?:[^/*\s]+|\*)$/.test(resource.slice(app.length)))));
  assert.ok(effect === 'allow' || effect === 'deny');
  assert.ok(object(fieldAccess));
  for (const [key, values] of Object.entries(fieldAccess)) {
    if (projected) assert.ok(key === '*' || concrete(key));
    assert.ok(nonempty(key) && Array.isArray(values) && values.length && values.every(state => members.has(state)));
  }
}

// These are necessary conditions for an observed allow, never a replacement
// for the host's field, resource or operation decision. An unrelated object's
// denial cannot demonstrate that the projected keys preserved a real conflict.
function checkObservation(rows, key, observation, coverage, covered) {
  const {entity, field, allowed} = observation;
  if (entity !== undefined) assert.ok(concrete(entity));
  if (field !== undefined) assert.ok(concrete(field));
  const applicable = rows.filter(row => {
    if (!matchesRegisteredPermission(row.permissionKey,key)) return false;
    const resourceEntity = /\/entity\/([^/]+)$/.exec(row.resource)?.[1];
    if (!resourceEntity || resourceEntity === '*') return true;
    assert.ok(entity, 'entity-specific evidence requires an observed entity');
    return resourceEntity === entity;
  });
  const allow = applicable.some(row => row.effect === 'allow');
  const denials = applicable.filter(row => row.effect === 'deny');
  // Only a real field consumer can witness the independent field states.
  // A named field shadows the default, even when the latter has more states.
  if (entity && field && allow && !denials.length) {
    const name = applicable.some(row => Object.hasOwn(row.fieldAccess,field)) ? field : '*';
    const states = applicable.flatMap(({fieldAccess}) => Object.hasOwn(fieldAccess,name) ? fieldAccess[name] : []);
    if (new Set(states).size > 1) covered.add('multi');
  }
  const site = JSON.stringify([key, observation.consumer, entity, field]);
  if (allowed) {
    assert.ok(allow && !denials.length, 'observed permission has no matching grant or is denied');
    coverage.keys.add(key);
    coverage.allowed.add(site);
  } else if (field === undefined && allow && denials.length && denials.every(row => row.permissionKey.includes('*'))) {
    coverage.denied.add(site);
  }
}

async function checkPairs(pairs, {scope, permissionKeys}, expression, decisions, projected) {
  assert.ok(Array.isArray(pairs));
  const covered = new Set();
  const observed = new Set();
  const projectionCoverage = {keys:new Set(), allowed:new Set(), denied:new Set()};
  const consumers = new Map();
  const grantsByActor = new Map();
  let observedPermission = false;
  for (const {actorId, full, filtered} of pairs) {
    assert.deepEqual(full.body, {scope});
    assert.deepEqual(filtered.body, {scope, filter:{expression}});
    const {code, data} = full.response;
    assert.equal(code, 200);
    assert.ok(nonempty(data.principal));
    assert.equal(data.scope, scope);
    assert.ok(Array.isArray(data.permissions));
    if (projected) {
      if (Object.hasOwn(data,'appResource')) assert.equal(data.appResource,scope);
      assert.ok(concrete(actorId) && !actorId.includes(':') && data.principal === 'user:'+actorId,
        'capture actor must match the independent identity');
      if (grantsByActor.has(actorId)) assert.deepEqual(data.permissions,grantsByActor.get(actorId),
        'contradictory grants for the same actor and policy');
      else grantsByActor.set(actorId,data.permissions);
    }
    if (!data.permissions.length) covered.add('empty');
    const retained = data.permissions.filter(row => {
      checkRow(row, scope, projected);
      const key = row.permissionKey;
      const exact = permissionKeys.includes(key);
      // Exact filters cannot certify an omitted matching wildcard. An
      // independently verified expanded expression must retain it verbatim.
      const matches = permissionKeys.some(used => matchesRegisteredPermission(key, used));
      if (!exact && !(projected && matches)) {
        assert.ok(!matches);
        covered.add('reduction');
        return false;
      }
      observed.add(key);
      if (row.effect === 'deny') covered.add('deny');
      if (row.effect === 'allow') covered.add('allow');
      if (!projected && Object.values(row.fieldAccess).some(values => values.length > 1)) covered.add('multi');
      return true;
    });
    // Compare the entire envelope, including duplicate rows and every field
    // access member. A narrower request may remove only unrelated rows.
    assert.deepEqual(filtered.response, {...full.response, data:{...data, permissions:retained}});
    // Snapshot the host's actual decisions independently, before a second
    // evaluation can update shared state or mutate the first observation.
    const original = structuredClone(await decisions(structuredClone(full.response)));
    assert.ok(object(original));
    assert.deepEqual(Object.keys(original).sort(), [...permissionKeys].sort());
    for (const [key, observations] of Object.entries(original)) {
      assert.ok(Array.isArray(observations) && observations.length > 0);
      if (projected) {
        const ids = observations.map(({consumer,entity,field}) => [consumer,entity,field]);
        if (!consumers.has(key)) consumers.set(key,ids);
        else assert.deepEqual(ids,consumers.get(key),'missing or inconsistent decision observations');
      }
      const hasAllow = retained.some(row => row.permissionKey === key && row.effect === 'allow');
      for (const observation of observations) {
        assert.ok(object(observation) && nonempty(observation.consumer));
        assert.equal(typeof observation.allowed, 'boolean');
        // An allow row is necessary, never sufficient. Only the production
        // consumer accounts for resource matching, denials and field states.
        if (projected) checkObservation(retained,key,observation,projectionCoverage,covered);
        else if (observation.allowed) {
          assert.ok(hasAllow);
          observedPermission = true;
        }
      }
    }
    assert.deepEqual(await decisions(structuredClone(filtered.response)), original);
  }
  if (projected) {
    assert.deepEqual(projectionCoverage.keys, new Set(permissionKeys));
    assert.ok([...projectionCoverage.denied].some(site => projectionCoverage.allowed.has(site)),
      'a consumer must demonstrate both an observed allow and a competing wildcard denial');
  } else assert.ok(observedPermission);
  assert.ok(permissionKeys.every(key => observed.has(key)));
  assert.deepEqual(covered, new Set(['empty', 'allow', 'deny', 'multi', 'reduction']));
}

// Legacy transports may omit the App tags. A tag, when present, must agree
// with the independently expected scope. It never authenticates the caller.
export function verifyIamBinding(url,headers,scope,origin,requireApp=false) {
  const [, , tenantId, , , appKey] = scope.split('/');
  const endpoint = url instanceof URL ? url : new URL(url);
  assert.ok(['https:','http:'].includes(endpoint.protocol) && !endpoint.username && !endpoint.password &&
    (!origin || endpoint.origin===origin) && endpoint.pathname==='/api/make/iam/v1/principal/permission' &&
    !endpoint.href.includes('#'),'incorrect IAM endpoint or App');
  if (requireApp || endpoint.href.includes('?')) assert.deepEqual([...endpoint.searchParams],[['appKey',appKey]],'incorrect IAM endpoint or App');
  if (requireApp || headers.has('X-Make-App-Key')) assert.equal(headers.get('X-Make-App-Key'),appKey);
  if (headers.has('X-Tenant-Id')) assert.equal(headers.get('X-Tenant-Id'),tenantId,'X-Tenant-Id must match the trusted tenant');
}

async function checkRoute(exerciseRoute, {appOrigin, gatewayOrigin}, expected, status, payload, tamper, actorId) {
  const scopeOnly = !Object.hasOwn(expected,'filter');
  const [, , tenantId, , , appKey] = expected.scope.split('/');
  const input = tamper ? {scope:'make://other/meta/app/Other', permissionKeys:['data.record.delete'],
    expression:'invalid', filter:{expression:'invalid'}} : {};
  if (tamper && scopeOnly) Object.assign(input,{tenantId:tenantId+'0',appKey:appKey+'Other'});
  const cookie = 'session=audit-test-only';
  const app = new URL(appOrigin);
  const protocol = app.protocol.slice(0, -1);
  const headers = {...input, cookie, host:app.host};
  if (tamper && scopeOnly) Object.assign(headers,{'x-tenant-id':input.tenantId,'x-make-app-key':input.appKey});
  const observed = [];
  // A parser that rebuilds a compact response must fail the byte comparison.
  const outgoing = JSON.stringify(payload, null, 2) + '\n';
  const contentType = tamper ? 'application/json; charset=utf-8' : 'application/json';
  const requestInput = {query: {...input}, params: {...input}, body: {...input}, headers, protocol};
  if (actorId !== undefined) requestInput.actorId = actorId;
  const response = await exerciseRoute(requestInput, async (url, init) => {
    observed.push({url: String(url), method:init.method, headers:new Headers(init.headers), body:init.body});
    return new Response(outgoing, {status, headers:{'content-type':contentType}});
  });
  assert.equal(observed.length, 1);
  const request = observed[0];
  verifyIamBinding(request.url,request.headers,expected.scope,gatewayOrigin,scopeOnly);
  if (scopeOnly) {
    assert.match(request.headers.get('Content-Type') ?? '',/^application\/json(?:;\s*charset=utf-8)?$/i);
  }
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('Cookie'), cookie);
  assert.equal(request.headers.get('X-Forwarded-Host'), app.host);
  assert.equal(request.headers.get('X-Forwarded-Proto'), protocol);
  assert.equal(request.headers.get('X-Make-Target'), 'MakeService.GetResource');
  assert.deepEqual(JSON.parse(request.body), expected);
  assert.equal(response.status, status);
  assert.equal(response.headers.get('content-type'), contentType);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new TextEncoder().encode(outgoing));
}

async function exerciseRoutes(exerciseRoute, target, expression, success, actorId) {
  const body = expression===undefined ? {scope:target.scope} : {scope:target.scope, filter:{expression}};
  await checkRoute(exerciseRoute, target, body, 200, success, false, actorId);
  for (const [status, payload] of [
    [200, success],
    [200, {code:403, data:null}],
    [401, {code:401, msg:'expired'}],
    [403, {code:403, msg:'denied'}],
    [503, {code:503, msg:'unavailable'}],
  ]) await checkRoute(exerciseRoute, target, body, status, payload, true, actorId);
}

// Independent evidence for a custom transport. It cannot clear a source
// finding or establish equivalence for a permission filter.
export async function verifyScopeRoute(exerciseRoute, target) {
  const pinned=structuredClone(target);
  checkOrigins(pinned);
  const success={code:200,data:{scope:pinned.scope,principal:'user:fixture',permissions:[]}};
  await exerciseRoutes(exerciseRoute,pinned,undefined,success,'fixture');
}

// Route observation is independent of paired decision evidence. A successful
// probe must not be promoted to a filter-equivalence result.
export async function verifyProjectionRoute(exerciseRoute, target, expression, success) {
  checkOrigins(target);
  assert.ok(nonempty(expression) && success.code === 200 && success.data?.scope === target.scope);
  assert.ok(success.data.principal === 'user:fixture' && Array.isArray(success.data.permissions));
  await exerciseRoutes(exerciseRoute, target, expression, success, 'fixture');
}

export async function verifyFilterEvidence(adapter, expression, fixedScope, projectionKeys, expectedTarget) {
  const target = structuredClone(await adapter.currentTarget());
  checkTarget(target, expression, projectionKeys);
  if (expectedTarget !== undefined) assert.deepEqual(target, expectedTarget, 'target changed after route binding');
  if (fixedScope !== undefined) assert.equal(target.scope,fixedScope,'projection and fixed pages must target the same App');
  const captures = structuredClone(await adapter.comparisons());
  assert.deepEqual(captures.target, target);
  const projected = projectionKeys !== undefined;
  await checkPairs(captures.pairs, target, expression, adapter.decisions, projected);
  const success = captures.pairs.find(pair => pair.filtered.response.data.permissions.length);
  await exerciseRoutes(adapter.exerciseRoute, target, expression, success.filtered.response,
    projected ? success.actorId : undefined);
  assert.deepEqual(await adapter.currentTarget(), target);
}

// The auth runner pins its target independently of the handler under test.
// This checks the wire contract only after the same paired evidence passes.
export async function verifiedIamRequest({target, adapter, mode = 'literal'}) {
  const pinned = structuredClone(target);
  const {scope, appOrigin, gatewayOrigin, permissionKeys} = pinned;
  const projected = mode === 'expanded';
  assert.ok(projected || mode === 'literal');
  if (projected || adapter.routeTarget !== undefined) {
    assert.deepEqual(adapter.routeTarget, {scope, appOrigin, gatewayOrigin});
  }
  if (projected || adapter.permissionKeys !== undefined) {
    assert.deepEqual(adapter.permissionKeys, permissionKeys);
  }
  const expression = projected ? projectionExpression(permissionKeys) : literalExpression(permissionKeys);
  await verifyFilterEvidence(adapter, expression, scope, projected ? permissionKeys : undefined, pinned);
  return {scope, filter:{expression}};
}
