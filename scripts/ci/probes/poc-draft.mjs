// This consumer exercises the verifier shipped by each revision. It is not an application handler.
// Only declared fixture roles carry policy. In particular, the two state fields are unrelated.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { debuglog, isDeepStrictEqual } from 'node:util';
import { runReference } from './poc-lookup.mjs';

const debug = debuglog('comparison');
const mapping = {
  sourceEntity: 'request',
  targetEntity: 'catalog',
  textField: 'label',
  numericField: 'amount',
  stateField: 'lifecycle',
  normal: 'live',
  draft: 'editing',
  targetTextField: 'caption',
  targetStateField: 'availability',
  targetNormal: 'listed',
  targetDraft: 'private',
  relationKey: 'request_catalog',
  lookupField: 'item',
};
const load = (root, file) => import(pathToFileURL(join(root, 'skills', file)));
const taskUrl = '/workflow/v1/bpm-task';
const post = (url, data) => ({
  method: 'POST',
  url,
  target: 'MakeService.CreateResource',
  body: JSON.stringify(data),
});
class Refusal extends Error {}

function numeric({ field, input, intent, policy }) {
  const value = { absent: undefined, blank: null, clear: null, zero: 0, untouched: field.defaultValue }[
    input
  ];
  const data = { [field.key]: value };
  if (policy) data[policy.fieldKey] = intent === 'draft' ? policy.draft : policy.normal;
  const url =
    intent === 'submit'
      ? '/workflow/v1/bpm-process-submit'
      : '/data/v1/record' + (intent === 'draft' ? '?isDraft=true' : '');
  return post(url, { data });
}

function decode(raw) {
  const { viewPermission: view, editPermission: edit } = raw.fieldPermission;
  if (edit.fields.some((key) => !view.fields.includes(key))) throw new Refusal('invalid_fields');
  return structuredClone({ actions: raw.actions, fieldPermission: raw.fieldPermission });
}

async function taskCase(root, input, capture) {
  const { task, policy, configured, reference, actionType, comment, recordPatch } = input;
  const managed = (key) => configured && policy?.entityKey === task.entityKey && key === policy.fieldKey;
  const asFields = (p) => {
    if (p.scope !== 'field') throw Error('unknown_permission_scope');
    return { scope: 'FIELDS', fields: [...p.fields] };
  };
  const raw = {
    ...task,
    fieldPermission: {
      viewPermission: asFields(task.fieldPermission.viewPermission),
      editPermission: asFields(task.fieldPermission.editPermission),
    },
  };
  if (input.kind === 'task-detail') {
    const { readTaskDetailWithPolicy } = await load(root, 'make-app-approval/assets/task-detail-policy.mjs');
    const detail = readTaskDetailWithPolicy(raw, decode);
    const { viewPermission, editPermission } = detail.fieldPermission;
    const fields = viewPermission.fields.map((key) => ({
      key,
      visible: true,
      editable: editPermission.scope === 'FIELDS' && editPermission.fields.includes(key) && !managed(key),
    }));
    return { fields, actions: detail.actions };
  }
  // A direct submission must be checked independently of UI projection.
  const { actions, fieldPermission } = decode(raw);
  const action = actions.find((a) => a.actionType === actionType);
  if (
    task.taskStatus !== 'PENDING' ||
    task.taskId !== reference.taskId ||
    task.processInstanceId !== reference.processInstanceId ||
    !action ||
    (action.commentPolicy === 'required' && !comment)
  )
    throw Error('invalid_task_context');
  const body = { ...reference, actionType, comment };
  if (actionType === 'RETURN') {
    if (action.returnTargets?.length !== 1) throw Error('ambiguous_return_target');
    capture(post(taskUrl, { ...body, recordPatch: {}, targetNodeKey: action.returnTargets[0].nodeKey }));
    return;
  }
  const keys = Object.keys(recordPatch);
  if (keys.some((key) => !fieldPermission.editPermission.fields.includes(key)))
    throw Error('unexpected_field');
  if (keys.some(managed)) throw new Refusal('managed_field');
  capture(post(taskUrl, { ...body, recordPatch }));
}

async function consume(root, input, capture) {
  switch (input.kind) {
    case 'numeric-record':
      return capture(numeric(input));
    case 'task-detail':
    case 'task-action':
      return taskCase(root, input, capture);
    case 'task-lookup':
    case 'task-reference':
      return runReference(root, input, capture);
    default:
      throw Error('unsupported_host_case');
  }
}

