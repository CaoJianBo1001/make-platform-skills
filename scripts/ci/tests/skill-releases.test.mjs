import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { releaseHistory } from '../skill-review/releases.mjs';
import { contentDigest } from '../skill-review/versioning.mjs';

// An isolated, synthetic object graph. No checkout, index, commit command, global
// Git identity, author hook, network or pre-existing repository is involved.
function history(t) {
  const repo = fs.mkdtempSync(join(tmpdir(), 'skill release '));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(join(repo, 'refs'));
  fs.writeFileSync(join(repo, 'HEAD'), 'ref: refs/heads/main\n');
  const location = (id) => join(repo, 'objects', id.slice(0, 2), id.slice(2));
  function object(type, data) {
    const body = Buffer.from(data);
    const record = Buffer.concat([Buffer.from(type + ' ' + body.length + '\0'), body]);
    const id = createHash('sha1').update(record).digest('hex');
    fs.mkdirSync(dirname(location(id)), { recursive: true });
    fs.writeFileSync(location(id), deflateSync(record));
    return id;
  }
  const tree = (entries) =>
    object(
      'tree',
      Buffer.concat(
        entries.flatMap(([mode, name, id]) => [Buffer.from(mode + ' ' + name + '\0'), Buffer.from(id, 'hex')]),
      ),
    );
  const binary = Buffer.from([0, 0xff, 10, 128]);
  const asset = object('blob', binary);
  const header = (version) => Buffer.from('---\nname: demo\nmetadata:\n  version: ' + version + '\n---\n');
  function snapshot(version, parents = [], file = '演 示\n图.bin', mode = '100644') {
    const demo = tree([
      ['100644', 'SKILL.md', object('blob', header(version))],
      ...(file ? [['40000', 'assets', tree([[mode, file, asset]])]] : []),
    ]);
    const skills = tree([
      ['40000', 'demo', demo],
      ['40000', 'other', demo],
    ]);
    const root = tree([['40000', 'skills', skills]]);
    const identity = 'Example <test@example.com> 1700000000 +0000';
    return object(
      'commit',
      [
        'tree ' + root,
        ...parents.map((id) => 'parent ' + id),
        'author ' + identity,
        'committer ' + identity,
        '',
        'fixture',
        '',
      ].join('\n'),
    );
  }
  return { repo, snapshot, header, binary, asset: location(asset) };
}

test('发布通道仅看第一父链，保留同版不同内容和跨通道晋级，目录外的副本不参与', (t) => {
  const { repo, snapshot, header, binary } = history(t);
  const legacy = snapshot('old');
  const base = snapshot('0.1.9', [legacy]);
  const side = snapshot('9.9.9', [base]);
  const trial = snapshot('0.1.10', [side]);
  const main = snapshot('0.1.10', [base, trial]);
  const beta = snapshot('0.1.10', [base]);
  const changed = snapshot('0.1.10', [beta], '演 示\n图.bin', '100755');
  const moved = snapshot('0.1.10', [changed], 'new.bin', '100755');
  const removed = snapshot('0.1.10', [moved], null);
  const restored = snapshot('0.1.10', [removed]);
  const data = releaseHistory(repo, { main, beta: restored }, ['demo', 'demo']);
  assert.deepEqual(data, releaseHistory(repo, { beta: restored, main }, ['demo']));
  assert.deepEqual(data.refs, { beta: restored, main });
  assert.ok(data.records.every((row) => row.unit === 'demo'));
  const mainRows = data.records.filter((row) => row.channel === 'main');
  const betaRows = data.records.filter((row) => row.channel === 'beta');
  assert.deepEqual(
    mainRows.map((row) => row.commit),
    [base, main],
  );
  assert.deepEqual(
    betaRows.map((row) => row.commit),
    [base, beta, changed, moved, removed],
  );
  const expected = contentDigest([
    { path: 'SKILL.md', bytes: header('0.1.10'), executable: false },
    { path: 'assets/演 示\n图.bin', bytes: binary, executable: false },
  ]);
  assert.equal(mainRows[1].digest, expected);
  assert.equal(betaRows[1].digest, expected);
  assert.equal(new Set(betaRows.filter((row) => row.version === '0.1.10').map((row) => row.digest)).size, 4);
  assert.deepEqual(releaseHistory(repo, { main }, ['missing']).records, []);
});

