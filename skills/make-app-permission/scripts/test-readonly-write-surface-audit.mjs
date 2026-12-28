#!/usr/bin/env node
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  auditReadOnlyWriteSurface,
  auditServiceReadOnlySurface,
  auditUiReadOnlySurface,
  isBusinessRecordWritePath,
} from './readonly-write-surface-audit.mjs';

test('isBusinessRecordWritePath aligns with Service and Approval route contracts (P1-02, P2-01)', () => {
  for (const [method, routePath] of [
    ['POST', '/api/make/app/entities/:entityKey/records'],
    ['POST', '/api/make/app/entities/auth/records'],
    ['POST', '/api/make/app/entities/:entityKey/records/bulk'],
    ['POST', '/api/make/app/entities/:entityKey/records/:recordID/files/:fieldKey'],
    ['POST', '/api/make/app/entities/:entityKey/record-write-permission'],
    ['POST', '/api/make/app/files/pre-upload'],
    ['PATCH', '/api/make/app/entities/:entityKey/records/:recordID'],
    ['PATCH', '/api/make/app/entities/:entityKey/records/:recordID/cells/:fieldKey'],
    ['PATCH', '/api/make/app/entities/:entityKey/records/:recordID/lookup-relations'],
    ['PUT', '/api/make/app/entities/:entityKey/records/:recordID'],
    ['DELETE', '/api/make/app/entities/:entityKey/records/:recordID'],
    ['DELETE', '/api/make/app/entities/:entityKey/records/:recordID/files/:fieldKey'],
    // Approval contract write routes
    ['POST', '/api/entities/:entityKey/bpm-submit'],
    ['POST', '/api/make/app/entities/:entityKey/bpm-submit'],
    ['POST', '/api/entities/:entityKey/bpm-files/:fieldKey'],
    ['POST', '/api/entities/:entityKey/records/:recordID/bpm-start'],
    ['POST', '/api/entities/:entityKey/records/:recordID/bpm-withdraw'],
    ['POST', '/api/bpm/tasks/actions'],
    ['POST', '/api/bpm/tasks/:processInstanceId/:taskId/files/:fieldKey'],
    ['POST', '/api/make/app/bpm/process-submit'],
  ]) {
    assert.equal(isBusinessRecordWritePath(method, routePath), true, `${method} ${routePath} must be flagged as write`);
  }

  for (const [method, routePath] of [
    ['GET', '/api/make/app/entities/:entityKey/records'],
    ['GET', '/api/make/app/entities/:entityKey/records/:recordID'],
    ['POST', '/api/make/app/entities/:entityKey/records/query'],
    ['POST', '/api/make/app/entities/:entityKey/records/search'],
    ['POST', '/api/make/app/entities/:entityKey/records/aggregate'],
    ['POST', '/api/make/app/entities/:entityKey/records/groups'],
    ['POST', '/api/make/app/principal/permission'],
    ['POST', '/api/make/iam/v1/principal/permission'],
    ['POST', '/api/make/auth/logout'],
    ['POST', '/api/make/oauth/callback'],
    ['POST', '/api/make/app/agent/v1/session'],
    ['POST', '/api/make/app/agent/v1/session/message'],
    ['PATCH', '/api/make/app/entities/:entityKey/preset'],
    ['POST', '/api/make/app/analytics/summary'],
    // Approval contract read-only POST queries
    ['POST', '/api/bpm/entity-definitions/query'],
    ['POST', '/api/bpm/tasks/form'],
    ['POST', '/api/bpm/tasks/lookup-options'],
    ['POST', '/api/bpm/tasks/query'],
    ['POST', '/api/bpm/tasks/detail'],
    ['POST', '/api/bpm/process/form'],
    ['POST', '/api/bpm/process/query'],
    ['POST', '/api/bpm/process/detail'],
    ['POST', '/api/bpm/timeline/query'],
    ['DELETE', 'record-id-key'],
  ]) {
    assert.equal(isBusinessRecordWritePath(method, routePath), false, `${method} ${routePath} must not be flagged`);
  }
});

test('clean read-only Service with Agent, Preset, Auth, IAM, TS complex types, Map.delete, and .route() passes', () => {
  const serviceEntries = [
    {
      file: 'apps/service/src/make-client/request.ts',
      source: `
        export type MakeServiceTarget =
          | "MakeService.GetResource"
          | "MakeService.ListResources"
          | "MakeService.CreateResource"
          | "MakeService.UpdateResource"
          | "MakeService.DeleteResource";
        export type Nested<T extends Map<string, unknown>> = "MakeService.DeleteResource";
        export interface GatewayOptions {
          target?: "MakeService.CreateResource" | "MakeService.GetResource";
        }
        export function requestHelper(target: "MakeService.GetResource" | "MakeService.CreateResource") {
          return target;
        }
        const activeControllers = new Map<string, AbortController>();
        const records = new Map<string, unknown>();
        export function cleanup(id: string, headers: Headers) {
          activeControllers.delete(id);
          records.delete(id);
          headers.delete("authorization");
        }
      `,
    },
    {
      file: 'apps/service/src/make-client/combined.ts',
      source: `
        // Same file legitimately reads /data/v1/record AND updates /preset/v1/entity (P1-03 false-positive regression)
        export async function listRecords(gateway, context, entityKey) {
          return gateway.requestJson<MakeRecord[]>(context, "/data/v1/record", {
            method: "POST",
            target: "MakeService.ListResources",
            body: { entityKey },
          });
        }
        export async function savePreset(gateway, context, body) {
          return gateway.requestJson(context, "/preset/v1/entity", {
            method: "POST",
            target: "MakeService.UpdateResource",
            body,
          });
        }
      `,
    },
    {
      file: 'apps/service/src/routes/assistant.ts',
      source: `
        import { createMakeAgentProxyMiddleware } from "@qfei-design/make-ai-assistant/server";
        export function mountAssistant(app) {
          app.use("/api/make/app/agent/v1", createMakeAgentProxyMiddleware({
            upstreamTarget: "MakeService.CreateResource",
          }));
        }
      `,
    },
    {
      file: 'apps/service/src/app.ts',
      source: `
        export function createApp(app, deps) {
          // Never add app.post("/api/make/app/entities/:entityKey/records") here.
          app.get("/api/make/app/principal/permission", deps.getPermission);
          app.get("/api/make/app/schema", deps.getSchema);
          app.route("/api/make/app/entities/:entityKey/records").get(deps.listRecords);
          app.post("/api/make/auth/logout", deps.logout);
          app.post("/api/bpm/process/query", deps.listProcesses);
          app.post("/api/bpm/process/form", deps.getProcessForm);
          app.post("/api/bpm/process/detail", deps.getProcessDetail);
          app.patch("/api/make/app/entities/:entityKey/preset", deps.savePreset);
        }
      `,
    },
  ];
  const res = auditServiceReadOnlySurface(serviceEntries);
  assert.deepEqual(res.findings, []);
  assert.deepEqual(res.unproven, []);
});

