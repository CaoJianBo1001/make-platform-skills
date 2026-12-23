#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reference = fs.readFileSync(path.join(root, 'skills/make-app-permission/references/service-principal-permission.md'), 'utf8');
const example = JSON.parse(reference.split('## Response and field access')[1].match(/```json\s*([\s\S]*?)```/)[1]);
assert.equal(example.code, 200, 'the IAM wire example must retain its code/data envelope, unlike bare current-context');
assert.ok(Array.isArray(example.data?.permissions), 'IAM rows belong to the data DTO, not the response root');

const binding = reference.match(/function matchesAppScope\([\s\S]*?\n\}/u)?.[0];
assert.ok(binding, 'teach the consumer to bind IAM scope to an independent tenant and App');
const matchesAppScope = new Function(`${binding}; return matchesAppScope;`)();
const scope = 'make://tenant-1/meta/app/Example';
assert.equal(matchesAppScope(scope, 'tenant-1', 'Example'), true);
for (const [actual, tenant, key] of [
  [scope, 'tenant-2', 'Example'], [scope, 'tenant-1', 'Example2'],
  [scope + '2', 'tenant-1', 'Example'], ['make://tenant-1/*/app/Example', 'tenant-1', 'Example'],
  ['make://tenant-1/meta/app/undefined', 'tenant-1', undefined], [null, null, null],
  ['make://*/meta/app/Example', '*', 'Example'], ['make://tenant-1/meta/app/', 'tenant-1', ''],
]) assert.equal(matchesAppScope(actual, tenant, key), false, 'an unbound or mismatched IAM envelope cannot authorize');

