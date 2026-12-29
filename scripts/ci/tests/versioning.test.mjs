import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, chmodSync, renameSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import {
  readVersion,
  contentDigest,
  unitSnapshot,
  assessVersions,
  compareVersion,
} from '../skill-review/versioning.mjs';

const entry = (v, body = 'Instructions') =>
  '---\nname: sample\ndescription: Used when testing.\nmetadata:\n  version: ' + v + '\n---\n' + body;
const file = (path, text, executable = false) => ({ path, bytes: Buffer.from(text), executable });
const snap = (v, body, options = {}) => unitSnapshot([file('SKILL.md', entry(v, body))], options);
const old = snap('1.0.9');
const supplied = (...records) => ({ refs: { main: 'a'.repeat(40), beta: 'b'.repeat(40) }, records });
const assess = (before, after, history = supplied()) =>
  assessVersions(new Map(before ? [['sample', before]] : []), new Map(after ? [['sample', after]] : []), history);
const codes = (report) => report.checks.flatMap((c) => c.issues.map((i) => i.code));
test('read only the direct version field, tolerate quotes/comments, reject ambiguous or malformed values', () => {
  assert.equal(readVersion(entry('"1.0.10" # comment')), '1.0.10');
  assert.equal(readVersion(entry('2.3.4').replaceAll('\n', '\r\n')), '2.3.4');
  for (const v of ['0.1', '01.3.4', '1.0.0-beta', '1.0.1.0', 'null', '""', '[1.0.1]', '1.0.0\n  version: 1.1.1'])
    assert.equal(readVersion(entry(v)), null, v);
  const nested = entry('1.0.10', 'version: 2.3.4').replace('  version:', '  nested:\n    version:');
  assert.equal(readVersion(nested), null);
  const top = entry('1.0.10').replace('metadata:\n  ', '');
  assert.equal(readVersion(top), '1.0.10');
  assert.equal(readVersion(top, { make: true }), null);
  assert.ok(compareVersion('1.0.10', '1.0.9') > 0);
  assert.ok(compareVersion('9999999999999999999999.0.0', '10000000000000000000000.0.0') < 0);
});
test('VER-001/002/005 distinguish missing, malformed and removed versions, without blaming unrelated changes', () => {
  const missing = unitSnapshot([file('SKILL.md', entry('x').replace('  version: x', '  homepage: demo'))]);
  assert.deepEqual(codes(assess(null, missing)), ['VER-001']);
  assert.deepEqual(codes(assess(old, missing)), ['VER-005']);
  assert.deepEqual(codes(assess(old, snap('null'))), ['VER-005']);
  assert.deepEqual(codes(assess(old, snap('1.0.0-beta'))), ['VER-002']);
  assert.deepEqual(codes(assess(null, snap('0.1.0'))), []);
  assert.deepEqual(codes(assess(missing, missing)), []);
  assert.deepEqual(codes(assess(old, null)), []);
});
test('VER-003 covers every distributed path, including removed, executable and binary files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release review '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name, content) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  put('SKILL.md', entry('1.0.9'));
  const base = unitSnapshot(root);
  for (const name of [
    'agents/openai.yaml',
    'references/a.md',
    'scripts/demo.mjs',
    'assets/new.png',
    'future/name with space',
  ]) {
    const path = put(name, Buffer.from([0, 255, 10]));
    const next = unitSnapshot(root);
    for (const report of [assess(base, next), assess(next, base)]) {
      assert.equal(report.status, 'fail');
      assert.deepEqual(codes(report), ['VER-003']);
      assert.deepEqual(report.checks[0].changed, [name]);
    }
    chmodSync(path, 0o755);
    assert.deepEqual(codes(assess(next, unitSnapshot(root))), ['VER-003']);
    renameSync(path, path + '-renamed');
    assert.deepEqual(codes(assess(next, unitSnapshot(root))), ['VER-003']);
    rmSync(path + '-renamed');
  }
  put('.DS_Store', 'metadata');
  put('node_modules/some/index.js', 'irrelevant');
  put('.git/index', 'index');
  assert.deepEqual(codes(assess(base, unitSnapshot(root))), []);
  assert.deepEqual(codes(assess(old, snap('1.0.9', 'new guidance'))), ['VER-003']);
});
test('VER-004/006 reject rollbacks, warn only on a version-only increase, permit normal updates', () => {
  assert.deepEqual(codes(assess(old, snap('1.0.8'))), ['VER-004']);
  const warn = assess(old, snap('1.0.10'));
  assert.deepEqual(codes(warn), ['VER-006']);
  assert.equal(warn.status, 'pass');
  assert.equal(warn.warnings, 1);
  assert.deepEqual(codes(assess(old, snap('1.0.10', 'new guidance'))), []);
  assert.deepEqual(codes(assess(old, snap('1.0.10', 'version: 1.0.10'))), []);
});
test('VER-007 examines matching published versions from both channels only, never silently passes missing evidence', () => {
  const next = snap('1.0.10', 'new guidance');
  const match = {
    unit: 'sample',
    channel: 'beta',
    commit: 'c'.repeat(40),
    version: '1.0.10',
    digest: next.digest,
  };
  const other = { ...match, digest: '1'.repeat(64) };
  assert.deepEqual(codes(assess(old, next, supplied(match))), []);
  assert.deepEqual(
    codes(assess(old, next, supplied({ ...other, version: '1.0.9' }, { ...other, unit: 'other' }))),
    [],
  );
  for (const history of [supplied(other), supplied(match, other)]) {
    const result = assess(old, next, history);
    assert.deepEqual(codes(result), ['VER-007']);
    assert.equal(result.status, 'fail');
  }
  assert.equal(assess(old, next, null).status, 'incomplete');
  assert.equal(assess(old, old, null).status, 'pass');
  assert.equal(assess(old, snap('1.0.9', 'changed'), null).status, 'fail');
});
test('content fingerprints are independent of traversal order, and include file names and executable bits', () => {
  const a = file('a', 'body'),
    b = file('b', 'body');
  assert.equal(contentDigest([a, b]), contentDigest([b, a]));
  assert.notEqual(contentDigest([a]), contentDigest([b]));
  assert.notEqual(contentDigest([a]), contentDigest([{ ...a, executable: true }]));
});

test('VER-006 follows the YAML field in flow syntax and ignores nested homonyms and example text', () => {
  for (const build of [
    (v) => 'metadata: {version: "' + v + '", channel: stable}',
    (v) => 'metadata:\n  sample:\n    version: 1.0.9\n  version: ' + v + ' # current',
  ]) {
    const get = (v) => unitSnapshot([file('SKILL.md', '---\nname: sample\n' + build(v) + '\n---\n1.0.9')]);
    assert.deepEqual(codes(assess(get('1.0.9'), get('1.0.10'))), ['VER-006']);
  }
});
test('malformed channel and record evidence cannot certify a version', () => {
  for (const data of [
    { refs: { beta: 'latest' }, records: [] },
    supplied({ unit: 'sample', version: '1.0.10' }),
    supplied(null),
  ]) {
    assert.equal(assess(old, snap('1.0.10'), data).status, 'incomplete');
  }
});