test('Service write surfaces are rejected across P1-01..P1-05 and P2-01 cases', () => {
  for (const [label, entries] of [
    ['express POST records', [{ file: 'apps/service/src/app.ts', source: `app.post('/api/make/app/entities/:entityKey/records', createHandler);` }]],
    ['entity named auth POST records (P2-01)', [{ file: 'apps/service/src/app.ts', source: `app.post('/api/make/app/entities/auth/records', save);` }]],
    ['typed const URL (P1-01)', [{ file: 'apps/service/src/app.ts', source: `const URL: string = '/api/make/app/entities/:entityKey/records'; app.post(URL, save);` }]],
    ['const as const (P1-04)', [{ file: 'apps/service/src/app.ts', source: `const P = '/records' as const; app.post(P, h);` }]],
    ['semicolonless const (P1-04)', [{ file: 'apps/service/src/app.ts', source: `const P = '/records'\napp.post(P, h)` }]],
    ['template BASE interpolation (P1-04)', [{ file: 'apps/service/src/app.ts', source: "const BASE = '/api/make/app/entities/:entityKey/records'; app.patch(`${BASE}/:id`, h);" }]],
    ['shadowed inner const does not clobber outer P (P1-04)', [{ file: 'apps/service/src/app.ts', source: `const P = '/records'; function mountOther() { const P = '/login'; } app.post(P, save);` }]],
    ['fastify.register with prefix (P1-04)', [
      { file: 'apps/service/src/app.ts', source: `import { child } from './routes/child.js'; fastify.register(child, { prefix: '/records' });` },
      { file: 'apps/service/src/routes/child.ts', source: `export function child(r) { r.post('/', save); }` },
    ]],
    ['Hono app.on (P1-04)', [{ file: 'apps/service/src/app.ts', source: `app.on('POST', '/records', h);` }]],
    ['raw HTTP req.method dispatch (P1-04)', [{ file: 'apps/service/src/app.ts', source: `if (req.method === 'POST' && req.url === '/records') save(req);` }]],
    ['sub-router cells patch (P1-04)', [
      { file: 'apps/service/src/app.ts', source: `import { r } from './routes/r.js'; app.use('/records', r);` },
      { file: 'apps/service/src/routes/r.ts', source: `export const r = Router(); r.patch('/:id/cells/:field', save);` },
    ]],
    ['sub-router beside auth route in same file (P1-04)', [
      { file: 'apps/service/src/app.ts', source: `const r = Router(); app.use('/records', r); r.post('/', save); app.use('/auth', login);` },
    ]],
    ['approval bpm-submit write route (P1-02)', [{ file: 'apps/service/src/app.ts', source: `app.post('/api/entities/:entityKey/bpm-submit', submit);` }]],
    ['approval tasks/actions write route (P1-02)', [{ file: 'apps/service/src/app.ts', source: `app.post('/api/bpm/tasks/actions', act);` }]],
    ['call-level Agent isolation blocks DATA_PATH write (P1-03)', [{ file: 'apps/service/src/app.ts', source: `app.use('/agent/v1', proxy); gateway.fetchRaw(ctx, DATA_PATH, { target: 'MakeService.CreateResource', body });` }]],
    ['call-level Preset isolation blocks DATA_PATH write (P1-03)', [{ file: 'apps/service/src/app.ts', source: `app.patch('/entities/:key/preset', savePreset); gateway.fetchRaw(ctx, DATA_PATH, { target: 'MakeService.UpdateResource' });` }]],
    ['Make Data Target enum hint (P1-05)', [{ file: 'apps/service/src/make-client/files.ts', source: `gateway.fetchRaw(ctx, '/data/v1/file', { target: Target.CreateResource });` }]],
    ['official adapter methods deleteRecords/uploadFiles/deleteFile (P1-05)', [{ file: 'apps/service/src/app.ts', source: `await repo.deleteRecords(entityKey, ids); await repo.uploadFiles(entityKey, id, fieldKey, files); await repo.deleteFile(entityKey, id, fieldKey, file);` }]],
    ['NS.readonly does not swallow next statement (P2-01)', [{ file: 'apps/service/src/make-client/records.ts', source: `type X = NS.readonly\nrecords.create(data);` }]],
    ['Workflow bpm-process-submit', [{ file: 'apps/service/src/routes/bpm.ts', source: `gateway.fetchRaw(ctx, '/workflow/v1/bpm-process-submit', { method: 'POST', body });` }]],
    // Round 3 regressions (R1, R2, R3):
    ['string concat route path (R1)', [{ file: 'apps/service/src/app.ts', source: `app.post('/api/make/app' + '/entities/order/records', save);` }]],
    ['fastify.route with const method (R1)', [{ file: 'apps/service/src/app.ts', source: `const method = 'POST'; fastify.route({ method, url: '/records', handler: save });` }]],
    ['Hono app.on with const method (R1)', [{ file: 'apps/service/src/app.ts', source: `const M = 'POST'; app.on(M, '/records', save);` }]],
    ['local Map in sibling function does not hide records.create (R2)', [{ file: 'apps/service/src/app.ts', source: `function cache() { const records = new Map(); } function save(records) { records.create(data); }` }]],
    ['records.delete(id) is caught when not local Map/Set (R2)', [{ file: 'apps/service/src/app.ts', source: `export async function del(records, id) { return records.delete(id); }` }]],
    ['assistant.request pointing to /data/v1/record is NOT exempted by receiver name (R3)', [{ file: 'apps/service/src/app.ts', source: `assistant.request('/data/v1/record', { method: 'POST', target: 'MakeService.CreateResource' });` }]],
    ['trailing spread overrides GetResource with CreateResource (R3)', [{ file: 'apps/service/src/make-client/records.ts', source: `gateway.fetchRaw(ctx, '/data/v1/record', { target: 'MakeService.GetResource', ...{ target: 'MakeService.CreateResource' } });` }]],
    ['trailing spread overrides GET with POST (R3)', [{ file: 'apps/service/src/app.ts', source: `fetch('/records', { method: 'GET', ...{ method: 'POST' } });` }]],
    ['post-declaration options mutation to POST (R3)', [{ file: 'apps/service/src/app.ts', source: `const options = { method: 'GET' }; options.method = 'POST'; fetch('/records', options);` }]],
    // Round 4 regressions (P1-01..P1-04):
    ['Fastify local named plugin mount (R3/P1-01)', [{ file: 'apps/service/src/app.ts', source: `async function routes(r) { r.post('/', save); }\nfastify.register(routes, { prefix: '/records' });` }]],
    ['Fastify inline async plugin mount (R3/P1-01)', [{ file: 'apps/service/src/app.ts', source: `fastify.register(async (r) => { r.post('/', save); }, { prefix: '/records' });` }]],
    ['Gateway fetchRaw with local object ctx={} and PATCH /data/v1/record (R3/P1-02)', [{ file: 'apps/service/src/make-client/records.ts', source: `const ctx = {}; gateway.fetchRaw(ctx, '/data/v1/record', { method: 'PATCH' });` }]],
    ['Gateway fetchRaw with local object ctx={} and POST /records (R3/P1-02)', [{ file: 'apps/service/src/app.ts', source: `const ctx = {}; gateway.fetchRaw(ctx, '/records', { method: 'POST' });` }]],
    ['conditional GET override does not erase initial POST (R3/P1-03)', [{ file: 'apps/service/src/app.ts', source: `const options = { method: 'POST' }; if (read) { options.method = 'GET'; } fetch('/records', options);` }]],
    ['uncalled inner function GET override does not erase outer POST (R3/P1-03)', [{ file: 'apps/service/src/app.ts', source: `const opts = { method: 'POST' }; function read() { opts.method = 'GET'; } fetch('/records', opts);` }]],
    ['aliased options object mutation to POST (R3/P1-03)', [{ file: 'apps/service/src/app.ts', source: `const opts = { method: 'GET' }; const alias = opts; alias.method = 'POST'; fetch('/records', opts);` }]],
    ['destructured param alias shadows outer Map for records.delete (R3/P1-04)', [{ file: 'apps/service/src/app.ts', source: `const records = new Map(); function save({ repo: records }) { records.delete(id); }` }]],
    // Round 5 regressions (P1-B, P1-C, P1-D, P1-E):
    ['rebound alias GET does not erase initial POST (R4/P1-B)', [{ file: 'apps/service/src/app.ts', source: `const opts = { method: 'POST' }; let alias = opts; alias = {}; alias.method = 'GET'; fetch('/records', opts);` }]],
    ['braceless multiline if GET does not erase initial POST (R4/P1-B)', [{ file: 'apps/service/src/app.ts', source: `const opts = { method: 'POST' };\nif (read)\n  opts.method = 'GET';\nfetch('/records', opts);` }]],
    ['Gateway fetchRaw 3-arg ignores ctx.url=/auth/logout (R4/P1-C)', [{ file: 'apps/service/src/app.ts', source: `const ctx = { url: '/auth/logout' }; gateway.fetchRaw(ctx, '/records', { method: 'POST' });` }]],
    ['local destructuring shadows outer Map for records.delete (R4/P1-D)', [{ file: 'apps/service/src/app.ts', source: `const records = new Map(); function save(opts) { const { repo: records } = opts; records.delete(id); }` }]],
    ['Fastify multi-branch options.prefix retains /records write (R4/P1-E)', [{ file: 'apps/service/src/app.ts', source: `async function routes(r) { r.post('/', save); }\nconst options = { prefix: '/records' };\nif (auth) { options.prefix = '/auth'; }\nfastify.register(routes, options);` }]],
  ]) {
    const res = auditServiceReadOnlySurface(entries);
    assert.ok(res.findings.length > 0, `${label}: expected WRITE_FOUND finding`);
  }
});

