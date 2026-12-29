import { spec } from 'node:test/reporters';
import { Readable } from 'node:stream';
import { record } from './evidence.mjs';

async function* observe(events) {
  // Node's start/pass/fail events are reported in declaration order, even
  // when bodies finish concurrently. Suite completion isn't a test body.
  const lineage = [];
  for await (const event of events) {
    const { type, data } = event;
    if (type === 'test:start') lineage[data.nesting] = data.name;
    if (data?.file && (type === 'test:pass' || type === 'test:fail')) {
      // Node reports the reason itself, including the empty string.
      const skipped = [data.skip, data.todo].some((flag) => flag === true || typeof flag === 'string');
      const status = skipped ? 'skip' : type === 'test:pass' ? 'pass' : 'fail';
      // A skipped suite never emits its children's test events. Preserve the
      // skipped path without counting suite completion as a named test.
      const skippedSuite = data.details?.type === 'suite' && skipped;
      if (data.details?.type === 'test' || skippedSuite)
        record(data.file, status, data.name, lineage.slice(0, data.nesting), skippedSuite);
    }
    yield event;
  }
}

// Keep Node's normal human-readable failures alongside the evidence.
export default async function* reporter(events) {
  yield* Readable.from(observe(events)).pipe(new spec());
}
