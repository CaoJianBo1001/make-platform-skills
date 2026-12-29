import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkedRules } from './helpers/rule-checks.mjs';
import { organizationRules as bundle } from '../skill-review/organization.mjs';
import { skillPolicy } from '../skill-review/manifest.mjs';
import test from 'node:test';
import { investigate } from '../review/evidence.mjs';
import { selectReviewRules } from '../review/rules.mjs';

const shared = ['policy-business-jobs.md', 'policy-sql-queries.md', 'prompt-concurrency.md'];
const components = 'prompt-mr-shared-component-regression.md';
const ts = 'style-ts-react-node.md';
const sql = 'style-sql.md';
const go = 'style-go.md';
const java = 'style-java.md';
const py = 'style-python.md';
const files = (...paths) => paths.map((path) => ({ path }));

test('a document-only PR receives general and non-code rules without unrelated code rules', () => {
  const changes = files('README.md', 'guide/overview.mdx', '.github/workflows/build.yml', 'ci/contracts.yml');
  const { rules, coverage } = selectReviewRules(bundle, changes);
  const { scoped, ...base } = bundle;
  assert.deepEqual(rules, base);
  assert.deepEqual(
    coverage,
    changes.map(({ path }) => ({
      path,
      required: ['general', 'nonCode'],
      applied: ['general', 'nonCode'],
      missing: [],
    })),
  );
});

test('a mixed PR maps languages per file and always applies both policies and concurrency for code', () => {
  const changes = [
    ...files(
      'SKILL.md',
      'tool.py',
      'Query.java',
      'main.go',
      'go.mod',
      'dir/go.sum',
      'go.work',
      'go.work.sum',
    ),
    ...files('a.js', 'a.jsx', 'b.ts', 'b.tsx', 'c.mjs', 'c.cjs'),
  ];
  const { rules, coverage } = selectReviewRules(bundle, changes);
  assert.deepEqual(coverage[0].applied, ['general', 'nonCode']);
  for (const [i, language] of [py, java, go, go, go, go, go, ts, ts, ts, ts, ts, ts].entries()) {
    assert.deepEqual(coverage[i + 1].applied, ['general', language, ...shared]);
    assert.deepEqual(coverage[i + 1].missing, []);
  }
  assert.deepEqual(Object.keys(rules.scoped).sort(), [py, java, go, ts, ...shared].sort());
});

test('SQL paths, trusted embedded SQL hints and shared-component scope do not leak between files', () => {
  const { rules, coverage } = selectReviewRules(bundle, [
    ...files(
      'db.SQL',
      'db.DDL',
      'db.dml',
      'FooMapper.XML',
      'mapper/query.xml',
      'a/MAPPERS/q.Xml',
      'mybatis/sql/q.xml',
    ),
    { path: 'service.ts', embeddedSql: true, sharedComponent: true },
    { path: 'other.ts', embeddedSql: 'true', patch: 'SQL' },
    { path: 'other.xml' },
  ]);
  for (const row of coverage.slice(0, 7)) assert.deepEqual(row.applied, ['general', sql, ...shared]);
  assert.deepEqual(coverage[7].applied, ['general', ts, sql, ...shared, components]);
  assert.deepEqual(coverage[8].applied, ['general', ts, ...shared]);
  assert.deepEqual(coverage[9].applied, ['general', 'nonCode']);
  assert.equal(rules.scoped[py], undefined);
});

