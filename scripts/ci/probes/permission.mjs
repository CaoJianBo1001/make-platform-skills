import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { documentedNodeCommands } from './document-commands.mjs';
import { readOnlyPairs } from './readonly.mjs';

const skill = 'skills/make-app-permission';
const audit = 'scripts/audit-make-app-permission.mjs';
const command = 'node "<skill-dir>/scripts/audit-make-app-permission.mjs" "<project-root>"';
const fieldError = 'create_field_permission_key_missing';
const navigationError = 'entity_navigation_not_gated_by_meta_entity_read';
const readonlyError = 'read_only_host_has_write_surface';
const navigation = '<ObjectNavigation object={object} visible={canViewEntity} />';
const files = {
  app: 'ui/src/App.jsx',
  permissionModel: 'ui/src/features/permissions/principalPermissionModel.js',
  router: 'ui/src/router/AppRouter.jsx',
  page: 'ui/src/features/objects/SchemaObjectPage.jsx',
  api: 'ui/src/lib/service-api/permissions.js',
  service: 'service/src/app.js',
  fields: 'ui/src/features/permissions/fields.ts',
  shell: 'ui/src/components/AppShell.tsx',
  serviceExample: 'service/src/example.js',
  foundationExample: 'ui/src/AnalysisTabs.tsx',
  uiExample: 'ui/src/example.jsx',
};

// A controlled Service fixture shared by both audits. The historical UI test bundles
// also contain a Service snippet, but some derive the tenant from a request header.
// Keep that input exclusively in the negative control. These sources are only scanned.
const service = `
  export function register(app) {
    app.get('/api/make/app/principal/permission', req =>
      getPrincipalPermissions({ headers: req.headers, verifiedIdentity: req.verifiedIdentity }));
  }
  export function getPrincipalPermissions(context) {
    const appKey = process.env.MAKE_APP_KEY;
    const tenantId = context.verifiedIdentity.tenantId;
    const scope = \`make://\${tenantId}/meta/app/\${appKey}\`;
    const body = { scope };
    const headers = {
      Cookie: context.headers.cookie,
      'X-Forwarded-Host': context.headers.host,
      'X-Make-Target': 'MakeService.GetResource',
    };
    return fetch('https://gateway.invalid/api/make/iam/v1/principal/permission', {
      method: 'POST', headers, body: JSON.stringify(body),
    });
  }
  export function normalizeEntitySchema(entity) {
    return { ...entity, properties: { ...entity.properties,
      fields: entity.properties?.fields ?? [],
      createFields: entity.properties?.createFields ?? [],
    }};
  }
`;

// Both revisions receive the same five UI fixtures from the target branch.
// Older releases kept these literals inline. Never evaluate a test file to extract them.
export function baselineFixture(root) {
  const scripts = join(root, skill, 'scripts');
  const shared = join(scripts, 'fixtures/permission-audit-sources.mjs');
  const source = readFileSync(
    existsSync(shared) ? shared : join(scripts, 'test-audit-make-app-permission.mjs'),
    'utf8',
  );
  const fixture = { service };
  for (const [, key, value] of source.matchAll(
    /^    (app|permissionModel|router|page|api): `((?:[^`\\]|\\.)*)`,/gms,
  )) {
    fixture[key] = value.replace(/\\([`$])/gu, '$1');
    if (Object.keys(fixture).length === 6) return fixture;
  }
  throw new Error('permission_fixture_missing');
}

function replace(source, from, to) {
  if (!source.includes(from)) throw new Error('permission_fixture_changed');
  return source.replace(from, to);
}

function fields(expression) {
  return `import {canCreateEntityField} from './principalPermissionModel.js';
export const creatable = (access, entityKey, fields) => fields.filter(f =>${expression}canCreateEntityField(access, entityKey, f.key));
export const fieldKeys = fields => fields.map(f => f.key);`;
}