test('unresolved Service write candidates produce UNPROVEN (never VERIFIED_READ_ONLY)', () => {
  for (const [label, entries] of [
    ['unresolved route path variable', [{ file: 'apps/service/src/app.ts', source: `app.post(EXTERNAL_ROUTE, saveHandler);` }]],
    ['unresolved Make Data target options', [{ file: 'apps/service/src/make-client/records.ts', source: `gateway.fetchRaw(ctx, '/data/v1/record', dynamicOptions);` }]],
    ['unresolved raw HTTP POST handler', [{ file: 'apps/service/src/server.ts', source: `if (req.method === 'POST') handleDynamic(req, res);` }]],
    ['unresolved fetch POST URL (R1)', [{ file: 'apps/service/src/app.ts', source: `fetch(DATA_PATH, { method: 'POST', headers });` }]],
    ['unresolved gateway.fetchRaw URL + opts (R1)', [{ file: 'apps/service/src/app.ts', source: `gateway.fetchRaw(ctx, DATA_PATH, opts);` }]],
    ['parameter shadows outer auth const route (R2)', [{ file: 'apps/service/src/app.ts', source: `const P = '/auth/logout'; function mount(P) { app.post(P, save); }` }]],
    ['destructured param alias shadows outer auth const route (R3/P1-04)', [{ file: 'apps/service/src/app.ts', source: `const P = '/auth/logout'; function mount({ path: P }) { app.post(P, save); }` }]],
    ['Gateway fetchRaw with local ctx={} and unresolved DATA_PATH + opts (R3/P1-02)', [{ file: 'apps/service/src/app.ts', source: `const ctx = {}; gateway.fetchRaw(ctx, DATA_PATH, opts);` }]],
    ['Fastify register with unresolved external plugin on /records prefix (R3/P1-01)', [{ file: 'apps/service/src/app.ts', source: `fastify.register(externalPlugin, { prefix: '/records' });` }]],
    // Round 5 regressions (P1-A, P1-C, P1-D, P1-E):
    ['trailing unresolved spread in X-Make-Target headers (R4/P1-A)', [{ file: 'apps/service/src/app.ts', source: `function send(extra) { fetch('/data/v1/record', { method: 'POST', headers: { 'X-Make-Target': 'MakeService.GetResource', ...extra } }); }` }]],
    ['conditional return inside startsWith guard block (R4/P1-C)', [{ file: 'apps/service/src/app.ts', source: `function send(req, strict) { if (!req.url.startsWith('/agent/v1/')) { if (strict) return; } fetch(req.url, { method: 'POST' }); }` }]],
    ['reassigned req.url after startsWith guard (R4/P1-C)', [{ file: 'apps/service/src/app.ts', source: `function send(req) { if (!req.url.startsWith('/agent/v1/')) return; req.url = '/records'; fetch(req.url, { method: 'POST' }); }` }]],
    ['local destructuring shadows outer auth const route (R4/P1-D)', [{ file: 'apps/service/src/app.ts', source: `const P = '/auth/logout'; function mount(opts) { const { path: P } = opts; app.post(P, save); }` }]],
    ['mounted Fastify plugin param r with unresolved suffix route (R4/P1-E)', [{ file: 'apps/service/src/app.ts', source: `async function routes(r) { r.post(suffix, save); }\nfastify.register(routes, { prefix: '/records' });` }]],
  ]) {
    const res = auditServiceReadOnlySurface(entries);
    assert.equal(res.findings.length, 0, `${label}: should not claim definite write`);
    assert.ok(res.unproven.length > 0, `${label}: expected UNPROVEN candidate`);
  }
});

test('clean read-only UI with generic UI components, inline type imports, Agent POST, and Preset PATCH passes', () => {
  const uiEntries = [
    {
      file: 'apps/ui/src/lib/service-api/client.ts',
      source: `
        export const createServiceApi = (auth) => ({
          loadPermission: () => auth.api.get('/app/principal/permission'),
          loadSchema: () => auth.api.get('/app/schema'),
          listRecords: (entityKey) => auth.api.get(\`/app/entities/\${entityKey}/records\`),
          getRecord: (entityKey, id) => auth.api.get(\`/app/entities/\${entityKey}/records/\${id}\`),
          savePreset: (entityKey, body) => auth.api.patch(\`/app/entities/\${entityKey}/preset\`, body),
          askAssistant: (body) => auth.api.post('/app/agent/v1/session/message', body),
          queryProcess: (body) => auth.api.post('/api/bpm/process/query', body),
          logout: () => auth.api.post('/auth/logout'),
        });
      `,
    },
    {
      file: 'apps/ui/src/pages/ObjectPage.tsx',
      source: `
        import type { ActionBarProps } from '@qfei-design/make-app-actions';
        import { type RecordActionConfig } from '@qfei-design/make-app-actions';
        export function ObjectPage({ rows, fields, removeFilter, renamePreset }) {
          const params = new URLSearchParams();
          params.delete('record');
          return (
            <>
              <FilterChip onDelete={removeFilter} />
              <PresetDialog onEdit={renamePreset} />
              <RecordTable fields={fields} rows={rows} onCreate={undefined} onEdit={false} />
            </>
          );
        }
      `,
    },
  ];
  const res = auditUiReadOnlySurface(uiEntries);
  assert.deepEqual(res.findings, []);
  assert.deepEqual(res.unproven, []);
});

