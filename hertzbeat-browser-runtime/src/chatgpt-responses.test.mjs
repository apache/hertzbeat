/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toResponsesRequest, chatGptResponsesFetch } from './chatgpt-responses.mjs';

const token = 'synthetic-oauth-token';
const image = 'data:image/png;base64,aGVsbG8=';
const request = (overrides = {}) => new Request('https://api.openai.com/v1/chat/completions', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'synthetic-vision', messages: [{ role: 'user', content: 'Check status' }], ...overrides })
});
const event = (type, data = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const completed = (text = 'true') => event('response.completed', { response: {
  id: 'resp_synthetic', status: 'completed', model: 'synthetic-vision',
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15, input_tokens_details: { cached_tokens: 2 } }
} });
const sse = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });

test('translates images and role hierarchy without inherited generation defaults', () => {
  const input = { model: 'synthetic-vision', messages: [
    { role: 'system', content: 'Judge the supplied image' },
    { role: 'user', content: [{ type: 'text', text: 'Is it healthy?' }, { type: 'image_url', image_url: { url: image, detail: 'original' } }] },
    { role: 'assistant', content: 'Previous observation' }
  ], temperature: 0, top_p: 1, max_tokens: 900, max_output_tokens: 900, metadata: { secret: token },
  stream: false, reasoning_effort: 'low', response_format: { type: 'json_object' } };
  const result = toResponsesRequest(input);
  assert.deepEqual(Object.keys(result).sort(), ['input', 'model', 'store', 'stream', 'text']);
  assert.equal(result.store, false); assert.equal(result.stream, true);
  assert.equal(result.input[0].role, 'developer');
  assert.deepEqual(result.input[1].content[1], { type: 'input_image', image_url: image, detail: 'original' });
  assert.equal(result.input[2].content[0].type, 'output_text');
  assert.equal(result.reasoning, undefined);
  assert.deepEqual(result.text, { format: { type: 'json_object' } });
  assert.ok(!JSON.stringify(result).includes(token));
});

test('rejects unsupported tools, roles, content and remote image fetches rather than silently losing semantics', () => {
  const base = { model: 'synthetic', messages: [{ role: 'user', content: 'text' }] };
  for (const override of [{ tools: [{}] }, { n: 2 }, { messages: [{ role: 'tool', content: 'x' }] },
    { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: {} }] }] },
    { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://other.example/image' } }] }] }]) {
    assert.throws(() => toResponsesRequest({ ...base, ...override }), /chatgpt_request_unsupported/);
  }
});

test('uses fixed Responses endpoint and only approved credential headers; no redirects or fallback', async () => {
  const calls = [];
  const result = await chatGptResponsesFetch(request(), {}, async (url, init) => { calls.push({ url, init }); return sse(completed()); });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), `Bearer ${token}`);
  const body = await result.json();
  assert.equal(body.choices[0].message.content, 'true');
  assert.deepEqual(body.usage, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, prompt_tokens_details: { cached_tokens: 2 } });
});

test('emits compatible Chat Completions SSE only after Responses completion', async () => {
  const result = await chatGptResponsesFetch(request({ stream: true }), {}, async () => sse(
    event('response.output_text.delta', { delta: 'partial should not escape' }) + completed('finished')));
  const text = await result.text();
  assert.match(result.headers.get('content-type'), /text\/event-stream/);
  assert.ok(text.includes('finished')); assert.ok(text.includes('[DONE]'));
  assert.ok(!text.includes('partial should not escape'));
});

test('parses split CRLF SSE and ignores non-content events', async () => {
  const raw = (': heartbeat\n\n' + event('response.created') + completed()).replaceAll('\n', '\r\n');
  const source = new TextEncoder().encode(raw);
  const result = await chatGptResponsesFetch(request(), {}, async () => new Response(new ReadableStream({
    start(controller) { for (const byte of source) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
  }), { headers: { 'content-type': 'text/event-stream' } }));
  assert.equal((await result.json()).choices[0].message.content, 'true');
});

for (const [name, raw] of [
  ['truncated', event('response.output_text.delta', { delta: 'true' })],
  ['incomplete', event('response.incomplete', { response: { status: 'incomplete', error: { message: token } } })],
  ['failed', event('response.failed', { response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: token } } })],
  ['malformed', 'data: not json\n\n'],
  ['bad completion', event('response.completed', { response: { status: 'failed', output: [] } })],
  ['refusal', event('response.completed', { response: { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: token }] }] } })]
]) test(`fails closed on ${name} without exposing provider error text`, async () => {
  const result = await chatGptResponsesFetch(request(), {}, async () => sse(raw));
  assert.equal(result.ok, false);
  assert.equal(result.headers.get('x-should-retry'), 'false');
  const text = await result.text();
  assert.ok(!text.includes(token)); assert.ok(!text.includes('"content":"true"'));
  if (name === 'failed') assert.ok(text.includes('subscription_sharing_usage_limit_exceeded'));
});

