// Simulate a complete model response. Production must derive its expected paths independently.
export function checkedRules({ coverage }) {
  const paths = new Map();
  for (const row of coverage) {
    for (const id of row.applied) {
      if (!paths.has(id)) paths.set(id, new Set());
      paths.get(id).add(row.path);
    }
  }
  return Array.from(paths, ([ruleId, files]) => ({
    ruleId,
    paths: [...files],
    status: 'checked',
    basis: 'Compared both versions against the documented caller contract.',
  }));
}