test('UI write surfaces are rejected across P1-01, P1-02, P1-05 cases', () => {
  for (const [label, source] of [
    ['generic auth.api.post<Order> (P1-01)', `auth.api.post<Order>('/app/entities/order/records', body);`],
    ['UI bpm-submit POST (P1-02)', `api.post('/api/entities/order/bpm-submit', body);`],
    ['fetch with local options var (P1-05)', `const options = { method: 'POST' }; fetch('/records', options);`],
    ['aliased mutation import (P1-05)', `import { createRecord as save } from './api'; save(body);`],
    ['JSX spread with onCellEditCommit (P1-05)', `const props = { onCellEditCommit: save }; export const P = () => <CanvasTable {...props} />;`],
    ['generic JSX <CanvasTable<Order>> (P1-05)', `export const P = () => <CanvasTable<Order> onCellEditCommit={save} />;`],
    ['dynamic import make-app-actions (P1-05)', `async function load() { return import('@qfei-design/make-app-actions'); }`],
    ['mixed type and value import make-app-actions', `import { type Props, RecordSelectionActionBar } from '@qfei-design/make-app-actions';`],
    ['CanvasTable edit:end listener (P1-05)', `table.on('edit:end', handleCommit);`],
    ['CanvasTable customEdit handler (P1-05)', `const config = { customEdit: openEditor };`],
    ['CanvasTable editType custom (P1-05)', `const col = { key: 'title', editType: 'custom' };`],
    ['CanvasTable setCellData (P1-05)', `tableRef.current.setCellData(rowKey, 'title', next);`],
    ['UI direct Make Data write fetch (P1-05)', `fetch('/api/make/data/v1/record', { method: 'POST', headers: { 'X-Make-Target': 'MakeService.CreateResource' } });`],
    // Round 3 regressions (R1, R3, R4):
    ['optional chaining auth.api.post?. (R1)', `auth.api.post?.('/records', body);`],
    ['nested JSX spread containing onCellEditCommit (R4)', `const props = { ...{ onCellEditCommit: save } }; export const P = () => <CanvasTable {...props} />;`],
    ['side-effect import make-app-actions (R4)', `import '@qfei-design/make-app-actions';`],
    ['CommonJS require make-app-actions (R4)', `const actions = require('@qfei-design/make-app-actions');`],
    ['UI fetch trailing spread overrides GET with POST (R3)', `fetch('/records', { method: 'GET', ...{ method: 'POST' } });`],
    ['UI fetch mutated local options (R3)', `const opts = { method: 'GET' }; opts.method = 'POST'; fetch('/records', opts);`],
    // Round 4 regressions (P1-03, P1-05, P2-04):
    ['UI conditional GET override does not erase POST (R3/P1-03)', `const options = { method: 'POST' }; if (read) { options.method = 'GET'; } fetch('/records', options);`],
    ['UI CanvasTable nested shorthand method onCellEditCommit (R3/P1-05)', `const props = { ...{ onCellEditCommit(value) { save(value); } } }; export const P = () => <CanvasTable {...props} />;`],
    ['UI CanvasTable static computed prop onCellEditCommit (R3/P1-05)', `const props = { ['onCellEditCommit']: save }; export const P = () => <CanvasTable {...props} />;`],
    ['UI destructured table setRowData mutation (R3/P2-04)', `const { setRowData } = table; setRowData(rows);`],
    // Round 5 regressions (P1-B, P1-F, P2-C):
    ['UI braceless multiline if does not disable onCellEditCommit (R4/P1-B)', `const props = { onCellEditCommit: save };\nif (read)\n  props.onCellEditCommit = undefined;\nexport const P = () => <CanvasTable {...props} />;`],
    ['UI Object.assign with conditional patch does not disable onCellEditCommit (R4/P1-B)', `const props = { onCellEditCommit: save }; const patch = {}; if (read) { patch.onCellEditCommit = undefined; } Object.assign(props, patch); export const P = () => <CanvasTable {...props} />;`],
    ['UI CanvasTable async computed method onCellEditCommit (R4/P1-F)', `const props = { async ['onCellEditCommit'](value) { save(value); } }; export const P = () => <CanvasTable {...props} />;`],
    ['UI CanvasTable getter onCellEditCommit (R4/P1-F)', `const props = { get onCellEditCommit() { return save; } }; export const P = () => <CanvasTable {...props} />;`],
    ['UI inner destructured setRowData shadows outer React useState setter (R4/P2-C)', `const [rows, setRowData] = useState([]); function save() { const { setRowData } = table; setRowData(rows); }`],
    ['UI renamed destructuring setRowData: commit (R4/P2-C)', `const { setRowData: commit } = table; commit(rows);`],
  ]) {
    const res = auditUiReadOnlySurface([{ file: 'apps/ui/src/pages/ObjectPage.tsx', source }]);
    assert.ok(res.findings.length > 0, `${label}: expected UI WRITE_FOUND finding`);
  }
});

test('unresolved UI write candidates produce UNPROVEN (P1-01, P1-05)', () => {
  for (const [label, source] of [
    ['unresolved JSX spread on CanvasTable', `export const P = ({ externalProps }) => <CanvasTable {...externalProps} />;`],
    ['nested unresolved JSX spread on CanvasTable (R4)', `export const P = ({ externalProps }) => { const props = { ...externalProps }; return <CanvasTable {...props} />; };`],
    ['unresolved URL in auth.api.post', `auth.api.post(EXTERNAL_ENDPOINT, body);`],
    ['unresolved options in fetch to /records', `fetch('/api/make/app/entities/order/records', externalOpts);`],
    ['conjunctive startsWith && strict guard cannot prove /agent/v1 (R3/P1-02)', `function send(req, strict) { if (!req.url.startsWith('/agent/v1/') && strict) return; fetch(req.url, { method: 'POST' }); }`],
    ['CanvasTable dynamic computed key in spread props (R3/P1-05)', `const props = { [dynamicKey]: save }; export const P = () => <CanvasTable {...props} />;`],
    ['UI trailing unresolved spread in X-Make-Target headers (R4/P1-A)', `function send(extra) { fetch('/data/v1/record', { method: 'POST', headers: { 'X-Make-Target': 'MakeService.GetResource', ...extra } }); }`],
    ['UI conditional return inside startsWith guard block (R4/P1-C)', `function send(req, strict) { if (!req.url.startsWith('/agent/v1/')) { if (strict) return; } fetch(req.url, { method: 'POST' }); }`],
  ]) {
    const res = auditUiReadOnlySurface([{ file: 'apps/ui/src/pages/ObjectPage.tsx', source }]);
    assert.equal(res.findings.length, 0, `${label}: should not claim definite write`);
    assert.ok(res.unproven.length > 0, `${label}: expected UI UNPROVEN candidate`);
  }
});

test('auditReadOnlyWriteSurface returns three-state VERIFIED_READ_ONLY / UNPROVEN / WRITE_FOUND', () => {
  const cleanUi = [{ file: 'apps/ui/src/Page.tsx', source: `export const Page = () => <Table rows={rows} />;` }];
  const cleanService = [{ file: 'apps/service/src/app.ts', source: `app.get('/api/make/app/entities/:entityKey/records', list);` }];
  const unprovenService = [{ file: 'apps/service/src/app.ts', source: `app.post(EXTERNAL_PATH, save);` }];
  const dirtyService = [{ file: 'apps/service/src/app.ts', source: `app.delete('/api/make/app/entities/:entityKey/records/:recordID', del);` }];

  assert.equal(auditReadOnlyWriteSurface(cleanUi, cleanService).status, 'VERIFIED_READ_ONLY');
  assert.equal(auditReadOnlyWriteSurface(cleanUi, unprovenService).status, 'UNPROVEN');
  assert.equal(auditReadOnlyWriteSurface(cleanUi, unprovenService).verifiedReadOnly, false);
  assert.equal(auditReadOnlyWriteSurface(cleanUi, dirtyService).status, 'WRITE_FOUND');
});

