// Print proposed bindings for independent review. Never update policy from a CI run.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function canonical(_, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  );
}

// Pin the whole observation against its own checker, sources and raw record hashes.
// Reordering applications or JSON properties does not change the contract.
export function evidenceBindings(data) {
  const groups = {
    runtime: ['runtime-artifacts'],
    config: ['config-source'],
    release: ['release-command'],
    readonly: ['permission', 'readonly'],
  };
  return Object.fromEntries(
    Object.entries(groups).map(([name, files]) => {
      const checkers = Object.fromEntries(files.map((file) => [file, data.checkers[file]]));
      const { inputs, ...observations } = data[name];
      const records = inputs.map((input) => JSON.stringify(input, canonical)).sort();
      for (const key of ['beforeFailures', 'failures']) {
        if (observations[key]) observations[key] = [...observations[key]].sort();
      }
      const contract = JSON.stringify({ name, checkers, lock: data.lock, observations, records }, canonical);
      return [name, createHash('sha256').update(contract).digest('hex')];
    }),
  );
}

if (import.meta.main) {
  console.error('[ci] checking platform evidence bindings');
  try {
    const file = new URL('../../ci/platform-evidence.json', import.meta.url);
    console.log(JSON.stringify(evidenceBindings(JSON.parse(readFileSync(file, 'utf8'))), null, 2));
  } catch (error) {
    console.error('[ci] cannot read evidence records', error.code ?? error.name);
    process.exitCode = 1;
  }
}