test('身份不明、浅克隆、历史缺失和不可读取的文件都不能冒充无冲突', (t) => {
  const { repo, snapshot, asset } = history(t);
  const main = snapshot('1.0.0');
  for (const refs of [{}, { main: 'HEAD' }, { main: '0'.repeat(40) }, { main: 'a'.repeat(40) }]) {
    assert.throws(() => releaseHistory(repo, refs, ['demo']));
  }
  assert.throws(() => releaseHistory(repo, { main }, ['../other']));
  fs.writeFileSync(join(repo, 'shallow'), main + '\n');
  assert.throws(() => releaseHistory(repo, { main }, ['demo']));
  fs.unlinkSync(join(repo, 'shallow'));
  fs.unlinkSync(asset);
  assert.throws(() => releaseHistory(repo, { main }, ['demo']));
});

test('单个目录从固定 HEAD 读取版本、脚本与二进制文件，排除相邻目录和未提交内容', async (t) => {
  const { gitUnitSnapshot } = await import('../skill-review/releases.mjs');
  const { repo, snapshot, header, binary } = history(t);
  const tip = snapshot('0.5.7', [], '任务\n用例.bin', '100755');
  fs.mkdirSync(join(repo, '.git'));
  for (const name of ['HEAD', 'refs', 'objects']) fs.renameSync(join(repo, name), join(repo, '.git', name));
  const unit = join(repo, 'skills', 'demo');
  fs.mkdirSync(unit, { recursive: true });
  fs.writeFileSync(join(unit, 'SKILL.md'), header('0.5.8'));
  fs.writeFileSync(join(unit, 'untracked.mjs'), 'throw Error()');
  assert.equal(gitUnitSnapshot(unit), null);
  fs.writeFileSync(join(repo, '.git/HEAD'), tip + '\n');
  assert.deepEqual(gitUnitSnapshot(unit), [
    { path: 'SKILL.md', bytes: header('0.5.7'), executable: false },
    { path: 'assets/任务\n用例.bin', bytes: binary, executable: true },
  ]);
  const added = join(repo, 'skills', 'draft');
  fs.mkdirSync(added);
  fs.writeFileSync(join(added, 'SKILL.md'), header('1.0.0'));
  assert.equal(gitUnitSnapshot(added), null);
});

test('only protected releases choose the comparison pins, feature pushes are advisory and missing history is explicit', async (t) => {
  const { publicationPlan, fromPublishedChannels } = await import('../publication.mjs');
  const { repo, snapshot } = history(t);
  const base = snapshot('1.0.0'),
    tip = snapshot('1.0.1', [base]);
  const channels = ['main', 'beta'];
  const ref = join(repo, 'refs/remotes/origin/beta');
  fs.mkdirSync(dirname(ref), { recursive: true });
  fs.writeFileSync(ref, tip + '\n');
  const scope = { pr: 4, baseRef: 'main', baseSha: base };
  const plan = publicationPlan(scope, channels);
  assert.ok(plan.versionEnforced);
  assert.deepEqual(fromPublishedChannels(repo, scope, channels)(['demo']).refs, { main: base, beta: tip });
  assert.ok(publicationPlan({ ...scope, pr: 0, baseRef: 'refs/heads/main' }, channels).versionEnforced);
  assert.ok(!publicationPlan({ ...scope, pr: 0, baseRef: 'refs/heads/feature' }, channels).versionEnforced);
  assert.ok(publicationPlan({ ...scope, baseRef: 'feature' }, channels).versionEnforced);
  fs.rmSync(ref);
  assert.throws(() => fromPublishedChannels(repo, scope, channels)(['demo']));
});

