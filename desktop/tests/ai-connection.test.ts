import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { AIConnectionTest } from '../electron/services/ai/connection.ts';
import { aiConnectionInput, settingsInput } from '../electron/main/validation.ts';

const config = {
  baseURL: 'http://127.0.0.1:12345/v1',
  model: 'fixture-model',
  apiKey: 'fixture-secret',
};
const toolReply = (args = '{"ok":true}', name = 'connection_test') => ({
  choices: [
    {
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'probe', type: 'function', function: { name, arguments: args } }],
      },
      finish_reason: 'tool_calls',
    },
  ],
});

test('AI probe uses a real HTTP tool handshake with optional reasoning and no library context', async (t) => {
  const requests: Record<string, unknown>[] = [];
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    assert.equal(request.url, '/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer fixture-secret');
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(toolReply()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  const probe = new AIConnectionTest();
  for (const reasoningDisabled of [false, true]) {
    assert.match(
      (await probe.test({ ...config, baseURL, reasoningDisabled })).message,
      /支持工具调用/,
    );
  }
  assert.equal(requests[0].reasoning_effort, undefined);
  assert.equal(requests[1].reasoning_effort, 'none');
  for (const request of requests) {
    assert.equal(request.stream, false);
    assert.deepEqual(request.messages, [
      { role: 'user', content: 'Call connection_test with ok=true.' },
    ]);
    assert.deepEqual(request.tool_choice, {
      type: 'function',
      function: { name: 'connection_test' },
    });
    assert.equal((request.tools as unknown[]).length, 1);
  }
});

test('AI probe rejects plain text, wrong tools and malformed/false arguments', async () => {
  for (const reply of [
    { choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] },
    toolReply('{"ok":false}'),
    toolReply('{"ok":true,"extra":1}'),
    toolReply('not-json'),
    toolReply('{"ok":true}', 'teachshelf_create_plan'),
  ]) {
    const probe = new AIConnectionTest({ fetch: async () => new Response(JSON.stringify(reply)) });
    await assert.rejects(probe.test(config), /模型未正确调用工具/);
  }
  const compatible = new AIConnectionTest({
    fetch: async () => new Response(JSON.stringify(toolReply('{"ok":"true"}'))),
  });
  await compatible.test(config);
});

test('AI probe never follows redirects or discloses server bodies', async () => {
  let redirect: RequestRedirect | undefined;
  const probe = new AIConnectionTest({
    fetch: async (_url, init) => {
      redirect = init?.redirect;
      return new Response('fixture-secret-provider-body', {
        status: 302,
        headers: { Location: 'https://other.invalid' },
      });
    },
  });
  await assert.rejects(probe.test(config), (error: Error) => {
    assert.match(error.message, /HTTP 302/);
    assert.ok(!error.message.includes('fixture-secret'));
    return true;
  });
  assert.equal(redirect, 'manual');
});

test('AI probe cancellation, superseding and timeout abort the request', async () => {
  const signals: AbortSignal[] = [];
  const request: typeof fetch = async (_url, init) => {
    const signal = init!.signal!;
    signals.push(signal);
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  };
  const probe = new AIConnectionTest({ fetch: request });
  const first = assert.rejects(probe.test(config), /取消/);
  const second = assert.rejects(probe.test(config), /取消/);
  assert.equal(signals[0].aborted, true);
  probe.cancel();
  await Promise.all([first, second]);
  assert.equal(signals[1].aborted, true);
  await assert.rejects(new AIConnectionTest({ fetch: request, timeoutMs: 5 }).test(config), /超时/);
});

test('connection and settings IPC reject unrelated keys and wrong field types', () => {
  assert.deepEqual(aiConnectionInput.parse({ baseURL: config.baseURL, model: config.model }), {
    baseURL: config.baseURL,
    model: config.model,
  });
  for (const value of [
    { ...config, mcpRotateToken: true },
    { ...config, reasoningDisabled: 'true' },
    { ...config, apiKey: 'secret\nheader' },
  ])
    assert.throws(() => aiConnectionInput.parse(value));
  assert.throws(() => settingsInput.parse({ mcpRotateToken: 'true' }));
  assert.throws(() => settingsInput.parse({ mcpToken: 'user-controlled-token' }));
  assert.throws(() => aiConnectionInput.parse({ model: 'test' }));
});
