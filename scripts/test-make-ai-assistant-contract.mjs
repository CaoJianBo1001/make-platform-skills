#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(
  process.argv[2] ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
);
const skill = path.join(root, 'skills/make-ai-assistant');
const read = (name) => fs.readFileSync(path.join(skill, name), 'utf8');
const guide = read('SKILL.md');
const workflow = fs.readFileSync(
  path.join(root, '.github/workflows/skill-metadata-lint.yml'),
  'utf8',
);
const agentPackagePins = (steps) =>
  [...steps.matchAll(/--package=@qfei-design\/make-ai-assistant@([^\s\\]+)/gu)].map(([, version]) => version);
const steps = workflow.split('\n      - name: ').slice(1);
const lockedStep = steps.find((step) => step.startsWith('Check locked Agent 0.4.6 compatibility\n'));
assert.ok(lockedStep, 'CI must retain verification for existing 0.4.6 locks');
assert.deepEqual(agentPackagePins(lockedStep), ['0.4.6']);
const defaultSteps = steps.filter((step) => step !== lockedStep).join('\n');
const packagePins = agentPackagePins(defaultSteps);
assert.ok(packagePins.length, 'CI must verify the default Agent SDK');
for (const version of packagePins) assert.equal(version, '0.4.10');
for (const file of ['verify-agent-package', 'verify-agent-terminal-notice', 'verify-agent-ui', 'verify-host-example']) {
  const command = `node skills/make-ai-assistant/scripts/${file}.mjs`;
  assert.ok(defaultSteps.includes(command), `CI must run ${file} against the default package`);
  assert.ok(lockedStep.includes(command), `CI must run ${file} against the existing lock`);
}
assert.match(defaultSteps, /verify-agent-ui\.mjs[^\n]* --verify-makedesign-theme/);
assert.match(defaultSteps, /node skills\/make-ai-assistant\/scripts\/verify-agent-default-contract\.mjs/);
const service = fs.readFileSync(path.join(root, 'skills/make-app-service/SKILL.md'), 'utf8');
assert.ok(service.includes('../make-ai-assistant/references/package-integration.md'),
  'Service must refer to the Agent package baseline');
assert.doesNotMatch(service, /\b\d+\.\d+\.\d+\s+(?:Agent Public API v1|public `assertAgentRequest`)/u,
  'the Service Agent instructions must inherit the SDK release from the Agent Skill');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const overview = readme.match(/^### make-ai-assistant\n([^\n]+)/mu)?.[1];
assert.ok(overview?.includes('@qfei-design/make-ai-assistant@' + packagePins[0]),
  'the README introduction must identify the verified SDK release');
assert.doesNotMatch(overview, /\bSkill\s+\d+\.\d+\.\d+/iu, 'the README must not duplicate Skill metadata');
for (const file of fs.readdirSync(path.join(skill, 'references'))) {
  assert.ok(
    guide.includes('references/' + file),
    file + ' must be discoverable'
  );
  if (!file.endsWith('.md')) continue;
  const text = read('references/' + file);
  assert.doesNotMatch(
    text,
    /\/(?:Users|home|var\/folders)\/|ExpensePoc|expensePoc|报销|tenant-87/,
    file + ' must be portable'
  );
  assert.doesNotMatch(
    text,
    /createMakeAgentClient|ResponseSnapshot|Make-AI-Api-Version|client\.responses\.subscribe|AI_UNSUPPORTED_MEDIA/,
    file + ' retains a retired protocol'
  );
}
assert.match(guide, /MakeAppAssistantEntry/);
const integration = read('references/package-integration.md');
assert.match(integration, /createAgentClient/);
assert.match(guide, /--expected-package-version=0\.4\.10/);
assert.match(integration, /@qfei-design\/make-ai-assistant@0\.4\.10/);
assert.match(integration, /存量项目[^\n]*锁(?:定|版|文件)/);
assert.match(read('agents/openai.yaml'), /0\.4\.10/);
assert.match(
  read('references/make-app-host-integration.md'),
  /app\.id|app: \{ id/
);
assert.match(read('references/testing-and-pitfalls.md'), /独立|independent/);
assert.match(read('agents/openai.yaml'), /MakeAppAssistantEntry/);
console.log('make-ai-assistant skill portability and resources passed');
