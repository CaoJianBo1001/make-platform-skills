#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-fixture-'));
const hashes = {
  'openapi.json':
    '17b6c5522d4db8da5a88ab2216fe18076b97c06ef32a2ecf2fb8167ea20ef963',
  'data.openapi.json':
    'a2bb4c703d71715dd7894ac96291f66f4df8a17ea1595a6de01a052a29189271',
  'events.schema.json':
    '47b44cdab77abdd1545c443edd0e0cbf116736060c8e7afce089d9bd3ee53959',
};
try {
  const installed = path.join(root, '独立 Skill scripts');
  fs.cpSync(scripts, installed, { recursive: true });
  const script = path.join(installed, 'prepare-gateway-fixture.mjs');
  const output = path.join(root, 'blank-app/contracts');
  const run = () =>
    spawnSync(process.execPath, [script, output], {
      cwd: root,
      encoding: 'utf8',
    });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const source = JSON.parse(fs.readFileSync(path.join(output, 'source.json')));
  assert.equal(source.sourceCommit, 'af43382e79f68efac0570ed343284c570b504118');
  assert.deepEqual(source.sha256, hashes);
  for (const [file, hash] of Object.entries(hashes)) {
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(path.join(output, file)))
        .digest('hex'),
      hash
    );
  }
  const documents = Object.fromEntries(
    Object.keys(hashes).map((file) => [
      file,
      JSON.parse(fs.readFileSync(path.join(output, file))),
    ])
  );
  const operations = JSON.parse(
    fs.readFileSync(path.join(scripts, '../references/service-operations.json')),
  );
  assert.equal(operations.sourceCommit, source.sourceCommit);
  const dataPaths = Object.entries(documents['data.openapi.json'].paths);
  const dataPost = Object.fromEntries(dataPaths.flatMap(([resource, handlers]) => {
    if (!handlers.post) return [];
    const actions = Object.keys(handlers.post['x-make-targets'])
      .map((target) => target.replace(/^MakeService\./u, ''));
    return [[resource, actions.sort()]];
  }));
  const appPost = Object.fromEntries(
    Object.entries(operations.post).map(([resource, actions]) => [resource, actions.sort()]),
  );
  const agentReadActions = ['GetResource', 'ListResources'];
  const agentTargets = documents['openapi.json'].paths['/agent'].post['x-make-targets'];
  for (const action of agentReadActions)
    assert.ok(Object.hasOwn(agentTargets, 'MakeService.' + action));
  assert.deepEqual(appPost, { ...dataPost, '/agent': agentReadActions });
  assert.deepEqual(operations.get.sort(), dataPaths
    .filter(([, handlers]) => handlers.get)
    .map(([resource]) => resource)
    .sort());
  const operationCount = Object.values(appPost).flat().length + operations.get.length;
  assert.equal(operationCount, 25, 'App allowlist must exclude control-plane routes');
  let references = 0;
  const verifyReferences = (node, file) => {
    if (!node || typeof node !== 'object') return;
    if (node.$ref) {
      const [target, pointer = ''] = node.$ref.split('#');
      assert.ok(
        !target || Object.hasOwn(documents, target),
        'fixtures must resolve all schema references offline: ' + node.$ref
      );
      let value = documents[target || file];
      for (const key of pointer.split('/').slice(1))
        value = value?.[key.replaceAll('~1', '/').replaceAll('~0', '~')];
      assert.ok(value !== undefined, 'missing schema reference: ' + node.$ref);
      references++;
    }
    for (const value of Object.values(node)) verifyReferences(value, file);
  };
  for (const [file, document] of Object.entries(documents))
    verifyReferences(document, file);
  assert.ok(references > 100, 'verify the actual complete contract graph');
  fs.writeFileSync(path.join(output, 'keep.txt'), 'keep');
  assert.notEqual(
    run().status,
    0,
    'must not overwrite an existing fixture directory'
  );
  assert.equal(fs.readFileSync(path.join(output, 'keep.txt'), 'utf8'), 'keep');
  fs.rmSync(output, { recursive: true });
  fs.appendFileSync(
    path.join(installed, 'fixtures/agent-v1/data.openapi.json'),
    '\n'
  );
  const tampered = run();
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /hash_mismatch/);
  assert.equal(
    fs.existsSync(output),
    false,
    'hash verification must finish before output writes'
  );
  console.log(
    'bundled Gateway fixture: isolated install, pinned hashes, no overwrite and tamper checks passed'
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
