import { evidenceKind, evidenceLabel } from './comparison-contract.mjs';

export function comparisonSummary(rows, other) {
  const priority = [];
  const notes = [...other];
  for (const c of rows) {
    const label = evidenceLabel(evidenceKind(c.id));
    if (c.classification === 'unsupported' && c.after.reason === 'before_contract') {
      const { skill, since, before, after } = c.applicability ?? {};
      notes.push(
        label +
          ' · ' +
          c.id +
          ' · ' +
          skill +
          ' ' +
          before +
          ' → ' +
          after +
          '，未到适用版本 ' +
          since +
          '，保留实测结果，不计通过。',
      );
    }
    if (!['pass', 'unsupported'].includes(c.classification)) {
      const issue = c.after.location ?? c.before.location ?? c.id;
      const describe = (side) =>
        [side.status, side.reason, ...(side.diagnostics ?? [])].filter(Boolean).join(' ');
      const target = ['regression', 'new-failure', 'incomplete'].includes(c.classification)
        ? priority
        : notes;
      target.push(
        label +
          ' · ' +
          c.classification +
          ' ' +
          issue +
          ' ' +
          (c.after.target ?? c.before.target ?? '') +
          '\n  预期 ' +
          c.expected +
          '，实测 ' +
          describe(c.before) +
          ' → ' +
          describe(c.after) +
          '\n  复验 ' +
          c.reproduce,
      );
    }
  }
  const visible = [];
  let size = 0;
  for (const entry of [...priority, ...notes]) {
    const escaped = String(entry).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    if (visible.length >= 40 || size + escaped.length > 10000) continue;
    visible.push(escaped);
    size += escaped.length + 1;
  }
  const omitted = priority.length + notes.length - visible.length;
  if (omitted) visible.push('另有 ' + omitted + ' 条已省略，请查看完整工件。');
  return visible.join('\n');
}