test('bounds response size and rejects non-SSE responses', async () => {
  const response = await chatGptResponsesFetch(request(), {}, async () => sse('data: ' + 'x'.repeat(8 * 1024 * 1024 + 1)));
  assert.equal(response.ok, false);
  const json = await chatGptResponsesFetch(request(), {}, async () => new Response('{}', { headers: { 'content-type': 'application/json' } }));
  assert.equal(json.ok, false);
});

test('redacts HTTP errors and network exception messages', async () => {
  for (const upstream of [async () => new Response(token, { status: 500 }), async () => { throw new Error(token); }, async () => { throw new Error('chatgpt_private_token'); }]) {
    const response = await chatGptResponsesFetch(request(), {}, upstream);
    assert.equal(response.ok, false); const body = await response.text(); assert.ok(!body.includes(token)); assert.ok(!body.includes('chatgpt_private_token'));
  }
});

test('honors cancellation without exposing caller reason', async () => {
  const controller = new AbortController(); controller.abort(token);
  let calls = 0;
  const result = await chatGptResponsesFetch(request(), { signal: controller.signal }, async () => { calls++; return sse(completed()); });
  assert.equal(calls, 0); assert.equal(result.ok, false); assert.ok(!(await result.text()).includes(token));
});


test('preserves trusted proxy dispatcher and cancellation signal but strips arbitrary forwarding headers', async () => {
  const dispatcher = {};
  const controller = new AbortController();
  const source = request();
  source.headers.set('x-openai-api-key', 'must-not-forward');
  source.headers.set('cookie', 'must-not-forward');
  await chatGptResponsesFetch(source, { dispatcher, signal: controller.signal }, async (_url, init) => {
    assert.equal(init.dispatcher, dispatcher);
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(new Headers(init.headers).get('cookie'), null);
    assert.equal(new Headers(init.headers).get('x-openai-api-key'), null);
    return sse(completed());
  });
});

test('does not inherit Midscene GPT-family reasoning defaults for account-selected models', () => {
  for (const reasoning_effort of ['none', 'minimal', 'low', 'medium', 'high']) {
    const body = toResponsesRequest({ model: 'account-selected-model', reasoning_effort,
      reasoning: { effort: reasoning_effort }, messages: [{ role: 'user', content: 'Check screenshot' }] });
    assert.equal(body.reasoning, undefined);
    assert.equal(body.reasoning_effort, undefined);
  }
});


test('accepts missing Content-Type only with a valid completed SSE response', async () => {
  // A byte body avoids the text/plain header automatically added for string bodies.
  const withoutType = raw => new Response(new TextEncoder().encode(raw));
  const success = await chatGptResponsesFetch(request(), {}, async () => withoutType(completed()));
  assert.equal(success.ok, true);
  assert.equal((await success.json()).choices[0].message.content, 'true');
  for (const raw of ['{}', '<html>error</html>', event('response.output_text.delta', { delta: 'true' }),
    event('response.incomplete'), event('response.failed'), 'data: invalid\n\n',
    event('response.completed', { response: { status: 'failed', output: [] } })]) {
    const failed = await chatGptResponsesFetch(request(), {}, async () => withoutType(raw));
    assert.equal(failed.ok, false);
    assert.equal(failed.headers.get('x-should-retry'), 'false');
  }
  const wrongType = await chatGptResponsesFetch(request(), {}, async () => new Response(completed(), {
    headers: { 'content-type': 'text/html' }
  }));
  assert.equal(wrongType.ok, false);
});
