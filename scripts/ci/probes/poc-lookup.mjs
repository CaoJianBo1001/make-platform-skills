// Controlled TASK consumer. The revisions supply metadata and task policy. The host and services are fixtures.
// Each request crosses a JSON boundary before it reaches the in-memory service.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
const workflow = '/workflow/v1/bpm-task';
const record = '/data/v1/record';
class Denied extends Error {
  constructor(code) {
    super(code);
    this.code = code;
    debug('lookup denied %s', code);
  }
}

function permissions(raw) {
  const normalize = (value) =>
    ['field', 'FIELDS'].includes(value.scope) ? { scope: 'FIELDS', fields: value.fields } : { scope: 'NONE' };
  return { viewPermission: normalize(raw.viewPermission), editPermission: normalize(raw.editPermission) };
}

export async function runReference(root, input, capture) {
  debug('lookup %s', input.kind);
  const load = (file) => import(pathToFileURL(join(root, 'skills/make-app-approval/assets', file)));
  const { normalizeBpmFormMetadata } = await load('bpm-form-metadata.mjs');
  const { resolveBpmLookupDependencies } = await load('bpm-lookup-metadata.mjs');
  const { readTaskDetailWithPolicy } = await load('task-detail-policy.mjs');
  const { roles, reference, targetPolicy, actionType, comment } = input;
  const key = roles.lookupField;
  const send = (url, operation, data) => {
    const body = JSON.stringify(data);
    capture({ method: 'POST', url, target: 'MakeService.' + operation, body });
    return JSON.parse(body);
  };
  const requested = send(workflow, 'GetResource', reference);
  const task = structuredClone(input.task);
  if (task.taskId !== requested.taskId || task.processInstanceId !== requested.processInstanceId)
    throw new Denied('TASK_MISMATCH');
  const { appKey, entityKey } = task;
  const node = normalizeBpmFormMetadata(task.formMetadata, { appKey, entityKey, processKey: task.bpmKey });
  const detail = readTaskDetailWithPolicy(
    { ...task, fieldPermission: permissions(task.fieldPermission) },
    ({ actions, fieldPermission }) => structuredClone({ actions, fieldPermission }),
  );
  const allowed = (p) => p.scope === 'FIELDS' && p.fields.includes(key);
  if (
    !allowed(detail.fieldPermission.viewPermission) ||
    !allowed(detail.fieldPermission.editPermission) ||
    !detail.actions.length ||
    (actionType && !detail.actions.some((action) => action.actionType === actionType))
  )
    throw new Denied('TASK_FIELD_DENIED');
  // Compare to the original input, not the resolver's mutable, normalized copy.
  const source = input.task.formMetadata.fields.find((field) => (field.key ?? field.fieldKey) === key);
  const expected = { ...source?.properties, ...source?.lookup };
  const definitions = resolveBpmLookupDependencies(node, [key]);
  const [definition] = definitions;
  if (
    definitions.length !== 1 ||
    definition?.fieldKey !== key ||
    !expected.relationKey ||
    definition.relationKey !== expected.relationKey ||
    !expected.targetFieldType ||
    definition.targetFieldType !== expected.targetFieldType
  )
    throw new Denied('LOOKUP_METADATA_MISMATCH');
  const { targetEntityKey, targetFieldKey, multiple } = definition;
  if (targetEntityKey !== roles.targetEntity || targetFieldKey !== roles.targetTextField)
    throw new Denied('TARGET_FIELD_DENIED');
  const target = { appKey, entityKey: targetEntityKey };
  const policy = targetPolicy?.entityKey === targetEntityKey ? targetPolicy : undefined;
  if (input.kind === 'task-lookup') {
    const { keyword, page, size } = input;
    const terms = [`${targetFieldKey}.contains(${JSON.stringify(keyword)})`];
    if (policy) terms.push(`${policy.fieldKey} == ${JSON.stringify(policy.normal)}`);
    const query = send(record, 'ListResources', {
      ...target,
      filter: { expression: terms.join(' && ') },
      pagination: { page, size },
    });
    const eligible = input.targetRecords.filter(
      (row) => row[targetFieldKey].includes(keyword) && (!policy || row[policy.fieldKey] === policy.normal),
    );
    const offset = (query.pagination.page - 1) * query.pagination.size;
    return {
      ids: eligible.slice(offset, offset + query.pagination.size).map((row) => row.recordID),
      total: eligible.length,
    };
  }
  // This fixture submits exactly one single-select field. No Data write or relation conversion.
  if (input.kind !== 'task-reference') throw Error('Unknown reference scenario');
  const selected = input.recordPatch[key];
  if (multiple !== false || typeof selected !== 'string' || !selected)
    throw new Denied('LOOKUP_VALUE_INVALID');
  send(record, 'GetResource', { ...target, recordID: selected });
  if (policy && input.targetState !== policy.normal) throw new Denied('DRAFT_REFERENCE_INVALID');
  return send(workflow, 'CreateResource', {
    ...reference,
    actionType,
    comment,
    recordPatch: { [key]: selected },
  });
}