const suite = path.join(root, 'skills/make-app-permission/scripts/principal-response-conformance-suite.mjs');
assert.ok(fs.existsSync(suite), 'Permission must distribute a production UI-loader response regression');
assert.ok(fs.readFileSync(path.join(root, 'skills/make-app-permission/references/testing-and-audit.md'), 'utf8').includes('principal-response-conformance-suite.mjs'), 'the UI loader regression must be discoverable');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'make-principal-response-'));
try {
  const valid = ['correct', 'shared-adapter', 'drop-unrelated-row', 'null-prototype'];
  const faults = [
    'bare-only', 'double-unwrap', 'ignore-code', 'empty-fallback', 'identity-claims', 'swallow-http',
    'drop-denial', 'drop-business-denial', 'reject-field-arrays', 'erase-field-arrays', 'swallow-invalid-row',
    'discard-invalid-row', 'skip-row-validation', 'reject-unrelated-row',
    'drop-principal', 'accept-invalid-principal', 'keep-old-principal', 'non-array-as-empty',
    'null-prototype-missing-hidden', 'inherited-grant',
  ];
  for (const variant of [...valid, ...faults]) {
    const adapter = path.join(temporary, `${variant}.mjs`);
    fs.writeFileSync(adapter, `
      const variant = ${JSON.stringify(variant)};
      const validate = value => !!value && typeof value === 'object' &&
        typeof value.scope === 'string' && value.scope.startsWith('make://') && Array.isArray(value.permissions);
      const known = new Set(['*','hidden','readonly','creatable','editable','partialMask','fullMask']);
      const validFields = fields => fields && typeof fields === 'object' && !Array.isArray(fields) && Object.entries(fields).every(([key,value]) => {
        const members = Array.isArray(value) ? value : [value];
        return key.trim() && members.length && members.every(member => typeof member === 'string' && known.has(member));
      });
      function checkCode(payload) {
        if (payload?.code !== 200) throw Object.assign(new Error('business failure'),
          variant === 'drop-business-denial' && payload?.code === 403 ? {} : { payload });
      }
      export function createPermissionLoader(request) {
        const shared = async () => {
          const payload = await request('/app/principal/permission');
          checkCode(payload);
          return payload.data;
        };
        return async () => {
          let payload;
          try { payload = variant === 'shared-adapter' ? await shared() : await request('/app/principal/permission'); }
          catch (error) {
            if (variant === 'swallow-http') return { scope: 'make://tenant-1/meta/app/ContractApp', permissions: [] };
            if (variant === 'drop-denial' && error.status === 403) throw new Error('request failed');
            throw error;
          }
          if (variant === 'identity-claims' && payload?.roles) return { scope: 'make://tenant-1/meta/app/ContractApp', permissions: [] };
          if (!['shared-adapter', 'ignore-code', 'bare-only'].includes(variant)) checkCode(payload);
          let data = ['shared-adapter', 'bare-only'].includes(variant) ? payload
            : variant === 'double-unwrap' ? payload?.data?.data : payload?.data;
          if (variant === 'empty-fallback' && !validate(data)) data = { principal: 'user:user-1', scope: 'make://tenant-1/meta/app/ContractApp', permissions: [] };
          if (variant === 'non-array-as-empty' && data?.principal && !Array.isArray(data.permissions)) data.permissions = [];
          if (!validate(data)) throw new Error('invalid IAM DTO');
          if (variant !== 'accept-invalid-principal' && !(typeof data.principal === 'string' && data.principal.trim())) throw new Error('invalid principal');
          if (variant === 'drop-principal') delete data.principal;
          if (variant === 'keep-old-principal') data.principal = 'user:user-1';
          if (variant === 'reject-field-arrays' && data.permissions.some(row => Object.values(row.fieldAccess).some(Array.isArray))) throw new Error('invalid field state');
          if (variant === 'erase-field-arrays') data.permissions = data.permissions.map(row => ({...row, fieldAccess: {}}));
          // These fixtures use only the selected current-App key below and
          // explicitly unrelated rows; this is not a production row selector.
          const invalid = row => (variant === 'reject-unrelated-row' || (row.resource === data.scope && row.permissionKey === 'meta.entity.read')) && !validFields(row.fieldAccess);
          if (data.permissions.some(invalid)) {
            if (variant === 'swallow-invalid-row') return {...data,permissions:[]};
            if (variant === 'discard-invalid-row') return {...data,permissions:data.permissions.filter(row => !invalid(row))};
            if (variant !== 'skip-row-validation') throw new Error('invalid selected IAM row');
          }
          for (const row of data.permissions) {
            if (variant.startsWith('null-prototype')) row.fieldAccess = Object.assign(Object.create(null), row.fieldAccess);
            if (variant === 'null-prototype-missing-hidden') delete row.fieldAccess.secret;
            if (variant === 'inherited-grant') Object.setPrototypeOf(row.fieldAccess, { extra: ['readonly'] });
          }
          return variant === 'drop-unrelated-row' ? {...data,permissions:data.permissions.filter(row => row.resource === data.scope && row.permissionKey === 'meta.entity.read')} : data;
        };
      }
    `);
    const result = spawnSync(process.execPath, [suite, adapter], { encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status === 0, valid.includes(variant), `${variant}: ${output}`);
    if (variant === 'bare-only' || variant === 'double-unwrap') assert.match(output, /FAIL iam_success_envelope/);
    if (variant === 'ignore-code') assert.match(output, /FAIL non_success_business_code/);
    if (variant === 'drop-business-denial' || variant === 'drop-denial') {
      const expected = variant === 'drop-denial' ? 'http' : 'business';
      assert.deepEqual([...output.matchAll(/^FAIL (\w+):/gm)].map(match => match[1]),
        [`${expected}_403_stays_failure`], `${variant}: ${output}`);
    }
    if (['reject-field-arrays', 'erase-field-arrays', 'null-prototype-missing-hidden', 'inherited-grant'].includes(variant)) assert.match(output, /FAIL iam_array_field_access_is_preserved/);
    if (['swallow-invalid-row','discard-invalid-row','skip-row-validation'].includes(variant)) assert.match(output, /FAIL invalid_selected_field_access_/);
    if (variant === 'reject-unrelated-row') assert.match(output, /FAIL unrelated_rows_do_not_poison_selected_grants/);
    if (variant === 'drop-principal') assert.match(output, /FAIL iam_success_envelope/);
    if (variant === 'accept-invalid-principal') assert.match(output, /FAIL invalid_principal/);
    if (variant === 'keep-old-principal') assert.match(output, /FAIL same_scope_other_principal/);
    if (variant === 'non-array-as-empty') assert.match(output, /FAIL invalid_success_data_\d+: Missing expected rejection/);
  }
  console.log(`principal response contract: PASS (${valid.length} valid UI adapters, ${faults.length} regression adapters)`);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
