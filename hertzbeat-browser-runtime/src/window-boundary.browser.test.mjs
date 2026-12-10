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
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlaywrightAgent } from '@midscene/web/playwright';
import { execute } from './worker.mjs';

Object.assign(process.env, { HERTZBEAT_BROWSER_ADAPTER: 'midscene',
  MIDSCENE_MODEL_BASE_URL: 'https://synthetic.invalid/v2', MIDSCENE_MODEL_NAME: 'synthetic',
  MIDSCENE_MODEL_FAMILY: 'qwen3.6', MIDSCENE_MODEL_API_KEY: 'synthetic-only' });
async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('cross-origin frame is explicitly incomplete, not an unrelated passing page assertion', async () => {
  let remoteRequests = 0, agentCalls = 0;
  const child = await listen((_, res) => { remoteRequests++; res.setHeader('Content-Type', 'text/html'); res.end('<button>Child metric</button>'); });
  const parent = await listen((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end(`<h1>Parent ready</h1><iframe src="${child.url}/child"></iframe>`); });
  const root = await mkdtemp(join(tmpdir(), 'hb-frame-'));
  try {
    const result = await execute({ protocolVersion: 2, runId: 'cross-frame', timeoutMs: 5000,
      task: { id: '1', url: parent.url, steps: [{ type: 'assert', target: 'Parent ready' }] } },
    { artifactDir: root, agentFactory: async () => { agentCalls++; return { aiAssert: async () => ({ pass: true }), destroy: async () => {} }; } });
    assert.equal(result.status, 'FAILED');
    assert.equal(result.failureKind, 'FRAME_ORIGIN_NOT_ALLOWED');
    assert.equal(result.cleanupStatus, 'COMPLETE');
    assert.equal(result.modelRequestsUsed, 0);
    assert.equal(remoteRequests, 0);
    assert.equal(agentCalls, 0);
  } finally { parent.server.closeAllConnections(); child.server.closeAllConnections(); parent.server.close(); child.server.close(); await rm(root, { recursive: true, force: true }); }
});

test('pinned SDK normalizes same-origin window.open; non-normalized popups fail and close', async () => {
  const server = await listen((req, res) => res.end(req.url === '/done' ? '<h1>Popup destination ready</h1>'
    : '<button onclick="window.open(\'/done\',\'_blank\')">Open details</button>'));
  const root = await mkdtemp(join(tmpdir(), 'hb-popup-'));
  let context;
  try {
    const request = { protocolVersion: 2, runId: 'popup-normalized', timeoutMs: 5000,
      task: { id: '1', url: server.url, steps: [{ type: 'tap', target: 'Open details' }, { type: 'assert', target: 'Popup destination ready' }] } };
    const result = await execute(request, { artifactDir: root, agentFactory: async (page, { modelConfig }) => {
      context = page.context();
      const sdk = new PlaywrightAgent(page, { modelConfig, generateReport: false });
      return { aiTap: async () => { await page.getByRole('button').click(); await page.waitForURL('**/done'); },
        aiAssert: async () => ({ pass: (await page.locator('h1').textContent()) === 'Popup destination ready' }), destroy: () => sdk.destroy() };
    } });
    assert.equal(result.status, 'PASSED');
    assert.equal(result.cleanupStatus, 'COMPLETE');
    assert.equal(context.pages().length, 0);
    const unsupported = await execute({ ...request, runId: 'unmanaged-popup' }, { artifactDir: root,
      agentFactory: async page => ({ aiTap: async () => { await page.context().newPage(); },
        aiAssert: async () => ({ pass: true }), destroy: async () => {} }) });
    assert.equal(unsupported.failureKind, 'UNSUPPORTED_POPUP');
    assert.equal(unsupported.cleanupStatus, 'COMPLETE');
  } finally { server.server.closeAllConnections(); server.server.close(); await rm(root, { recursive: true, force: true }); }
});