// Simulate a protected but incomplete deployment in isolation. The production
// loader has no switch that accepts alternate rules from a PR or adapter.
async function isolatedRelease(t, configured) {
  const folder = mkdtempSync(join(tmpdir(), 'review policies '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const adapter = join(folder, 'scripts/ci');
  const reviewer = 'skills/qfei-review-skills/scripts/ci';
  for (const entry of ['skill-review', 'comparison-rules.mjs']) {
    cpSync(new URL('../../../' + reviewer + '/' + entry, import.meta.url), join(folder, reviewer, entry), {
      recursive: true,
    });
  }
  for (const entry of ['comparison-contract.mjs', 'review', 'skill-review']) {
    cpSync(new URL('../' + entry, import.meta.url), join(adapter, entry), { recursive: true });
  }
  writeFileSync(
    join(folder, reviewer, 'skill-review/organization.mjs'),
    'export const organizationRules = ' + JSON.stringify(configured),
  );
  const { skillPolicy: policy } = await import(pathToFileURL(join(adapter, 'skill-review/manifest.mjs')));
  const { investigate: run } = await import(pathToFileURL(join(adapter, 'review/evidence.mjs')));
  assert.notEqual(policy.digest, skillPolicy.digest);
  return { policy, run };
}

async function exercise(t, changes, configured) {
  const { policy, run } = configured
    ? await isolatedRelease(t, configured)
    : { policy: skillPolicy, run: investigate };
  const inputs = [],
    logs = [];
  const result = await run(
    { runId: '3', rulesVersion: bundle.version },
    {
      changes,
      callers: [],
      cases: [],
      evidence: [],
      summary: {},
    },
    { rulesVersion: bundle.version, rulesSha256: policy.digest },
    {
      model: async (data) => {
        inputs.push(data);
        return { candidates: [], ruleChecks: checkedRules(data) };
      },
      log: (event, fields) => logs.push({ event, ...fields }),
    },
    [],
    false,
  );
  return { result, inputs, logs };
}

test('missing scoped rules leave an explicit pending row and a coverage record without rule text', async (t) => {
  const partial = structuredClone(bundle);
  delete partial.scoped[ts];
  partial.scoped[shared[1]] = '   ';
  const { result, inputs, logs } = await exercise(t, files('guide.md', 'client.js'), partial);
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0].coverage[1].missing, [ts, shared[1]]);
  assert.deepEqual(result, [{ kind: 'pending', coverage: inputs[0].coverage[1] }]);
  assert.deepEqual(logs.find((log) => log.event === 'review.rules.coverage').coverage, inputs[0].coverage);
  assert.equal(JSON.stringify([logs, result]).includes(bundle.general), false);
});

test('unsupported code and missing baseline rules cannot count as reviewed', async (t) => {
  const unsupported = await exercise(t, files('lib.rs'));
  assert.equal(unsupported.result[0].kind, 'pending');
  assert.ok(unsupported.result[0].coverage.missing.length);
  for (const key of ['nonCode', 'general']) {
    const { result, inputs } = await exercise(t, files('guide.md'), { ...bundle, [key]: '' });
    assert.deepEqual(result[0].coverage.missing, [key]);
    assert.equal(inputs.length, 0);
  }
});

test('Make extensions are explicit organization policies, with no fallback to PR text or an unknown type', async (t) => {
  const { readFileSync } = await import('node:fs');
  const paths = files(
    'scripts/build.sh',
    'skills/example/scripts/run.bash',
    'skills/demo/assets/layout.css',
    'skills/demo/assets/icon.svg',
    'scripts/fixtures/test.woff',
    'skills/x/scripts/vendor/package-LICENSE',
    'skills/demo/assets/unknown.bin',
  );
  const names = ['make-shell.md', 'make-shell.md', 'make-styles.md', 'make-assets.md', 'make-assets.md'];
  const partial = structuredClone(bundle);
  for (const name of names) delete partial.scoped[name];
  const missing = selectReviewRules(partial, paths).coverage;
  assert.deepEqual(
    missing.map((r) => r.missing),
    [...names.map((n) => [n]), [], ['unmapped']],
  );
  const approved = structuredClone(bundle);
  for (const name of new Set(names)) {
    assert.equal(
      approved.scoped[name],
      readFileSync(new URL('../../../ci/review-rules/' + name, import.meta.url), 'utf8'),
    );
    assert.match(approved.scoped[name], /反例/);
  }
  const { rules, coverage } = selectReviewRules(approved, paths);
  assert.deepEqual(
    coverage.map((r) => r.missing),
    [[], [], [], [], [], [], ['unmapped']],
  );
  assert.deepEqual(coverage[0].applied, ['general', 'make-shell.md', ...shared]);
  assert.deepEqual(coverage[5].applied, ['general', 'nonCode']);
  assert.equal(rules.scoped[names[0]], approved.scoped[names[0]]);
  assert.deepEqual(selectReviewRules(approved, files('unrelated/change.sh')).coverage[0].missing, [
    'unmapped',
  ]);
});
