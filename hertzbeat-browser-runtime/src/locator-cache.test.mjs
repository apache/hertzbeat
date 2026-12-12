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
import { mkdtemp, readFile, writeFile, readdir, utimes, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocatorCache, pruneLocatorCaches } from './locator-cache.mjs';
const request = { configRevision: 'model@2', task: { url: 'https://synthetic.invalid/dashboard',
  cache: { mode: 'read-only-locators', workflowRef: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@3', nodeId: 'check' },
  steps: [{ type: 'tap', target: 'Open metrics' }, { type: 'assert', target: 'Value is 42' }] } };
const versions = { midscene: '1.9.8', playwright: '1.56.1', chromium: '140' };
const record = { type: 'locate', prompt: 'Open metrics', cache: { xpaths: ['/html/body/button[1]'] } };
const agent = () => ({ taskCache: { cache: { caches: [record] }, cacheOriginalLength: 0 } });
const page = (text = 'Open metrics') => ({ locator: () => ({ first: () => ({ count: async () => 1,
  evaluate: async fn => fn({ tagName: 'BUTTON', textContent: text, getAttribute: () => null,
    closest: () => null, matches: () => false }) }) }) });

test('opt-in scoped locator cache never stores plans, outputs, prompts or auth/input state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hb-cache-'));
  try {
    const cold = await openLocatorCache(request, root, versions);
    assert.equal(cold.status, 'MISS');
    const sdk = agent(); cold.attach(sdk);
    sdk.taskCache.cache.caches.push(record, { type: 'plan', prompt: 'Open metrics', yamlWorkflow: 'secret plan' },
      { type: 'locate', prompt: 'Not requested', cache: { xpaths: ['/input'] } });
    await cold.finish(sdk, true, page());
    const warm = await openLocatorCache(request, root, versions);
    assert.equal(warm.status, 'LOADED');
    const loaded = agent(); warm.attach(loaded);
    assert.deepEqual(loaded.taskCache.cache.caches[0].cache, record.cache);
    assert.equal(loaded.taskCache.cache.caches[0].locatorFingerprints.length, 1);
    assert.equal(loaded.taskCache.cacheFilePath, undefined);
    const json = await readFile(join(root, (await readdir(root))[0]), 'utf8');
    assert.equal(json.includes('Open metrics'), false);
    assert.equal(json.includes('secret plan'), false);
    assert.equal((await stat(join(root, (await readdir(root))[0]))).mode & 0o777, 0o600);
    for (const task of [{ ...request.task, login: {} }, { ...request.task, session: {} },
      { ...request.task, steps: [{ type: 'input', target: 'Name', value: 'secret' }] }]) {
      assert.equal((await openLocatorCache({ ...request, task }, root, versions)).status, 'INELIGIBLE');
    }
    assert.equal((await openLocatorCache({ ...request, task: { ...request.task, cache: undefined } }, root, versions)).status, 'OFF');
    assert.equal((await openLocatorCache(request, root, versions, true)).status, 'INELIGIBLE');
    for (const changed of [{ ...request, configRevision: 'model@3' },
      { ...request, task: { ...request.task, url: 'https://other.invalid/dashboard' } },
      { ...request, task: { ...request.task, cache: { ...request.task.cache, workflowRef: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@4' } } }]) {
      assert.equal((await openLocatorCache(changed, root, versions)).status, 'MISS');
    }
    assert.equal((await openLocatorCache(request, root, { ...versions, midscene: '1.9.9' })).status, 'MISS');
    await warm.prepare(loaded, page('Delete account'));
    assert.equal(warm.status, 'INVALIDATED');
    assert.deepEqual(loaded.taskCache.cache.caches, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('atomic concurrent writers, corruption, cancelled writes and retention are cache misses only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hb-cache-'));
  try {
    await Promise.all(Array.from({ length: 12 }, async () => {
      const cache = await openLocatorCache(request, root, versions);
      const sdk = agent(); cache.attach(sdk); sdk.taskCache.cache.caches.push(record);
      await cache.finish(sdk, true, page());
    }));
    assert.equal((await readdir(root)).length, 1);
    const path = join(root, (await readdir(root))[0]);
    assert.equal((await openLocatorCache(request, root, versions)).status, 'LOADED');
    const original = await readFile(path, 'utf8');
    const cancelled = await openLocatorCache(request, root, versions);
    await cancelled.finish(agent(), false);
    assert.equal(await readFile(path, 'utf8'), original);
    await writeFile(path, '{invalid');
    assert.equal((await openLocatorCache(request, root, versions)).status, 'MISS');
    await writeFile(path, original);
    await utimes(path, new Date(0), new Date(0));
    await pruneLocatorCaches(root);
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('unusable DOM selectors invalidate cache and page-only text is never persisted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hb-cache-'));
  try {
    const cache = await openLocatorCache(request, root, versions);
    const sdk = agent(); cache.attach(sdk); sdk.taskCache.cache.caches.push(record);
    await cache.prepare(sdk, { locator() { throw new Error('invalid XPath'); } });
    assert.equal(cache.status, 'INVALIDATED');
    assert.deepEqual(sdk.taskCache.cache.caches, []);
    sdk.taskCache.cache.caches.push({ ...record, cache: { xpaths: ['/html/body/a[@href="session-secret"]'] } });
    await cache.finish(sdk, true, page());
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
