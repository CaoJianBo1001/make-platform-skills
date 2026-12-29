#!/usr/bin/env node
import { feedbackFixture, filteredRequestFixture, goodFiles } from './fixtures/permission-audit-sources.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const auditScript = path.join(scriptDir, 'audit-make-app-permission.mjs');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'make-app-permission-audit-'));

try {
  const goodRoot = createFixture('good-app');
  const goodOutput = runAudit(goodRoot);
  assert.match(goodOutput, /status: PASS/);
  const uncertain = createFixture('unverified-route-shell', {
    app:goodFiles.app+'\nfunction Unverified(){return <Notice scope="resource"/>;}',
  });
  assert.match(runAudit(uncertain), /resource_route_shell_unverified/);
  assert.match(runAudit(uncertain,{status: 1,args:['--strict-warnings']}), /strict_warnings/);
  assert.match(runAudit(goodRoot,{args:['--strict-warnings']}), /status: PASS/);
  const businessOnly = createFixture('refresh-records-only', {
    page:goodFiles.page.replace('const { refreshPermissions } = useMdmPermissions();','')
      .replace('await refreshPermissions()', 'access')});
  fs.writeFileSync(path.join(businessOnly,'symbols.json'), JSON.stringify({symbols:{refreshPermissions:'refresh'}}));
  assert.match(runAudit(businessOnly,{args:['--config','symbols.json'],status: 1}),/refresh_permissions_missing/);
  assert.match(goodOutput, /create calls: checked=1; filtered=1; unproven=0; review=0/);
  const gate = 'canUseEntityOperation(access, object.entityKey, DATA_RECORD_READ)';
  const grantedByName = goodFiles.page.replaceAll('canReadRecord','isAllowed');
  assert.match(runAudit(createFixture('renamed-read-binding',{page:grantedByName})), /status: PASS/);
  for (const [index,page] of [
    goodFiles.page.replace(gate, 'true'),
    goodFiles.page.replace(gate, gate+' || true'),
    goodFiles.page.replace(gate, 'canUseEntityOperation(access, object.entityKey, META_ENTITY_READ)'),
    goodFiles.page.replace('tableRows = canReadRecord ?', 'tableRows = DATA_RECORD_READ ?'),
    goodFiles.page.replace('tableRows = canReadRecord ?', 'tableRows = canReadRecord || true ?'),
    goodFiles.page.replace('recordState.items : [];','recordState.items : [].concat(cached);'),
  ].entries()) {
    assert.notEqual(page,goodFiles.page);
    const fixture = createFixture('unproven-row-gate-'+index,{page});
    assert.match(runAudit(fixture,{status: 1}),/record_rows_not_cleared_on_read_revoke/);
  }

  const withoutDelete = goodFiles.page.replace(/^.*(?:canDeleteRecord|onDelete=.*).*$/gm, '');
  const grouped = createFixture('multi-step-menu', {page:goodFiles.page.replace(
    '<ObjectNavigation object={object} visible={canViewEntity} />',
    `const allowed = entities.filter(item => canUseEntityOperation(access, item.key, META_ENTITY_READ));
    const menu = useMemo(() => buildGroups(allowed), [allowed]);
    <ObjectNavigation entities={allowed} menuItems={menu}/>`)});
  const groupResult = spawnSync(process.execPath,[auditScript,grouped],{encoding:'utf8'});
  assert.equal(groupResult.status,1);
  assert.match(groupResult.stdout,/entity_navigation_flow_unverified: .*SchemaObjectPage\.jsx:\d+.*menuItems/);
  const missingDelete = createFixture('no-delete-feature', {page:withoutDelete});
  const noDeleteReport = spawnSync(process.execPath,[auditScript,missingDelete],{encoding:'utf8'});
  assert.equal(noDeleteReport.status,1);
  assert.match(noDeleteReport.stdout,/delete_surface_unverified.*do not add/i);
  const ungatedDelete = createFixture('no-delete-check', {
    page: withoutDelete + "fetch(url, {method:'DELETE'})"});
  assert.match(runAudit(ungatedDelete,{status: 1}), /delete_gate_missing/);
  const generic = createFixture('shared-wire-helper', {page:goodFiles.page +
    "sendRequest(url, 'GET', undefined, signal); sendRequest(url, editing ? 'PATCH' : 'POST', raw);"});
  for (const methodArgument of [1,2,-1,99,'1']) {
    write(path.join(generic,'audit.json'), JSON.stringify({createCalls:[{name:'sendRequest',argument:2,methodArgument}]}));
    const result = spawnSync(process.execPath,[auditScript,generic,'--config','audit.json'],{encoding:'utf8'});
    assert.equal(result.status,methodArgument === 1 ? 1 : 2);
    if (methodArgument === 1) assert.match(result.stdout,/checked=2; filtered=1; unproven=1/);
  }

  // A static signal must send suspicious reloads to review without treating
  // normal list refresh or explicit access recovery as an authorization error.
  for (const [name, extra, app = goodFiles.app] of [
    ['object-refresh', 'useEffect(() => { refreshPermissions(); }, [object.entityKey]);'],
    ['path-refresh', 'useEffect(() => refreshSchema(), [location.pathname]);'],
    ['provider-path-key', '', goodFiles.app.replace('<MdmPermissionProvider>', '<MdmPermissionProvider key={pathname}>')],
    ['double-mount', 'useEffect(() => { refreshPermissions(); refreshPermissions(); }, []);'],
    ['unbounded-effect', 'useEffect(() => refreshPermissions());'],
  ]) {
    const dir = createFixture(name, { app, page: goodFiles.page + extra });
    const result = spawnSync(process.execPath, [auditScript, dir], { encoding: 'utf8' });
    assert.equal(result.status, 2, name + result.stdout + result.stderr);
    assert.match(result.stdout, /access_reload_requires_review/);
  }
  assert.match(runAudit(createFixture('stable-access', {
    app: goodFiles.app.replace('<MdmPermissionProvider>', '<MdmPermissionProvider key={accessGeneration}>'),
    page: goodFiles.page + `
      useEffect(() => refreshPermissions(), [identity, accessGeneration]);
      useEffect(() => recordState.refresh(), [pathname]);
      useEffect(() => { /* refreshPermissions() */ log("refreshSchema()"); }, [entityKey]);
      const sample = "<PermissionProvider key={pathname} />";
    `,
  })), /status: PASS/);

  const regexModel = String.raw`const tenantPattern = /^make:\/\/[^/*]+$/;` + '\n' + goodFiles.permissionModel;
  assert.match(runAudit(createFixture('regex-before-permission-model', {
    permissionModel: regexModel,
  })), /status: PASS/);
  assert.match(runAudit(createFixture('regex-before-wrong-permission', {
    permissionModel: regexModel.replace('return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE);', 'return evaluateField(access, entityKey, fieldKey, META_FIELD_READ);'),
  }), { status: 1 }), /create_field_permission_key_missing/);

  for (const [name, expression] of [
    ['or-true', 'canViewEntity || true'],
    ['negated', '!canViewEntity'],
    ['fallback', 'canViewEntity ? true : cached'],
    ['direct-or-true', 'canUseEntityOperation(access, object.entityKey, "meta.entity.read") || true'],
  ]) {
    const fixture = createFixture(`navigation-visible-${name}`, {
      page: goodFiles.page.replace('visible={canViewEntity}', `visible={${expression}}`),
    });
    assert.match(runAudit(fixture, { status: 1 }), /entity_navigation_not_gated_by_meta_entity_read/);
  }

  for (const [name, predicate, allowed] of [
    ['valid', 'canUseEntityOperation(access, item.entityKey, META_ENTITY_READ)', true],
    ['and', 'canUseEntityOperation(access, item.entityKey, META_ENTITY_READ) && ready', true],
    ['or-true', 'canUseEntityOperation(access, item.entityKey, META_ENTITY_READ) || true', false],
    ['negated', '!canUseEntityOperation(access, item.entityKey, META_ENTITY_READ)', false],
  ]) for (const wrapper of [false, true]) {
    const navigation = wrapper ? '<DesktopObjectListView objects={authorizedObjects} />' : '<ObjectNavigation items={authorizedObjects} />';
    const fixture = createFixture(`navigation-filter-${name}-${wrapper}`, {
      page: goodFiles.page.replace('<ObjectNavigation object={object} visible={canViewEntity} />',
        `const authorizedObjects = objects.filter(item => ${predicate});\n${navigation}\n`
        + (wrapper ? 'function DesktopObjectListView({ objects }: Props) { return <ObjectNavigation items={objects} />; }' : '')),
    });
    assert.match(runAudit(fixture, { status: allowed ? 0 : 1 }), allowed ? /status: PASS/ : /entity_navigation_not_gated_by_meta_entity_read/);
  }

  checkFixture('legacy-business-edit', {
    permissionModel: goodFiles.permissionModel.replaceAll('BUSINESS_RECORD_UPDATE', 'META_FIELD_UPDATE').replace("META_FIELD_UPDATE = 'data.record.update'", "META_FIELD_UPDATE = 'meta.field.update'"),
  }, 1, /business_field_edit_uses_metadata_update/);
  checkFixture('metadata-edit-fallback', {
    permissionModel: goodFiles.permissionModel.replace('return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE);', "return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE) || evaluateField(access, entityKey, fieldKey, 'meta.field.update');"),
  }, 1, /business_field_edit_uses_metadata_update/);

  for (const [name, diagnostic] of [
    ['block-comment', '/* Do not use meta.field.update for business edit. */'],
    ['line-comment', '// Do not use META_FIELD_UPDATE for business edit.\n'],
    ['diagnostic-string', "console.info('meta.field.update');"],
    ['diagnostic-constant', 'console.info(META_FIELD_UPDATE);'],
    ['inert-string', "const guidance = 'meta.field.update';"],
    ['error-message', "const guidance = new Error('meta.field.update');"],
    ['comment-brace', '/* } meta.field.update { */'],
  ]) {
    checkFixture('harmless-edit-' + name, {
      permissionModel: goodFiles.permissionModel.replace('return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE);', diagnostic + ' return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE);'),
    }, 0, /status: PASS/, name);
  }

  checkFixture('commented-metadata-fallback', {
    permissionModel: goodFiles.permissionModel.replace('return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE);', "return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE) || evaluateField(access, entityKey, fieldKey, /* old permission */ 'meta.field.update');"),
  }, 1, /business_field_edit_uses_metadata_update/);

  // Relocating production code and renaming a helper must not change its contract.
  const customRoot = createFixture('custom-layout');
  fs.mkdirSync(path.join(customRoot, 'clients'), {recursive:true});
  fs.mkdirSync(path.join(customRoot, 'services'), {recursive:true});
  fs.renameSync(path.join(customRoot, 'apps/ui/src'), path.join(customRoot, 'clients/browser'));
  fs.renameSync(path.join(customRoot, 'apps/service/src'), path.join(customRoot, 'services/api'));
  const modelPath = path.join(customRoot, 'clients/browser/features/permissions/principalPermissionModel.js');
  write(path.join(customRoot, 'packages/access-core/index.js'), fs.readFileSync(modelPath, 'utf8').replaceAll('canCreateEntityField', 'canCreateField'));
  fs.rmSync(modelPath);
  write(path.join(customRoot, 'audit.json'), JSON.stringify({
    uiRoots: ['clients/browser'], serviceRoots: ['services/api'], sharedRoots: ['packages/access-core'],
    symbols: {canCreateEntityField: 'canCreateField'},
  }));
  assert.match(runAudit(customRoot, {args:['--config', 'audit.json']}), /status: PASS/);
  const customModel = path.join(customRoot, 'packages/access-core/index.js');
  write(customModel, fs.readFileSync(customModel, 'utf8').replace('fieldKey, DATA_RECORD_CREATE); }', "fieldKey, 'meta.field.create'); }"));
  assert.match(runAudit(customRoot, {args:['--config', 'audit.json'], status: 1}), /create_field_permission_uses_wrong_field_dimension/);
  write(path.join(customRoot, 'bad.json'), JSON.stringify({sharedRoots:['missing']}));
  assert.match(runAudit(customRoot, {args:['--config', 'bad.json'], status: 2}), /Configured source directory/);
  write(path.join(customRoot, 'unknown.json'), JSON.stringify({skipChecks:['create_gate_missing']}));
  assert.match(runAudit(customRoot, {args:['--config', 'unknown.json'], status: 2}), /Unknown audit config/);

  checkFixture('create-callback-filter', {
    page: goodFiles.page + '\nfunction prepare(values) { return {data: values, relations: {}}; }',
  }, 0, /status: PASS/, 'an intermediate DTO is not a raw create mutation');

  const createCallConfig = {createCalls:[{name:'createRecordForApproval',argument:1}]};
  const configuredCreate = (name,statement) => {
    const fixture = createFixture(name,{page:goodFiles.page.replace('return createRecord(buildCreatePayload(values));',statement)});
    write(path.join(fixture,'audit.json'),JSON.stringify(createCallConfig));
    return fixture;
  };
  const validCreate = configuredCreate('configured-create-payload','const payload = buildCreatePayload(values); return createRecordForApproval(entityKey,payload,relations,key);');
  assert.match(runAudit(validCreate,{args:['--config','audit.json']}),/status: PASS/);
  write(path.join(goodRoot,'missing-call.json'),JSON.stringify({createCalls:[{name:'missingCreateBoundary',argument:1}]}));
  assert.match(runAudit(goodRoot,{args:['--config','missing-call.json'],status: 1}),/configured_create_call_not_found/);
  const unconfiguredOutput = runAudit(validCreate,{status: 1});
  assert.match(unconfiguredOutput,/create_call_not_recognized/,'an unconfigured boundary cannot borrow a global filter signal');
  assert.match(unconfiguredOutput,/create calls: checked=0; filtered=0; unproven=0; review=0/);
  assert.doesNotMatch(unconfiguredOutput,/create_payload_unverified_call/);

  const sessionRoot = createFixture('cross-callback-create-diagnostics', {
    page: goodFiles.page.replace('return createRecord(buildCreatePayload(values));', `
      saveSession({prepare: () => buildCreatePayload(values), create: (payload) => dependencies.createWorkorder(payload)});
      saveSession({prepare: () => buildCreatePayload(values), create: (payload) => dependencies.createEntityRecord(entityKey, payload)});
    `),
  });
  write(path.join(sessionRoot,'audit.json'),JSON.stringify({createCalls:[
    {name:'dependencies.createWorkorder',argument:0}, {name:'dependencies.createEntityRecord',argument:1},
  ]}));
  const sessionResult = spawnSync(process.execPath,[auditScript,sessionRoot,'--config','audit.json'],{encoding:'utf8'});
  assert.equal(sessionResult.status,1,'unproved callback payloads must keep a nonzero failure');
  assert.match(sessionResult.stdout,/create calls: checked=2; filtered=0; unproven=2; review=0/);
  assert.match(sessionResult.stdout,/dependencies\.createWorkorder: payload argument\[0\] \(identifier payload\).*source unproven/);
  assert.match(sessionResult.stdout,/dependencies\.createEntityRecord: payload argument\[1\] \(identifier payload\).*source unproven/);
  assert.doesNotMatch(sessionResult.stdout,/create_call_not_recognized|status: PASS/);
  for (const [name,statement] of [
    ['unused-filter','const payload = buildCreatePayload(values); return createRecordForApproval(entityKey,values,relations,key);'],
    ['wrong-argument','const payload = buildCreatePayload(values); return createRecordForApproval(payload,values,relations,key);'],
    ['same-name-other-function','function other() { const payload = buildCreatePayload(values); } return createRecordForApproval(entityKey,payload,relations,key);'],
    ['literal-filter','const message = "const payload = buildCreatePayload(values)"; return createRecordForApproval(entityKey,values,relations,key);'],
  ]) {
    const fixture = configuredCreate(name,statement);
    assert.match(runAudit(fixture,{args:['--config','audit.json'],status: 1}),/create_payload_filter_not_obvious/);
  }
  const conditionalCreate = configuredCreate('conditional-create-payload','const payload = latest.config ? values : buildCreatePayload(values); return createRecordForApproval(entityKey,payload,relations,key);');
  const reviewOutput = runAudit(conditionalCreate,{args:['--config','audit.json'],status: 2});
  assert.match(reviewOutput,/status: REVIEW_REQUIRED/);
  assert.doesNotMatch(reviewOutput,/status: PASS/);
  assert.match(reviewOutput,/create_payload_branch_requires_review/);
  for (const value of [[],[{name:'createRecordForApproval',argument:-1}],[{name:'createRecordForApproval',argument:1.5}],[{name:'createRecordForApproval',argument:1,skip:true}]]) {
    write(path.join(validCreate,'invalid-create.json'),JSON.stringify({createCalls:value}));
    assert.match(runAudit(validCreate,{args:['--config','invalid-create.json'],status: 2}),/Invalid createCalls/);
  }

  for (const [name, call] of [
    ['inline-raw-create', 'return createRecord({data: values});'],
    ['alias-raw-create', 'const payload = {data: values}; return createRecord(payload);'],
  ]) {
    const fixture = createFixture(name, {page: goodFiles.page.replace('return createRecord(buildCreatePayload(values));',call)});
    assert.match(runAudit(fixture,{status: 1}), /create_payload_filter_not_obvious/);
  }
  const excludedRoot = createFixture('configured-test-only-runtime', {permissionModel:''});
  write(path.join(excludedRoot,'packages/access-core/model.test.js'),goodFiles.permissionModel);
  write(path.join(excludedRoot,'audit.json'),JSON.stringify({sharedRoots:['packages/access-core']}));
  assert.match(runAudit(excludedRoot,{args:['--config','audit.json'],status: 1}),/create_field_permission_key_missing/);

  checkFixture('unrelated-content-guard', {
    router: goodFiles.router.replace('if (!canViewEntity) return <Result status="403" title="forbidden" />;', ''),
    page: goodFiles.page + `
      function OtherPage() {
        const allowed = canUseEntityOperation(access, otherEntity, "meta.entity.read");
        if (!allowed) return <AppShell resourceDenied />;
      }
    `,
  }, 1, /entity_route_not_gated/);

  const missingContactRoot = createFixture('permission-notice-without-contacts', {
    page: `${goodFiles.page}
      import { MakeAppPermissionNotice } from '@qfei-design/make-app-observability/react';
      export function Forbidden({ retry }) {
        return <MakeAppPermissionNotice variant="inline" scope="resource" onRetry={retry} />;
      }
    `,
  });
  const missingContactResult = spawnSync(process.execPath, [auditScript, missingContactRoot], { encoding: 'utf8' });
  assert.equal(missingContactResult.status, 1,
    `a contact-free permission notice must fail the existing audit gate:\n${missingContactResult.stdout}`);
  assert.match(missingContactResult.stdout, /administrator_feedback_contacts_missing/);

  const boundContactRoot = createFixture('permission-notice-requires-host-evidence', {
    page: `${goodFiles.page}
      import { MakeAppPermissionNotice } from '@qfei-design/make-app-observability/react';
      const Forbidden = ({ contacts }) => <MakeAppPermissionNotice administrators={contacts} />;
    `,
  });
  const noEvidence = spawnSync(process.execPath, [auditScript, boundContactRoot], { encoding: 'utf8' });
  assert.equal(noEvidence.status, 1, 'an administrators prop alone is not behavioral evidence');
  assert.match(noEvidence.stdout, /administrator_feedback_behavior_missing/);

  // Integration fixtures validate that the audit actually invokes its behavior gate.
  // They are not acceptance evidence for a generated App's real rendered UI.
  write(path.join(boundContactRoot, 'feedback-adapter.mjs'), feedbackFixture);
  const feedbackArgs = [auditScript, boundContactRoot, '--feedback-adapter', 'feedback-adapter.mjs'];
  write(path.join(boundContactRoot, 'feedback-audit.json'), JSON.stringify({
    uiRoots: ['apps/ui/src'], serviceRoots: ['apps/service/src'],
  }));
  for (const options of [
    ['--config', 'feedback-audit.json', '--feedback-adapter', 'feedback-adapter.mjs'],
    ['--feedback-adapter', 'feedback-adapter.mjs', '--config', 'feedback-audit.json'],
  ]) {
    const combinedEvidence = spawnSync(process.execPath, [auditScript, boundContactRoot, ...options], { encoding: 'utf8' });
    assert.equal(combinedEvidence.status, 0,
      `source config and feedback evidence must work together in either order:\n${combinedEvidence.stdout}${combinedEvidence.stderr}`);
    assert.match(combinedEvidence.stdout, /explicit config/u);
    assert.match(combinedEvidence.stdout, /administrator feedback conformance: 16\/16 passed/u);
  }
  const acceptedEvidence = spawnSync(process.execPath, feedbackArgs, { encoding: 'utf8' });
  assert.equal(acceptedEvidence.status, 0, acceptedEvidence.stdout + acceptedEvidence.stderr);
  assert.match(acceptedEvidence.stdout, /administrator feedback conformance: 16\/16 passed/u);

  write(path.join(boundContactRoot, 'apps/ui/src/features/objects/SchemaObjectPage.jsx'), `${goodFiles.page}
    import { MakeAppPermissionNotice } from '@qfei-design/make-app-observability/react';
    function Forbidden({ oldSdkWithoutContacts, contacts }) {
      if (oldSdkWithoutContacts) return <MakeAppPermissionNotice />;
      return <MakeAppPermissionNotice administrators={contacts} />;
    }
  `);
  const compatibleFallback = spawnSync(process.execPath, feedbackArgs, { encoding: 'utf8' });
  assert.equal(compatibleFallback.status, 0,
    `a verified legacy generic branch must not be rejected by a bounded prop heuristic:\n${compatibleFallback.stdout}`);

  write(path.join(boundContactRoot, 'feedback-adapter.mjs'), `
    export async function mountAdministratorFeedback({scope}) {
      return { snapshot: () => ({scope, text: '请联系应用管理员授权'}), flush: async () => {}, unmount: () => {} };
    }
  `);
  const ignoredContacts = spawnSync(process.execPath, feedbackArgs, { encoding: 'utf8' });
  assert.equal(ignoredContacts.status, 1);
  assert.match(ignoredContacts.stdout, /administrator_feedback_behavior_failed/u);

  const missingAdapter = spawnSync(process.execPath, [auditScript, boundContactRoot, '--feedback-adapter', 'absent.mjs'], { encoding: 'utf8' });
  assert.equal(missingAdapter.status, 1);
  assert.match(missingAdapter.stdout, /administrator_feedback_adapter_missing/u);

  const iamPathCases = [
    { name: 'single-quoted-api-iam', expression: "new URL('/api/make/iam/v1/principal/permission', gatewayOrigin)" },
    { name: 'double-quoted-api-iam', expression: 'new URL("/api/make/iam/v1/principal/permission", gatewayOrigin)' },
    { name: 'template-api-iam', expression: '`${gatewayOrigin}/api/make/iam/v1/principal/permission`' },
    { name: 'absolute-api-iam', expression: "'http://gateway.invalid/api/make/iam/v1/principal/permission'" },
    { name: 'api-host-correct-iam', expression: "'http://api/api/make/iam/v1/principal/permission'" },
    { name: 'query-api-iam', expression: "new URL('/api/make/iam/v1/principal/permission?diagnostic=1', gatewayOrigin)" },
    { name: 'literal-wrong-iam', expression: "new URL('/make/iam/v1/principal/permission', gatewayOrigin)", expectFailure: true },
    { name: 'template-wrong-iam', expression: '`${gatewayOrigin}/make/iam/v1/principal/permission`', expectFailure: true },
    { name: 'absolute-wrong-iam', expression: "'http://gateway.invalid/make/iam/v1/principal/permission'", expectFailure: true },
    { name: 'api-host-wrong-iam', expression: "'http://api/make/iam/v1/principal/permission'", expectFailure: true },
    { name: 'correct-before-wrong-iam', expression: "new URL('/api/make/iam/v1/principal/permission', gatewayOrigin)",
      after: "export function legacyPrincipalPermission() { return fetch(new URL('/make/iam/v1/principal/permission', gatewayOrigin)); }", expectFailure: true },
    { name: 'wrong-before-correct-iam', expression: "new URL('/api/make/iam/v1/principal/permission', gatewayOrigin)",
      before: "export function legacyPrincipalPermission() { return fetch(new URL('/make/iam/v1/principal/permission', gatewayOrigin)); }", expectFailure: true },
  ];
  for (const fixture of iamPathCases) {
    const service = goodFiles.service.replace(
      "'http://make-gateway.make-dev' + makeIamGatewayScope + PRINCIPAL_PERMISSION_PATH",
      () => fixture.expression,
    );
    assert.notEqual(service, goodFiles.service, `${fixture.name} must change the actual IAM call`);
    const fixtureRoot = createFixture(fixture.name, {
      service: `const gatewayOrigin = 'http://gateway.invalid';\n${fixture.before ?? ''}\n${service}\n${fixture.after ?? ''}`,
    });
    const output = runAudit(fixtureRoot, { status: fixture.expectFailure ? 1 : 0 });
    if (fixture.expectFailure) {
      assert.match(output, /iam_upstream_wrong_make_scope/, `${fixture.name} must reject the wrong IAM scope`);
    } else {
      assert.match(output, /status: PASS/, `${fixture.name} must accept the correct IAM scope`);
      assert.doesNotMatch(output, /iam_upstream_wrong_make_scope/);
    }
  }
  console.log(`IAM upstream path regressions: PASS (${iamPathCases.length} cases)`);

  checkFixture('platform-response-filter', {
    service: `${goodFiles.service}
      function isUnrelatedPermissionRow(permission) {
        return permission.resource === 'make://tenant-1' && permission.permissionKey === 'make.platform.admin';
      }
    `,
  }, 0, /status: PASS/, 'local filtering of an extra platform response row must not be treated as an upstream platform permission filter');

  // Neither a key option nor a literal expression proves that a narrowed
  // response retains all applicable deny rows and field states.
  const direct = goodFiles.service
    .replace('makeIamClient.getPrincipalPermissions({ headers: req.headers, verifiedIdentity: req.verifiedIdentity })', 'getPrincipalPermissions(req)')
    .replace('getPrincipalPermissions(context) {', 'getPrincipalPermissions(req) {')
    .replaceAll('context.', 'req.');
  const plain = 'const body = { scope };';
  const unsafe = 'const body = { scope, filter: req.query.filter };';
  const typed = 'getPrincipalPermissions(req: { query: any, headers: any, verifiedIdentity: any }) {';
  const failures = [];
  for (const [name, service, expected] of [
    ['direct-js', direct.replace(plain, unsafe), 1],
    ['aliased-endpoint', direct.replace(plain, unsafe)
      .replace('return fetch(', 'const url = ').replace(', { method:', '; return fetch(url, { method:'), 1],
    ['dynamic-endpoint', direct.replace(plain, unsafe)
      .replace(/return fetch\(.*?, \{ method:/, 'return fetch(resolveUpstream(), { method:'), 1],
    ['axios-post', direct.replace(plain, unsafe)
      .replace('return fetch(', 'return client.post(').replace("{ method: 'POST', headers, body: JSON.stringify(body) }", 'body, {headers}'), 1],
    ['client-scope', direct.replace(plain, 'const body = {scope: req.query.scope};'), 1],
    ['client-overwrite', direct.replace(plain, plain + ' body["filter"] = req.body.filter;'), 1],
    ['assign-alias', direct.replace(plain, plain + ' const a=body; const b=a; Object.assign(b,{filter:req.query.filter});'), 1],
    ['assign-indirect', direct.replace(plain, plain + ' const patch={filter:req.query.filter}; Object.assign(body,patch);'), 1],
    ['assign-local-alias', direct.replace(plain, plain + ' let target; target=body; target.filter=req.body.filter;'), 1],
    ['merge-overwrite', direct.replace(plain, plain + ' Object.assign(body,{scope:resolveScope()});'), 2],
    ['unknown-init', direct.replace("{ method: 'POST', headers, body: JSON.stringify(body) }", 'buildOptions(body)'), 2],
    ['assign-via-options', direct.replace('return fetch(', 'const opts={headers}; Object.assign(opts,{body:JSON.stringify({scope,filter:req.query.filter})});return fetch(')
      .replace("{ method: 'POST', headers, body: JSON.stringify(body) }", 'opts'), 1],
    ['safe-spread-unrelated',direct.replace(plain,plain+' const other={...req.query}; listRecords(other);'), 0],
    ['assign-unrelated', direct.replace(plain, plain + ' const other={}; Object.assign(other,{filter:req.query.filter});'), 0],
    ['assign-shadow', direct.replace(plain, plain + ' {const body={}; Object.assign(body,{filter:req.body.filter});}'), 0],
    ['assign-unknown', direct.replace(plain, plain + ' Object.assign(body,options);'), 2],
    ['spread-unknown', direct.replace('headers, body: JSON.stringify(body)', 'headers, body: JSON.stringify(body), ...options'), 2],
    ['spread-safe', direct.replace(plain, plain + ' const opts={body:JSON.stringify(body)};')
      .replace('headers, body: JSON.stringify(body)', 'headers,...opts'), 0],
    ['inline-merge', direct.replace('JSON.stringify(body)', 'JSON.stringify(Object.assign({},body,{filter:req.query.filter}))'), 1],
    ['unresolved-body', direct.replace(plain, 'const body = buildIamBody(scope);'), 2],
    ['custom-transport', direct.replace(plain, unsafe).replace('return fetch(', 'return sendToGateway('), 1],
    ['nested-wire', direct.replace(plain, unsafe).replace('return fetch(', 'return fetch(new Request(')
      .replace('JSON.stringify(body) });','JSON.stringify(body) }));'), 1],
    ['typed-object', direct.replace(plain, unsafe.replace('body =', 'body: { scope: string; filter: unknown } =')), 1],
    ['serialized-alias', direct.replace(plain, unsafe).replace('JSON.stringify(body)', 'serialized')
      .replace('return fetch(', 'const serialized = JSON.stringify(\n body\n); return fetch('), 1],
    ['bracket-input', direct.replace(plain, unsafe.replace('req.query', "req['query']")), 1],
    ['input-alias', direct.replace(plain, 'const filter = req.body.filter; const body = { scope, filter };'), 1],
    ['whole-body', direct.replace(plain, 'const body = req.body;'), 1],
    ['typed-reassignment', direct.replace(plain, 'let body: Record<string, unknown> = { scope }; body = { scope, filter: req.query.filter };'), 1],
    ['nested-write', direct.replace(plain, plain + ' function report(){ const body = {}; body.filter = req.body.filter; return readRecords(body); }'), 0],
    ['typed-body', direct.replace(plain, unsafe.replace('body =', 'body: Record<string, unknown> =')), 1],
    ['typed-param', direct.replace(plain, unsafe).replace('getPrincipalPermissions(req) {', typed), 1],
    ['typed-serialized', direct.replace('getPrincipalPermissions(req) {', typed)
      .replace('JSON.stringify(body)', 'JSON.stringify({ scope, filter: req.query.filter })'), 1],
    ['typed-expression', direct.replace(plain, 'const body: Record<string, unknown> = { scope, filter: { expression: configured } };'), 2],
    ['typed-mutation', direct.replace(plain, 'const body: Record<string, unknown> = {scope}; body.filter = {\n expression: req.body.expression\n };'), 1],
    ['typed-alias', direct.replace(plain, 'const input = {scope, filter: req.body.filter}; const body = input;'), 1],
    ['iam-singular', direct.replace(plain, unsafe).replaceAll('getPrincipalPermissions', 'getPrincipalPermission'), 1],
    ['alias-options', direct.replace(plain, unsafe).replace('return fetch(', 'const init = { body: JSON.stringify(body) }; return fetch(')
      .replace("{ method: 'POST', headers, body: JSON.stringify(body) }", 'init'), 1],
    ['unused-filter', direct.replace(plain, plain + ' const reportParams = { scope: "report", filter: req.query.filter }; listRecords(reportParams);'), 0],
    ['nested-record-filter', direct.replace(plain, plain + ' const readReport = () => {const payload = {filter:req.query.filter}; return listRecords(payload)};'), 0],
    ['separate-fetch', direct.replace(plain, plain + ' await fetch("/records", {body:JSON.stringify({scope, filter:req.query.filter})});'), 0],
    ['body-shadow', direct.replace(plain, plain + ' function query(){ const body = {filter:req.query.filter}; return listRecords(body); }'), 0],
    ['renamed-body', direct.replace(plain, unsafe).replace('const body =', 'const iamParams =').replace('JSON.stringify(body)', 'JSON.stringify(iamParams)'), 1],
  ]) {
    const dir = createFixture('flow-' + name, { service });
    const file = path.join(dir, 'apps/service/src/app.js');
    fs.renameSync(file, file.replace(/\.js$/, '.ts'));
    const result = spawnSync(process.execPath, [auditScript, dir], {encoding:'utf8'});
    if (result.status !== expected || ![/status: PASS/, /untrusted_permission_filter/, /permission_filter_requires_review/][expected].test(result.stdout)) {
      failures.push(name + ': expected ' + expected + ', got ' + result.status);
    }
  }
  assert.deepEqual(failures, []);
  verifyFilterGate(direct, plain);
  for (const [index, rows] of ['rows={tableRows} {...overrides}', 'rows={tableRows} rows={old}', 'rows={canReadRecord ? recordState.items : []} {...overrides}'].entries()) {
    const dir = createFixture('rows-override-' + index, {page:goodFiles.page.replace('rows={tableRows}',rows)});
    assert.match(runAudit(dir,{status: 1}), /record_rows_not_cleared_on_read_revoke/);
  }
  for (const [name, before, after, status, expected] of [
    ['iam-fixed-expression', 'const body = { scope };',
      `const body = { scope, filter: { expression: "permissionKey in ['data.record.read']" } };`,
      2, /permission_filter_requires_review/],
    ['iam-key-option', 'getPrincipalPermissions({ headers:',
      'getPrincipalPermissions({ permissionKeys: BUSINESS_KEYS, headers:',
      2, /permission_filter_requires_review/],
    ['iam-browser-keys', 'getPrincipalPermissions({ headers:',
      'getPrincipalPermissions({ permissionKeys: req.query.keys, headers:',
      1, /untrusted_permission_filter/],
    ['iam-browser-expression', 'const body = { scope };',
      'const body = { scope, filter: { expression: request.body.expression } };',
      1, /untrusted_permission_filter/],
    ['iam-browser-filter', 'const body = { scope };',
      'const body = { scope, filter: req.query.filter };',
      1, /untrusted_permission_filter/],
    ['iam-comment', 'const body = { scope };',
      `const body = { scope }; // getPrincipalPermissions({ permissionKeys: req.query.keys })`,
      0, /status: PASS/],
    ['iam-unrelated-serialized-record-filter', 'const body = { scope };',
      'const body = { scope }; const recordQuery = JSON.stringify({ filter: req.query.filter });',
      0, /status: PASS/],
    ['iam-scoped-variable', 'const body = { scope };',
      'const iamBody = {scope, filter: { expression: expressionFromConfig }}; const body = iamBody;',
      2, /permission_filter_requires_review/],
    ['iam-spread-body', 'const body = { scope };',
      'const base = { scope }; const body = { ...base, filter: req.query.filter };',
      1, /untrusted_permission_filter/],
    ['iam-optional-query', 'getPrincipalPermissions({ headers:',
      'getPrincipalPermissions({ permissionKeys: req.query?.keys, headers:',
      1, /untrusted_permission_filter/],
    ['iam-optional-body', 'getPrincipalPermissions({ headers:',
      'getPrincipalPermissions({ filter: request?.body?.filter, headers:',
      1, /untrusted_permission_filter/],
    ['iam-unrelated-record-filter', 'const body = { scope };',
      'const body = { scope }; const recordQuery = { filter: req.query.filter };',
      0, /status: PASS/],
    ['iam-local-check-next-to-record-filter', 'const body = { scope };',
      `const body = { scope }; const recordQuery = { filter: req.query.filter };
      const read = rows.some(row => row.permissionKey === 'data.record.read');`,
      0, /status: PASS/],
    ['iam-direct-json', 'JSON.stringify(body)',
      'JSON.stringify({scope, filter: {expression: req.body.expression}})',
      1, /untrusted_permission_filter/],
    ['iam-body-field', 'const body = { scope };',
      'const body = { scope }; body.filter = req.query.filter;',
      1, /untrusted_permission_filter/],
    ['iam-inactive-builder', 'const body = { scope };',
      `const body = { scope }; const getFilter = keys => ({filter: {expression: "permissionKey in ['data.record.read']"}});`,
      0, /status: PASS/],
  ]) {
    const service = goodFiles.service.replace(before, after);
    assert.notEqual(service, goodFiles.service);
    const dir = createFixture(name, { service });
    const result = spawnSync(process.execPath, [auditScript, dir], { encoding: 'utf8' });
    assert.equal(result.status, status, name + result.stdout + result.stderr);
    assert.match(result.stdout, expected);
  }

  checkFixture('upstream-platform-permission-filter', {
    service: goodFiles.service.replace(
      'const body = { scope };',
      "const body = { scope, permissionKeys: ['make.platform.admin'] };",
    ),
  }, 1, /upstream_platform_permission_filter/);

  checkFixture('upstream-platform-permission-alias-filter', {
    service: goodFiles.service.replace(
      'const body = { scope };',
      "const platformPermissionKeys = ['make.platform.admin'];\n        const body = { scope, permissionKeys: platformPermissionKeys };",
    ),
  }, 1, /upstream_platform_permission_filter/);

  checkFixture('upstream-platform-permission-property-alias-filter', {
    service: goodFiles.service.replace(
      'const body = { scope };',
      "const platformPermissionKeys = ['make.platform.admin'];\n        const body = { scope };\n        body.permissionKeys = platformPermissionKeys;",
    ),
  }, 1, /upstream_platform_permission_filter/);

  checkFixture('missing-entity-metadata-permission', {
    permissionModel: goodFiles.permissionModel.replace("      export const META_ENTITY_READ = 'meta.entity.read';\n", ''),
  }, 1, /entity_metadata_permission_key_missing/);

  checkFixture('entity-navigation-uses-record-read', {
    page: goodFiles.page.replace(
      '<ObjectNavigation object={object} visible={canViewEntity} />',
      '<ObjectNavigation object={object} visible={canReadRecord} />',
    ),
  }, 1, /entity_navigation_not_gated_by_meta_entity_read/);

  checkFixture('entity-navigation-uses-unbound-entity-filter', {
    page: goodFiles.page
      .replace(
        'const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);',
        `const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
      const unrelatedEntities = entities.filter((candidate) => canUseEntityOperation(access, candidate.entityKey, META_ENTITY_READ));`,
      )
      .replace(
        '<ObjectNavigation object={object} visible={canViewEntity} />',
        '<ObjectNavigation object={object} visible={canReadRecord} />',
      ),
  }, 1, /entity_navigation_not_gated_by_meta_entity_read/, 'an unrelated entity filter must not satisfy the navigation gate');

  checkFixture('entity-navigation-uses-bound-entity-filter', {
    page: goodFiles.page
      .replace(
        'const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);',
        `const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
      const visibleEntities = entities.filter((candidate) => canUseEntityOperation(access, candidate.entityKey, META_ENTITY_READ));`,
      )
      .replace(
        '<ObjectNavigation object={object} visible={canViewEntity} />',
        '<ObjectNavigation entities={visibleEntities} />',
      ),
  }, 0, /status: PASS/, 'a metadata-filtered entity collection must satisfy the navigation gate when it is consumed by navigation');

  checkFixture('entity-route-missing-metadata-guard', {
    router: goodFiles.router.replace(
      "        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);\n        if (!canViewEntity) return <Result status=\"403\" title=\"forbidden\" />;\n",
      '',
    ),
  }, 1, /entity_route_not_gated_by_meta_entity_read/);

  checkFixture('entity-route-uses-unrelated-protected-route', {
    router: goodFiles.router
      .replace(
        "        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);\n        if (!canViewEntity) return <Result status=\"403\" title=\"forbidden\" />;\n",
        '',
      )
      .concat('\nconst protectedSettingsRoute = <ProtectedRoute permissionKey={META_ENTITY_READ} />;'),
  }, 1, /entity_route_not_gated_by_meta_entity_read/, 'a protected route outside the dynamic entity route must not satisfy the entity-route gate');

  checkFixture('entity-route-uses-detached-protected-route', {
    router: goodFiles.router
      .replace(
        "        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);\n        if (!canViewEntity) return <Result status=\"403\" title=\"forbidden\" />;\n",
        '        const detachedGuard = <ProtectedRoute permissionKey={META_ENTITY_READ} entityKey={object.entityKey} />;\n',
      ),
  }, 1, /entity_route_not_gated_by_meta_entity_read/, 'a detached protected route inside ObjectRoutePage must not satisfy the entity-route gate');

  checkFixture('entity-route-uses-bound-protected-route', {
    router: goodFiles.router.replace(
      `        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
        if (!canViewEntity) return <Result status="403" title="forbidden" />;
        return <SchemaObjectPage object={object} />;`,
      '        return <ProtectedRoute permissionKey={META_ENTITY_READ} entityKey={object.entityKey}><SchemaObjectPage object={object} /></ProtectedRoute>;',
    ),
  }, 0, /status: PASS/, 'a protected route returned from ObjectRoutePage and bound to the current entity must satisfy the entity-route gate');

  checkFixture('entity-route-uses-unrelated-schema-object-guard', {
    router: goodFiles.router
      .replace(
        "        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);\n        if (!canViewEntity) return <Result status=\"403\" title=\"forbidden\" />;\n",
        '',
      )
      .concat(`
      function SchemaObjectPage() {
        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
        if (!canViewEntity) return <Result status="403" title="forbidden" />;
        return <section />;
      }`),
  }, 1, /entity_route_not_gated_by_meta_entity_read/, 'a metadata guard in a different page component must not satisfy ObjectRoutePage');

  checkFixture('table-headers-use-record-read', {
    page: goodFiles.page.replace(
      'columns={visibleFields}',
      'columns={canReadRecord ? visibleFields : []}',
    ),
  }, 1, /table_headers_tied_to_record_read/);

  checkFixture('resource-content-replaced-by-early-return', {
    page: goodFiles.page.replace(
      '<MasterDataToolbar',
      'if (!canReadRecord) return <Forbidden variant="inline" scope="resource" />;\n<MasterDataToolbar',
    ),
  }, 0, /status: PASS/, 'a resource guard may unmount the entire business content before its toolbar/table/detail');

  checkFixture('resource-content-replaced-by-ternary', {
    page: `function OrderTablePage() { ${goodFiles.page.replace('<MasterDataToolbar', 'return <><MasterDataToolbar')} </>; }
      function ObjectContent() {
        const canReadRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_READ);
        return canReadRecord ? <OrderTablePage /> : <Forbidden variant="inline" scope="resource" />;
      }`,
  }, 0, /status: PASS/, 'replacing the whole content component is not a column-authorization error');

  checkFixture('table-headers-hidden-by-derived-columns', {
    page: goodFiles.page
      .replace(
        'const tableRows = canReadRecord ? recordState.items : [];',
        'const tableRows = canReadRecord ? recordState.items : [];\nconst tableColumns = canReadRecord ? visibleFields : [];',
      )
      .replace('columns={visibleFields}', 'columns={tableColumns}'),
  }, 1, /table_headers_tied_to_record_read/);

  checkFixture('record-rows-not-cleared', {
    page: goodFiles.page.replace(
      'const tableRows = canReadRecord ? recordState.items : [];',
      'const tableRows = recordState.items;',
    ),
  }, 1, /record_rows_not_cleared_on_read_revoke/);

  checkFixture('guarded-rows-not-bound-to-table', {
    page: goodFiles.page.replace('rows={tableRows}', 'rows={recordState.items}'),
  }, 1, /record_rows_not_cleared_on_read_revoke/);

  checkFixture('record-rows-use-unrelated-clear', {
    page: goodFiles.page
      .replace(
        'const tableRows = canReadRecord ? recordState.items : [];',
        'const tableRows = recordState.items;\nif (!canReadRecord) unrelatedRows.clear();',
      )
      .replace('rows={tableRows}', 'rows={recordState.items}'),
  }, 1, /record_rows_not_cleared_on_read_revoke/, 'clearing an unrelated store must not satisfy the table row-revocation gate');

  checkFixture('record-rows-use-unrelated-direct-rows', {
    page: goodFiles.page
      .replace(
        'const tableRows = canReadRecord ? recordState.items : [];',
        'const tableRows = recordState.items;',
      )
      .replace('rows={tableRows}', 'rows={recordState.items}')
      .concat('\n<Summary rows={canReadRecord ? summaryRows : []} />;'),
  }, 1, /record_rows_not_cleared_on_read_revoke/, 'a non-table rows prop must not satisfy the table row-revocation gate');

  checkFixture('record-rows-cleared-by-bound-store', {
    page: goodFiles.page
      .replace(
        'const tableRows = canReadRecord ? recordState.items : [];',
        'if (!canReadRecord) recordState.clear();',
      )
      .replace('rows={tableRows}', 'rows={recordState.items}'),
  }, 0, /status: PASS/, 'clearing the store that supplies table rows must satisfy the row-revocation gate');

  checkFixture('shared-permission-runtime', {
    permissionModel: `export * from '@example/permission-runtime';`,
    sharedRuntime: goodFiles.permissionModel,
  }, 0, /status: PASS/, 'workspace permission runtime packages are part of the UI contract surface');

  const sharedRuntimeOnlyRoot = path.join(tempRoot, 'shared-runtime-only');
  write(
    path.join(sharedRuntimeOnlyRoot, 'apps/packages/permission-runtime/src/index.js'),
    goodFiles.permissionModel,
  );
  write(path.join(sharedRuntimeOnlyRoot, 'apps/service/src/app.js'), goodFiles.service);
  assert.match(
    runAudit(sharedRuntimeOnlyRoot, { status: 1 }),
    /no_ui_source/,
    'a shared package must not masquerade as the UI application root',
  );

  const testOnlySignalsRoot = createFixture('test-only-signals', {
    app: `export function App() { return <AppRouter />; }`,
    router: `export function AppRouter() { return <Routes><Route path="objects/:objectKey" element={<SchemaObjectPage />} /></Routes>; }`,
    tests: `
      test('mentions missing production contracts', () => {
        expect('PermissionProvider findObjectByKey schema.objects Result 404 forbidden Navigate').toBeTruthy();
      });
    `,
    stories: `
      export const PermissionStory = () => <PermissionProvider><Result status="404" /></PermissionProvider>;
    `,
  });
  const testOnlySignalsOutput = runAudit(testOnlySignalsRoot, { status: 1 });
  assert.match(testOnlySignalsOutput, /permission_provider_missing/);
  assert.match(testOnlySignalsOutput, /route_guard_missing/);

  checkFixture('normalized-editable-fields', {
    page: goodFiles.page.replace(
      'const normalizedSchema = { ...object, properties: { ...object.properties, editableFields: object.properties?.editableFields ?? [] } };',
      `const editableFields = Array.isArray(object.properties?.editableFields)
        ? object.properties.editableFields.map((field) => ({ ...field }))
        : [];
      const normalizedSchema = { ...object, properties: { ...object.properties, editableFields } };`,
    ),
  }, 0, /status: PASS/, 'preserving and normalizing editableFields at the schema boundary is not runtime consumption');

  checkFixture('unconditional-allow', {
    permissionModel: goodFiles.permissionModel
      .replace('return evaluateOperation(access, entityKey, permissionKey);', 'return true;')
      .replace('export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE); }', 'export function canCreateEntityField() { return true; }')
      .replace('return evaluateField(access, entityKey, fieldKey, META_FIELD_READ);', 'return true;')
      .replace('return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE);', 'return true;'),
  }, 1, /permission_helper_unconditional_allow/);

  const stringifiedFieldAccessRoot = createFixture('stringified-field-access', {
    permissionModel: goodFiles.permissionModel.replace(
      'const states = normalizeFieldAccessStates(fieldAccess[fieldKey]);',
      'const states = [String(fieldAccess[fieldKey])];',
    ),
  });
  const stringifiedFieldAccessOutput = runAudit(stringifiedFieldAccessRoot, { status: 1 });
  assert.match(stringifiedFieldAccessOutput, /field_access_state_stringified/);
  assert.match(stringifiedFieldAccessOutput, /validate fieldAccess members explicitly; preserve supported array semantics/,
    'audit must reject string coercion without instructing hosts to reject valid IAM arrays');

  checkFixture('text-helper-stringified-access', {
    permissionModel: goodFiles.permissionModel
      .replace(
        "export const BUSINESS_RECORD_UPDATE = 'data.record.update';",
        "export const BUSINESS_RECORD_UPDATE = 'data.record.update';\n      const toText = (value) => String(value ?? '').trim();",
      )
      .replace(
        "const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];",
        "const states = [toText(fieldAccessValue)];",
      ),
  }, 1, /field_access_state_stringified/);

  for (const [name, parameterName, coercion] of [
    ['string-access-state', 'accessState', 'String(accessState)'],
    ['text-helper-access', 'access', 'toText(access)'],
  ]) {
    checkFixture(name, {
      permissionModel: goodFiles.permissionModel
        .replace(
          "export const BUSINESS_RECORD_UPDATE = 'data.record.update';",
          "export const BUSINESS_RECORD_UPDATE = 'data.record.update';\n      const toText = (value) => String(value ?? '').trim();",
        )
        .replaceAll('fieldAccessValue', parameterName)
        .replace(
          `const states = Array.isArray(${parameterName}) ? ${parameterName} : [${parameterName}];`,
          `const states = [${coercion}];`,
        ),
    }, 1, /field_access_state_stringified/);
  }

  checkFixture('template-stringified-access', {
    permissionModel: goodFiles.permissionModel.replace(
      'const states = normalizeFieldAccessStates(fieldAccess[fieldKey]);',
      'const states = [`${fieldAccess[fieldKey]}`];',
    ),
  }, 1, /field_access_state_stringified/);

  checkFixture('direct-branch-stringification', {
    permissionModel: goodFiles.permissionModel.replace(
      `function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }`,
      `function normalizeFieldAccessStates(value) {
        if (String(value) === 'readonly') return ['readonly'];
        return [];
      }`,
    ),
  }, 1, /field_access_state_stringified/, 'stringification used directly by a permission branch must fail the audit');

  const diagnosticStringificationRoot = createFixture('diagnostic-stringification', {
    permissionModel: goodFiles.permissionModel
      .replace(
        'function normalizeFieldAccessStates(fieldAccessValue) {',
        `function normalizeFieldAccessStates(value) {
          if (value == null) console.warn('missing fieldAccess state', String(value));`,
      )
      .replaceAll('fieldAccessValue', 'value'),
  });
  assert.doesNotMatch(
    runAudit(diagnosticStringificationRoot),
    /field_access_state_stringified/,
    'diagnostic-only stringification must not block an otherwise valid permission runtime',
  );

  for (const [name, diagnosticStatement] of [
    [
      'explicit-field-access-diagnostic',
      "console.warn('missing fieldAccess state', String(fieldAccessValue));",
    ],
    [
      'structured-field-access-diagnostic',
      'console.warn({ state: String(fieldAccessValue) });',
    ],
    [
      'comment-only-field-access-stringification',
      '// Avoid String(fieldAccessValue) because it flattens state arrays.',
    ],
    [
      'string-literal-only-field-access-stringification',
      "const diagnosticGuidance = 'Avoid String(fieldAccessValue) here';",
    ],
  ]) {
    const nonResultStringificationRoot = createFixture(name, {
      permissionModel: goodFiles.permissionModel.replace(
        'function normalizeFieldAccessStates(fieldAccessValue) {',
        `function normalizeFieldAccessStates(fieldAccessValue) {
          ${diagnosticStatement}`,
      ),
    });
    assert.doesNotMatch(
      runAudit(nonResultStringificationRoot),
      /field_access_state_stringified/,
      `${name} must not block an otherwise valid permission runtime`,
    );
  }

  const semicolonlessDiagnosticRoot = createFixture('semicolonless-diagnostic-stringification', {
    permissionModel: goodFiles.permissionModel.replace(
      `function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }`,
      `function normalizeFieldAccessStates(value) {
        if (value == null) return []
        console.warn('missing fieldAccess state', String(value))
        const states = Array.isArray(value) ? value : [value]
        return states.filter((state) => typeof state === 'string').map((state) => state.trim())
      }`,
    ),
  });
  assert.doesNotMatch(
    runAudit(semicolonlessDiagnosticRoot),
    /field_access_state_stringified/,
    'ASI must end an earlier return before diagnostic-only stringification',
  );

  checkFixture('continued-return-stringification', {
    permissionModel: goodFiles.permissionModel.replace(
      `function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }`,
      `function normalizeFieldAccessStates(value) {
        return value ||
          String(value)
      }`,
    ),
  }, 1, /field_access_state_stringified/, 'an operator-continued return still makes stringification affect the result');

  for (const [name, coercion] of [
    ['to-string-field-access', 'fieldAccess[fieldKey].toString()'],
    ['join-field-access', "fieldAccess[fieldKey].join(',')"],
  ]) {
    checkFixture(name, {
      permissionModel: goodFiles.permissionModel.replace(
        'normalizeFieldAccessStates(fieldAccess[fieldKey])',
        `[${coercion}]`,
      ),
    }, 1, /field_access_state_stringified/);
  }

  const indirectNormalizerStringificationRoot = createFixture(
    'indirect-normalizer-stringification',
    {
      permissionModel: goodFiles.permissionModel.replace(
        `function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }`,
        `function normalizeFieldAccessStates(value) {
        const normalizedStates = [String(value)];
        return normalizedStates;
      }`,
      ),
    },
  );
  assert.match(
    runAudit(indirectNormalizerStringificationRoot, { status: 1 }),
    /field_access_state_stringified/,
  );

  for (const [name, replacement] of [
    [
      'multiline-normalizer-stringification',
      `function normalizeFieldAccessStates(value) {
        return [
          String(value),
        ];
      }`,
    ],
    [
      'arrow-object-normalizer-stringification',
      `const normalizeFieldAccessStates = (value) => ({
        states: [String(value)],
      }).states;`,
    ],
  ]) {
    checkFixture(name, {
      permissionModel: goodFiles.permissionModel.replace(
        `function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }`,
        replacement,
      ),
    }, 1, /field_access_state_stringified/);
  }

  const legitimateStringNormalizationRoot = createFixture('legitimate-string-normalization', {
    permissionModel: `${goodFiles.permissionModel}
      const normalizedScope = String(permission.scope ?? '').trim();
      const normalizedFieldKey = String(fieldKey ?? '').trim();
      const normalizedFieldAccess = normalizeFieldAccessStates('readonly');
      const normalizeLabel = (value) => String(value ?? '').trim();
      const serializePermission = (access) => String(access);
    `,
  });
  assert.doesNotMatch(
    runAudit(legitimateStringNormalizationRoot),
    /field_access_state_stringified/,
  );

  checkFixture('missing-create-fields', {
    page: goodFiles.page.replace(
      'const createSchemaFields = object.properties?.createFields ?? [];',
      'const createSchemaFields = fields;',
    ),
    service: goodFiles.service.replace(
      'createFields: Array.isArray(entity.properties?.createFields) ? entity.properties.createFields : [],',
      '',
    ),
  }, 1, /create_fields_contract_missing/);

  checkFixture('create-fields-fallback', {
    page: goodFiles.page.replace(
      'object.properties?.createFields ?? []',
      'object.properties?.createFields ?? fields',
    ),
  }, 1, /create_fields_fallback_to_visible_fields/);

  checkFixture('create-form-uses-visible-fields', {
    page: goodFiles.page.replace(
      'const createFormFields = createSchemaFields.filter((field) => creatableFieldKeys.has(field.key));',
      'const createFormFields = visibleFields.filter((field) => creatableFieldKeys.has(field.key));',
    ),
  }, 1, /create_form_uses_visible_fields/);

  checkFixture('missing-create-field-helper', {
    permissionModel: goodFiles.permissionModel
      .replace('export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE); }', '')
      .replace('export function creatableFieldKeysForEntity(access, entityKey, fields) { return new Set(fields.map((field) => field.key)); }', ''),
    page: goodFiles.page
      .replace(
        'const creatableFieldKeys = creatableFieldKeysForEntity(access, object.entityKey, createSchemaFields);',
        'const creatableFieldKeys = new Set(createSchemaFields.map((field) => field.key));',
      ),
  }, 1, /create_field_permission_helper_missing/);

  checkFixture('create-helper-uses-record-operation', {
    permissionModel: goodFiles.permissionModel.replace(
      'export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE); }',
      'export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, META_FIELD_READ); }',
    ),
  }, 1, /create_field_permission_key_missing/);

  checkFixture('create-helper-uses-legacy-meta-create', {
    permissionModel: goodFiles.permissionModel.replace(
      'export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE); }',
      "export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, 'meta.field.create'); }",
    ),
  }, 1, /create_field_permission_uses_wrong_field_dimension/);

  checkFixture('editable-fields-create', {
    page: goodFiles.page.replace(
      'object.properties?.createFields ?? []',
      'object.properties?.editableFields ?? []',
    ),
  }, 1, /create_form_uses_editable_fields/);

  checkFixture('editable-fields-edit', {
    page: `${goodFiles.page}\nconst editFields = object.properties?.editableFields?.filter(Boolean) ?? [];`,
  }, 0, /status: PASS/);

  checkFixture('unfiltered-create-payload', {
    page: goodFiles.page.replace(
      'return createRecord(buildCreatePayload(values));',
      'return createRecord(values);',
    ),
  }, 1, /create_payload_filter_not_obvious/);

  checkFixture('spread-create-payload', {
    page: goodFiles.page.replace(
      'return createRecord(buildCreatePayload(values));',
      'return createRecord({ ...values });',
    ),
  }, 1, /create_payload_filter_not_obvious/);

  checkFixture('lookup-target-uses-create-fields', {
    page: `${goodFiles.page}\nconst targetDisplayFields = targetEntity.properties.createFields ?? [];`,
  }, 1, /lookup_target_uses_create_fields/);

  checkFixture('permission-only-refresh', {
    page: goodFiles.page.replace('await refreshSchema();', ''),
  }, 1, /permission_refresh_does_not_refresh_schema/);

  const validFieldEditGates = [
    {
      name: 'cell-editable-field-count',
      source: 'const cellEditable = canEditCell && updateEditableFieldKeys.size > 0;',
    },
    {
      name: 'entity-field-editable-count',
      source: 'const fieldEditable = canEditEntityField && updateEditableFieldKeys.size > 0;',
    },
    {
      name: 'create-cell-editable-count',
      source: 'const createCellEnabled = canCreateCell && updateEditableFieldKeys.size > 0;',
    },
    {
      name: 'cell-editor-on-edit',
      source: '<CellEditor onEdit={canEditCell && updateEditableFieldKeys.size > 0 ? commitCellEdit : undefined} />;',
    },
    {
      name: 'independent-action-and-field-objects',
      source: `
        function buildUi() {
          const recordAction = { key: 'edit', visible: true };
          const fieldConfig = { visible: canEdit && updateEditableFieldKeys.size > 0 };
          return { recordAction, fieldConfig };
        }
      `,
    },
  ];

  for (const validGate of validFieldEditGates) {
    const validGateRoot = createFixture(validGate.name, {
      page: `${goodFiles.page}\n${validGate.source}`,
    });
    assert.doesNotMatch(runAudit(validGateRoot), /edit_entry_depends_on_editable_fields/);
  }

  checkFixture('missing-permission', {
    app: `export function App() { return <AuthGate><MdmSchemaProvider><AppRouter /></MdmSchemaProvider></AuthGate>; }`,
    permissionModel: `export const DATA_RECORD_READ = 'data.record.read';`,
    router: `export function AppRouter() { return <Routes />; }`,
    page: `export function Page() { return <button onClick={fetchRecords}>load</button>; }`,
    api: ``,
    service: `export function app() {}`,
  }, 1, /permission_provider_missing/);

  checkFixture('wrong-iam-path', {
    service: goodFiles.service.replace("makeIamGatewayScope = '/api/make'", "makeIamGatewayScope = '/make'"),
  }, 1, /iam_upstream_wrong_make_scope/);

  checkFixture('missing-route-guard', {
    router: `export function AppRouter() { return <Routes><Route path="objects/:objectKey" element={<SchemaObjectPage />} /></Routes>; }`,
  }, 1, /route_guard_missing/);

  checkFixture('field-tied-to-data-record', {
    page: goodFiles.page.replace('editableFieldKeysForEntity(access, object.entityKey, visibleFields)', 'editableFieldKeysForEntity(access, object.entityKey, visibleFields, DATA_RECORD_UPDATE)'),
  }, 0, /status: PASS/);

  checkFixture('edit-depends-on-editable-fields', {
    page: goodFiles.page.replace('onEdit={canUpdateRecord ? openEdit : undefined}', 'onEdit={canUpdateRecord && updateEditableFieldKeys.size ? openEdit : undefined}'),
  }, 1, /edit_entry_depends_on_editable_fields/);

  const invalidEditableFieldGates = [
    {
      name: 'edit-parenthesized-fields',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={canUpdateRecord && (updateEditableFieldKeys.size > 0) ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-boolean-fields',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={canUpdateRecord && Boolean(updateEditableFieldKeys.size > 0) ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-fields-first',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={(updateEditableFieldKeys.size > 0) && canUpdateRecord ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-generic-can-update',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={canUpdate && updateEditableFieldKeys.size > 0 ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-generic-can-edit',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={canEdit && updateEditableFieldKeys.size > 0 ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-multiline-generic-handler',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: `onEdit={
        canUpdate && updateEditableFieldKeys.size > 0
          ? launchEditor
          : undefined
      }`,
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'edit-record-gate-with-cell-condition',
      source: 'onEdit={canUpdateRecord ? openEdit : undefined}',
      replacement: 'onEdit={canUpdate && updateEditableFieldKeys.size > 0 && canEditCell ? openEdit : undefined}',
      failure: /edit_entry_depends_on_editable_fields/,
    },
    {
      name: 'create-parenthesized-fields',
      source: 'onCreate={canCreateRecord ? openCreate : undefined}',
      replacement: 'onCreate={canCreateRecord && (updateEditableFieldKeys.size > 0) ? openCreate : undefined}',
      failure: /create_entry_depends_on_editable_fields/,
    },
    {
      name: 'create-depends-on-creatable-fields',
      source: 'onCreate={canCreateRecord ? openCreate : undefined}',
      replacement: 'onCreate={canCreateRecord && creatableFieldKeys.size > 0 ? openCreate : undefined}',
      failure: /create_entry_depends_on_creatable_fields/,
    },
  ];

  for (const invalidGate of invalidEditableFieldGates) {
    const invalidGateRoot = createFixture(invalidGate.name, {
      page: goodFiles.page.replace(invalidGate.source, invalidGate.replacement),
    });
    assert.match(runAudit(invalidGateRoot, { status: 1 }), invalidGate.failure);
  }

  checkFixture('edit-action-depends-on-editable-fields', {
    page: `${goodFiles.page}
      const recordActions = [{
        key: 'edit',
        visible: canEdit && updateEditableFieldKeys.size > 0,
        meta: { source: 'toolbar' },
        onClick: openEdit,
      }];
    `,
  }, 1, /edit_entry_depends_on_editable_fields/);

  checkFixture('batch-edit-depends-on-editable-fields', {
    permissionModel: `${goodFiles.permissionModel}\nexport const DATA_RECORD_BULK_UPDATE = 'data.record.bulkUpdate';`,
    page: `${goodFiles.page}
      const batchEditableFields = resolveBatchEditableFields(fields);
      const recordSelectionActions = [{
        key: 'bulk-edit',
        visible: currentCanBulkUpdate && batchEditableFields.length > 0,
      }];
      const actionDependencies = [currentCanBulkUpdate, currentCanDelete, currentCanUpdate];
    `,
  }, 0, /status: PASS/);

  // Major #1 regressions: field permission function calls and TS interface/type declarations
  // must NEVER be misclassified as broken helper definitions, while real broken helpers still fail.
  const major1Root = createFixture('major1-calls-and-ts-interfaces', goodFiles);
  write(path.join(major1Root, 'apps/ui/src/features/permissions/types.ts'), `
    export interface PermissionContextValue {
      canCreateEntityField(entityKey: string, fieldKey: string): boolean;
      canUpdateEntityField: (entityKey: string, fieldKey: string) => boolean;
      canReadEntityField(entityKey: string, fieldKey: string): boolean;
    }
    export type PermissionHelperBag = {
      canCreateEntityField: (access: unknown, entityKey: string, fieldKey: string) => boolean;
      canUpdateEntityField(access: unknown, entityKey: string, fieldKey: string): boolean;
    };
    export const fallbackCtx = {
      canCreateEntityField: () => false,
      canUpdateEntityField: () => false,
    };
  `);
  write(path.join(major1Root, 'apps/ui/src/features/permissions/PermissionContext.tsx'), `
    import { createContext, useMemo } from 'react';
    import { canCreateEntityField, canUpdateEntityField } from './principalPermissionModel.js';
    const Ctx = createContext<{
      canCreateEntityField: (entityKey: string, fieldKey: string) => boolean;
      canUpdateEntityField: (entityKey: string, fieldKey: string) => boolean;
    } | null>(null);
    export function wrapContext(access: unknown) {
      return useMemo(() => ({
        canCreateEntityField: (entityKey: string, fieldKey: string) => canCreateEntityField(access, entityKey, fieldKey),
        canUpdateEntityField: (entityKey: string, fieldKey: string) => canUpdateEntityField(access, entityKey, fieldKey),
      }), [access]);
    }
    export function checkUsage(
      access: unknown,
      entityKey: string,
      fields: Array<{ key: string }>,
      helper: { canCreateEntityField: (a: unknown, e: string, f: string) => boolean },
    ) {
      if (
        canCreateEntityField(access, entityKey, 'title')
      ) {
        console.log('allowed');
      }
      const list = fields.filter((field) =>
        canCreateEntityField(access, entityKey, field.key)
      );
      const ternary = list.length > 0
        ? canCreateEntityField(access, entityKey, 'name')
        : { ok: false };
      if (
        canUpdateEntityField(access, entityKey, 'title')
      ) {
        return { schemaKey: 'meta.field.update', ternary, helper };
      }
      return { ternary, helper };
    }
  `);
  assert.match(runAudit(major1Root), /status: PASS/);

  // Negative Major #1 check: a genuinely broken duplicate object method helper alongside the valid one STILL fails.
  const major1BrokenDupRoot = createFixture('major1-real-broken-duplicate-helper', goodFiles);
  write(path.join(major1BrokenDupRoot, 'apps/ui/src/features/permissions/brokenExtra.ts'), `
    export const brokenHelpers = {
      canCreateEntityField(a: unknown, e: string, f: string): boolean {
        return evaluateField(a, e, f, META_FIELD_READ);
      },
    };
  `);
  assert.match(runAudit(major1BrokenDupRoot, { status: 1 }), /create_field_permission_key_missing/);

  // Strict verified read-only Make App support: zero business-record write surfaces in UI + Service.
  const readOnlyFiles = {
    app: goodFiles.app,
    permissionModel: `
      export const DATA_RECORD_READ = 'data.record.read';
      export const META_ENTITY_READ = 'meta.entity.read';
      export const META_FIELD_READ = 'meta.field.read';
      function evaluateOperation(access, entityKey, permissionKey) {
        return Boolean(access && entityKey && permissionKey);
      }
      function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }
      function evaluateField(access, entityKey, fieldKey, permissionKey) {
        const fieldAccess = access?.permissions?.[0]?.fieldAccess ?? {};
        const states = normalizeFieldAccessStates(fieldAccess[fieldKey]);
        return Boolean(entityKey && permissionKey && states.length > 0);
      }
      export function canUseEntityOperation(access, entityKey, permissionKey) { return evaluateOperation(access, entityKey, permissionKey); }
      export function canReadEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, META_FIELD_READ); }
      export function visibleFieldsForEntity(access, entityKey, fields) { return fields.filter((field) => canReadEntityField(access, entityKey, field.key)); }
    `,
    router: goodFiles.router,
    page: `
      const { refreshPermissions } = useMdmPermissions();
      const { refreshSchema } = useMakeSchemaEntities();
      const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
      const canReadRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_READ);
      const visibleFields = visibleFieldsForEntity(access, object.entityKey, fields);
      const recordState = useVirtualResourceItems(key, api, { enabled: canReadRecord });
      const tableRows = canReadRecord ? recordState.items : [];
      async function refreshObjectWorkspace() {
        const nextAccess = await refreshPermissions();
        await refreshSchema();
        if (canUseEntityOperation(nextAccess, object.entityKey, DATA_RECORD_READ)) await recordState.refresh();
      }
      <ObjectNavigation object={object} visible={canViewEntity} />
      <MasterDataCanvasTable columns={visibleFields} rows={tableRows} onDataLoad={canReadRecord ? recordState.loadPage : undefined} />
    `,
    api: `
      export function createPrincipalPermissionApi(auth) {
        return {
          fetchPrincipalPermissions: () => auth.api.get('/app/principal/permission'),
          listRecords: (entityKey) => auth.api.get(\`/app/entities/\${entityKey}/records\`),
          askAssistant: (body) => auth.api.post('/app/agent/v1/session/message', body),
        };
      }
    `,
    service: `
      const PRINCIPAL_PERMISSION_PATH = '/iam/v1/principal/permission';
      const makeIamGatewayScope = '/api/make';
      const PRINCIPAL_PERMISSION_TARGET = 'MakeService.GetResource';
      export function registerRoutes(app) {
        app.get('/api/make/app/principal/permission', (req, res) => makeIamClient.getPrincipalPermissions({ headers: req.headers }));
        app.get('/api/make/app/entities/:entityKey/records', listRecords);
        app.use('/api/make/app/agent/v1', assistantRouter);
      }
      export async function getPrincipalPermissions(context) {
        const appKey = process.env.MAKE_APP_KEY;
        const tenantId = context.verifiedIdentity.tenantId;
        const scope = \`make://\${tenantId}/meta/app/\${appKey}\`;
        const body = { scope };
        const headers = {
          Cookie: context.headers.cookie,
          'X-Forwarded-Host': context.headers.host,
          'X-Make-Target': PRINCIPAL_PERMISSION_TARGET,
        };
        return fetch('http://make-gateway.make-dev' + makeIamGatewayScope + PRINCIPAL_PERMISSION_PATH, { method: 'POST', headers, body: JSON.stringify(body) });
      }
      export async function listRecords(context, entityKey) {
        return gateway.requestJson(context, '/data/v1/record', { method: 'POST', target: 'MakeService.ListResources', body: { entityKey } });
      }
    `,
  };
  const readOnlyRoot = createFixture('strict-read-only-app', readOnlyFiles);
  write(path.join(readOnlyRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  // Default mode without explicit read-only config must still fail on missing write contracts.
  const readOnlyWithoutConfig = runAudit(readOnlyRoot, { status: 1 });
  assert.match(readOnlyWithoutConfig, /create_call_not_recognized/);
  // Explicit read-only config passes when zero write surfaces are statically proved.
  const readOnlyPass = runAudit(readOnlyRoot, { args: ['--config', 'readonly-audit.json'] });
  assert.match(readOnlyPass, /record write mode: read-only \(verified zero business record write surfaces: ui=0, service=0\)/);
  assert.match(readOnlyPass, /status: PASS/);

  // Invalid recordWriteMode and combining read-only with createCalls must exit 2.
  for (const [name, cfg, pattern] of [
    ['invalid-write-mode', { recordWriteMode: 'skip-writes' }, /Invalid recordWriteMode/],
    ['readonly-plus-create-calls', { recordWriteMode: 'read-only', createCalls: [{ name: 'createRecord', argument: 0 }] }, /cannot be combined with createCalls/],
  ]) {
    write(path.join(readOnlyRoot, `${name}.json`), JSON.stringify(cfg));
    const result = spawnSync(process.execPath, [auditScript, readOnlyRoot, '--config', `${name}.json`], { encoding: 'utf8' });
    assert.equal(result.status, 2, `${name} must exit 2`);
    assert.match(result.stderr, pattern);
  }

  // Attempting to claim read-only on an app with a UI or Service write surface must fail closed.
  const readOnlyWithServiceWrite = createFixture('readonly-service-write-surface', {
    ...readOnlyFiles,
    service: `${readOnlyFiles.service}
      export function registerWriteRoutes(app) {
        app.post('/api/make/app/entities/:entityKey/records', createRecordHandler);
      }
    `,
  });
  write(path.join(readOnlyWithServiceWrite, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  const serviceWriteOut = runAudit(readOnlyWithServiceWrite, { status: 1, args: ['--config', 'readonly-audit.json'] });
  assert.match(serviceWriteOut, /read_only_host_has_write_surface/);
  assert.match(serviceWriteOut, /create_call_not_recognized/, 'unverified read-only mode must not waive write checks');

  const readOnlyWithUiWrite = createFixture('readonly-ui-write-surface', {
    ...readOnlyFiles,
    page: `${readOnlyFiles.page}\nasync function hiddenCreate(v) { return auth.api.post<Order>('/app/entities/order/records', v); }`,
  });
  write(path.join(readOnlyWithUiWrite, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  const uiWriteOut = runAudit(readOnlyWithUiWrite, { status: 1, args: ['--config', 'readonly-audit.json'] });
  assert.match(uiWriteOut, /read_only_host_has_write_surface/);

  // Unresolved write candidate must return REVIEW_REQUIRED (exit 2), never PASS.
  const readOnlyUnproven = createFixture('readonly-unproven-write-candidate', {
    ...readOnlyFiles,
    service: `${readOnlyFiles.service}\nexport function registerExtra(app) { app.post(EXTERNAL_ROUTE, handler); }`,
  });
  write(path.join(readOnlyUnproven, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  const unprovenRes = spawnSync(process.execPath, [auditScript, readOnlyUnproven, '--config', 'readonly-audit.json'], { encoding: 'utf8' });
  assert.equal(unprovenRes.status, 2, `unresolved write candidate must exit 2 REVIEW_REQUIRED, got ${unprovenRes.status}:\n${unprovenRes.stdout}`);
  assert.match(unprovenRes.stdout, /status: REVIEW_REQUIRED/);
  assert.match(unprovenRes.stdout, /read_only_write_surface_unproven/);

  // Empty Service file, .mts write route, and config.symbols masking must ALL fail closed.
  const emptyServiceRoot = createFixture('readonly-empty-service-file', {
    ...readOnlyFiles,
    service: '',
  });
  write(path.join(emptyServiceRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  assert.match(runAudit(emptyServiceRoot, { status: 1, args: ['--config', 'readonly-audit.json'] }), /no_service_source/);

  const mtsWriteRoot = createFixture('readonly-mts-write-route', readOnlyFiles);
  write(path.join(mtsWriteRoot, 'apps/service/src/handler.mts'), `export function mount(app) { app.post('/records', save); }`);
  write(path.join(mtsWriteRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  assert.match(runAudit(mtsWriteRoot, { status: 1, args: ['--config', 'readonly-audit.json'] }), /read_only_host_has_write_surface/);

  const symbolsMaskWriteRoot = createFixture('readonly-symbols-cannot-mask-write', {
    ...readOnlyFiles,
    page: `${readOnlyFiles.page}\nasync function sneaky(raw) { return createRecord(raw); }`,
  });
  write(path.join(symbolsMaskWriteRoot, 'readonly-audit.json'), JSON.stringify({
    recordWriteMode: 'read-only',
    symbols: { canReadEntityField: 'createRecord' },
  }));
  assert.match(runAudit(symbolsMaskWriteRoot, { status: 1, args: ['--config', 'readonly-audit.json'] }), /read_only_host_has_write_surface/);

  // Read-only mode must still enforce all read-side gates and anti-footgun rules.
  for (const [name, overrides, expectedFailure] of [
    ['readonly-missing-nav-gate', { page: readOnlyFiles.page.replace('visible={canViewEntity}', 'visible={canReadRecord}') }, /entity_navigation_not_gated_by_meta_entity_read/],
    ['readonly-missing-route-gate', { router: readOnlyFiles.router.replace('if (!canViewEntity) return <Result status="403" title="forbidden" />;', '') }, /entity_route_not_gated_by_meta_entity_read/],
    ['readonly-missing-row-clear', { page: readOnlyFiles.page.replace('const tableRows = canReadRecord ? recordState.items : [];', 'const tableRows = recordState.items;') }, /record_rows_not_cleared_on_read_revoke/],
    ['readonly-missing-schema-refresh', { page: readOnlyFiles.page.replace('await refreshSchema();', '') }, /permission_refresh_does_not_refresh_schema/],
    ['readonly-broken-legacy-update-helper', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canUpdateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, 'meta.field.update'); }` }, /business_field_edit_uses_metadata_update/],
    ['readonly-broken-legacy-create-helper', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-broken-object-method-helpers', { permissionModel: `${readOnlyFiles.permissionModel}\nexport const helpers = { canCreateEntityField(a, e, f) { return evaluateField(a, e, f, META_FIELD_READ); }, canUpdateEntityField(a, e, f) { return evaluateField(a, e, f, 'meta.field.update'); } };` }, /business_field_edit_uses_metadata_update/],
    ['readonly-commented-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { /* DATA_RECORD_CREATE */ return evaluateField(a, e, f, META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-console-logged-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { console.log('data.record.create'); return evaluateField(a, e, f, META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-unused-hint-string-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const hint = 'Expected DATA_RECORD_CREATE'; return evaluateField(a, e, f, META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-unused-const-identifier-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const hint = DATA_RECORD_CREATE; return evaluateField(a, e, f, META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-block-shadowed-const-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const k = 'data.record.create'; { const k = META_FIELD_READ; return evaluateField(a, e, f, k); } }` }, /create_field_permission_key_missing/],
    ['readonly-param-shadowed-const-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const k = 'data.record.create'; const run = (k) => evaluateField(a, e, f, k); return run(META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-named-fn-shadowed-const-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const k = 'data.record.create'; function run(k) { return evaluateField(a, e, f, k); } return run(META_FIELD_READ); }` }, /create_field_permission_key_missing/],
    ['readonly-callback-shadowed-const-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const k = 'data.record.create'; return [META_FIELD_READ].some(k => evaluateField(a, e, f, k)); }` }, /create_field_permission_key_missing/],
    ['readonly-catch-shadowed-const-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport function canCreateEntityField(a, e, f) { const k = 'data.record.create'; try { throw META_FIELD_READ; } catch (k) { return evaluateField(a, e, f, k); } }` }, /create_field_permission_key_missing/],
    ['readonly-destructured-param-broken-update', { permissionModel: `${readOnlyFiles.permissionModel}\nexport const helpers = { canUpdateEntityField({ access }, e, f) { return evaluateField(access, e, f, META_FIELD_UPDATE); } };` }, /business_field_edit_uses_metadata_update/],
    ['readonly-sibling-method-cannot-supply-create-key', { permissionModel: `${readOnlyFiles.permissionModel}\nexport const helpers = { canCreateEntityField(a, e, f) { return evaluateField(a, e, f, META_FIELD_READ); }, other() { return DATA_RECORD_CREATE; } };` }, /create_field_permission_key_missing/],
    ['readonly-create-fields-fallback', { service: `${readOnlyFiles.service}\nconst schema = { createFields: entity.createFields ?? fields };` }, /create_fields_fallback_to_visible_fields/],
    ['readonly-stringified-field-access', { permissionModel: readOnlyFiles.permissionModel.replace('normalizeFieldAccessStates(fieldAccess[fieldKey])', '[String(fieldAccess[fieldKey])]') }, /field_access_state_stringified/],
  ]) {
    const fixture = createFixture(name, { ...readOnlyFiles, ...overrides });
    write(path.join(fixture, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
    assert.match(runAudit(fixture, { status: 1, args: ['--config', 'readonly-audit.json'] }), expectedFailure, name);
  }

  // Positive check: valid object helpers (destructured params + local const create key alias) pass.
  const validObjectHelpersRoot = createFixture('readonly-valid-object-helpers', {
    ...readOnlyFiles,
    permissionModel: `${readOnlyFiles.permissionModel}\nexport const helpers = { canCreateEntityField({ access }, e, f) { const k = 'data.record.create'; return evaluateField(access, e, f, k); }, schema() { return META_FIELD_UPDATE; } };`,
  });
  write(path.join(validObjectHelpersRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  assert.match(runAudit(validObjectHelpersRoot, { args: ['--config', 'readonly-audit.json'] }), /status: PASS/);

  // Only the binding actually consumed by the helper can prove creation.
  for (const [label, body, valid] of [
    ['property', 'return evaluateField(a,e,f,other.k);', false],
    ['generic-method', 'const obj = { run<T extends Map<string, number>>(k: T) { return evaluateField(a,e,f,k); } }; return obj.run(META_FIELD_READ);', false],
    ['method', 'const obj = { run(k) { return evaluateField(a,e,f,k); } }; return obj.run(META_FIELD_READ);', false],
    ['class', 'class C { async run(k: string) { return evaluateField(a,e,f,k); } } return new C().run(META_FIELD_READ);', false],
    ['long-name', 'function evaluatePermissionForField(k) { return evaluateField(a,e,f,k); } return evaluatePermissionForField(META_FIELD_READ);', false],
    ['destructured', 'const obj = { run({key:k}) { return evaluateField(a,e,f,k); } }; return obj.run({key:META_FIELD_READ});', false],
    ['canonical-name', 'function run(DATA_RECORD_CREATE) { return evaluateField(a,e,f,DATA_RECORD_CREATE); } return run(META_FIELD_READ);', false],
    ['var-hoist', 'function run() { if (a) { var k = META_FIELD_READ; } return evaluateField(a,e,f,k); } return run();', false],
    ['method-capture', 'const obj = { run(other) { return evaluateField(a,e,f,k); } }; return obj.run(META_FIELD_READ);', true],
    ['long-capture', 'function evaluatePermissionForField() { return evaluateField(a,e,f,k); } return evaluatePermissionForField();', true],
  ]) {
    const helper = "export function canCreateEntityField(a,e,f) { const k = 'data.record.create'; " + body + " }";
    for (const [mode, files] of [['default', goodFiles], ['readonly', readOnlyFiles]]) {
      const permissionModel = mode === 'default'
        ? files.permissionModel.replace(/export function canCreateEntityField[^\n]+/, helper)
        : files.permissionModel + '\n' + helper;
      const fixture = createFixture('key-' + mode + '-' + label, { ...files, permissionModel });
      write(path.join(fixture, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
      const args = mode === 'readonly' ? ['--config', 'readonly-audit.json'] : [];
      const output = runAudit(fixture, { status: valid ? 0 : 1, args });
      assert.match(output, valid ? /status: PASS/ : /create_field_permission_key_missing/, label);
    }
  }

  // UI root containing ONLY type/ambient declarations, empty/type exports, directives, or JSON cannot obtain read-only qualification.
  for (const [label, filePath, content] of [
    ['type-only-ui', 'apps/ui/src/typings.ts', 'export type A = string;\n'],
    ['ambient-declare-ui', 'apps/ui/src/ambient.ts', 'export declare const x: string;\n'],
    ['ambient-declare-object-array-ui', 'apps/ui/src/ambient-arr.ts', 'export declare const x: { a: string }[];\n'],
    ['ambient-declare-multiline-ui', 'apps/ui/src/ambient-ml.ts', 'export declare const x:\n  string;\n'],
    ['ambient-declare-blank-line-ui', 'apps/ui/src/ambient-blank.ts', 'export declare const x:\n\n  string;\n'],
    ['ambient-declare-multiline-generic-array-ui', 'apps/ui/src/ambient-arr-gen.ts', 'export declare const x: Array<\n  string\n>;\n'],
    ['ambient-declare-multiline-generic-promise-ui', 'apps/ui/src/ambient-prom.ts', 'declare const x: Promise<\n  { a: string }\n>;\n'],
    ['ambient-declare-multiline-generic-readonly-ui', 'apps/ui/src/ambient-ro.ts', 'export declare const name: Readonly<\n  { a: string }\n>;\n'],
    ['ambient-declare-multiline-fn-generic-ui', 'apps/ui/src/ambient-fn.ts', 'export declare function f<T>\n  (x: T): T;\n'],
    ['ambient-declare-conditional-type-ui', 'apps/ui/src/ambient-cond.ts', 'export declare const x: string extends string ?\n  string : never;\n'],
    ['ambient-break-export', 'apps/ui/src/ambient.ts', 'export\ndeclare function f(): void;'],
    ['ambient-break-declare', 'apps/ui/src/ambient.ts', 'export declare\nfunction f(): void;'],
    ['ambient-break-all', 'apps/ui/src/ambient.ts', 'export\r\n /* header */ declare\r\n function f<T>\n (a:T): T;'],
    ['ambient-break-interface', 'apps/ui/src/ambient.ts', 'export\ndeclare\ninterface Model { a:string }'],
    ['ambient-break-class', 'apps/ui/src/ambient.ts', 'export\ndeclare abstract\nclass Model { a:string }'],
    ['ambient-break-const', 'apps/ui/src/ambient.ts', 'export\ndeclare\nconst name: string\nexport declare\nconst other: number'],
    ['ambient-fn-type', 'apps/ui/src/ambient.ts', 'export declare const f:\n (x: string) => number;'],
    ['type-star-export-ui', 'apps/ui/src/star.ts', "export type * from './types';\n"],
    ['type-reexport-ui', 'apps/ui/src/reexport.ts', "export { type X } from './types';\n"],
    ['directive-only-ui', 'apps/ui/src/client.js', "'use client';\n"],
    ['empty-export-ui', 'apps/ui/src/index.js', 'export {};\n'],
    ['json-only-ui', 'apps/ui/src/data.json', '{}\n'],
  ]) {
    const fakeUiRoot = path.join(tempRoot, `readonly-${label}`);
    write(path.join(fakeUiRoot, filePath), content);
    write(path.join(fakeUiRoot, 'apps/packages/permission-runtime/src/app.tsx'), `${readOnlyFiles.app}\n${readOnlyFiles.permissionModel}\n${readOnlyFiles.router}\n${readOnlyFiles.page}\n${readOnlyFiles.api}`);
    write(path.join(fakeUiRoot, 'apps/service/src/server.ts'), readOnlyFiles.service);
    write(path.join(fakeUiRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
    assert.match(runAudit(fakeUiRoot, { status: 1, args: ['--config', 'readonly-audit.json'] }), /no_ui_source/);
  }

  for (const decl of ['export declare const x: string', 'export\ndeclare function f(): void', 'declare const fn: () => string']) {
    const fixture = createFixture('ambient-plus-runtime', {
      app: '', permissionModel: '', router: '', page: '', api: '',
      service: readOnlyFiles.service,
      sharedRuntime: [readOnlyFiles.app, readOnlyFiles.router, readOnlyFiles.page, readOnlyFiles.api].join('\n'),
    });
    write(path.join(fixture, 'apps/packages/permission-runtime/src/model.js'), readOnlyFiles.permissionModel);
    write(path.join(fixture, 'apps/ui/src/main.ts'), decl + '\n(() => { console.log(1); })();');
    write(path.join(fixture, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
    assert.match(runAudit(fixture, { args: ['--config', 'readonly-audit.json'] }), /status: PASS/, decl);
  }

  // Proven context-hook canUse delegation in navigation passes when provider delegates to canUseEntityOperation.
  const contextHookReadOnlyRoot = createFixture('readonly-context-hook-navigation', {
    ...readOnlyFiles,
    page: readOnlyFiles.page.replace('<ObjectNavigation object={object} visible={canViewEntity} />', ''),
  });
  write(path.join(contextHookReadOnlyRoot, 'apps/ui/src/lib/permissions/PermissionProvider.tsx'), `
    import { createContext, useContext, useMemo } from 'react';
    import { canUseEntityOperation } from '../../features/permissions/principalPermissionModel.js';
    const PermissionContext = createContext(null);
    export function PermissionProvider({ state, children }) {
      const value = useMemo(() => ({
        access: state.access,
        canUse: (entityKey, permissionKey) => canUseEntityOperation(state.access, entityKey, permissionKey),
      }), [state]);
      return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
    }
    export const usePermission = () => useContext(PermissionContext) ?? { canUse: () => false };
  `);
  write(path.join(contextHookReadOnlyRoot, 'apps/ui/src/components/AppShell.tsx'), `
    import { usePermission } from '../lib/permissions/PermissionProvider.js';
    import { META_ENTITY_READ } from '../features/permissions/principalPermissionModel.js';
    export const AppShell = ({ entities }) => {
      const permission = usePermission();
      const navigationItems = entities.filter((entity) => permission.canUse(entity.key, META_ENTITY_READ));
      return <EntityNavigation entities={navigationItems} />;
    };
  `);
  write(path.join(contextHookReadOnlyRoot, 'readonly-audit.json'), JSON.stringify({ recordWriteMode: 'read-only' }));
  assert.match(runAudit(contextHookReadOnlyRoot, { args: ['--config', 'readonly-audit.json'] }), /status: PASS/);

  console.log('audit-make-app-permission tests: PASS');
} finally {
  fs.rmSync(tempRoot, { force: true, recursive: true });
}

// Exercise the real audit CLI with a host route and an intercepted transport.
// Synthetic pairs validate the verifier only. No project receives this evidence.
function verifyFilterGate(source, plain) {
  const {filtered,adapter,expression} = filteredRequestFixture(source,plain);
  for (const [name, mutation, status, diagnostic, change = s=>s, adapt = s=>s] of [
    ['verified','',0,/permission filter conformance: PASS/],
    ['wildcard',"full.push(row('data.record.*','deny'));",1,/permission_filter_evidence_failed/],
    ['nested-resource',"full.at(-1).resource = scope+'/entity/A/entity/B';",1,/permission_filter_evidence_failed/],
    ['hidden-wildcard',"full.push(row('*.*.*','deny'));",1,/permission_filter_evidence_failed/],
    ['no-row-for-key',"full.shift(); narrowed.shift();",1,/permission_filter_evidence_failed/],
    ['missing-map',"delete full[0].fieldAccess; delete narrowed[0].fieldAccess;",1,/permission_filter_evidence_failed/],
    ['changed-key-list',"target.permissionKeys.pop();",1,/permission_filter_evidence_failed/],
    ['other-header','',1,/permission_filter_evidence_failed/,s=>s.replace('Cookie: req.headers.cookie','Cookie: "unrelated"')],
    ['reencode-proxy','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return getPrincipalPermissions(', 'const response = await getPrincipalPermissions(')
        .replace('}, send);', '}, send); return new Response(JSON.stringify(await response.json()), response);')],
    ['replace-content-type','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return getPrincipalPermissions(', 'const response = await getPrincipalPermissions(')
        .replace('}, send);', '}, send); response.headers.set("content-type","application/json"); return response;')],
    ['missing-forwarded-host','',1,/permission_filter_evidence_failed/,s=>s.replace('req.headers.host', '"other.invalid"')],
    ['wrong-forwarded-proto','',1,/permission_filter_evidence_failed/,s=>s.replace('req.protocol', '"http"')],
    ['unknown-gateway','',1,/permission_filter_evidence_failed/,s=>s.replace('http://make-gateway.make-dev','https://unknown.invalid')],
    ['normal-request-broken','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return getPrincipalPermissions(', 'if(!input.query.filter) return null; return getPrincipalPermissions(')],
    ['different-consumption','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('row.permissionKey === key', 'rows.length > 8 && row.permissionKey === key')],
    ['missing-consumer','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('target.permissionKeys.map(key =>', 'target.permissionKeys.slice(1).map(key =>')],
    ['sham-decision','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('const rows = response.data.permissions;', 'return {passed:true};')],
    ['empty-observations','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return [key, observations]', 'return [key, []]')],
    ['only-pass-flags','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return [key, observations]', 'return [key, [true]]')],
    ['unprocessed-rows','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return [key, observations]', 'return [key, selected.length ? selected : observations]')],
    ['allow-on-empty','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('consumer:scope, allowed:false','consumer:scope, allowed:true')],
    ['skip-empty-observations','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('if (!selected.length)', 'if (false)')],
    ['constant-denial','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('const rows = response.data.permissions;', 'const rows = [];')],
    ['independent-review','',2,/access_reload_requires_review/],
    ['independent-failure','',1,/create_fields_contract_missing/,s=>s.replaceAll('createFields', 'otherFields')],
    ['unused-proof','',1,/permission_filter_not_bound/,()=>source],
    ['client-scope','',1,/untrusted_permission_filter/,s=>s.replace('{scope, filter:', '{scope:req.query.scope, filter:')],
    ['on-denial-retry','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return getPrincipalPermissions(', 'const response = await getPrincipalPermissions(')
        .replace('}, send);', '}, send); if(response.status === 401) await send("/", {}); return response;')],
    ['bad-resource',"full.at(-1).resource = '?';",1,/permission_filter_evidence_failed/],
    ['malformed',"full.push(row('meta.field'));",1,/permission_filter_evidence_failed/],
    ['dropped-deny','narrowed.pop();',1,/permission_filter_evidence_failed/],
    ['field-drift',"narrowed[4].fieldAccess.title = ['editable'];",1,/permission_filter_evidence_failed/],
    ['no-empty','pairs.pop();',1,/permission_filter_evidence_failed/],
    ['no-pairs','pairs.length=0;',1,/permission_filter_evidence_failed/],
    ['stale',"target.policyRevision = 'older';",1,/permission_filter_evidence_failed/],
    ['scope',"pairs[0].filtered.body.scope = 'make://other/meta/app/App';",1,/permission_filter_evidence_failed/],
    ['identity',"pairs[0].filtered.response.data.principal = 'user:other';",1,/permission_filter_evidence_failed/],
    ['different-code',"pairs[0].filtered.response.code = 403;",1,/permission_filter_evidence_failed/],
    ['fake','return {passed:true};',1,/permission_filter_evidence_failed/],
    ['unbound','',1,/permission_filter_evidence_failed/,undefined,
      s=>s.replace('return getPrincipalPermissions(', 'return true; return getPrincipalPermissions(')],
    ['ignores-source','',1,/permission_filter_evidence_failed/,s=>s.replace('data.record.delete','data.record.export')],
    ['untrusted','',1,/untrusted_permission_filter/,s=>s.replace(JSON.stringify(expression), 'req.query.expression')],
    ['review-stays','',2,/permission_filter_requires_review/,s=>s.replace(JSON.stringify(expression), 'unknownExpression')],
    ['second-filter','',2,/permission_filter_requires_review/,s=>s+';getPrincipalPermissions({permissionKeys: otherKeys});'],
  ]) {
    const app = name === 'independent-review' ? goodFiles.app + '\nuseEffect(() => refreshPermissions(), [pathname]);' : goodFiles.app;
    const root = createFixture('proof-' + name, {app, service: change(filtered)});
    write(path.join(root,'package.json'), '{"type":"module"}');
    write(path.join(root,'compare.mjs'),adapt(adapter.replace('/* mutation */',mutation)));
    const result = spawnSync(process.execPath,[auditScript,root,'--filter-adapter','compare.mjs'],{encoding:'utf8'});
    assert.equal(result.status,status,name+result.stdout+result.stderr);
    assert.match(result.stdout,diagnostic,name);
    assert.doesNotMatch(result.stdout + result.stderr,/user:test|rules-1|user:other/);
  }
}

function createFixture(name, overrides = {}) {
  const files = { ...goodFiles, ...overrides };
  const root = path.join(tempRoot, name);
  write(path.join(root, 'apps/ui/src/App.jsx'), files.app);
  write(path.join(root, 'apps/ui/src/features/permissions/principalPermissionModel.js'), files.permissionModel);
  write(path.join(root, 'apps/ui/src/router/AppRouter.jsx'), files.router);
  write(path.join(root, 'apps/ui/src/features/objects/SchemaObjectPage.jsx'), files.page);
  write(path.join(root, 'apps/ui/src/lib/service-api/permissions.js'), files.api);
  write(path.join(root, 'apps/service/src/app.js'), files.service);
  if (files.tests) {
    write(path.join(root, 'apps/ui/src/App.test.jsx'), files.tests);
  }
  if (files.stories) {
    write(path.join(root, 'apps/ui/src/App.stories.jsx'), files.stories);
  }
  if (files.sharedRuntime) {
    write(path.join(root, 'apps/packages/permission-runtime/src/index.js'), files.sharedRuntime);
  }

  return root;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function runAudit(root, { status = 0, args = [] } = {}) {
  const result = spawnSync(process.execPath, [auditScript, root, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  const output = result.stdout + result.stderr;
  assert.equal(result.status, status, root + '\n' + output);
  return status === 0 ? result.stdout : output;
}

function checkFixture(name, overrides, status, diagnostic, message = name) {
  assert.match(runAudit(createFixture(name, overrides), { status }), diagnostic, message);
}
