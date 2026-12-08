#!/usr/bin/env node
// Exercise the default SDK's public App behavior against an isolated Gateway transport.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const [workspace, ...extra] = process.argv.slice(2);
assert.ok(workspace && extra.length === 0,
  'usage: node verify-agent-default-contract.mjs <consumer-workspace>');

const require = createRequire(path.resolve(workspace, '__agent_default_verify__.cjs'));
const { AgentSessionController, createAgentClient, assertAgentResponse } = await import(
  pathToFileURL(require.resolve('@qfei-design/make-ai-assistant/agent')).href
);

const id = (resource) => resource + '_01a161562d0078558a5e0982108b1aa4';
const sessionId = id('session');
const agent = { type: 'agent', id: id('agent') };
const taskId = id('task');
const messageId = id('message');
const configVersion = { id: id('agent_config_version'), version: 1 };
const at = '2026-11-13T00:00:00Z';
const session = {
  id: sessionId,
  title: 'Sample',
  type: 'personal',
  source: { type: 'channel', channelType: 'webchat', externalId: null },
  createdBy: { type: 'user', id: '101' },
  meta: { createdAt: at, updatedAt: at },
};
const task = {
  id: taskId,
  sessionId,
  triggerMessageId: messageId,
  agent,
  state: 'running',
  waitReason: 'document_processing',
  endReason: null,
  meta: { createdAt: at, updatedAt: at, startedAt: at, finishedAt: null },
  configVersion,
};
const text = [{ type: 'text', text: 'sample', contentId: null, fileName: null, mediaType: null }];
const frozenPlugins = [{
  pluginKey: 'SampleTool',
  pluginType: 'skill',
  name: 'Sample Tool',
  description: 'Fixture Skill',
  ownerScope: 'app',
  version: 1,
}];
const taskExpansion = { id: taskId, expand: ['frozenPlugins', 'pluginLoads'] };
const prefix = '/api/make/app/agent/v1';

function json(data, { code = 200, msg = 'ok', pagination } = {}) {
  return {
    status: code,
    headers: { 'content-type': 'application/json' },
    body: (async function* () {
      yield new TextEncoder().encode(JSON.stringify({ code, msg, data, pagination }));
    })(),
  };
}

function makeGateway({ runningTask, rejectDetail = false } = {}) {
  const sent = [];
  const expansions = [];
  const unexpected = [];
  const client = createAgentClient({
    scope: { appKey: 'SampleApp', identityKey: 'sample-tenant:sample-user' },
    basePath: prefix,
    transport: {
      retryOwner: 'sdk',
      async request(request, options) {
        assert.ok(request.path.startsWith(prefix + '/'), request.path);
        const resource = request.path.slice(prefix.length).split('?')[0];
        if (resource === '/session/stream') {
          assert.equal(request.method, 'GET');
          const signal = options.signal;
          return {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
            body: (async function* () {
              if (signal && !signal.aborted) await once(signal, 'abort');
            })(),
          };
        }
        assert.equal(request.method, 'POST');
        const action = Object.entries(request.headers).find(
          ([name]) => name.toLowerCase() === 'x-make-target',
        )?.[1];
        const body = JSON.parse(new TextDecoder().decode(request.body));
        switch (resource + ' ' + action) {
          case '/session MakeService.GetResource':
            return json({ session, asOf: '7' });
          case '/session/task MakeService.GetResource':
            expansions.push(body);
            return rejectDetail
              ? json({ reason: 'invalid_request' }, { code: 400, msg: 'unknown expansion' })
              : json({ task: { ...task, related: { frozenPlugins } } });
          case '/session/task MakeService.ListResources':
          case '/session/message MakeService.ListResources':
          case '/session/message/queue MakeService.ListResources':
          case '/session/run MakeService.ListResources':
            return json({
              items: resource === '/session/task' && runningTask ? [{ task: runningTask }] : [],
              asOf: '7',
            }, { pagination: { size: body.pagination?.size ?? 50, nextCursor: null } });
          case '/session/message MakeService.CreateResource': {
            sent.push(body);
            return json({
              message: {
                id: messageId,
                sessionId,
                sequence: sent.length,
                type: 'user',
                author: { type: 'user', id: '101' },
                recipients: [agent],
                producedByTaskId: null,
                replyToMessageId: null,
                parts: text,
                state: 'completed',
                meta: { createdAt: at, finishedAt: at },
              },
              agentMsg: '',
              related: {
                requestResult: {
                  requestId: body.requestId,
                  operation: { resource, action: 'CreateResource' },
                  recordedAt: at,
                  resources: [{ type: 'message', id: messageId }],
                  decisions: [],
                },
              },
            });
          }
          default:
            unexpected.push({ resource, action });
            return json({ reason: 'not_found' }, { code: 404, msg: 'unexpected route' });
        }
      },
    },
  });
  const controller = new AgentSessionController({
    client,
    agentId: agent.id,
    sessionId,
    title: 'Sample',
    source: 'webchat',
  });
  return { client, controller, sent, expansions, unexpected };
}

