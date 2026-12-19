// Optional audit of a single fixed IAM projection. No runtime grants, policy
// engine or network client. Host code supplies current, trusted paired captures.
import assert from 'node:assert/strict';
import { isRegisteredPermission, matchesRegisteredPermission } from './permission-registry.mjs';

const standard = ['meta.entity.read', 'meta.field.read', 'data.record.read', 'data.record.create',
  'data.record.update', 'data.record.delete', 'data.record.bulkUpdate'];
const members = new Set(['*', 'creatable', 'editable', 'readonly', 'partialMask', 'fullMask', 'hidden']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function checkTarget({scope, appOrigin, gatewayOrigin, iamRevision, policyRevision, permissionKeys: keys}, expression) {
  assert.match(scope, /^make:\/\/[^/*\s]+\/meta\/app\/[^/*\s]+$/);
  for (const origin of [appOrigin, gatewayOrigin]) {
    const url = new URL(origin);
    assert.ok(['http:', 'https:'].includes(url.protocol));
    assert.equal(url.origin, origin);
  }
  assert.ok(nonempty(iamRevision) && nonempty(policyRevision));
  assert.ok(Array.isArray(keys) && keys.every(isRegisteredPermission));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(standard.every(key => keys.includes(key)));
  assert.equal(expression, "permissionKey in ['" + keys.join("', '") + "']");
}

// A malformed row cannot disappear behind a narrower query. This test takes
// only canonical captures; legacy shapes remain on the normal scope-only path.
function checkRow(row, scope) {
  assert.ok(object(row));
  const { permissionKey, resource, effect, fieldAccess } = row;
  assert.match(permissionKey, /^(?:[A-Za-z][\w-]*|\*)(?:\.(?:[A-Za-z][\w-]*|\*)){2}$/);
  assert.ok(resource === '*' || [scope, scope.replace('/meta/app/', '/*/app/')].some(app =>
    resource === app || (resource.startsWith(app) && /^\/entity\/(?:[^/*\s]+|\*)$/.test(resource.slice(app.length)))));
  assert.ok(effect === 'allow' || effect === 'deny');
  assert.ok(object(fieldAccess));
  for (const [key, values] of Object.entries(fieldAccess)) {
    assert.ok(nonempty(key) && Array.isArray(values) && values.length && values.every(state => members.has(state)));
  }
}

async function checkPairs(pairs, {scope, permissionKeys}, expression, decisions) {
  assert.ok(Array.isArray(pairs));
  const covered = new Set();
  const observed = new Set();
  let observedPermission = false;
  for (const {full, filtered} of pairs) {
    assert.deepEqual(full.body, {scope});
    assert.deepEqual(filtered.body, {scope, filter:{expression}});
    const {code, data} = full.response;
    assert.equal(code, 200);
    assert.ok(nonempty(data.principal));
    assert.equal(data.scope, scope);
    assert.ok(Array.isArray(data.permissions));
    if (!data.permissions.length) covered.add('empty');
    const retained = data.permissions.filter(row => {
      checkRow(row, scope);
      const key = row.permissionKey;
      const exact = permissionKeys.includes(key);
      // The target's exact "in" operator would drop a matching wildcard.
      if (!exact) {
        assert.ok(!permissionKeys.some(used => matchesRegisteredPermission(key, used)));
        covered.add('reduction');
        return false;
      }
      observed.add(key);
      if (row.effect === 'deny') covered.add('deny');
      if (row.effect === 'allow') covered.add('allow');
      if (Object.values(row.fieldAccess).some(values => values.length > 1)) covered.add('multi');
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
      const hasAllow = retained.some(row => row.permissionKey === key && row.effect === 'allow');
      for (const observation of observations) {
        assert.ok(object(observation) && nonempty(observation.consumer));
        assert.equal(typeof observation.allowed, 'boolean');
        // An allow row is necessary, never sufficient. Only the production
        // consumer accounts for resource matching, denials and field states.
        if (observation.allowed) {
          assert.ok(hasAllow);
          observedPermission = true;
        }
      }
    }
    assert.deepEqual(await decisions(structuredClone(filtered.response)), original);
  }
  assert.ok(observedPermission && permissionKeys.every(key => observed.has(key)));
  assert.deepEqual(covered, new Set(['empty', 'allow', 'deny', 'multi', 'reduction']));
}

async function checkRoute(exerciseRoute, {appOrigin, gatewayOrigin}, expected, status, payload, tamper) {
  const input = tamper ? {scope:'make://other/meta/app/Other', permissionKeys:['data.record.delete'],
    expression:'invalid', filter:{expression:'invalid'}} : {};
  const cookie = 'session=audit-test-only';
  const app = new URL(appOrigin);
  const protocol = app.protocol.slice(0, -1);
  const headers = {...input, cookie, host:app.host};
  const observed = [];
  // A parser that rebuilds a compact response must fail the byte comparison.
  const outgoing = JSON.stringify(payload, null, 2) + '\n';
  const contentType = tamper ? 'application/json; charset=utf-8' : 'application/json';
  const requestInput = {query: {...input}, params: {...input}, body: {...input}, headers, protocol};
  const response = await exerciseRoute(requestInput, async (url, init) => {
    observed.push({url: String(url), method:init.method, headers:new Headers(init.headers), body:init.body});
    return new Response(outgoing, {status, headers:{'content-type':contentType}});
  });
  assert.equal(observed.length, 1);
  const request = observed[0];
  assert.equal(request.url, gatewayOrigin + '/api/make/iam/v1/principal/permission');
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

export async function verifyFilterEvidence(adapter, expression, fixedScope) {
  const target = structuredClone(await adapter.currentTarget());
  checkTarget(target, expression);
  if (fixedScope !== undefined) assert.equal(target.scope,fixedScope,'projection and fixed pages must target the same App');
  const captures = structuredClone(await adapter.comparisons());
  assert.deepEqual(captures.target, target);
  await checkPairs(captures.pairs, target, expression, adapter.decisions);
  const body = {scope:target.scope, filter:{expression}};
  const success = captures.pairs.find(pair => pair.filtered.response.data.permissions.length).filtered.response;
  await checkRoute(adapter.exerciseRoute, target, body, 200, success, false);
  for (const [status, payload] of [
    [200, success],
    [200, {code:403, data:null}],
    [401, {code:401, msg:'expired'}],
    [403, {code:403, msg:'denied'}],
    [503, {code:503, msg:'unavailable'}],
  ]) await checkRoute(adapter.exerciseRoute, target, body, status, payload, true);
  assert.deepEqual(await adapter.currentTarget(), target);
}
