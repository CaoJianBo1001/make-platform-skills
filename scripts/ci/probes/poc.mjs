// A small offline consumer of the distributed adapters. Fixtures and expectations
// live on the checker side. Each revision runs in its own Node process.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { debuglog, isDeepStrictEqual } from 'node:util';

import { entryVersion } from '../applicability.mjs';
import { applicabilityFor, versionedExample } from '../comparison-contract.mjs';
import { draftScenarios } from './poc-draft.mjs';
import { lookupScenarios } from './poc-lookup.mjs';
import { accessScenarios } from './poc-access.mjs';

const debug = debuglog('comparison');
const approval = 'make-app-approval/assets/';
const load = (root, file) => import(pathToFileURL(join(root, 'skills', file)));

// Current and previously accepted encoder diagnostics identify the field
// and the finite-number constraint. Runtime TypeErrors also mention fields.
function rejectsNonfiniteQuantity(error) {
  if (!(error instanceof Error) || !/(?<![\w$])quantity(?![\w$]|\.[\w$])/.test(error.message)) return false;
  return (
    /非有限|必须(?:是|为)?有限|有限数/.test(error.message) ||
    /(?<![.$])\b(?:non[- ]?finite|not finite|must be finite|finite number|outside the supported range)\b/i.test(
      error.message,
    )
  );
}

