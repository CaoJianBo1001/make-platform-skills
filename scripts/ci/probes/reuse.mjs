// Optional Service example. Do not substitute a checker implementation for a missing revision.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { debuglog } from 'node:util';
import { runInNewContext } from 'node:vm';
import { setImmediate as flush } from 'node:timers/promises';
import { entryVersion } from '../applicability.mjs';
import { applicabilityFor, beforeContract, validVersion } from '../comparison-contract.mjs';
import { evaluatePoc } from './poc.mjs';

const debug = debuglog('comparison');
const service = 'skills/make-app-service';
const guide = 'references/request-reuse.md';
export const reuse = {
  id: 'reuse.subscription',
  source: 'scripts/ci/probes/reuse.mjs',
  command: 'node scripts/ci/probes/reuse.mjs <root>',
  expected: '同键共享、跨代隔离，单独离开不中止同伴，末位离开中止，旧回调与清理不影响新请求',
  output: {
    loads: 2,
    active: 2,
    cancelled: [false, false],
    results: ['current.value', 'next.error', 'next-peer.error', 'peer.value', 'replacement.value'].toSorted(),
    lastCancelled: true,
    replaced: true,
    remaining: 0,
  },
};

export function offersReuse(root) {
  const dir = join(root, service);
  const { skill, since } = applicabilityFor(reuse.id);
  const version = entryVersion(root, skill);
  if (!validVersion(version)) return null;
  // A newer guide is required to provide the example. On old releases run any
  // backport, including malformed markers, but do not infer availability from the filename.
  if (!beforeContract(version, since)) return true;
  try {
    return /pending-list|subscribeList/.test(readFileSync(join(dir, guide), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return readFileSync(join(dir, 'SKILL.md'), 'utf8').includes(guide);
  }
}

export const reuseObservation = (supported, actual) =>
  supported === null
    ? { status: 'incomplete', reason: 'unknown_rule_version' }
    : supported
      ? evaluatePoc(reuse, actual)
      : { status: 'unsupported', reason: 'no_subscription_example' };

function subscriber(root) {
  const source = readFileSync(join(root, service, guide), 'utf8');
  const parts = [
    ...source.matchAll(
      /<!--\s*pending-list\s*-->\s*(`{3,}|~{3,})[ \t]*(?:js|javascript)\s*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gim,
    ),
  ];
  if (parts.length !== 1) throw Error('missing_or_ambiguous_subscription');
  return runInNewContext(
    parts[0][2] + '\nsubscribeList',
    { AbortController },
    {
      timeout: 300,
      contextCodeGeneration: { strings: false, wasm: false },
    },
  );
}

async function exercise(subscribe) {
  const pending = new Map(),
    requests = [],
    results = [];
  const listen = (key, name, current = () => true) =>
    subscribe(
      pending,
      key,
      (signal) => {
        const task = Promise.withResolvers();
        requests.push({ ...task, signal, key });
        return task.promise;
      },
      current,
      (result) => results.push(name + '.' + (result.error ? 'error' : result.value)),
    );
  const key = 'list@1';
  const leave = listen(key, 'left');
  const finish = listen(key, 'current');
  listen(key, 'peer');
  let active = true;
  listen(key, 'expired', () => active);
  listen('list@2', 'next');
  listen('list@2', 'next-peer');
  await flush();
  active = false;
  leave();
  leave();
  // Only cancellation while a request is pending affects active peers.
  // Completion handlers may dispose of their controllers after delivery.
  await flush();
  const observation = {
    loads: requests.length,
    active: pending.size,
    cancelled: requests.map((r) => r.signal.aborted),
    results,
  };
  if (requests.length !== 2) return observation;
  // The order in which unrelated loads start and settle is not part of this contract.
  for (const task of requests) {
    if (task.key === key) task.resolve('value');
    else task.reject(Error('unavailable'));
  }
  await flush();
  finish();
  const release = listen(key, 'old');
  await flush();
  release();
  observation.lastCancelled = requests[2]?.signal.aborted ?? false;
  listen(key, 'replacement');
  await flush();
  requests[2]?.resolve('old');
  await flush();
  observation.replaced = pending.has(key) && requests.length === 4;
  requests[3]?.resolve('value');
  await flush();
  return { ...observation, results: results.toSorted(), remaining: pending.size };
}

if (import.meta.main) {
  const root = process.argv[2];
  let observation;
  try {
    const supported = offersReuse(root);
    debug('service subscription example available %s', supported);
    observation = reuseObservation(supported, supported ? await exercise(subscriber(root)) : undefined);
  } catch (error) {
    debug('subscription observation failed %s', error.code ?? error.name);
    observation = { status: 'incomplete', reason: 'unverified_subscription' };
  }
  console.log(JSON.stringify({ [reuse.id]: observation }));
}
