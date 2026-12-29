import { isDeepStrictEqual } from 'node:util';

export function verifyResults(plan, report) {
  const problems = [...plan.problems];
  const failed = [];
  const passed = new Set();
  const exits = new Map();
  const invocations = new Map();
  const ambiguous = new Set();
  const skippedSuites = [];
  const tasks = new Map(plan.tasks.map((t) => [t.suite + ':' + t.file, t]));
  if (!isDeepStrictEqual(report?.scope, plan.scope) || !Array.isArray(report?.events)) {
    return {
      status: 'incomplete',
      problems: [...problems, 'missing or stale execution report'],
      failed,
      executed: 0,
    };
  }
  for (const event of report.events) {
    const entry = event && event.suite + ':' + event.file;
    const task = tasks.get(entry);
    const parents = event?.parents ?? [];
    if (
      !task ||
      !['pass', 'skip', 'fail'].includes(event.status) ||
      (event.invocation !== undefined &&
        (typeof event.invocation !== 'string' || !event.invocation.trim())) ||
      (event.skippedSuite !== undefined &&
        (event.skippedSuite !== true || event.status !== 'skip' || !event.test || !event.invocation)) ||
      !Array.isArray(parents) ||
      parents.some((name) => typeof name !== 'string' || !name) ||
      (event.test === undefined ? parents.length : typeof event.test !== 'string' || !event.test)
    ) {
      problems.push('invalid execution record');
      continue;
    }
    let id = entry;
    if (event.test !== undefined) {
      const path = [...parents, event.test];
      if (event.skippedSuite) {
        skippedSuites.push({ entry, path, invocation: event.invocation });
        continue;
      }
      const fullName = path.join('::');
      // A skipped parent may emit no events for its children. Matching
      // a leaf because it looks unique would let another suite take its place.
      const expected = task.tests?.includes(fullName) && isDeepStrictEqual(fullName.split('::'), path);
      if (!expected && event.status !== 'fail') continue;
      id += ':' + fullName;
      if (expected) {
        const seen = invocations.get(id) ?? new Set();
        // A unique legacy outcome is usable, but without invocation IDs
        // a duplicate cannot be distinguished from a same-run namesake.
        if (seen.has(event.invocation) || (seen.size && (!event.invocation || seen.has(undefined)))) {
          ambiguous.add(id);
        }
        seen.add(event.invocation);
        invocations.set(id, seen);
      }
    }
    if (event.status === 'fail') failed.push(id);
    if (event.status !== 'pass') continue;
    if (!Object.entries(task.packages ?? {}).every(([key, v]) => event.packages?.[key] === v)) {
      problems.push('wrong package matrix: ' + id);
    } else {
      passed.add(id);
      if (event.test === undefined) exits.set(entry, (exits.get(entry) ?? 0) + 1);
    }
  }
  // Check after collecting both orders. A different group, or a later complete
  // rerun of the same group, is not a collision.
  for (const { entry, path, invocation } of skippedSuites) {
    for (const name of tasks.get(entry).tests ?? []) {
      const parts = name.split('::');
      if (parts.length <= path.length || !path.every((s, i) => parts[i] === s)) continue;
      const id = entry + ':' + name;
      if (invocations.get(id)?.has(invocation)) ambiguous.add(id);
    }
  }
  for (const [id, task] of tasks) {
    for (const name of [id, ...(task.tests ?? []).map((t) => id + ':' + t)]) {
      const runs = invocations.get(name)?.size ?? 0;
      if (ambiguous.has(name) || (runs > 1 && runs > (exits.get(id) ?? 0))) {
        passed.delete(name);
        problems.push('ambiguous named test: ' + name);
      } else if (!passed.has(name) && !failed.includes(name)) problems.push('not executed: ' + name);
    }
  }
  const status = failed.length ? 'fail' : problems.length ? 'incomplete' : 'pass';
  return { status, problems, failed, executed: passed.size };
}
