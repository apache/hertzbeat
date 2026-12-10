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
test('pinned agent accepts the actual runtime configuration shape without contacting a model', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const page = await browser.newPage();
  let agent;
  try {
    agent = new PlaywrightAgent(page, { modelConfig: {
      MIDSCENE_MODEL_BASE_URL: 'https://synthetic.invalid/v2', MIDSCENE_MODEL_NAME: 'synthetic',
      MIDSCENE_MODEL_API_KEY: 'synthetic-key', MIDSCENE_MODEL_FAMILY: 'qwen3.6',
      MIDSCENE_MODEL_TIMEOUT: '25000', MIDSCENE_MODEL_RETRY_COUNT: '0',
      MIDSCENE_INSIGHT_MODEL_TIMEOUT: '25000', MIDSCENE_INSIGHT_MODEL_RETRY_COUNT: '0',
      MIDSCENE_PLANNING_MODEL_TIMEOUT: '25000', MIDSCENE_PLANNING_MODEL_RETRY_COUNT: '0'
    }, generateReport: false, autoPrintReportMsg: false });
    agent.resolveModelRuntime = () => ({});
    agent.taskExecutor.createTypeQueryExecution = async () => ({ output: 'Check completed', thought: 'synthetic' });
    assert.equal(await agent.aiString('Read the result'), 'Check completed');
  } finally { if (agent) await agent.destroy(); await browser.close(); }
});

test('pinned readonly TaskCache is memory-only and never caches assertion responses', async () => {
  const { mkdtemp, readdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { openLocatorCache } = await import('./locator-cache.mjs');
  const root = await mkdtemp(join(tmpdir(), 'hb-sdk-cache-'));
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const page = await browser.newPage();
  let agent;
  try {
    const cache = await openLocatorCache({ configRevision: 'model@1', task: {
      url: 'https://synthetic.invalid', cache: { workflowRef: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@1', nodeId: 'check' },
      steps: [{ type: 'tap', target: 'Open metrics' }] } }, root, { midscene: '1.9.8' });
    agent = new PlaywrightAgent(page, { cache: cache.options, generateReport: false, autoPrintReportMsg: false,
      modelConfig: { MIDSCENE_MODEL_BASE_URL: 'https://synthetic.invalid/v2', MIDSCENE_MODEL_NAME: 'synthetic',
        MIDSCENE_MODEL_API_KEY: 'synthetic-only', MIDSCENE_MODEL_FAMILY: 'qwen3.6' } });
    await page.setContent('<button>Open metrics</button>');
    cache.attach(agent);
    agent.taskCache.appendCache({ type: 'locate', prompt: 'Open metrics', cache: { xpaths: ['/html/body/button'] } });
    agent.resolveModelRuntime = () => ({});
    let queries = 0;
    agent.taskExecutor.createTypeQueryExecution = async () => { queries++; return { output: queries === 1 }; };
    assert.equal((await agent.aiAssert('Value is 42', undefined, { keepRawResponse: true })).pass, true);
    assert.equal((await agent.aiAssert('Value is 42', undefined, { keepRawResponse: true })).pass, false);
    assert.equal(queries, 2);
    assert.equal(agent.taskCache.cache.caches.length, 1);
    await agent.flushCache();
    assert.deepEqual(await readdir(root), []);
    await cache.finish(agent, true, page);
    assert.equal((await readdir(root)).filter(name => name.endsWith('.json')).length, 1);
  } finally { if (agent) await agent.destroy(); await browser.close(); await rm(root, { recursive: true, force: true }); }
});
