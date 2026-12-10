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
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from './worker.mjs';

test('real worker selects ChatGPT protocol and distinguishes quota failure from a business assertion', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html'); response.end('<h1>HEALTHY</h1><p>Failures: 0</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-chatgpt-worker-'));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const values = { HERTZBEAT_BROWSER_ADAPTER: 'midscene', MIDSCENE_MODEL_PROTOCOL: 'chatgpt-responses',
    MIDSCENE_MODEL_BASE_URL: 'https://api.openai.com/v1', MIDSCENE_MODEL_API_KEY: 'synthetic-oauth',
    MIDSCENE_MODEL_NAME: 'synthetic-vision', MIDSCENE_MODEL_FAMILY: 'gpt-5', MIDSCENE_MODEL_RETRY_COUNT: '0',
    MIDSCENE_MODEL_TIMEOUT: '10000' };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  const originalFetch = globalThis.fetch;
  let limited = false;
  let calls = 0;
  globalThis.fetch = async actual => {
    assert.equal(actual, 'https://api.openai.com/v1/responses'); calls++;
    if (limited) return new Response('private-provider-message', { status: 429 });
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text',
        text: '<thought>Offline fixture</thought><data-json>{"StatementIsTruthy":true}</data-json>' }] }] } })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const request = { protocolVersion: 2, runId: 'chatgpt-worker-pass', timeoutMs: 10000,
      task: { id: 'fixture', url, steps: [{ type: 'assert', target: 'Status is healthy' }] } };
    const passed = await execute(request, { artifactDir });
    assert.equal(passed.status, 'PASSED', passed.failureKind);
    assert.equal(passed.modelRequestsUsed, 1);
    limited = true;
    const failed = await execute({ ...request, runId: 'chatgpt-worker-quota' }, { artifactDir });
    assert.equal(failed.status, 'FAILED');
    assert.equal(failed.failureKind, 'MODEL_USAGE_LIMIT');
    assert.equal(failed.modelRequestsUsed, 1);
    assert.equal(failed.cleanupStatus, 'COMPLETE');
    assert.equal(calls, 2);
    assert.ok(!JSON.stringify(failed).includes('private-provider-message'));
    assert.ok(!JSON.stringify(failed).includes('synthetic-oauth'));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await new Promise(resolve => server.close(resolve));
    await rm(artifactDir, { recursive: true, force: true });
  }
});