const controls = {
  'draft.intents': [
    '保存、草稿、提交分开序列化，缺省、清空、零、预填和空白分开处理',
    { taskEnabled: false, newProjectFormEmptyValues: true },
    15,
    15,
    0,
  ],
  'draft.disabled': ['未启用草稿且无状态字段的表单正常保存，不额外附加状态', { draftEnabled: false }, 4, 4, 0],
  'managed.actions': [
    '先验证原节点授权，仅保护登记字段，混合补丁整单拒绝，退回保留唯一目标',
    { intents: [], taskReferences: false },
    12,
    5,
    5,
  ],
  'reference.pagination': [
    '按目标策略与显示字段搜索后分页，重验目标，退回免查',
    { intents: [], taskManagedFields: false, taskReferences: true },
    4,
    2,
    1,
  ],
};

// Count each required behavior once. More cases in a newer verifier are welcome, but
// cannot replace a missing action, intent, or genuine refusal.
const intents = ['save', 'draft', 'submit'];
const actions = ['APPROVE', 'REJECT', 'SUBMIT'];
const numericInputs = ['absent', 'clear', 'zero', 'untouched'];
const required = {
  'draft.intents': intents.flatMap((intent) =>
    [...numericInputs, 'blank'].map((input) => intent + '.' + input),
  ),
  'draft.disabled': numericInputs.map((input) => 'save.' + input),
  'managed.actions': [
    'registered',
    'ordinary',
    'invalid_fields',
    'same-value',
    'unregistered',
    'RETURN',
    ...actions.flatMap((action) => [action, action + '.mixed']),
  ],
  'reference.pagination': ['RETURN', 'list', 'formal', 'denied'],
};

function behavior(s, denial) {
  const { kind, recordPatch: patch, roles, configured, actionType: action } = s;
  if (kind === 'numeric-record') return s.intent + '.' + s.input;
  if (kind === 'task-detail') return denial ?? (configured ? 'registered' : 'ordinary');
  if (kind === 'task-lookup') return 'list';
  if (kind === 'task-reference') {
    if (denial === 'DRAFT_REFERENCE_INVALID') return 'denied';
    if (s.targetState === s.targetPolicy.normal) return 'formal';
    return;
  }
  if (action === 'RETURN') return action;
  const state = patch[roles.stateField];
  if (!configured && state === roles.draft) return 'unregistered';
  if (denial === 'managed_field') {
    if (state === roles.draft && Object.hasOwn(patch, roles.textField)) return action + '.mixed';
    if (state === roles.normal && action === 'APPROVE' && Object.keys(patch).length === 1)
      return 'same-value';
  }
  if (
    configured &&
    !denial &&
    Object.hasOwn(patch, roles.textField) &&
    !Object.hasOwn(s.task.formData, roles.stateField)
  )
    return action;
}

// Mutate only the observed wire or the rejected action. Pair each mutation with its clean
// run and the expected assertion values. Unrelated exceptions are not detection evidence.
function inject(mode, input, requests, denial, variant) {
  const { kind, intent, recordPatch, actionType, roles, reference, comment } = input;
  const first = requests[0];
  if (kind === 'numeric-record' && intent === variant) {
    const payload = JSON.parse(first.body);
    if (mode === 'draft.state') {
      const expected = intent === 'draft' ? roles.draft : roles.normal;
      const wrong = intent === 'draft' ? roles.normal : roles.draft;
      payload.data[roles.stateField] = wrong;
      first.body = JSON.stringify(payload);
      return [wrong, expected];
    }
    if (mode === 'draft.zero' && input.input === 'zero') {
      payload.data[roles.numericField] = null;
      first.body = JSON.stringify(payload);
      return [null, 0];
    }
  }
  if (kind === 'task-action') {
    if (denial === 'managed_field' && actionType === (variant ?? 'APPROVE')) {
      const { [roles.stateField]: value, ...rest } = recordPatch;
      const mixed = mode === 'managed.mixed' && value === roles.draft && Object.hasOwn(rest, roles.textField);
      if (mixed) {
        requests.push(post(taskUrl, { ...reference, actionType, comment, recordPatch: rest }));
        return [1, 0];
      }
      // A silent no-op and a rejection both write nothing. The verifier must tell them apart.
      if (mode === 'managed.same-value' && value === roles.normal) return [undefined, true];
    }
    if (mode === 'managed.unregistered' && !input.configured && actionType === 'APPROVE') {
      const body = JSON.parse(first.body);
      first.body = JSON.stringify({ ...body, recordPatch: {} });
      return [{}, recordPatch];
    }
    if (mode === 'managed.return' && actionType === 'RETURN') {
      first.body = JSON.stringify({ ...JSON.parse(first.body), recordPatch });
      return [recordPatch, {}];
    }
  }
  if (mode === 'reference.draft-target' && denial === 'DRAFT_REFERENCE_INVALID') {
    // Even a rejected operation is invalid if a write already escaped.
    requests.push(post(taskUrl, { ...reference, actionType, comment, recordPatch }));
    return [1, 0];
  }
  if (mode === 'reference.order' && kind === 'task-reference' && !denial) {
    const index = requests.findIndex(
      (r) => r.url === '/data/v1/record' && r.target === 'MakeService.GetResource',
    );
    if (index < 0 || index >= requests.length - 1) throw Error('missing_target_read');
    requests.push(...requests.splice(index, 1));
    return [false, true];
  }
  if (mode === 'reference.filter' && kind === 'task-lookup') {
    const list = requests.find((r) => r.target === 'MakeService.ListResources');
    const body = JSON.parse(list.body);
    body.filter.expression = body.filter.expression.split(' && ')[0];
    list.body = JSON.stringify(body);
    return [false, true];
  }
}

