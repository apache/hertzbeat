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
import { discoveryPrompt } from './login-discovery.mjs';

test('Midscene 1.9.8 aiQuery preserves reference JSON and obeys screenshot/DOM options at the transport', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const selection = { accountRef: 'e0', passwordRef: 'e1', submitRef: 'e2', challenge: 'none' };
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    assert.equal(request.url, 'https://synthetic.invalid/v2/chat/completions');
    const body = await request.json();
    requests.push(body);
    assert.doesNotMatch(JSON.stringify(body), /hidden-token|private-account|private-password/);
    return new Response(JSON.stringify({ id: 'synthetic', object: 'chat.completion', created: 1,
      model: 'synthetic', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant',
        content: `<data-json>${JSON.stringify(selection)}</data-json>` } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { headers: { 'content-type': 'application/json' } });
  };
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const page = await browser.newPage();
  let agent;
  try {
    await page.setContent('<input type="hidden" value="hidden-token"><label>Account<input></label><input type="password"><button>Sign in</button>');
    agent = new PlaywrightAgent(page, { modelConfig: { MIDSCENE_MODEL_BASE_URL: 'https://synthetic.invalid/v2',
      MIDSCENE_MODEL_NAME: 'synthetic', MIDSCENE_MODEL_API_KEY: 'synthetic-key', MIDSCENE_MODEL_FAMILY: 'qwen3.6',
      MIDSCENE_MODEL_RETRY_COUNT: '0', MIDSCENE_MODEL_TIMEOUT: '3000' }, generateReport: false, autoPrintReportMsg: false });
    const candidates = ['account', 'password', 'submit'].map((kind, index) => ({ ref: `e${index}`, kind }));
    for (const visual of [false, true]) {
      assert.deepEqual(await agent.aiQuery(discoveryPrompt(candidates), { domIncluded: false, screenshotIncluded: visual }), selection);
      const images = requests.at(-1).messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
        .filter(item => item.type === 'image_url');
      assert.equal(images.length, visual ? 1 : 0);
    }
    assert.equal(requests.length, 2);
  } finally { if (agent) await agent.destroy(); await browser.close(); globalThis.fetch = originalFetch; }
});