test('R9 & R10: local sub-router, raw HTTP branches, default GET fetch, React setter, type-only dynamic import, arrow param types, ImagePreview, and Preset const do not false-positive', () => {
  const svcRes = auditServiceReadOnlySurface([
    {
      file: 'apps/service/src/app.ts',
      source: `
        const r = Router();
        app.use('/records', r);
        r.get('/', list);
        app.post('/auth/logout', logout);
        if (req.method === 'GET' && req.url === '/records') list();
        if (req.method === 'POST' && req.url === '/auth/logout') logout();
        const f = (t: 'MakeService.GetResource' | 'MakeService.CreateResource') => t;
        const T = 'MakeService.UpdateResource';
        gateway.requestJson(ctx, '/preset/v1/entity', { target: T });
        function mountScoped() {
          const r = Router();
          app.use('/records', r);
          r.get('/', list);
        }
        function otherScoped() {
          const r = Router();
          r.post('/auth/logout', logout);
        }
        function mountParam(r) {
          app.use('/records', r);
          r.get('/', list);
        }
        function otherParam(r) {
          r.post('/auth/logout', logout);
        }
      `,
    },
    {
      file: 'apps/service/src/make-client/assistant.ts',
      source: `
        export class MakeAppAssistantRepository {
          async request(context, request, signal) {
            return this.gateway.fetchRaw(context, \`/agent/v1\${request.path}\`, { method: request.method, headers: request.headers, signal });
          }
        }
      `,
    },
    {
      file: 'apps/service/src/routes/assistant.ts',
      source: `
        import { Router } from 'express';
        import { createMakeAgentProxyMiddleware } from '@qfei-design/make-ai-assistant/server';
        import type { MakeAppAssistantRepository } from '../make-client/assistant.js';
        export const createAssistantRouter = (assistant: Pick<MakeAppAssistantRepository, 'request'>, appKey: string) => {
          const router = Router();
          router.use((req, res, next) => {
            if (req.method === 'POST' && req.path === '/session') return next();
            res.sendStatus(404);
          });
          router.use(createMakeAgentProxyMiddleware({
            appKey,
            request: (ctx, upstreamReq, signal) => assistant.request(ctx, upstreamReq, signal),
          }));
          return router;
        };
      `,
    },
    {
      file: 'apps/service/src/mount-agent.ts',
      source: `
        import { createAssistantRouter } from './routes/assistant.js';
        export function mountAgent(app, assistant, appKey) {
          app.use('/api/make/app/agent/v1', createAssistantRouter(assistant, appKey));
        }
      `,
    },
  ]);
  assert.deepEqual(svcRes.findings, []);
  assert.deepEqual(svcRes.unproven, []);

  const uiRes = auditUiReadOnlySurface([
    {
      file: 'apps/ui/src/pages/ReadOnlyPage.tsx',
      source: `
        type ActionsProps = import('@qfei-design/make-app-actions').ActionBarProps;
        export const ReadOnlyPage = ({ removeLocalPreview }) => {
          const [rowData, setRowData] = useState([]);
          const load = async () => {
            const res = await fetch('/api/make/app/entities/order/records');
            setRowData(await res.json());
          };
          const props = { ...{ onCellEditCommit: save }, onCellEditCommit: undefined };
          return (
            <>
              <ImagePreview onDelete={removeLocalPreview} />
              <CanvasTable {...props} />
            </>
          );
        };
      `,
    },
  ]);
  assert.deepEqual(uiRes.findings, []);
  assert.deepEqual(uiRes.unproven, []);
});

test('R5 convergence: lexical bindings, monotonic alias closure, Agent proof narrowing, startsWith guards, nested headers, HTTP accessors, and Headers.set()', () => {
  const statusOf = (res) => (res.findings.length > 0 ? 'WRITE' : res.unproven.length > 0 ? 'REVIEW' : 'PASS');

  // P1-1: Conditional alias rebinding, inner shadowed declarations, Reflect.set, Object.defineProperty
  for (const [label, src] of [
    ['cond-rebind', `function send(detach) { const opts = { method: 'GET' }; let alias = opts; if (detach) alias = {}; alias.method = 'POST'; fetch('/records', opts); }`],
    ['inner-shadow', `const opts = { method: 'GET' }; function other() { const opts = {}; } opts.method = 'POST'; fetch('/records', opts);`],
    ['uninit-rebind', `function send() { const opts = { method: 'GET' }; let alias; alias = opts; alias.method = 'POST'; fetch('/records', opts); }`],
    ['reflect-set', `function send() { const opts = { method: 'GET' }; Reflect.set(opts, 'method', 'POST'); fetch('/records', opts); }`],
  ]) {
    assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: src }])), 'WRITE', `UI P1-1 ${label}`);
    assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: src }])), 'WRITE', `SVC P1-1 ${label}`);
  }
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: `function send() { const opts = { method: 'GET' }; Object.defineProperty(opts, 'method', { value: 'POST' }); fetch('/records', opts); }` }])), 'REVIEW', 'UI Object.defineProperty');
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.tsx', source: `function P(detach) { const props = {}; let alias = props; if (detach) alias = {}; alias.onCellEditCommit = save; return <CanvasTable {...props} />; }` }])), 'WRITE', 'P1-1 CanvasTable cond rebind');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: `function reg(fastify, detach) { const opts = { prefix: '/auth' }; let alias = opts; if (detach) alias = {}; alias.prefix = '/records'; fastify.register(async (r) => { r.post('/create', save); }, opts); }` }])), 'WRITE', 'P1-1 Fastify cond rebind');

  // P1-2: Agent receiver lexical shadow, param reassignment, for-of shadow, non-proven method, union type
  const agentRepo = {
    file: 'apps/service/src/make-client/assistant.ts',
    source: `export class AgentRepo { async request(ctx, req, sig) { return this.gateway.fetchRaw(ctx, \`/agent/v1\${req.path}\`, { method: req.method }); } }`,
  };
  for (const [label, body] of [
    ['destructured-shadow', `function send(assistant: AgentRepo, other, req) { if (other) { const { assistant } = other; assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); } }`],
    ['param-reassign', `function send(assistant: AgentRepo, other, req) { assistant = other; assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); }`],
    ['param-destructure-reassign', `function send(assistant: AgentRepo, other, req) { ({ assistant } = other); assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); }`],
    ['for-of-shadow', `function send(assistant: AgentRepo, list, req) { for (const assistant of list) { assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); } }`],
    ['non-proven-method', `function send(assistant: AgentRepo, req) { assistant.fetch(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); }`],
    ['union-type', `function send(assistant: AgentRepo | OtherRepo, req) { assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' }); }`],
  ]) {
    const res = auditServiceReadOnlySurface([agentRepo, {
      file: 'apps/service/src/routes/assistant.ts',
      source: `import type { AgentRepo } from '../make-client/assistant.js';\n${body}`,
    }]);
    assert.equal(statusOf(res), 'WRITE', `P1-2 ${label}`);
  }

  // P1-3: Agent router exclusive mount proof rejects local alias mount, dynamic mount, sibling router, and return-typed factory passes cleanly
  const routerMod = {
    file: 'apps/service/src/routes/assistant.ts',
    source: `export const createAssistantRouter = (a: string): Router => {
      const router = Router();
      router.use((req, res, next) => { if (req.method === 'POST') return save(req, res); next(); });
      return router;
    };`,
  };
  assert.equal(statusOf(auditServiceReadOnlySurface([routerMod, {
    file: 'apps/service/src/app.ts',
    source: `import { createAssistantRouter } from './routes/assistant.js';
      app.use('/api/make/app/agent/v1', createAssistantRouter('k'));`,
  }])), 'PASS', 'P1-3 return-typed factory exclusively mounted on /agent/v1');
  assert.equal(statusOf(auditServiceReadOnlySurface([routerMod, {
    file: 'apps/service/src/app.ts',
    source: `import { createAssistantRouter } from './routes/assistant.js';
      app.use('/api/make/app/agent/v1', createAssistantRouter('k'));
      const second = createAssistantRouter('k');
      app.use('/records', second);`,
  }])), 'REVIEW', 'P1-3 local var second mount');
  assert.equal(statusOf(auditServiceReadOnlySurface([routerMod, {
    file: 'apps/service/src/app.ts',
    source: `import { createAssistantRouter } from './routes/assistant.js';
      app.use('/api/make/app/agent/v1', createAssistantRouter('k'));
      app.use(dynamicPrefix, createAssistantRouter('k'));`,
  }])), 'REVIEW', 'P1-3 extra dynamic mount');
  assert.equal(statusOf(auditServiceReadOnlySurface([routerMod, {
    file: 'apps/service/src/app.ts',
    source: `import { createAssistantRouter } from './routes/assistant.js';
      app.use('/api/make/app/agent/v1', createAssistantRouter('k'), leak(createAssistantRouter('k')));`,
  }])), 'REVIEW', 'P1-3 leaked second call in same app.use');
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/routes/assistant.ts',
    source: `export function createAssistantRouter() {
      const router = Router();
      router.use((req, res, next) => { if (req.method === 'POST') return next(); next(); });
      return router;
    }
    export function extra(app) {
      app.use((req, res, next) => { if (req.method === 'POST') return save(req, res); next(); });
    }`,
  }, {
    file: 'apps/service/src/app.ts',
    source: `import { createAssistantRouter } from './routes/assistant.js';
      app.use('/api/make/app/agent/v1', createAssistantRouter());`,
  }])), 'REVIEW', 'P1-3 sibling app.use in same file');

  // P1-4: startsWith guard multiline/outer/labeled unbraced if and bracket/Object.assign/delete mutations
  for (const [label, src] of [
    ['multiline-inner-if', `function send(req, strict) { if (!req.url.startsWith('/agent/v1/')) { if (strict)\n return; } fetch(req.url, { method: 'POST' }); }`],
    ['labeled-inner-if', `function send(req, strict) { if (!req.url.startsWith('/agent/v1/')) { lbl: if (strict)\n return; } fetch(req.url, { method: 'POST' }); }`],
    ['outer-braceless-if', `function send(req, strict) { if (strict) if (!req.url.startsWith('/agent/v1/')) return; fetch(req.url, { method: 'POST' }); }`],
    ['outer-multiline-if', `function send(req, strict) { if (strict)\n if (!req.url.startsWith('/agent/v1/')) return; fetch(req.url, { method: 'POST' }); }`],
    ['bracket-reassign', `function send(req) { if (!req.url.startsWith('/agent/v1/')) return; req['url'] = '/records'; fetch(req.url, { method: 'POST' }); }`],
    ['object-assign-req', `function send(req) { if (!req.url.startsWith('/agent/v1/')) return; Object.assign(req, { url: '/records' }); fetch(req.url, { method: 'POST' }); }`],
  ]) {
    assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: src }])), 'REVIEW', `UI P1-4 ${label}`);
    assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: src }])), 'REVIEW', `SVC P1-4 ${label}`);
  }
  const legitBracedGuard = `function send(req, debug) { if (!req.url.startsWith('/agent/v1/')) { if (debug) { log(); } return; } fetch(req.url, { method: 'POST' }); }`;
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: legitBracedGuard }])), 'PASS', 'UI P1-4 legit braced guard');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: legitBracedGuard }])), 'PASS', 'SVC P1-4 legit braced guard');

  // P1-5: Nested headers mutation after opts declaration & HTTP getter method/header
  const nestedHeaders = `function send(extra) { const headers = { 'X-Make-Target': 'MakeService.GetResource' }; const opts = { method: 'POST', headers }; Object.assign(headers, extra); fetch('/data/v1/record', opts); }`;
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: nestedHeaders }])), 'REVIEW', 'UI P1-5 nested headers');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: nestedHeaders }])), 'REVIEW', 'SVC P1-5 nested headers');
  const getterMethod = `fetch('/records', { get method() { return 'POST'; } });`;
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: getterMethod }])), 'REVIEW', 'UI P1-5 getter method');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: getterMethod }])), 'REVIEW', 'SVC P1-5 getter method');

  // P2-2: Nested router parameter shadowing does not inherit outer mount prefix
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/app.ts',
    source: `function mount(r) { app.use('/records', r); r.get('/', list); function other(r) { r.post('/auth/logout', logout); } }`,
  }])), 'PASS', 'P2-2 nested router param shadow');

  // P2-3: Renamed CanvasTable setter alias scoped strictly to its lexical binding
  assert.equal(statusOf(auditUiReadOnlySurface([{
    file: 'apps/ui/src/a.tsx',
    source: `function f(table) { const { setRowData: commit } = table; return commit; } function g() { const commit = () => {}; commit(x); }`,
  }])), 'PASS', 'P2-3 unrelated commit() in g()');
  assert.equal(statusOf(auditUiReadOnlySurface([{
    file: 'apps/ui/src/a.tsx',
    source: `function f(table) { const { setRowData: commit } = table; commit(rows); }`,
  }])), 'WRITE', 'P2-3 real aliased commit() in f()');

  // P2-4: Headers.set() read evidence passes while write evidence fails
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/a.ts',
    source: `const headers = new Headers(); headers.set('X-Make-Target', 'MakeService.GetResource'); fetch('/data/v1/record', { method: 'POST', headers });`,
  }])), 'PASS', 'P2-4 Headers.set read passes');
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/a.ts',
    source: `const headers = new Headers(); headers.set('X-Make-Target', 'MakeService.CreateResource'); fetch(unknownUrl, { method: 'POST', headers });`,
  }])), 'WRITE', 'P2-4 Headers.set write fails');
});

