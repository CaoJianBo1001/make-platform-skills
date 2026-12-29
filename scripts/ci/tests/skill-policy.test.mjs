import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readVersion } from '../skill-review/versioning.mjs';
import { rulesForPath, SKILL_POLICY_VERSION, SKILL_RULES } from '../skill-review/policy.mjs';

const ids = SKILL_RULES.map(({ id }) => id);

function covers(path, expected, excluded = []) {
  const selected = rulesForPath(path);
  assert.deepEqual(
    selected,
    ids.filter((id) => selected.includes(id)),
    path,
  );
  for (const name of expected) assert.ok(selected.includes('skill.' + name), path + ' requires ' + name);
  for (const name of excluded)
    assert.ok(!selected.includes('skill.' + name), path + ' should not require ' + name);
}

test('规则可按稳定标识追溯，且同时给出核验依据和能推翻结论的反例', () => {
  assert.match(SKILL_POLICY_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(Object.isFrozen(SKILL_RULES));
  for (const rule of SKILL_RULES) {
    assert.match(rule.id, /^skill\.[a-z-]+$/);
    assert.ok(Object.isFrozen(rule));
    for (const key of ['title', 'instruction', 'evidence', 'counterexample']) {
      assert.match(rule[key], /\p{Script=Han}/u, rule.id + '.' + key);
      assert.ok(rule[key].length <= 500);
    }
    assert.notEqual(rule.evidence, rule.counterexample);
  }
});

test('新 Skill 的入口、元数据及仓库路由分别检查触发条件和跨模块交接', () => {
  covers('skills/new-unit/SKILL.md', [
    'metadata',
    'trigger',
    'handoff',
    'navigation',
    'compatibility',
    'contract',
    'host',
    'authorization',
  ]);
  covers(
    'skills/new-unit/agents/openai.yaml',
    ['metadata', 'trigger', 'handoff', 'compatibility'],
    ['validator'],
  );
  covers('README.md', ['trigger', 'handoff', 'navigation', 'portability', 'compatibility'], ['metadata']);
});

test('指引、模板、校验器和任意新增资源覆盖其分发与消费路径', () => {
  covers('skills/reader/references/topic/example.md', [
    'navigation',
    'handoff',
    'contract',
    'sdk',
    'host',
    'authorization',
    'compatibility',
    'portability',
  ]);
  covers('skills/writer/assets/patterns/page.tsx', [
    'host',
    'authorization',
    'sdk',
    'contract',
    'portability',
  ]);
  covers('skills/other/scripts/example.mjs', [
    'compatibility',
    'sdk',
    'validator',
    'execution',
    'portability',
  ]);
  covers('skills/other/新目录/示例.file', ['navigation', 'portability', 'compatibility']);
  for (const name of ['icon.png', 'diagram.svg', 'font.woff2']) {
    covers(
      'skills/other/assets/' + name,
      ['navigation', 'portability'],
      ['metadata', 'trigger', 'validator', 'sdk', 'authorization'],
    );
  }
  assert.deepEqual(rulesForPath('skills/other/SKILL.md'), rulesForPath('skills/new-unit/SKILL.md'));
});

test('脚本与工作流需要实跑证据，不能仅凭同名文件或测试通过摘要下结论', () => {
  for (const path of [
    'scripts/test-demo.py',
    'scripts/tools/check.mjs',
    'ci/contracts.yml',
    '.github/workflows/check.yml',
    'scripts/ci/review/index.mjs',
  ]) {
    covers(path, ['execution', 'validator', 'portability', 'compatibility'], ['trigger']);
  }
  covers('scripts/test-demo.py', ['sdk', 'host', 'authorization', 'contract']);
});

test('纯路径选择不继承其他文件的结果，也不扩散到无关文档或相似前缀', () => {
  const before = rulesForPath('skills/demo/SKILL.md');
  assert.ok(before.length);
  for (const path of [
    'docs/design.md',
    'README.md.bak',
    '.github/workflows-old/a.yml',
    'example/skills/a/SKILL.md',
    'skills-old/a/SKILL.md',
    'ci-archive/test.yml',
    'scripts-backup/test.js',
    '',
    null,
    'skills/demo/../other/SKILL.md',
  ]) {
    assert.deepEqual(rulesForPath(path), [], String(path));
  }
  assert.deepEqual(rulesForPath('skills/demo/SKILL.md'), before);
  assert.notEqual(rulesForPath('skills/demo/SKILL.md'), before);
});

test('版本评审覆盖每个 Skill 的分发内容，不要求仓库维护文件或无关路径升版', () => {
  for (const path of [
    'skills/front/SKILL.md',
    'skills/front/agents/openai.yaml',
    'skills/front/references/API.md',
    'skills/core/scripts/validate.mjs',
    'skills/core/assets/code.ts',
    'skills/core/assets/icon.svg',
    'skills/core/新资源目录/子目录/内容.bin',
    'skills/core/example.txt',
  ]) {
    covers(path, ['versioning']);
  }
  for (const path of [
    'README.md',
    'scripts/validate.mjs',
    'scripts/ci/skill-review/policy.mjs',
    '.github/workflows/check.yml',
    'ci/contracts.yml',
    'docs/skills/front/SKILL.md',
    'skills/README.md',
    'skills/front/../other/file',
  ]) {
    covers(path, [], ['versioning']);
  }
  const header = readFileSync(
    new URL('../../../skills/qfei-review-skills/SKILL.md', import.meta.url),
    'utf8',
  );
  assert.equal(readVersion(header, { make: true }), SKILL_POLICY_VERSION);
  assert.equal(ids.filter((id) => id === 'skill.versioning').length, 1);
});

test('平台评审要求先判断适用版本、保留提前实现的能力并区分示例和真实应用', () => {
  const rule = (id) => SKILL_RULES.find((row) => row.id === 'skill.' + id);
  assert.match(rule('compatibility').instruction, /起始版本/);
  assert.match(rule('compatibility').instruction, /提前/);
  assert.match(rule('host').instruction, /示例/);
  assert.match(rule('host').instruction, /真实应用/);
});