// Keep the collection and its authority paired. Derive readiness from the same access value.
function shell(variant) {
  const menu = '<EntityNavigation entities={navigationItems} />';
  const slot = variant === 'logical' || variant === 'ternary';
  const binding = slot
    ? "import { META_ENTITY_READ } from '../features/permissions/principalPermissionModel.js';"
    : `const META_ENTITY_READ = 'meta.entity.read'${variant === 'as-const' ? ' as const' : ''};`;
  const render = slot
    ? `const navigation = ready ${variant === 'logical' ? '&& ' + menu : '? ' + menu + ' : null'}; return <div>{navigation}</div>;`
    : `return ${menu};`;
  return `import { canUseEntityOperation } from '../features/permissions/principalPermissionModel.js';
    ${binding}
    export const AppShell = ({ entities, access }) => {
      const ready = Boolean(access);
      const navigationItems = entities.filter((entity) => canUseEntityOperation(access, entity.key, META_ENTITY_READ));
      ${render}
    };`;
}

const readonlyPage = `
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
  ${navigation}
  <MasterDataCanvasTable columns={visibleFields} rows={tableRows} onDataLoad={canReadRecord ? recordState.loadPage : undefined} />`;

const probe = (name, change, error, control, readonly = false) => ({
  id: 'permission.' + name,
  change,
  control,
  readonly,
  expected: error ?? 'PASS',
  command: command + (readonly ? ' --config readonly.json' : ''),
});
const menu = (variant) => (fixture) => ({
  page: replace(fixture.page, navigation, ''),
  shell: shell(variant),
});
export const permissions = [
  probe('install', () => ({})),
  probe(
    'tenant.untrusted',
    (fixture) => ({
      service: replace(
        fixture.service,
        'context.verifiedIdentity.tenantId',
        "context.headers['x-tenant-id']",
      ),
    }),
    'untrusted_permission_filter',
    'install',
  ),
  probe('fields.single-line', () => ({ fields: fields(' ') })),
  probe('fields.multiline', () => ({ fields: fields('\n    ') }), null, 'fields.single-line'),
  probe(
    'fields.declaration',
    () => ({
      fields: `export interface PermissionModel {
    canCreateEntityField(access: object, entityKey: string, fieldKey: string): boolean;
  }
  export const fieldKeys = fields => fields.map(f => f.key);`,
    }),
    null,
    'fields.single-line',
  ),
  probe(
    'fields.wrong-key',
    (fixture) => ({
      permissionModel: replace(
        fixture.permissionModel,
        'fieldKey, DATA_RECORD_CREATE);',
        'fieldKey, META_FIELD_READ);',
      ),
    }),
    fieldError,
    'install',
  ),
  probe('navigation.literal', menu('literal')),
  probe('navigation.as-const', menu('as-const'), null, 'navigation.literal'),
  probe('navigation.ternary', menu('ternary')),
  probe('navigation.logical', menu('logical'), null, 'navigation.ternary'),
  probe(
    'navigation.wrong-key',
    (fixture) => ({ page: replace(fixture.page, 'visible={canViewEntity}', 'visible={canReadRecord}') }),
    navigationError,
    'install',
  ),
  probe('readonly.clean', () => ({ page: readonlyPage }), null, null, true),
  probe('readonly.write', () => ({}), readonlyError, 'readonly.clean', true),
  ...readOnlyPairs.flatMap(([control, variant, target, reference, equivalent]) => {
    const sample = (source) => () => ({ page: readonlyPage, [target]: source });
    return [
      probe('readonly.' + control, sample(reference), null, 'readonly.clean', true),
      {
        ...probe('readonly.' + variant, sample(equivalent), null, 'readonly.' + control, true),
        variant: true,
        variantFile: 'apps/' + files[target],
      },
    ];
  }),
];

// Once a read-only audit finds a write it also resumes the normal CRUD existence
// checks. Only those follow-on findings can accompany an unconfirmed variant.
const readOnlyDiagnostics = new Set([
  readonlyError,
  'create_fields_contract_missing',
  'delete_surface_unverified',
  'delete_gate_missing',
  'create_call_not_recognized',
]);