test('R6 convergence: var hoisting, typed/ASI uninit decls, closure mutations, multiline destructuring, router non-escape, Headers root/param/nested mutations, compact getters, and closure setters', () => {
  const statusOf = (res) => (res.findings.length > 0 ? 'WRITE' : res.unproven.length > 0 ? 'REVIEW' : 'PASS');

  // P1-1: var across blocks, typed uninitialized let, ASI uninitialized let, closure mutation defined before const
  for (const [label, src] of [
    ['var-across-block', `function send() { const opts = { method: 'GET' }; { var alias = opts; } alias.method = 'POST'; fetch('/records', opts); }`],
    ['typed-uninit-let', `const opts = { method: 'GET' }; let alias: RequestInit; alias = opts; alias.method = 'POST'; fetch('/records', opts);`],
    ['asi-uninit-let', `const opts = { method: 'GET' };\nlet alias\nalias = opts\nalias.method = 'POST'\nfetch('/records', opts)`],
    ['closure-mut-before-const', `function send() { function mutate() { opts.method = 'POST'; } const opts = { method: 'GET' }; mutate(); fetch('/records', opts); }`],
  ]) {
    assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: src }])), 'WRITE', `UI P1-1 ${label}`);
    assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: src }])), 'WRITE', `SVC P1-1 ${label}`);
  }

  // P1-2: multiline destructuring reassignment & renamed destructured param type mapping
  const agentRepo = {
    file: 'apps/service/src/make-client/assistant.ts',
    source: `export class AgentRepo { async request(ctx, req, sig) { return this.gateway.fetchRaw(ctx, \`/agent/v1\${req.path}\`, { method: req.method }); } }`,
  };
  assert.equal(statusOf(auditServiceReadOnlySurface([agentRepo, {
    file: 'apps/service/src/routes/assistant.ts',
    source: `import type { AgentRepo } from '../make-client/assistant.js';
      function send(assistant: AgentRepo, other, req) {
        ({\n assistant\n } = other);
        assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' });
      }`,
  }])), 'WRITE', 'P1-2A multiline destructuring reassignment');
  assert.equal(statusOf(auditServiceReadOnlySurface([agentRepo, {
    file: 'apps/service/src/routes/assistant.ts',
    source: `import type { AgentRepo } from '../make-client/assistant.js';
      function send({ other: assistant }: { other: Transport; assistant: AgentRepo }, req) {
        assistant.request(req.path, { method: 'POST', target: 'MakeService.CreateResource' });
      }`,
  }])), 'WRITE', 'P1-2B renamed destructured param cannot inherit wrong property type');
  assert.equal(statusOf(auditServiceReadOnlySurface([agentRepo, {
    file: 'apps/service/src/routes/assistant.ts',
    source: `import type { AgentRepo } from '../make-client/assistant.js';
      function send({ client: assistant }: { client: AgentRepo }, ctx, req, sig) {
        return assistant.request(ctx, req, sig);
      }`,
  }])), 'PASS', 'P1-2 legit renamed destructured AgentRepo still passes');

  // P1-3: internal alias / escape of returned router revokes exclusive safe mount proof
  for (const [label, extra] of [
    ['const-alias', `const second = router; app.use('/records', second);`],
    ['var-alias', `{ var second = router; } app.use('/records', second);`],
    ['helper-escape', `mountExtra(router);`],
    ['array-escape', `const list = [router]; app.use('/records', list[0]);`],
  ]) {
    assert.equal(statusOf(auditServiceReadOnlySurface([{
      file: 'apps/service/src/routes/assistant.ts',
      source: `export function createAssistantRouter(app) {
        const router = Router();
        router.use((req, res, next) => { if (req.method === 'POST') return save(req, res); next(); });
        ${extra}
        return router;
      }`,
    }, {
      file: 'apps/service/src/app.ts',
      source: `import { createAssistantRouter } from './routes/assistant.js';
        app.use('/api/make/app/agent/v1', createAssistantRouter(app));`,
    }])), 'REVIEW', `P1-3 ${label}`);
  }

  // P1-4: startsWith guard root destructuring, local alias (before/after), object-literal alias, and multiline property destructuring
  for (const [label, src] of [
    ['root-destructure', `function send(req, other) { if (!req.url.startsWith('/agent/v1/')) return; ({ req } = other); fetch(req.url, { method: 'POST' }); }`],
    ['alias-after', `function send(req) { if (!req.url.startsWith('/agent/v1/')) return; const copy = req; copy.url = '/records'; fetch(req.url, { method: 'POST' }); }`],
    ['alias-before', `function send(req) { const copy = req; if (!req.url.startsWith('/agent/v1/')) return; copy.url = '/records'; fetch(req.url, { method: 'POST' }); }`],
    ['obj-alias', `function send(req) { if (!req.url.startsWith('/agent/v1/')) return; const { req: r } = { req }; r.url = '/records'; fetch(req.url, { method: 'POST' }); }`],
    ['multiline-prop-destructure', `function send(req, other) { if (!req.url.startsWith('/agent/v1/')) return; ({\n url: req.url\n } = other); fetch(req.url, { method: 'POST' }); }`],
  ]) {
    assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: src }])), 'REVIEW', `UI P1-4 ${label}`);
    assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: src }])), 'REVIEW', `SVC P1-4 ${label}`);
  }

  // P1-5: Headers alias reverse mutation, cross-function param headers, Object.assign(opts.headers, extra), compact get['method']()
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/a.ts',
    source: `function send(value) { const headers = new Headers(); const h = headers; h.set('X-Make-Target', 'MakeService.GetResource'); headers.set('X-Make-Target', value); fetch('/data/v1/record', { method: 'POST', headers: h }); }`,
  }])), 'REVIEW', 'P1-5.1 Headers alias reverse mutation');
  assert.equal(statusOf(auditServiceReadOnlySurface([{
    file: 'apps/service/src/a.ts',
    source: `function send(headers) { function other(headers) { headers.set('X-Make-Target', 'MakeService.GetResource'); } fetch('/data/v1/record', { method: 'POST', headers }); }`,
  }])), 'REVIEW', 'P1-5.2 cross-function headers param cannot supply read proof');
  const optsHdrMut = `function send(extra) { const headers = { 'X-Make-Target': 'MakeService.GetResource' }; const opts = { method: 'POST', headers }; Object.assign(opts.headers, extra); fetch('/data/v1/record', opts); }`;
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: optsHdrMut }])), 'REVIEW', 'UI P1-5.3 Object.assign(opts.headers)');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: optsHdrMut }])), 'REVIEW', 'SVC P1-5.3 Object.assign(opts.headers)');
  const compactGetter = `fetch('/records', { get['method']() { return 'POST'; } });`;
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.ts', source: compactGetter }])), 'REVIEW', 'UI P1-5.4 compact get[method]');
  assert.equal(statusOf(auditServiceReadOnlySurface([{ file: 'apps/service/src/a.ts', source: compactGetter }])), 'REVIEW', 'SVC P1-5.4 compact get[method]');
  assert.equal(statusOf(auditUiReadOnlySurface([{ file: 'apps/ui/src/a.tsx', source: `const p = { get['onCellEditCommit']() { return save; } }; const X = () => <CanvasTable {...p} />;` }])), 'WRITE', 'P1-5.4 compact JSX getter');

  // P1-7: CanvasTable closure setter before const declaration & var destructured setter across blocks
  assert.equal(statusOf(auditUiReadOnlySurface([{
    file: 'apps/ui/src/a.tsx',
    source: `function f(table) { function save() { commit(rows); } const { setRowData: commit } = table; save(); }`,
  }])), 'WRITE', 'P1-7A closure setter before const decl');
  assert.equal(statusOf(auditUiReadOnlySurface([{
    file: 'apps/ui/src/a.tsx',
    source: `function f(table) { { var { setRowData: commit } = table; } commit(rows); }`,
  }])), 'WRITE', 'P1-7B var destructured setter across block');
});