function rejection(input, error) {
  if (error instanceof Refusal) return error.message;
  if (
    input.kind === 'task-reference' &&
    input.targetState === input.targetPolicy.draft &&
    error?.code === 'DRAFT_REFERENCE_INVALID'
  )
    return error.code;
  throw error;
}

async function exercise(root, group, mode, variant) {
  debug('draft verifier %s', mode ?? group);
  const { verifyDraftHostBoundaries } = await load(
    root,
    'make-app-service/scripts/verify-draft-host-boundaries.mjs',
  );
  const [, options] = controls[group];
  const stats = { calls: 0, writes: 0, denied: 0 };
  const missing = new Set(required[group]);
  let total = 0;
  let injected, unexpected;
  async function run(input, capture) {
    const requests = [];
    let response, denial;
    total++;
    try {
      try {
        response = await consume(root, input, (request) => requests.push(request));
      } catch (error) {
        denial = rejection(input, error);
      }
      const count = missing.delete(behavior(input, denial));
      if (count) {
        stats.calls++;
        if (denial) stats.denied++;
      }
      if (mode && !injected) {
        injected = inject(mode, input, requests, denial, variant);
        if (mode === 'managed.same-value' && injected) denial = undefined;
      }
      for (const request of requests) {
        if (
          options.draftEnabled === false &&
          Object.hasOwn(JSON.parse(request.body).data, mapping.stateField)
        )
          stats.unexpectedState = true;
        if (count && request.target === 'MakeService.CreateResource') stats.writes++;
        capture(request);
      }
    } catch (error) {
      unexpected = error;
      throw error;
    }
    if (denial) throw new Refusal(denial);
    return response;
  }
  let result;
  try {
    result = await verifyDraftHostBoundaries(run, structuredClone({ ...options, mapping }));
  } catch (error) {
    if (unexpected) throw unexpected;
    if (error.code !== 'ERR_ASSERTION') throw error;
    if (!mode) return { ...stats, rejected: true };
    if (!injected || !isDeepStrictEqual([error.actual, error.expected], injected)) throw error;
    return 'detected';
  }
  if (unexpected) throw unexpected;
  if (mode) {
    if (!injected) throw Error('unreached_fault');
    return 'missed';
  }
  if (result?.passed !== total || !total) throw Error('invalid_verifier_coverage');
  return missing.size ? { ...stats, missing: [...missing] } : stats;
}

const mutations = [
  ['draft.state', '三种意图不得写错托管状态', 'draft.intents', intents],
  ['draft.zero', '三种意图都不能把零值写成清空', 'draft.intents', intents],
  ['managed.mixed', '三种办理动作都禁止去掉托管字段后继续部分写入', 'managed.actions', actions],
  ['managed.same-value', '同值写入托管字段仍须拒绝', 'managed.actions'],
  ['managed.unregistered', '未登记对象的同名字段不能被丢弃', 'managed.actions'],
  ['managed.return', '退回必须发送空补丁', 'managed.actions'],
  ['reference.draft-target', '重查到草稿目标后办理请求必须为零', 'reference.pagination'],
  ['reference.order', '目标重查晚于办理必须失败', 'reference.pagination'],
  ['reference.filter', '搜索丢失目标状态限制必须失败', 'reference.pagination'],
];
export const draftScenarios = [
  ...Object.entries(controls).map(([id, [expected, , calls, writes, denied]]) => [
    id,
    expected,
    { calls, writes, denied },
    (root) => exercise(root, id),
  ]),
  ...mutations.map(([id, expected, control, variants]) => [
    id,
    '宿主验收器须检出异常场景，' + expected,
    'detected',
    async (root) => {
      if (!variants) return exercise(root, control, id);
      const missed = [];
      for (const variant of variants) {
        if ((await exercise(root, control, id, variant)) !== 'detected') missed.push(variant);
      }
      return missed.length ? { missed } : 'detected';
    },
    control,
  ]),
];