const selectedId = '910000000000000023';
const fixture = () => {
  const reference = { taskId: 'task-3', processInstanceId: 'process-2' };
  const identity = { appKey: 'tenant-app', entityKey: 'request' };
  const permission = { scope: 'field', fields: ['relatedItem'] };
  return {
    reference,
    roles: { lookupField: 'relatedItem', targetEntity: 'catalog', targetTextField: 'caption' },
    targetPolicy: { entityKey: 'catalog', fieldKey: 'publication', normal: 'live', draft: 'pending' },
    task: {
      ...reference,
      ...identity,
      taskStatus: 'PENDING',
      bpmKey: 'flow',
      actions: [{ actionType: 'APPROVE' }],
      fieldPermission: { viewPermission: permission, editPermission: permission },
      formMetadata: {
        ...identity,
        processKey: 'flow',
        nodeKey: 'stage',
        nodeName: 'Review',
        fields: [
          {
            fieldKey: 'relatedItem',
            fieldName: 'Related',
            makeFieldType: 'LOOKUP',
            lookup: {
              relationKey: 'relation',
              targetFieldKey: 'caption',
              targetFieldType: 'Make.Field.Text',
            },
          },
        ],
        relations: [
          {
            key: 'relation',
            properties: {
              from: { entityKey: 'catalog', cardinality: 'one' },
              to: { entityKey: 'request', cardinality: 'many' },
            },
          },
        ],
      },
    },
  };
};

async function observe(root, change, submit) {
  const input = fixture();
  const requests = [];
  const capture = (request) => requests.push({ ...request, body: JSON.parse(request.body) });
  let candidates = null;
  try {
    candidates = await runReference(
      root,
      {
        ...input,
        kind: 'task-lookup',
        page: 2,
        size: 1,
        keyword: 'sample',
        targetRecords: [
          { recordID: 'excluded', caption: 'sample', publication: 'pending' },
          { recordID: 'other', caption: 'unrelated', publication: 'live' },
          { recordID: 'first', caption: 'sample', publication: 'live' },
          { recordID: selectedId, caption: 'sample', publication: 'live' },
        ],
      },
      capture,
    );
    const current = {
      ...input,
      kind: 'task-reference',
      actionType: 'APPROVE',
      comment: 'ok',
      recordPatch: { relatedItem: candidates.ids[0] },
      targetState: 'live',
    };
    change(current);
    await runReference(root, current, capture);
    return { candidates, requests, outcome: 'submitted' };
  } catch (error) {
    if (!(error instanceof Denied) || (!submit && !candidates)) throw error;
    return { candidates, requests, outcome: error.code };
  }
}

// Independent wire expectations include every request in order, including both task reads.
const read = {
  method: 'POST',
  url: workflow,
  target: 'MakeService.GetResource',
  body: { taskId: 'task-3', processInstanceId: 'process-2' },
};
const list = {
  method: 'POST',
  url: record,
  target: 'MakeService.ListResources',
  body: {
    appKey: 'tenant-app',
    entityKey: 'catalog',
    pagination: { page: 2, size: 1 },
    filter: { expression: 'caption.contains("sample") && publication == "live"' },
  },
};
const get = {
  method: 'POST',
  url: record,
  target: 'MakeService.GetResource',
  body: { appKey: 'tenant-app', entityKey: 'catalog', recordID: selectedId },
};
const write = {
  method: 'POST',
  url: workflow,
  target: 'MakeService.CreateResource',
  body: { ...read.body, actionType: 'APPROVE', comment: 'ok', recordPatch: { relatedItem: selectedId } },
};
export const lookupScenarios = [
  [
    'submit',
    '分发解析器识别当前节点的单选关联，受控宿主按目标重查后发送 ID 补丁',
    'submitted',
    [get, write],
    () => {},
  ],
  [
    'node-revoked',
    '分发任务策略保留节点撤销的编辑限制，受控宿主不再读取目标或办理',
    'TASK_FIELD_DENIED',
    [],
    (s) => {
      s.task.fieldPermission.editPermission = { scope: 'none' };
    },
  ],
].map(([name, expected, outcome, tail, change]) => [
  'reference.' + name,
  expected,
  { candidates: { ids: [selectedId], total: 2 }, requests: [read, list, read, ...tail], outcome },
  (root) => observe(root, change, name === 'submit'),
  name === 'submit' ? undefined : 'reference.submit',
]);