for (const retainedFlow of [false, true]) for (const assertionPass of [true, false]) test(`a blocked frame observed during final screenshot invalidates ${retainedFlow ? 'retained flow' : 'standalone'} ${assertionPass ? 'success' : 'business failure'}`, async () => {
  let remoteRequests = 0;
  const child = await listen((_, res) => { remoteRequests++; res.setHeader('Content-Type', 'text/html'); res.end('<button>Forbidden child</button>'); });
  const parent = await listen((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<h1>Parent ready</h1>'); });
  const root = await mkdtemp(join(tmpdir(), 'hb-late-frame-'));
  const flow = retainedFlow ? {} : undefined;
  let context;
  try {
    const task = { id: '1', url: parent.url, steps: [{ type: 'assert', target: 'Parent ready' }] };
    const request = { protocolVersion: 2, runId: retainedFlow ? 'late-flow-frame' : 'late-standalone-frame', timeoutMs: 5000, task };
    if (flow) {
      assert.equal((await execute({ ...request, task: { ...task, phase: 'open', steps: [] } }, { artifactDir: root, flow })).status, 'PASSED');
      assert.equal((await execute({ ...request, task: { ...task, phase: 'ready', steps: [] } }, { artifactDir: root, flow })).status, 'PASSED');
      request.task = { ...task, phase: 'check' };
    }
    const result = await execute(request, { artifactDir: root, flow, agentFactory: async page => {
      context = page.context();
      const screenshot = page.screenshot.bind(page);
      let injected = false;
      page.screenshot = async options => {
        if (!injected) {
          injected = true;
          const blocked = page.waitForEvent('requestfailed', { predicate: req => req.url() === `${child.url}/child`, timeout: 1500 });
          await page.evaluate(url => { const frame = document.createElement('iframe'); frame.src = url; document.body.append(frame); }, `${child.url}/child`);
          await blocked;
        }
        return screenshot(options);
      };
      return { aiAssert: async () => ({ pass: assertionPass }), destroy: async () => {} };
    } });
    assert.equal(result.status, 'FAILED');
    assert.equal(result.failureKind, 'FRAME_ORIGIN_NOT_ALLOWED');
    assert.equal(result.cleanupStatus, 'COMPLETE');
    assert.equal(result.modelRequestsUsed, 0);
    assert.equal(remoteRequests, 0);
    assert.equal(context.pages().length, 0);
  } finally {
    await flow?.browser?.close();
    parent.server.closeAllConnections(); child.server.closeAllConnections();
    await Promise.all([new Promise(resolve => parent.server.close(resolve)), new Promise(resolve => child.server.close(resolve))]);
    await rm(root, { recursive: true, force: true });
  }
});


for (const externalBase of [false, true]) test(`lazy foreign frame declaration blocks before agent creation${externalBase ? ' with external baseURI' : ''}`, async () => {
  let remoteRequests = 0, agentCalls = 0;
  const child = await listen((_, res) => { remoteRequests++; res.setHeader('Content-Type', 'text/html'); res.end('<h1>Foreign</h1>'); });
  const parent = await listen((_, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`${externalBase ? `<base href="${child.url}/">` : ''}<h1>Parent ready</h1><iframe loading="lazy" style="margin-top:100000px" src="${externalBase ? 'child' : child.url + '/child'}"></iframe>`);
  });
  const root = await mkdtemp(join(tmpdir(), 'hb-lazy-frame-'));
  try {
    const result = await execute({ protocolVersion: 2, runId: 'lazy-frame', timeoutMs: 5000,
      task: { id: '1', url: parent.url, steps: [{ type: 'assert', target: 'Parent ready' }] } },
      { artifactDir: root, agentFactory: async () => { agentCalls++; return { aiAssert: async () => ({ pass: true }), destroy: async () => {} }; } });
    assert.equal(result.status, 'FAILED'); assert.equal(result.failureKind, 'FRAME_ORIGIN_NOT_ALLOWED');
    assert.equal(agentCalls, 0); assert.equal(result.modelRequestsUsed, 0); assert.equal(remoteRequests, 0);
  } finally {
    parent.server.closeAllConnections(); child.server.closeAllConnections();
    await Promise.all([new Promise(resolve => parent.server.close(resolve)), new Promise(resolve => child.server.close(resolve))]);
    await rm(root, { recursive: true, force: true });
  }
});

for (const kind of ['same-origin', 'empty', 'about-blank', 'srcdoc', 'sandbox-upper', 'sandbox-mixed']) test(`single-origin frame gate preserves ${kind} frames`, async () => {
  let calls = 0;
  const parent = await listen((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/child') { res.end('<h2>Same-origin child</h2>'); return; }
    const attrs = { 'same-origin': 'src="/child"', empty: 'src=""', 'about-blank': 'src="about:blank#inherited"',
      srcdoc: `srcdoc="&lt;h2&gt;Inherited&lt;/h2&gt;" src="https://forbidden.invalid/ignored"`,
      'sandbox-upper': 'sandbox="ALLOW-SAME-ORIGIN" srcdoc="Inherited"',
      'sandbox-mixed': 'sandbox="aLlOw-SaMe-OrIgIn" srcdoc="Inherited"' }[kind];
    res.end(`<h1>Parent ready</h1><iframe ${attrs}></iframe>`);
  });
  const root = await mkdtemp(join(tmpdir(), 'hb-inherited-frame-'));
  try {
    const result = await execute({ protocolVersion: 2, runId: `inherited-${kind}`, timeoutMs: 5000,
      task: { id: '1', url: parent.url, steps: [{ type: 'assert', target: 'Parent ready' }] } },
      { artifactDir: root, agentFactory: async page => {
        calls++;
        assert.equal(await page.evaluate(() => document.contentType), 'text/html');
        assert.equal(await page.locator('iframe').count(), 1);
        return { aiAssert: async () => ({ pass: true }), destroy: async () => {} };
      } });
    assert.equal(result.status, 'PASSED', result.failureKind); assert.equal(calls, 1); assert.equal(result.modelRequestsUsed, 0);
  } finally { parent.server.closeAllConnections(); await new Promise(resolve => parent.server.close(resolve)); await rm(root, { recursive: true, force: true }); }
});
