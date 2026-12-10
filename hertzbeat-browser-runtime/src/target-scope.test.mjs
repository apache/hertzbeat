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
import { configuredOrigin, navigationInScope, installModelTransport } from './target-scope.mjs';

test('configured addresses use normal networking without DNS or address classification', () => {
  for (const target of ['http://127.0.0.1:18765/inspection-login.html', 'http://192.168.1.20/app',
    'https://198.18.0.170/', 'https://model.example/v2']) {
    assert.equal(configuredOrigin(target), new URL(target).origin);
    assert.equal(navigationInScope(target, target), true);
  }
});

test('page and model actions cannot silently change the selected navigation destination', () => {
  assert.equal(navigationInScope('https://selected.example/next', 'https://selected.example/start'), true);
  assert.equal(navigationInScope('https://another.example', 'https://selected.example'), false);
  assert.equal(navigationInScope('http://selected.example', 'https://selected.example'), false);
  assert.throws(() => configuredOrigin('https://user:password@selected.example'), /invalid_target_url/);
  assert.throws(() => configuredOrigin('file:///tmp/data'), /invalid_target_url/);
});

test('model transport counts requests without a fixed quota and refuses endpoint changes or redirects', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, redirect: init.redirect });
    return new Response('{}');
  };
  const restore = installModelTransport('https://model.example/v2', () => { calls += 1; });
  try {
    for (let index = 0; index < 120; index += 1) await fetch('https://model.example/v2/chat/completions');
    assert.equal(calls, 120);
    assert.ok(requests.every(request => request.redirect === 'error'));
    await assert.rejects(() => fetch('https://other.example/v2/chat/completions'), /model_destination_not_configured/);
    await assert.rejects(() => fetch('https://model.example/other'), /model_destination_not_configured/);
    assert.equal(calls, 120);
  } finally {
    restore();
    globalThis.fetch = original;
  }
});

test('ChatGPT protocol is opt-in, fixed to official endpoint and counts the actual model request', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'true' }] }] } })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } });
  };
  assert.throws(() => installModelTransport('https://other.example/v1', () => {}, 'chatgpt-responses'), /model_destination_not_configured/);
  assert.throws(() => installModelTransport('https://api.openai.com/v1', () => {}, 'unknown'), /model_protocol_unsupported/);
  const restore = installModelTransport('https://api.openai.com/v1', () => { calls++; }, 'chatgpt-responses');
  try {
    await assert.rejects(() => fetch('https://other.example/v1/chat/completions'), /model_destination_not_configured/);
    assert.equal(calls, 0);
    const result = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST',
      headers: { authorization: 'Bearer synthetic' },
      body: JSON.stringify({ model: 'synthetic', messages: [{ role: 'user', content: 'Check' }] }) });
    assert.equal(result.ok, true); assert.equal(calls, 1);
    assert.equal(requests[0].url, 'https://api.openai.com/v1/responses');
    assert.equal(requests[0].init.redirect, 'error');
  } finally { restore(); globalThis.fetch = original; }
});

test('ChatGPT failure is latched to prevent SDK retries and preserve infrastructure classification', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('private provider detail', { status: 429 }); };
  const restore = installModelTransport('https://api.openai.com/v1', () => {}, 'chatgpt-responses');
  const call = () => fetch('https://api.openai.com/v1/chat/completions', { method: 'POST',
    headers: { authorization: 'Bearer synthetic' }, body: JSON.stringify({ model: 'synthetic', messages: [{ role: 'user', content: 'Check' }] }) });
  try {
    assert.equal((await call()).status, 429);
    assert.throws(() => restore.assertHealthy(), /chatgpt_usage_unavailable/);
    await assert.rejects(call, /chatgpt_usage_unavailable/);
    assert.equal(calls, 1);
  } finally { restore(); globalThis.fetch = original; }
});


test('ChatGPT authorization/privacy gate failure remains distinct from a business assertion', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('must not send'); };
  const restore = installModelTransport('https://api.openai.com/v1', () => { throw new Error('credential_release_denied'); }, 'chatgpt-responses');
  try {
    await assert.rejects(() => fetch('https://api.openai.com/v1/chat/completions'), /credential_release_denied/);
    assert.throws(() => restore.assertHealthy(), /credential_release_denied/);
    assert.equal(calls, 0);
  } finally { restore(); globalThis.fetch = original; }
});

test('ChatGPT transport preserves target authority denials without sending a model request', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('must not send'); };
  try {
    for (const code of ['BROWSER_TARGET_HARD_DENY', 'BROWSER_TARGET_AUTHORIZATION_REQUIRED', 'DOMAIN_REALM_CHANGED']) {
      const restore = installModelTransport('https://api.openai.com/v1', () => { throw new Error(code); }, 'chatgpt-responses');
      try {
        await assert.rejects(() => fetch('https://api.openai.com/v1/chat/completions'), { message: code });
        assert.throws(() => restore.assertHealthy(), { message: code });
      } finally { restore(); }
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = original; }
});

test('ChatGPT transport latches a controlled runtime timeout without leaking gate details', async () => {
  const original = globalThis.fetch;
  let requests = 0, gates = 0;
  globalThis.fetch = async () => { requests++; throw new Error('must not send'); };
  const restore = installModelTransport('https://api.openai.com/v1', () => {
    gates++;
    throw Object.assign(new Error('synthetic-private-gate-detail'), { code: 'RUNTIME_TIMEOUT' });
  }, 'chatgpt-responses');
  const controlled = error => error.code === 'RUNTIME_TIMEOUT' && !error.message.includes('synthetic-private-gate-detail');
  try {
    await assert.rejects(() => fetch('https://api.openai.com/v1/chat/completions'), controlled);
    assert.throws(() => restore.assertHealthy(), controlled);
    await assert.rejects(() => fetch('https://api.openai.com/v1/chat/completions'), controlled);
    assert.equal(requests, 0);
    assert.equal(gates, 1);
  } finally { restore(); globalThis.fetch = original; }
});

test('ChatGPT transport still sanitizes unknown gate errors rather than trusting arbitrary codes', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('must not send'); };
  const restore = installModelTransport('https://api.openai.com/v1', () => {
    throw Object.assign(new Error('synthetic-private-gate-detail'), { code: 'UNTRUSTED_PRIVATE_CODE' });
  }, 'chatgpt-responses');
  try {
    await assert.rejects(() => fetch('https://api.openai.com/v1/chat/completions'), { message: 'chatgpt_request_not_authorized' });
    assert.throws(() => restore.assertHealthy(), { message: 'chatgpt_request_not_authorized' });
    assert.equal(requests, 0);
  } finally { restore(); globalThis.fetch = original; }
});