async function edit(root, mode) {
  const { buildOrdinaryRecordUpdate } = await load(
    root,
    'makeui/assets/record-page-patterns/ordinary-record-update.mjs',
  );
  const { singleSelectSubmitValue } = await load(root, 'makeui/assets/single-select-value.mjs');
  const { getOrdinaryRecordWriteRestriction } = await load(root, approval + 'record-write-policy.mjs');
  // This fixture uses sparse PATCH. Only the synthetic host assigns roles or defines clear semantics.
  const visibleKeys = new Set(['quantity', 'note', 'category', 'managed', 'unchanged']);
  const editableKeys = new Set(['quantity', 'note', 'category', 'hidden', 'unchanged']);
  const update = (changes) =>
    buildOrdinaryRecordUpdate({
      changedValues: new Map(Object.entries(changes)),
      visibleKeys,
      editableKeys,
      encodeFieldValue: (key, value) => (key === 'category' ? singleSelectSubmitValue(value, null) : value),
    });
  if (mode === 'nonfinite') {
    // Identical valid control prevents a broken encoder from satisfying a negative assertion.
    const attempt = (number) => update({ quantity: number });
    if (attempt(1.25)?.data?.quantity !== 1.25) throw Error('missing_numeric_control');
    try {
      attempt(Infinity);
      return 'accepted';
    } catch (error) {
      if (rejectsNonfiniteQuantity(error)) return 'rejected';
      throw error;
    }
  }
  const stale = { hidden: 'not visible', managed: 'not editable' };
  const changes =
    mode === 'noop'
      ? stale
      : { ...stale, quantity: 0, note: '', category: [{ label: 'Open', value: 'open' }] };
  const states = mode === 'terminal' ? ['APPROVED', 'REJECTED', 'CANCELLED'] : ['UNSUBMITTED'];
  const writes = [];
  for (const status of states) {
    const current = { status: 'APPROVED', qfei_process_instance_status: status, qfei_is_locked: false };
    // Model the package returning no restriction, so the shipped fallback must handle all terminal states.
    if (getOrdinaryRecordWriteRestriction(current, () => null)) continue;
    const body = update(changes);
    if (body === undefined) continue;
    const request = new Request('https://host.invalid/records/1', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    writes.push(await request.json());
  }
  return writes;
}

async function task(root, taskStatus, hasAction) {
  const { readTaskDetailWithPolicy } = await load(root, approval + 'task-detail-policy.mjs');
  const { singleSelectFormValue } = await load(root, 'makeui/assets/single-select-value.mjs');
  const raw = {
    taskStatus,
    actions: hasAction ? [{ actionType: 'SUBMIT' }] : [],
    formData: { category: [{ label: 'Open', value: 'open' }] },
    fieldPermission: { editPermission: { scope: 'FIELDS', fields: ['category'] } },
  };
  // This decoder emulates a package that drops taskStatus. Never infer editability from actions alone.
  const detail = readTaskDetailWithPolicy(raw, ({ actions, fieldPermission, formData }) =>
    structuredClone({ actions, fieldPermission, formData }),
  );
  const edit = detail.fieldPermission.editPermission;
  return {
    editable: edit.scope === 'FIELDS' && edit.fields.includes('category'),
    scope: edit.scope,
    fields: edit.scope === 'FIELDS' ? [...new Set(edit.fields)].sort() : [],
    actions: detail.actions.map((item) => item.actionType),
    value: singleSelectFormValue(detail.formData.category),
  };
}

async function lookup(root, mode) {
  const { normalizeBpmFormMetadata } = await load(root, approval + 'bpm-form-metadata.mjs');
  const { resolveBpmLookupDependencies } = await load(root, approval + 'bpm-lookup-metadata.mjs');
  const identity = { appKey: 'example', entityKey: 'source', processKey: 'flow', nodeKey: 'node' };
  const source = { entityKey: 'source', cardinality: 'one' };
  const target = { entityKey: 'target', cardinality: mode === 'reverse' ? 'many' : 'one' };
  const raw = {
    ...identity,
    nodeName: 'Review',
    fields: [
      {
        fieldKey: 'related',
        fieldName: 'Related',
        makeFieldType: 'LOOKUP',
        lookup: { relationKey: 'link', targetFieldKey: 'title', targetFieldType: 'Make.Field.Text' },
      },
      { key: 'unrequested', name: 'Other', type: 'Make.Field.Lookup', properties: { relationKey: 'absent' } },
    ],
    relations: [
      {
        key: 'link',
        appKey: mode === 'foreign' ? 'other' : identity.appKey,
        properties: mode === 'reverse' ? { from: target, to: source } : { from: source, to: target },
      },
    ],
  };
  try {
    const node = normalizeBpmFormMetadata(raw, identity);
    const links = resolveBpmLookupDependencies(node, ['related']);
    if (links.length !== 1) return { count: links.length };
    const { fieldKey, relationKey, targetEntityKey, targetFieldKey, targetFieldType, multiple } = links[0];
    return { fieldKey, relationKey, targetEntityKey, targetFieldKey, targetFieldType, multiple };
  } catch (error) {
    if (error?.code === 'BPM_FORM_METADATA_INVALID') return 'invalid-metadata';
    throw error;
  }
}

const readOnly = { editable: false, scope: 'NONE', fields: [], actions: [], value: 'open' };
const single = {
  fieldKey: 'related',
  relationKey: 'link',
  targetEntityKey: 'target',
  targetFieldKey: 'title',
  targetFieldType: 'Make.Field.Text',
  multiple: false,
};
const scenarios = [
  [
    'record.patch',
    '局部保存只写可见可编辑的变更，保留零值、清空和单选标量',
    [{ data: { quantity: 0, note: '', category: 'open' } }],
    (root) => edit(root, 'patch'),
  ],
  ['record.noop', '仅有隐藏或只读字段变化时零写入', [], (root) => edit(root, 'noop'), 'record.patch'],
  [
    'record.terminal',
    '通过、拒绝、撤回后解锁也不得写入',
    [],
    (root) => edit(root, 'terminal'),
    'record.patch',
  ],
  ['record.nonfinite', '非有限数字在 JSON 转换前拒绝', 'rejected', (root) => edit(root, 'nonfinite')],
  [
    'task.pending',
    '保留待办节点允许的编辑、动作及原始值',
    { editable: true, scope: 'FIELDS', fields: ['category'], actions: ['SUBMIT'], value: 'open' },
    (root) => task(root, 'PENDING', true),
  ],
  [
    'task.completed',
    '已办即使带有旧动作也只读并保留回显',
    readOnly,
    (root) => task(root, 'COMPLETED', true),
    'task.pending',
  ],
  [
    'task.no-actions',
    '没有可用动作的待办只读并保留回显',
    readOnly,
    (root) => task(root, 'PENDING', false),
    'task.pending',
  ],
  ['lookup.forward', '同次节点元数据只解析当前指定关联', single, (root) => lookup(root, 'forward')],
  [
    'lookup.reverse',
    '反向关系使用目标端对象和基数',
    { ...single, multiple: true },
    (root) => lookup(root, 'reverse'),
  ],
  [
    'lookup.foreign',
    '拒绝跨应用的关系声明',
    'invalid-metadata',
    (root) => lookup(root, 'foreign'),
    'lookup.forward',
  ],
];

export const pocCases = [
  ['poc', scenarios],
  ['poc-draft', draftScenarios],
  ['poc-lookup', lookupScenarios],
  ['poc-access', accessScenarios],
].flatMap(([file, group]) =>
  group.map(([name, expected, output, run, control]) => ({
    id: 'poc.' + name,
    expected,
    output,
    run,
    control: control && 'poc.' + control,
    source: 'scripts/ci/probes/' + file + '.mjs',
    command: 'node scripts/ci/probes/poc.mjs <root>',
  })),
);

// The gate re-evaluates the recorded observation with the protected target's expectations.
export function evaluatePoc(scenario, actual, control) {
  if (actual === undefined) return { status: 'incomplete', reason: 'missing_observation' };
  if (!isDeepStrictEqual(actual, scenario.output)) {
    return { status: 'fail', reason: 'unexpected_output', actual, diagnostics: [JSON.stringify(actual)] };
  }
  if (scenario.control && control?.status !== 'pass') {
    return { status: 'incomplete', reason: 'missing_control:' + scenario.control, actual };
  }
  return { status: 'pass', actual };
}

async function observe(root) {
  const results = {};
  const versions = new Map();
  debug('starting host adapter scenarios');
  for (const scenario of pocCases) {
    const { id, run, control } = scenario;
    try {
      const actual = await run(root);
      const rule = applicabilityFor(id);
      if (rule && !versions.has(rule.skill)) versions.set(rule.skill, entryVersion(root, rule.skill));
      results[id] = rule
        ? versionedExample(id, versions.get(rule.skill), actual, results[control])
        : evaluatePoc(scenario, actual, results[control]);
    } catch (error) {
      results[id] = { status: 'incomplete', reason: error?.code ?? 'poc_observation_failed' };
    }
    debug('%s %s', id, results[id].status);
  }
  return results;
}

if (import.meta.main) console.log(JSON.stringify(await observe(process.argv[2])));
