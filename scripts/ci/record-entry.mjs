// Loaded only in instrumented steps. Ignore npm and compiler wrappers, then
// drop this preload before the test starts its own fixtures or CLI processes.
import { relative } from 'node:path';
import { isNodeEntry } from './entry-types.mjs';
import { record } from './evidence.mjs';

const entry = process.argv[1];
if (entry && isNodeEntry(entry) && /^(?:scripts|skills)\//.test(relative(process.cwd(), entry))) {
  delete process.env.NODE_OPTIONS;
  process.once('exit', (code) => record(entry, code === 0 ? 'pass' : 'fail'));
}
