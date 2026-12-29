import { spawnSync } from 'node:child_process';
import { platformCaseIds } from './platform.mjs';
import { parseArgs } from 'node:util';
import { pinnedHistory } from './skill-review/releases.mjs';
import { versionExitCode } from './skill-review/versioning.mjs';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { reviewSnapshots } from './skill-review/scan.mjs';
import { compare } from './compare.mjs';
import { loadPolicy } from './plan.mjs';

// Use the same probes, versions, controls and expectations as the Actions job.
// Both directories must be complete snapshots. No command from a report is evaluated.
try {
  const [, , base, candidate, id, ...args] = process.argv;
  if (!base || !candidate || (args.length && id !== '--skills')) {
    throw new Error('Usage: node scripts/ci/replay.mjs <base> <candidate> [case-id|--skills]');
  }
  const platform = !id || platformCaseIds.includes(id);
  if (platform && !process.env.CI_PLATFORM_MODULES) {
    const install = resolve(import.meta.dirname, 'with-platform-tools.sh');
    const run = spawnSync('bash', [install, process.execPath, ...process.argv.slice(1)], {
      stdio: 'inherit',
    });
    process.exit(run.status ?? 2);
  }
  const baseRoot = resolve(base);
  const candidateRoot = resolve(candidate);
  // Historical pairs may both predate this CI. Only the standalone diagnostic
  // command may use its own reviewed manifest in that case.
  const hasPolicy = (root) => existsSync(resolve(root, 'ci/contracts.yml'));
  const historical = !hasPolicy(baseRoot) && !hasPolicy(candidateRoot);
  const fallback = resolve(import.meta.dirname, '../..');
  const { policy, bootstrap } = loadPolicy(baseRoot, historical ? fallback : candidateRoot);
  const from = historical ? 'replay tool' : bootstrap ? 'candidate' : 'target';
  console.error('[ci] ci/contracts.yml v' + policy.version + ' from ' + from);
  console.error('[ci] replaying both revisions including controls');
  if (id === '--skills') {
    const { values } = parseArgs({
      args,
      options: {
        history: { type: 'string' },
        channel: { type: 'string', multiple: true },
        check: { type: 'boolean' },
      },
    });
    const history = pinnedHistory(values.history, values.channel, policy.releaseChannels);
    const result = reviewSnapshots(baseRoot, candidateRoot, policy.distribution, history);
    console.log(JSON.stringify(result, null, 2));
    if (values.check) process.exitCode = versionExitCode(result.review.versions);
  } else {
    const { cases } = await compare({
      baseRoot,
      candidateRoot,
      policy,
      platformModules: platform ? process.env.CI_PLATFORM_MODULES : undefined,
    });
    const selected = id ? cases.filter((entry) => entry.id === id) : cases;
    if (!selected.length) throw new Error('Case not found in this pair of revisions');
    console.log(JSON.stringify(selected, null, 2));
    if (
      selected.some((entry) => ['incomplete', 'regression', 'new-failure'].includes(entry.classification))
    ) {
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error('[ci] replay failed: ' + error.message);
  process.exitCode = 2;
}
