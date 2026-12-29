// Only the documented recovery flow runs here. It is not a host SDK or an ordinary list refresh.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
const guide = 'skills/make-app-permission/references/ui-permission-runtime.md';

function recovery(root) {
  const blocks = [];
  let active = false,
    fence,
    body;
  for (const line of readFileSync(join(root, guide), 'utf8').split(/\r?\n/)) {
    if (fence) {
      if (line.trim().startsWith(fence) && [...line.trim()].every((c) => c === fence[0])) {
        const code = body.join('\n');
        if (active && /\brefreshPermissions\s*\(/.test(code)) blocks.push(code);
        fence = undefined;
      } else body.push(line);
      continue;
    }
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (delimiter) {
      fence = delimiter[1];
      body = [];
    } else if (/^ {0,3}#{1,2}\s/.test(line)) {
      active = /^ {0,3}##\s+refresh\s+generation\s*#*\s*$/i.test(line);
    }
  }
  if (blocks.length !== 1) throw Error('ambiguous_access_example');
  return blocks[0];
}

// This whole function runs in the isolated interpreter. External operations are manually
// released; observers record *every* side effect, including those of obsolete attempts.
async function exercise(mode, execute) {
  const trace = [];
  const stale = Error('stale'),
    unavailable = Error('unavailable');
  let current;
  const scope = 'make://tenant/meta/app/example';
  function start(
    label,
    {
      principal = 'A',
      session = { iamPrincipal: principal },
      identity = { expectedPrincipal: principal },
      accessScope = scope,
      modelScope = scope,
      allowed = true,
    } = {},
  ) {
    const owner = { session, identity };
    current = owner;
    const iam = Promise.withResolvers(),
      schema = Promise.withResolvers();
    const schemaStarted = Promise.withResolvers();
    const access = { principal, scope: accessScope, stamp: label };
    const model = { stamp: label, scope: modelScope };
    let blocked = false,
      invalidated = false,
      began,
      requested = false,
      schemaResolved = false;
    const emit = (action) => trace.push(label + '.' + action);
    const done = execute({
      blockPreviousAccessAndStartRecovery() {
        blocked = true;
        return owner;
      },
      invalidateSchemaCache() {
        invalidated = true;
        if (owner !== current) emit('stale-invalidate');
      },
      refreshPermissions() {
        began = { blocked, invalidated };
        return iam.promise;
      },
      refreshSchema() {
        requested = true;
        if (mode === 'identity') emit('schema');
        if (owner !== current) emit('stale-schema');
        schemaStarted.resolve();
        return schema.promise;
      },
      assertCurrent(attempt) {
        if (owner !== attempt) throw Error('unknown attempt');
        if (current !== owner) throw stale;
      },
      assertKnownScope(attempt, dto) {
        if (attempt !== owner || dto?.scope !== scope) throw unavailable;
      },
      assertTrustedBinding(attempt, dto, next) {
        if (attempt !== owner || dto?.scope !== scope || next?.scope !== scope) throw unavailable;
      },
      invalidateSessionAndRequireReentry() {
        emit('reenter');
      },
      blockMissingIdentityProof() {
        emit('blocked');
      },
      advanceAccessGeneration(dto, next) {
        emit(schemaResolved && dto?.stamp === label && next?.stamp === label ? 'publish' : 'invalid-pair');
      },
      closeOrRecomputeOpenSurfaces() {
        if (current !== owner) emit('stale-cleanup');
        else if (mode === 'ready') emit('recompute');
      },
      originalQueryAllowed() {
        return allowed;
      },
      refreshDataOnlyIfReadAllowed() {
        emit('read-check');
      },
    }).catch((error) => {
      if (error !== stale && error !== unavailable) throw error;
    });
    async function grant() {
      if (!began) throw Error('missing IAM');
      iam.resolve(access);
      await Promise.race([schemaStarted.promise, done]);
    }
    return {
      began,
      grant,
      async failIam() {
        iam.reject(unavailable);
        await done;
      },
      async finish(fail = false) {
        if (fail && requested) schema.reject(unavailable);
        else {
          schemaResolved = true;
          schema.resolve(model);
        }
        await done;
      },
    };
  }

  if (mode === 'failure') {
    await start('iam').failIam();
    const second = start('schema');
    await second.grant();
    await second.finish(true);
  } else if (mode === 'identity') {
    // An IAM success binds the existing session even if the Schema request fails.
    const session = {};
    const first = start('first', { session });
    await first.grant();
    await first.finish(true);
    for (const [name, input] of [
      ['retry', { principal: 'B', session }],
      ['changed', { principal: 'B', session: { iamPrincipal: 'A' } }],
      ['mismatch', { principal: 'B', session: {}, identity: { expectedPrincipal: 'A' } }],
      ['missing', { session: {}, identity: {} }],
      ['blank', { session: {}, identity: { expectedPrincipal: ' ' } }],
      ['scope', { accessScope: 'other' }],
      ['binding', { modelScope: 'other' }],
      ['verified', { session: {}, identity: { expectedPrincipal: 'A' } }],
    ]) {
      const switched = start(name, input);
      await switched.grant();
      await switched.finish();
    }
  } else if (['iam-late', 'schema-late', 'reentry', 'stale-failure'].includes(mode)) {
    const pending = start('old');
    if (mode !== 'iam-late') await pending.grant();
    const oldIam = mode === 'stale-failure' ? start('old-iam') : null;
    const other = start('other', { principal: 'B' });
    await other.grant();
    await other.finish();
    if (mode === 'reentry') {
      const same = start('again');
      await same.grant();
      await same.finish();
    }
    if (mode === 'iam-late') await pending.grant();
    if (oldIam) await oldIam.failIam();
    await pending.finish(mode === 'stale-failure');
  } else if (mode === 'query') {
    // Object read permission stays valid. Only the original filter is no longer allowed.
    const query = start('denied', { allowed: false });
    await query.grant();
    await query.finish();
  } else {
    const normal = start('current');
    await normal.grant();
    await normal.finish();
    if (mode === 'block') return normal.began;
  }
  return trace;
}

async function observe(root, mode) {
  debug('access recovery %s', mode);
  const child = spawnSync(process.execPath, ['--permission', fileURLToPath(import.meta.url), mode], {
    input: recovery(root),
    env: {},
    encoding: 'utf8',
    timeout: 1200,
    maxBuffer: 16384,
  });
  if (child.status !== 0 || !child.stdout) {
    debug('access recovery unavailable %s', mode);
    throw Error('unverified_access_example');
  }
  return JSON.parse(child.stdout);
}

// The isolated child must never read another file, including expectations.
const exampleOutput = import.meta.main
  ? undefined
  : (await import('../comparison-contract.mjs')).exampleOutput;
const latest = ['other.publish', 'other.read-check'];
export const accessScenarios = import.meta.main
  ? []
  : [
      [
        'ready',
        '同代权限和 Schema 成对发布，重算已打开页面并核对读取资格',
        exampleOutput('poc.access.ready'),
      ],
      ['block', '恢复时在请求权限前先让旧授权和旧 Schema 不可用', exampleOutput('poc.access.block')],
      ['failure', '权限或 Schema 任一失败都不得发布或进入读取资格核对', []],
      [
        'identity',
        '重试时保留首次绑定，拒绝换人、身份依据缺失及授权或 Schema 范围不符，放行与可信预期匹配的主体',
        exampleOutput('poc.access.identity'),
      ],
      ['iam-late', '过期权限成功不能再启动 Schema 或覆盖新身份', exampleOutput('poc.access.iam-late')],
      ['schema-late', '过期 Schema 成功不影响新身份', exampleOutput('poc.access.schema-late')],
      ['stale-failure', '旧轮次失败不得清除新授权或触发重登', latest],
      ['reentry', '同一身份重新进入也不得接纳上次会话迟到的 Schema', exampleOutput('poc.access.reentry')],
      ['query', '对象仍可读但原筛选条件失效时不自动重放查询', exampleOutput('poc.access.query')],
    ].map(([mode, expected, output]) => [
      'access.' + mode,
      expected,
      output,
      (root) => observe(root, mode),
      mode === 'ready' ? undefined : 'access.ready',
    ]);

if (import.meta.main) {
  // No inherited environment, filesystem permissions, host API or network primitives in the example.
  const flow = readFileSync(0, 'utf8');
  const context = Object.create(null);
  const program =
    '(' +
    exercise +
    ')(' +
    JSON.stringify(process.argv[2]) +
    ', async (api) => {' +
    'const {blockPreviousAccessAndStartRecovery,invalidateSchemaCache,refreshPermissions,refreshSchema,' +
    'assertCurrent,assertKnownScope,assertTrustedBinding,invalidateSessionAndRequireReentry,blockMissingIdentityProof,' +
    'advanceAccessGeneration,closeOrRecomputeOpenSurfaces,originalQueryAllowed,refreshDataOnlyIfReadAllowed} = api;' +
    'let attempt, nextAccess, nextSchema; {\n' +
    flow +
    '\n}})';
  const result = await runInNewContext(program, context, {
    timeout: 300,
    contextCodeGeneration: { strings: false, wasm: false },
  });
  console.log(JSON.stringify(result));
}