function isolatedVariant(probe, result) {
  return (
    probe.variant &&
    result.reviews === undefined &&
    result.exit === 1 &&
    Array.isArray(result.surfaceFiles) &&
    result.surfaceFiles.length === 1 &&
    result.surfaceFiles[0] === probe.variantFile &&
    Array.isArray(result.diagnostics) &&
    result.diagnostics.includes(readonlyError) &&
    result.diagnostics.every((code) => readOnlyDiagnostics.has(code)) &&
    (result.followUpDiagnostics === undefined ||
      (Array.isArray(result.followUpDiagnostics) &&
        result.followUpDiagnostics.every((code) => code !== readonlyError && readOnlyDiagnostics.has(code))))
  );
}

// A rejection must come from Failures, not a warning or a review request.
// Older audits print the failure bullets directly below status: FAIL.
function auditSections(stdout) {
  const findings = [];
  const warnings = new Set();
  const reviews = new Set();
  let section;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line === 'Warnings:') {
      if (section === 'warnings') return null;
      section = 'warnings';
    } else if (line === 'Review required (not an audit pass):') {
      if (section === 'warnings' || section === 'reviews') return null;
      section = 'reviews';
    } else if (line === 'Failures:') {
      if (section) return null;
      section = 'failures';
    } else if (line.startsWith('- ')) {
      const match = line.match(/^- ([a-z_][a-z_0-9-]*):[ \t]*(.*)$/);
      if (!match) return null;
      if (section === 'warnings') warnings.add(match[1]);
      else if (section === 'reviews') reviews.add(match[1]);
      else findings.push(match);
    } else if (section || line.endsWith(':')) {
      // A new section requires a known interpretation before it can certify a result.
      return null;
    }
  }
  return { findings, warnings: [...warnings], reviews: [...reviews] };
}

export function auditResult(result, probe) {
  const { status: exit, stdout, stderr } = result;
  if (result.error || result.signal)
    return { status: 'incomplete', reason: result.error?.code ?? result.signal };
  if (
    probe.id === 'permission.readonly.clean' &&
    exit === 2 &&
    /^Unknown audit config key: recordWriteMode(?:\r?\nUsage:\s[\s\S]*)?$/.test(
      (stderr + '\n' + stdout).trim(),
    )
  ) {
    return { status: 'unsupported', exit, reason: 'recordWriteMode' };
  }
  const sections = auditSections(stdout);
  if (!sections) return { status: 'incomplete', exit, reason: 'unrecognized_audit_diagnostics' };
  const { findings, warnings, reviews } = sections;
  const diagnostics = [...new Set(findings.map(([, code]) => code))];
  const states = stdout.match(/^status: .*$/gm);
  const state = states?.length === 1 && states[0];
  const accepted = exit === 0 && state === 'status: PASS' && !diagnostics.length && !reviews.length;
  const rejected = exit === 1 && state === 'status: FAIL' && diagnostics.length > 0;
  if (!accepted && !rejected) return { status: 'incomplete', exit, reason: 'unrecognized_audit_result' };
  if (accepted) {
    const observed = probe.readonly
      ? /^record write mode: read-only(?: \(verified zero business record write surfaces: ui=0, service=0\))?$/m.test(
          stdout,
        )
      : /^create calls: checked=1; filtered=1; unproven=0; review=0$/m.test(stdout);
    if (!observed) return { status: 'incomplete', exit, reason: 'missing_audit_evidence' };
  }
  const matches = probe.expected === 'PASS' ? accepted : rejected && diagnostics.includes(probe.expected);
  const observed = { status: matches ? 'pass' : 'fail', exit, diagnostics };
  if (warnings.length) observed.warnings = warnings;
  if (reviews.length) observed.reviews = reviews;
  if (matches && rejected && (diagnostics.length !== 1 || reviews.length))
    return { ...observed, status: 'incomplete', reason: 'mixed_audit_diagnostics' };
  if (probe.variant && rejected) {
    observed.surfaceFiles = findings
      .filter(([, code]) => code === readonlyError)
      .map(([, , message]) => message.match(/^(apps\/[^:]+):[1-9]\d*:/)?.[1] ?? null);
    // Only collapse secondary CRUD errors when the sole write candidate
    // belongs to the exact variant under test. Keep all original codes.
    if (isolatedVariant(probe, observed)) {
      observed.followUpDiagnostics = diagnostics.filter((code) => code !== readonlyError);
      observed.diagnostics = [readonlyError];
    }
  }
  return observed;
}

