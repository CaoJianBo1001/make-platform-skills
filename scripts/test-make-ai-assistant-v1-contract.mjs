#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

// 解耦不变量：Skill 不再内嵌原始 OpenAPI 快照，也不再维护手工复制的 25/36 项操作清单；
// 权威 App 代理操作投影与运行时实现归 @qfei-design/make-ai-assistant/server 统一拥有。
assert.equal(
  fs.existsSync(path.join(root, 'skills/make-ai-assistant/scripts/fixtures/agent-v1')),
  false,
  'make-ai-assistant Skill must not bundle raw OpenAPI snapshots under scripts/fixtures/agent-v1/',
);
assert.equal(
  fs.existsSync(path.join(root, 'skills/make-ai-assistant/references/service-operations.json')),
  false,
  'make-ai-assistant Skill must not duplicate SDK operation lists in references/service-operations.json',
);
assert.equal(
  fs.existsSync(path.join(root, 'skills/make-ai-assistant/scripts/prepare-gateway-fixture.mjs')),
  false,
  'prepare-gateway-fixture.mjs should be removed once raw OpenAPI snapshots are decoupled from the Skill',
);

const protocolGuide = read('skills/make-ai-assistant/references/make-app-protocol.md');
assert.match(
  protocolGuide,
  /@qfei-design\/make-ai-assistant\/server/,
  'make-app-protocol.md must guide hosts to the official /server proxy entrypoint',
);
assert.match(
  protocolGuide,
  /createMakeAgentProxyMiddleware/,
  'make-app-protocol.md must reference createMakeAgentProxyMiddleware',
);

const serviceSkill = read('skills/make-app-service/SKILL.md');
assert.doesNotMatch(
  serviceSkill,
  /service-operations\.json|23 data-plane|25 App route|36 App route|8 control-plane/u,
  'make-app-service Skill must not hard-code Agent operation counts or duplicated operation manifests',
);
assert.match(
  serviceSkill,
  /@qfei-design\/make-ai-assistant\/server/,
  'make-app-service Skill must route Agent proxy setup to @qfei-design/make-ai-assistant/server',
);

for (const file of [
  'skills/make-ai-assistant/SKILL.md',
  ...[
    'package-integration',
    'make-app-host-integration',
    'make-app-protocol',
    'make-app-stream-and-attachments',
    'testing-and-pitfalls',
  ].map((f) => 'skills/make-ai-assistant/references/' + f + '.md'),
  'skills/make-app-auth/SKILL.md',
  'skills/make-app-auth/references/request-adapter.md',
  'skills/make-app-service/SKILL.md',
  'skills/make-app-service/references/service-api-contracts.md',
  'README.md',
])
  assert.doesNotMatch(
    read(file),
    /\/api\/make\/app\/ai\/v1|\/make\/app\/ai\/v1|18-operation|18 项操作|agentType\s*===?\s*["'`]app_internal/u,
    file,
  );

const serviceContract = read('skills/make-app-service/references/service-api-contracts.md');
const aiResponseGuide = serviceContract.split('**AI safe-error exception:**')[1]?.split('\n## ')[0];
assert.ok(aiResponseGuide, 'Service must define the Agent response ownership exception');
assert.doesNotMatch(
  aiResponseGuide,
  /bare JSON|empty 204|\{\s*code\s*,\s*message\b/,
  'Service must not prescribe the superseded private Agent wire format',
);
const responseOwner = [...aiResponseGuide.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].find(
  ([, target]) => target.includes('make-ai-assistant/references/make-app-protocol.md'),
);
assert.ok(responseOwner, 'Service must link its AI response exception to the bundled Agent protocol owner');
assert.ok(
  fs.existsSync(
    path.resolve(root, 'skills/make-app-service/references', responseOwner[1].split('#')[0]),
  ),
);
console.log('make-ai-assistant decoupled Agent Public API v1 contract passed');