test('default SDK accepts the nullable input capability and document processing state', () => {
  assert.doesNotThrow(() => assertAgentResponse('agent.input-capabilities.GetResource', {
    code: 200, msg: 'ok', data: { agent, configVersion, inputCapabilities: null },
  }));
  const taskResponse = (value) =>
    assertAgentResponse('session.task.GetResource', {
      code: 200, msg: 'ok', data: { task: value },
    });
  assert.doesNotThrow(() => taskResponse(task));
  assert.throws(() => taskResponse({
    ...task, state: 'queued', meta: { ...task.meta, startedAt: null },
  }));
});

test('default SDK sends ordinary messages without adding unselected Skill references', {
  timeout: 10000,
}, async () => {
  const { client, controller, sent, unexpected } = makeGateway();
  try {
    assert.equal((await controller.send(text)).message.id, messageId);
    assert.equal((await controller.send(text, undefined, [{ pluginKey: 'SampleTool' }]))
      .message.id, messageId);
    assert.equal(sent.length, 2);
    assert.ok(sent[0].requestId);
    assert.ok(sent[1].requestId && sent[1].requestId !== sent[0].requestId);
    assert.deepEqual(sent[0], {
      requestId: sent[0].requestId, sessionId, parts: text, recipients: [agent],
    });
    assert.deepEqual(sent[1], {
      requestId: sent[1].requestId,
      sessionId,
      parts: text,
      recipients: [{ ...agent, pluginReferences: [{ pluginKey: 'SampleTool' }] }],
    });
    assert.deepEqual(unexpected, []);
  } finally {
    controller.dispose();
    client.dispose();
  }
});

for (const rejectDetail of [false, true]) {
  test(rejectDetail
    ? 'task restore remains usable when Gateway rejects optional expansion'
    : 'task restore reads plugin details through the allowed task Get operation',
  { timeout: 10000 }, async () => {
    const { client, controller, expansions, sent, unexpected } = makeGateway({
      runningTask: task, rejectDetail,
    });
    try {
      await controller.restore();
      // The optional expansion is intentionally independent of the main restore promise.
      await setImmediate();
      const snapshot = controller.getSnapshot();
      assert.deepEqual(expansions, [taskExpansion]);
      assert.deepEqual(sent, []);
      assert.deepEqual(unexpected, []);
      assert.equal(snapshot.state.sessionId, sessionId);
      assert.equal(snapshot.error, '');
      assert.equal(snapshot.state.tasks[taskId]?.waitReason, 'document_processing');
      assert.deepEqual(snapshot.state.tasks[taskId]?.related?.frozenPlugins,
        rejectDetail ? undefined : frozenPlugins);
    } finally {
      controller.dispose();
      client.dispose();
    }
  });
}
