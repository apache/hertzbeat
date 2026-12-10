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
import { chromium } from 'playwright';
import { PlaywrightAgent } from '@midscene/web/playwright';
import { installModelTransport } from './target-scope.mjs';

test('pinned Midscene sends a real screenshot through the Responses adapter and parses positive/negative assertions', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let pass = true;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    requests.push(JSON.parse(init.body));
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text',
        text: `<thought>Offline transport fixture</thought><data-json>{"StatementIsTruthy":${pass}}</data-json>` }] }] } })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } });
  };
  const restore = installModelTransport('https://api.openai.com/v1', () => {}, 'chatgpt-responses');
  let browser;
  let agent;
  try {
    browser = await chromium.launch({ headless: true, chromiumSandbox: true });
    const page = await browser.newPage();
    await page.setContent('<h1>HEALTHY</h1><p>Failures: 0</p>');
    agent = new PlaywrightAgent(page, { generateReport: false, autoPrintReportMsg: false, cache: false,
      modelConfig: { MIDSCENE_MODEL_BASE_URL: 'https://api.openai.com/v1', MIDSCENE_MODEL_NAME: 'synthetic-vision',
        MIDSCENE_MODEL_API_KEY: 'synthetic-oauth', MIDSCENE_MODEL_FAMILY: 'gpt-5',
        MIDSCENE_MODEL_RETRY_COUNT: '0', MIDSCENE_MODEL_TIMEOUT: '15000' } });
    const actual = await agent.aiAssert('Status is healthy', undefined, { keepRawResponse: true });
    assert.equal(actual.pass, true);
    pass = false;
    assert.equal((await agent.aiAssert('Status is critical', undefined, { keepRawResponse: true })).pass, false);
    assert.equal(requests.length, 2);
    for (const body of requests) {
      assert.equal(body.stream, true); assert.equal(body.store, false);
      assert.ok(body.input.some(item => item.content.some(part => part.type === 'input_image' && part.image_url.startsWith('data:image/'))));
      assert.ok(body.input.every(item => item.role !== 'system'));
      assert.equal(body.temperature, undefined);
      assert.equal(body.reasoning, undefined);
      assert.equal(body.reasoning_effort, undefined);
    }
  } finally {
    if (agent) await agent.destroy();
    if (browser) await browser.close();
    restore(); globalThis.fetch = originalFetch;
  }
});
