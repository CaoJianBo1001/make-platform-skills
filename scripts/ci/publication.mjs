import { execFileSync } from 'node:child_process';
import { releaseHistory } from './skill-review/releases.mjs';

// A PR is compared to its target, never to an intermediate contributor commit.
// A feature-branch push can update the same draft more than once before its PR.
const branch = (scope) => (scope.pr ? scope.baseRef : scope.baseRef.replace(/^refs\/heads\//, ''));
export function releaseChannels(channels = ['main', 'beta']) {
  if (
    !Array.isArray(channels) ||
    !channels.length ||
    new Set(channels).size !== channels.length ||
    channels.some(
      (name) => typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || name.includes('..'),
    )
  ) {
    throw Error('Invalid release channels');
  }
  return channels;
}
export function publicationPlan(scope, configured) {
  const channels = releaseChannels(configured);
  return { releaseChannels: channels, versionEnforced: scope.pr > 0 || channels.includes(branch(scope)) };
}

const git = (repo, ...args) =>
  execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15000,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      PATH: process.env.PATH,
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim();

// A sibling release branch can advance between coverage and the independent
// gate. Retain the earlier pin only after checking first-parent membership and
// all intervening publications. Equal endpoints alone could hide a rollback.
function verifiedPin(repo, tip, earlier, units) {
  if (earlier === tip || typeof earlier !== 'string' || !/^[a-f0-9]{40}$/.test(earlier)) return tip;
  if (!git(repo, 'rev-list', '--first-parent', tip).split('\n').includes(earlier)) return tip;
  const changes = git(
    repo,
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--format=',
    '--raw',
    '--no-renames',
    earlier + '..' + tip,
    '--',
    ...units.map((unit) => ':(literal)skills/' + unit + '/'),
  );
  return changes ? tip : earlier;
}

export function fromPublishedChannels(repo, scope, channels, previous = {}) {
  return (units) => {
    const refs = Object.fromEntries(
      channels.map((channel) => {
        if (channel === branch(scope)) return [channel, scope.baseSha];
        const tip = git(repo, 'rev-parse', '--verify', 'refs/remotes/origin/' + channel + '^{commit}');
        return [channel, verifiedPin(repo, tip, previous?.[channel], units)];
      }),
    );
    return releaseHistory(repo, refs, units);
  };
}

export function versionNotes(versions) {
  const notes = (versions.unresolved ?? []).map((path) => '无法核对发布单元 ' + path);
  for (const row of versions.checks) {
    for (const item of row.issues) {
      const change = row.unit + ' · ' + (row.before ?? '无') + ' → ' + (row.after ?? '无有效版本');
      notes.push([item.code, change, item.message, '变更 ' + row.changed.slice(0, 5).join('、')].join(' · '));
      for (const conflict of (item.conflicts ?? []).slice(0, 3))
        notes.push('  已发布 ' + conflict.channel + ' @ ' + conflict.commit + ' · ' + conflict.digest);
    }
  }
  return notes;
}
