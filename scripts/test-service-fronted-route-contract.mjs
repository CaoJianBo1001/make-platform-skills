#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'skills/make-app-service/SKILL.md',
  'skills/make-app-service/references/service-api-contracts.md',
];
const publicPaths = new Set(['/api/health', '/health', '/api/config']);

// A published IAM request must satisfy both the adapter and the release checklist.
for (const file of [
  'auth/SKILL.md', 'auth/references/service-fronted-mode.md', 'runtime/SKILL.md',
  'service/SKILL.md', 'service/references/testing-and-safety.md',
  'service/references/service-layering.md', 'service/references/make-data-adapter.md',
]) {
  const guide = fs.readFileSync(path.join(root, 'skills/make-app-' + file), 'utf8');
  assert.ok(guide.includes('/api/make/iam/'), file + ' must preserve the IAM upstream prefix');
  const stale = guide.split('\n').find(line => line.includes('/api/make') &&
    /only for browser[ /]|Published upstream requests must not use|Reject internal Service upstream calls|still routes upstream calls through|never public `\/api\/make`/i.test(line));
  assert.equal(stale, undefined, file + ' must not forbid the published IAM route');
  if (file === 'service/SKILL.md' || file === 'service/references/testing-and-safety.md') {
    assert.match(guide, /published[^\n]*IAM[^\n]*\/api\/make\/iam\//i, file);
    assert.match(guide, /request-reuse\.md#按需补查/, file);
  }
}

for (const file of files) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const section = file.endsWith('SKILL.md')
    ? text.split('## Default route baseline\n')[1]?.split('\n## ')[0]
    : text.split('## Default route response modes\n')[1]?.split('\n## ')[0];
  assert.ok(section, 'missing default routes: ' + file);
  const declarations = [...section.matchAll(/\b(?:GET|POST|PATCH|PUT|DELETE)(?:\/(?:GET|POST|PATCH|PUT|DELETE))*\s+(\/[^\s`|,]+)/g)];
  assert.ok(declarations.length > 5, 'default route list must be exercised: ' + file);
  for (const [, route] of declarations) {
    assert.ok(publicPaths.has(route) || route.startsWith('/api/make/app/'), 'new Service business route must share the authenticated /api/make/app namespace: ' + file + ' ' + route);
  }
}
for (const file of [
  ...files,
  'skills/makeui/references/component-usage.md',
  'skills/make-app-sort/references/service-contract.md',
  'skills/make-app-sort/references/preset-and-data-flow.md',
  'skills/make-app-group/references/service-contract.md',
  'skills/make-app-group/references/preset-and-data-flow.md',
  'skills/make-app-filter/references/preset-integration.md',
  'skills/canvas-table-integration/references/make-cell-edit-defaults.md',
  'skills/canvas-table-integration/references/field-editor-patterns.md',
]) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  assert.doesNotMatch(text, /\/api\/(?:schema|entities|users|departments|lookup-options|files)\b/, 'shared new-App examples must not reintroduce a different default namespace: ' + file);
}
console.log('Service-fronted default route namespace contract passed');