function expectSurface(audit, source, expected, companions = []) {
  const file = audit === auditUiReadOnlySurface ? 'apps/ui/src/app.tsx' : 'apps/service/src/app.ts';
  const result = audit([...companions, { file, source }]);
  const status = result.findings.length ? 'WRITE' : result.unproven.length ? 'REVIEW' : 'PASS';
  assert.equal(status, expected, `${audit.name}: ${source}\n${JSON.stringify(result)}`);
}

function expectBoth(source, expected) {
  for (const audit of [auditUiReadOnlySurface, auditServiceReadOnlySurface]) expectSurface(audit, source, expected);
}

test('R7 typed declarations, ASI and closure writes preserve may-alias candidates', () => {
  for (const init of [
    'const alias:\n RequestInit = opts',
    'const alias: RequestInit\n = opts',
    'let alias:\r\n Readonly<\n RequestInit\n >\n = ((opts))',
    'const alias: RequestInit\n & { extra?: string }\n =\n opts',
    'const unused = 0, alias: RequestInit = (opts)',
    'let alias: RequestInit\nalias = (opts)',
    'let alias; alias ??= ((opts))',
    '{ var alias:\n RequestInit = opts; }',
    'let alias; let a; let b; let c; let d; let e; alias=a; a=b; b=c; c=d; d=e; e=opts',
  ]) {
    const body = `const opts = {method:'GET'}; ${init}; alias.method = 'POST'; fetch('/records', opts);`;
    expectBoth(`function send() { ${body} }`, 'WRITE');
  }
  for (const mutation of [
    "const mutate = () => { opts.method = 'POST'; };",
    "const mutate = () => opts['method'] = 'POST';",
    "const mutate = async () => { const x = (opts); x . method &&= 'POST'; };",
    "const mutate = function () { (opts).method = 'POST'; };",
  ]) expectBoth(`function send() { ${mutation} const opts = {method:'GET'}; mutate(); fetch('/records',opts); }`, 'WRITE');
  for (const escape of [
    'const a = ok ? opts : other; a.method = "POST";',
    'const a = Object.assign(opts, {}); a.method = "POST";',
    'Object.assign(opts, {}).method = "POST";',
    'Object.assign(opts as RequestInit, extra);',
  ]) expectBoth("function send(){ const opts = {method:'GET'}; " + escape + " fetch('/records',opts); }", 'REVIEW');
  expectBoth("function f() { const opts = {method:'GET'}; run(); fetch('/records',opts); function run(){ opts.method = 'POST'; } }", 'WRITE');
  expectBoth("function f() { const opts = {method:'GET'}; const other = () => { var opts = {}; opts.method = 'POST'; }; fetch('/records',opts); }", 'PASS');
  expectBoth("const opts = {method:'GET'}; const alias:\n RequestInit\n = opts; fetch('/records', alias);", 'PASS');
  expectBoth("const opts = {method:'GET'}; mutate((opts)); fetch('/records',opts);", 'REVIEW');
});