test('两次检出之间仅无关内容前进可以复用原通道，拒绝旁支、目标改写和漏掉中间发行版', async (t) => {
  const { fromPublishedChannels } = await import('../publication.mjs');
  const { repo, snapshot } = history(t);
  const base = snapshot('0.1.0'),
    pin = snapshot('0.1.1', [base]),
    tip = snapshot('0.1.1', [pin]);
  const scope = { pr: 1, baseRef: 'main', baseSha: base };
  const ref = join(repo, 'refs/remotes/origin/beta');
  fs.mkdirSync(dirname(ref), { recursive: true });
  const resolve = (current, previous) => {
    fs.writeFileSync(ref, current + '\n');
    return fromPublishedChannels(repo, scope, ['main', 'beta'], { main: pin, beta: previous })(['demo']).refs;
  };
  assert.deepEqual(resolve(tip, pin), { main: base, beta: pin });
  const next = snapshot('0.1.2', [tip]),
    restored = snapshot('0.1.1', [next]),
    other = snapshot('1.0.0', [base]);
  assert.equal(resolve(restored, pin).beta, restored);
  assert.equal(resolve(tip, other).beta, tip);
  assert.equal(resolve(tip, 'not-a-commit').beta, tip);
});

test('CI 的独立回放可固定两条发布通道，区分缺失、同版异内容与完整晋级', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { repo, snapshot, header, binary } = history(t);
  const main = snapshot('1.0.0'),
    beta = snapshot('1.0.1', [main]);
  const base = join(repo, 'from'),
    after = join(repo, 'to');
  const asset = (dir) => join(dir, 'skills', 'demo', 'assets', '演 示\n图.bin');
  for (const dir of [base, after]) {
    fs.mkdirSync(dirname(asset(dir)), { recursive: true });
    fs.writeFileSync(asset(dir), binary);
    fs.writeFileSync(join(dir, 'skills', 'demo', 'SKILL.md'), header(dir === base ? '1.0.0' : '1.0.1'));
  }
  const replay = (...options) =>
    spawnSync(process.execPath, ['scripts/ci/replay.mjs', base, after, '--skills', '--check', ...options], {
      encoding: 'utf8',
    });
  const pins = ['--history', repo, '--channel', 'main=' + main, '--channel', 'beta=' + beta];
  assert.equal(replay().status, 2);
  assert.equal(replay(...pins.slice(0, -2)).status, 2);
  const promotion = replay(...pins);
  assert.equal(promotion.status, 0, promotion.stderr);
  fs.writeFileSync(asset(after), 'modified');
  const conflict = replay(...pins);
  assert.equal(conflict.status, 1, conflict.stderr);
  assert.equal(JSON.parse(conflict.stdout).review.versions.checks[0].issues[0].code, 'VER-007');
});

test('通道历史过滤与工作区相同的缓存路径，不读缓存对象，不放过正式资产软链', (t) => {
  const { repo, snapshot, asset, header } = history(t);
  const cachedLink = snapshot('1.0.0', [], '.tmp', '120000');
  const cachedFile = snapshot('1.0.0', [cachedLink], '.DS_Store');
  const linkedFile = snapshot('1.0.0', [cachedLink], 'model.bin', '120000');
  fs.unlinkSync(asset);
  const records = releaseHistory(repo, { main: cachedFile }, ['demo']).records;
  assert.equal(records.length, 1);
  assert.equal(records[0].digest, contentDigest([{ path: 'SKILL.md', bytes: header('1.0.0') }]));
  assert.throws(() => releaseHistory(repo, { main: linkedFile }, ['demo']), /不支持的文件类型/);
});

test('单包 HEAD 对照在读取对象之前排除未交付的缓存文件', async (t) => {
  const { gitUnitSnapshot } = await import('../skill-review/releases.mjs');
  const { repo, snapshot, asset, header } = history(t);
  const tip = snapshot('1.0.0', [], '.DS_Store');
  fs.unlinkSync(asset);
  fs.mkdirSync(join(repo, '.git'));
  for (const name of ['HEAD', 'refs', 'objects']) fs.renameSync(join(repo, name), join(repo, '.git', name));
  const unit = join(repo, 'skills', 'demo');
  fs.mkdirSync(unit, { recursive: true });
  fs.writeFileSync(join(repo, '.git/HEAD'), tip + '\n');
  assert.deepEqual(gitUnitSnapshot(unit), [{ path: 'SKILL.md', bytes: header('1.0.0'), executable: false }]);
});
