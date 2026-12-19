// Repository-only CLI fixture. Individual suites own the scenarios and expected diagnostics.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goodFiles } from '../../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';

const cli = fileURLToPath(new URL('../../skills/make-app-permission/scripts/audit-make-app-permission.mjs', import.meta.url));
export const serviceFile = 'apps/service/src/app.js';
const objectPage = 'features/objects/SchemaObjectPage.jsx';
export const pageFile = 'apps/ui/src/' + objectPage;
export const ui = {
  'App.jsx': goodFiles.app,
  'router/AppRouter.jsx': goodFiles.router,
  'features/permissions/principalPermissionModel.js': goodFiles.permissionModel,
  [objectPage]: goodFiles.page,
  'lib/service-api/permissions.js': goodFiles.api,
};
const client = goodFiles.service.replaceAll('context', 'req');
export const direct = client.replace(
  'makeIamClient.getPrincipalPermissions({ headers: req.headers, verifiedIdentity: req.verifiedIdentity })',
  'getPrincipalPermissions(req)'
);
assert.notEqual(direct, client);

export function fixture(t, overrides = {}, pages = ui) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'permission audit '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = { [serviceFile]: goodFiles.service };
  for (const [name, source] of Object.entries(pages)) files['apps/ui/src/' + name] = source;
  for (const [file, source] of Object.entries({ ...files, ...overrides })) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }
  return (...args) => {
    const flags = args.map(arg => arg.replace('<project-root>', root));
    const result = spawnSync(process.execPath, ['--enable-source-maps', cli, root, ...flags], { encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error);
    const text = result.stdout + result.stderr;
    const diagnostics = [...text.matchAll(/^- (\w+):/gm)].map(m => m[1]);
    return { code: result.status, text, diagnostics };
  };
}

export function expect(result, code, diagnostic) {
  assert.equal(result.code, code, result.text);
  const statuses = [...result.text.matchAll(/^status: (\w+)$/gm)].map(m => m[1]);
  assert.deepEqual(statuses, [['PASS', 'FAIL', 'REVIEW_REQUIRED'][code]], result.text);
  if (diagnostic) assert.match(result.text, diagnostic);
}