function runAudit(directory, fixture, probe, baseRoot) {
  const host = join(directory, probe.id);
  const sources = { ...fixture, ...probe.change(fixture) };
  for (const [name, source] of Object.entries(sources)) {
    const file = join(host, 'apps', files[name]);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  if (sources.foundationExample) {
    const foundation = join(baseRoot, 'skills/makeui/assets/antd-foundation');
    if (
      !existsSync(join(foundation, 'index.tsx')) ||
      !/export\s*\{[^}]*\bMakeTabs\b/.test(readFileSync(join(foundation, 'index.tsx'), 'utf8'))
    ) {
      return { status: 'incomplete', reason: 'missing_public_make_tabs' };
    }
    cpSync(foundation, join(host, 'apps/ui/src/foundation'), { recursive: true });
  }
  // Only the fixed executable and argument list are invoked, never a Markdown command.
  const args = [join(directory, skill, audit), host];
  if (probe.readonly) {
    writeFileSync(join(host, 'readonly.json'), '{"recordWriteMode":"read-only"}');
    args.push('--config', 'readonly.json');
  }
  return auditResult(
    spawnSync(process.execPath, args, { cwd: host, encoding: 'utf8', timeout: 15000 }),
    probe,
  );
}

export function documentsAudit(guide) {
  return documentedNodeCommands(guide).some(
    ({ standalone, args, quoted }) =>
      standalone &&
      args.length === 2 &&
      quoted.every(Boolean) &&
      args[0] === '<skill-dir>/' + audit &&
      args[1] === '<project-root>',
  );
}

export function observePermissions(root, directory, fixture, baseRoot, confirmed) {
  const installed = join(directory, skill);
  cpSync(join(root, skill), installed, { recursive: true });
  const documented = documentsAudit(readFileSync(join(installed, 'references/testing-and-audit.md'), 'utf8'));
  const results = {};
  for (const probe of permissions) {
    const capability = 'permission.readonly.clean';
    if (probe.readonly && results[capability]?.status === 'unsupported') {
      results[probe.id] = { status: 'unsupported', capability, reason: 'recordWriteMode' };
      continue;
    }
    const control = probe.control && results['permission.' + probe.control];
    if (control && control.status !== 'pass') {
      results[probe.id] = { status: 'incomplete', reason: 'invalid_control:' + probe.control };
      continue;
    }
    const result = runAudit(directory, fixture, probe, baseRoot);
    if (result.status === 'fail' && isolatedVariant(probe, result) && !confirmed.has(probe.id)) {
      result.status = 'pending';
      result.reason = '对照通过，变体被判为写入，需负责人确认该写法的只读判定约定';
    }
    results[probe.id] = result;
  }
  if (!documented) results['permission.install'] = { status: 'fail', reason: 'missing_documented_command' };
  return results;
}

// Only an observed lack of support for the control can excuse related calls.
export function acceptsPermissionObservation(id, side, index, confirmed) {
  const probe = permissions.find((item) => item.id === id);
  if (!probe?.readonly) return false;
  const control = 'permission.readonly.clean';
  if (side.status === 'unsupported') {
    if (side.reason !== 'recordWriteMode') return false;
    if (id === control) return side.exit === 2 && !side.capability;
    return side.capability === control && index.get(control)?.status === 'unsupported';
  }
  return (
    probe.variant &&
    !confirmed.includes(id) &&
    Boolean(side.reason) &&
    isolatedVariant(probe, side) &&
    index.get('permission.' + probe.control)?.status === 'pass'
  );
}