test('R7 zero-parameter functions capture CanvasTable setters without leaking local var declarations', () => {
  for (const body of [
    'const save = () => ((commit))(rows); const {setRowData:commit} = table; save();',
    'const save = () => commit(rows); const commit = table.setCellData; save();',
    'const [data,setRowData] = useState(); function inner(){ const save=()=>setRowData(rows); const {setRowData}=table; save(); } inner();',
    'const save = (): { ok:boolean } => { commit(rows); return {ok:true}; }; const {setRowData:commit} = table; save();',
    'const save = () => { const copy = (commit); copy(rows); }; const {setRowData:commit} = table; save();',
    'const save = () => commit(rows); const {setRowData:commit} = table; save();',
    'const save = async () => { commit(rows); }; const {setCellData:commit} = table; save();',
    'const {setRowData:commit} = table; const idle = () => { var commit = () => {}; }; commit(rows);',
    'const {setRowData:commit} = table; const idle = function () { var commit = () => {}; }; commit(rows);',
    'const {setRowData:commit} = table; f(commit => 1, () => commit(rows));',
  ]) expectSurface(auditUiReadOnlySurface, `function run(table,rows){ ${body} }`, 'WRITE');
  expectSurface(auditUiReadOnlySurface, 'function run(table){ const {setRowData:commit} = table; const idle = () => { var commit = () => {}; commit(); }; }', 'PASS');
});

test('R7 only discarded Express chains retain exclusive mount evidence', () => {
  const mount = "import { makeRouter } from './router.js'; app.use('/agent/v1', makeRouter(app));";
  for (const [stmt, status] of [
    ["router.get('/health', check).head('/ping', check);", 'PASS'],
    ["const second = router.use(mw); app.use('/records',second);", 'REVIEW'],
    ["const second =\n router.get('/health', check); app.use('/records',second);", 'REVIEW'],
    ["const second = router.use(mw).get('/',check); app.use('/records',second);", 'REVIEW'],
    ["app.use('/records', router.head('/', check));", 'REVIEW'],
    ["const obj = { second: router.options('/', check) }; app.use('/records',obj.second);", 'REVIEW'],
    ["const leak = () => { return router; }; app.use('/records',leak());", 'REVIEW'],
    ["const leak = () => router.use(mw); app.use('/records',leak());", 'REVIEW'],
  ]) {
    const source = `export function makeRouter(app) {
      const router = Router();
      router.use((req,res,next) => { if(req.method === 'POST') return save(req); next(); });
      ${stmt}
      return router;
    }`;
    expectSurface(auditServiceReadOnlySurface, mount, status, [{ file: 'apps/service/src/router.ts', source }]);
  }
});

test('R7 path guards and Agent repository evidence require the original binding and object', () => {
  const repo = { file: 'apps/service/src/repo.ts', source: "export class AgentRepo { request(ctx, req) { return this.gateway.fetchRaw(ctx, '/agent/v1/' + req.path, {method:req.method}); } }" };
  for (const operator of ['&&=', '||=', '??=', '=']) {
    const source = `function send(assistant: AgentRepo, other, req) {
      assistant ${operator} other;
      assistant.request(req.path, {method:'POST', target:'MakeService.CreateResource'});
    }`;
    expectSurface(auditServiceReadOnlySurface, source, 'WRITE', [repo]);
    expectSurface(auditServiceReadOnlySurface, source.replace(`assistant ${operator} other;`, 'const idle = (assistant) => { assistant = other; };'), 'PASS', [repo]);
  }
  for (const change of [
    "const alias = flag ? req : other; alias.url = '/records';",
    "req.url &&= '/records';", "req . url ||= '/records';", "req['url'] ??= '/records';",
    "(req.url) = '/records';", "req . url = '/records';", "req &&= other;",
    "const copy = ((req)); copy.url = '/records';", "let copy; copy = (req); copy.url = '/records';",
    "const copy = (req as Request); copy.url = '/records';", "mutate(req);",
    "({ url: req . url } = other);", "Object.assign((req),other);",
  ]) expectBoth(`function send(req,other){ if(!req.url.startsWith('/agent/v1/')) return; ${change} fetch(req.url,{method:'POST'}); }`, 'REVIEW');
  expectBoth("function send(req){ if(!req . url . startsWith('/agent/v1/')) return; fetch(req . url,{method:'POST'}); }", 'PASS');
  expectBoth("function send(req){ if(!req.url.startsWith('/agent/v1/')) return; run(); fetch(req.url,{method:'POST'}); function run(){req.url='/records';} }", 'REVIEW');
  expectBoth("function send(req){ if(!req.url.startsWith('/agent/v1/')) return; const noop = (req) => { req.url = '/records'; }; fetch(req.url,{method:'POST'}); }", 'PASS');
});

test('R7 Headers reads require stable identities, writes follow every possible alias', () => {
  expectBoth("const h = new Headers()\nh.set('X-Make-Target','MakeService.GetResource')\nfetch('/data/v1/record',{method:'POST',headers:h})", 'PASS');
  const init = "const headers = new Headers(); headers.set('X-Make-Target','MakeService.GetResource');";
  for (const [setup, status] of [
    ['const h = (headers);', 'PASS'],
    ['let h = headers; const idle = (h) => { h = other; };', 'PASS'],
    ['let h = headers; h = other;', 'REVIEW'],
    ['let h = headers; if (other) h = other;', 'REVIEW'],
    ['let h = headers; h &&= other;', 'REVIEW'],
    ['let h = headers; ({ h } = other);', 'REVIEW'],
    ['let mid = headers; mid ||= other; const h = mid;', 'REVIEW'],
    ['const h = headers; mutate(h);', 'REVIEW'],
    ["const h = headers; h['delete']('X-Make-Target');", 'REVIEW'],
    ["const h = headers; h . set('X-Make-Target',value);", 'REVIEW'],
    ["const h = headers; h['set']('X-Make-Target','MakeService.CreateResource');", 'WRITE'],
    ["const h = headers; const update = () => headers.set('X-Make-Target',value); update();", 'REVIEW'],
  ]) expectBoth(`function send(other,value) { ${init} ${setup} fetch('/data/v1/record',{method:'POST',headers:h}); }`, status);
  for (const set of [
    "let h = headers; h = other; h.set('X-Make-Target','MakeService.GetResource');",
    "if (ok) headers.set('X-Make-Target','MakeService.GetResource');",
    "const unused = () => headers.set('X-Make-Target','MakeService.GetResource');",
  ]) expectBoth(`function send(other,ok) { const headers = new Headers(); ${set} fetch('/data/v1/record',{method:'POST',headers}); }`, 'REVIEW');
  for (const mutation of [
    "Object.assign(opts['headers'], extra);", 'Reflect.set(opts["headers"], key, value);',
    "const alias = (opts); alias['headers'][key] = extra;", "const h = opts.headers; Object.assign(h, extra);",
    "opts['headers'].set(key, extra);", 'Object.defineProperty(opts.headers,key,extra);',
    'Object.assign(opts[field],extra);',
  ]) {
    const setup = "const headers = {'X-Make-Target':'MakeService.GetResource'}; const opts = {method:'POST', headers};";
    expectBoth(`function send(extra) { ${setup} ${mutation} fetch('/data/v1/record',opts); }`, 'REVIEW');
    expectBoth(`function send(extra) { const run = () => { ${mutation} }; ${setup} run(); fetch('/data/v1/record',opts); }`, 'REVIEW');
    expectBoth(`function send(extra) { function run(opts) { ${mutation} } ${setup} fetch('/data/v1/record',opts); }`, 'PASS');
  }
});
