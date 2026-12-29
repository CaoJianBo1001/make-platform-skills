import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applicabilityFor, classify, evidenceKind, versionedExample } from '../comparison-contract.mjs';
import { readRuleVersions, versionedAudit } from '../applicability.mjs';
import { pocCases } from '../probes/poc.mjs';

const skill = 'make-app-permission';
const expected = (id) => pocCases.find((item) => item.id === id).output;
const ready = { status: 'pass', actual: expected('poc.access.ready') };
const block = 'poc.access.block';
const historic = { blocked: false, invalidated: false };

test('uses each checked-out entry, not the installed version, branch or a top-level substitute', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rule checkout '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'skills', skill);
  mkdirSync(dir, { recursive: true });
  for (const [header, version] of [
    ['', null],
    ['version: 0.4.10', null],
    ['metadata: {version: 0.4.010}', null],
    ['metadata: {version: 0.4.9}', '0.4.9'],
    ['metadata: {version: 0.4.100}', '0.4.100'],
  ]) {
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: ' + skill + '\n' + header + '\n---\n');
    const snapshots = readRuleVersions(root, join(root, 'absent'));
    assert.deepEqual(applicabilityFor(block, snapshots), {
      skill,
      since: '0.4.14',
      before: version,
      after: null,
    });
    assert.equal(applicabilityFor('poc.access.ready', snapshots), undefined);
  }
});

test('before introduction, keep observations and backports but never excuse missing evidence or controls', () => {
  const observe = (v, value, control = ready) => versionedExample(block, v, value, control);
  const old = observe('0.4.9', historic);
  assert.deepEqual(old, { status: 'unsupported', reason: 'before_contract', actual: historic });
  assert.equal(classify(old, observe('0.4.14', historic)), 'new-failure');
  assert.equal(classify(old, observe('0.4.14', expected(block))), 'pass');
  assert.equal(classify(observe('0.4.9', expected(block)), old), 'regression');
  assert.equal(classify(observe('0.4.14', historic), observe('0.4.100', historic)), 'existing');
  for (const v of [null, '0.4.x', '1', '']) assert.equal(observe(v, historic).status, 'incomplete');
  for (const v of ['0.4.10', '0.4.20']) {
    assert.equal(observe(v, undefined).status, 'incomplete');
    assert.equal(observe(v, null).status, 'incomplete');
    assert.equal(observe(v, historic, { status: 'fail' }).status, 'incomplete');
    for (const actual of [undefined, [], [...ready.actual].reverse()]) {
      assert.equal(observe(v, historic, { status: 'pass', actual }).status, 'incomplete');
    }
  }
});

test('incremental identity obligations enforce scope, session binding and proof independently', () => {
  const id = 'poc.access.identity';
  const observe = (version, trace) => versionedExample(id, version, trace, ready);
  const full = expected(id);
  const middle = full.map((s) => (s === 'missing.blocked' ? 'missing.publish' : s));
  const early = middle.map((s) => (s === 'retry.reenter' ? 'retry.publish' : s));
  assert.equal(observe('0.4.15', early).status, 'pass');
  assert.equal(observe('0.4.15', [...early, 'scope.publish']).status, 'fail');
  assert.equal(observe('0.4.16', early).status, 'fail');
  assert.equal(observe('0.4.16', middle).status, 'pass');
  assert.equal(observe('0.4.17', middle).status, 'fail');
  assert.equal(observe('0.4.17', full).status, 'pass');
  assert.equal(observe('0.4.16', []).status, 'fail');
  assert.equal(classify(observe('0.4.15', full), observe('0.4.15', middle)), 'regression');
  assert.deepEqual(observe('0.4.15', early).actual, early);
});

test('tenant audit requires an authentic positive control and the exact intended rejection', () => {
  const matched = { exit: 1, diagnostics: ['untrusted_permission_filter'] };
  const accepted = { exit: 0, diagnostics: [] };
  const observe = (version, raw, control = ready) =>
    versionedAudit('permission.tenant.untrusted', version, raw, control);
  assert.equal(observe('0.4.11', accepted).status, 'unsupported');
  assert.equal(observe('0.4.14', accepted).status, 'fail');
  assert.equal(observe('0.4.14', matched).status, 'pass');
  assert.equal(observe('0.4.14', accepted, { status: 'fail' }).status, 'incomplete');
  assert.equal(observe('0.4.11', { exit: 1, diagnostics: ['other'] }).status, 'incomplete');
  assert.equal(observe('0.4.11', {}).status, 'incomplete');
});

test('review labels separate audit fixtures, examples, controlled hosts and shipped modules', () => {
  for (const [id, kind] of [
    ['poc.access.query', 'skill-example'],
    ['reuse.subscription', 'skill-example'],
    ['poc.reference.order', 'controlled-host'],
    ['poc.draft.intents', 'controlled-host'],
    ['poc.record.patch', 'skill-module'],
    ['permission.install', 'audit'],
    ['date.cancel', 'validator'],
    ['distribution.scan', 'distribution'],
    ['unknown', undefined],
  ])
    assert.equal(evidenceKind(id), kind);
  for (const { id } of pocCases) assert.ok(evidenceKind(id), id);
});

test('unavailable read-only mode is tolerated only on releases predating its verified introduction', async () => {
  const { observeContract } = await import('../applicability.mjs');
  const id = 'permission.readonly.clean';
  const absent = { status: 'unsupported', exit: 2, reason: 'recordWriteMode' };
  const observe = (v) => observeContract(id, v, absent, new Map());
  assert.deepEqual(observe('0.4.18'), absent);
  assert.equal(observe(null).status, 'incomplete');
  assert.equal(classify(observe('0.4.18'), observe('0.4.19')), 'new-failure');
  assert.equal(classify({ status: 'pass' }, observe('0.4.20')), 'regression');
});

test('unrecognized stage evidence cannot establish a regression', () => {
  assert.equal(
    classify({ status: 'pass', satisfied: ['invalid'] }, { status: 'pass', satisfied: [] }),
    'incomplete',
  );
});

test('missing raw events or empty supported scope never exempt a legacy observation', () => {
  assert.equal(versionedExample('poc.access.iam-late', '0.4.10', [], ready).status, 'incomplete');
  assert.equal(versionedExample('poc.access.query', '0.4.10', ['unexpected'], ready).status, 'incomplete');
});
