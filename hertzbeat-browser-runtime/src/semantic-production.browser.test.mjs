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
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute, runRequest } from './worker.mjs';

test('production semantic flow executes real browser controls without any model or test adapter', async () => {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) if (key.startsWith('MIDSCENE_')) delete process.env[key];
  delete process.env.HERTZBEAT_BROWSER_ADAPTER;
  let observed;
  const server = createServer((request, response) => {
    if (request.url.startsWith('/evidence?')) observed = new URL(request.url, 'http://fixture').searchParams;
    response.setHeader('content-type', 'text/html');
    response.end('<label>City<input id="city"></label><label>Enabled<input type="checkbox" id="enabled"></label>'
      + '<p>Orders<span hidden> cancelled</span></p>'
      + '<button onclick="location.href=\'/evidence?city=\'+encodeURIComponent(document.querySelector(\'#city\').value)+\'&enabled=\'+document.querySelector(\'#enabled\').checked">Submit</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'semantic-production-'));
  const flow = {};
  const request = (phase, steps) => ({ protocolVersion: 2, runId: 'semantic-production',
    timeoutMs: 3000, task: { id: 'semantic', url, phase, steps } });
  try {
    assert.equal((await execute(request('open', []), { flow, artifactDir })).status, 'PASSED');
    assert.equal((await execute(request('ready', []), { flow, artifactDir })).status, 'PASSED');
    const result = await execute(request('check', [
      { type: 'input', target: 'City', locator: { kind: 'label', name: 'City' }, value: 'Synthetic city' },
      { type: 'check', target: 'Enabled', locator: { kind: 'label', name: 'Enabled' }, checked: true },
      { type: 'tap', target: 'Submit', locator: { kind: 'role', role: 'button', name: 'Submit' } },
    ]), { flow, artifactDir });
    assert.equal(result.status, 'PASSED', JSON.stringify(result));
    assert.equal(result.executionMode, 'REAL_BROWSER');
    assert.equal(result.modelRequestsUsed, 0);
    assert.equal(result.reportStatus, 'NOT_STARTED');
    assert.equal(result.locatorCacheStatus, 'OFF');
    assert.equal(observed.get('city'), 'Synthetic city');
    assert.equal(observed.get('enabled'), 'true');
    assert((await stat(result.screenshot)).size > 0);
    const verified = await execute(request('check', [
      { type: 'assertElement', target: 'button' },
      { type: 'assertText', target: 'Submit' },
      { type: 'assertRequest', target: '/evidence', value: '200' },
    ]), { flow, artifactDir });
    assert.equal(verified.status, 'PASSED', JSON.stringify(verified.steps));
    assert.equal(verified.executionMode, 'REAL_BROWSER');
    assert.equal(verified.modelRequestsUsed, 0);
    await flow.page.evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'Show result';
      button.onclick = () => setTimeout(() => {
        const result = document.createElement('output');
        result.id = 'delayed-result';
        result.textContent = 'Finished';
        document.body.append(result);
      }, 400);
      document.body.append(button);
    });
    const delayed = await execute(request('check', [
      { type: 'tap', target: 'Show result', locator: { kind: 'role', role: 'button', name: 'Show result' } },
      { type: 'assertElement', target: '#delayed-result' },
    ]), { flow, artifactDir });
    assert.equal(delayed.status, 'PASSED', JSON.stringify(delayed.steps));
    assert.equal(delayed.modelRequestsUsed, 0);
    const failedAssertion = await execute(request('check', [{ type: 'assertText', target: 'Unavailable' }]), { flow, artifactDir });
    assert.equal(failedAssertion.failureKind, 'BUSINESS_ASSERTION_FAILURE');
    assert.equal(failedAssertion.stage, 'ASSERTION');
    assert.equal(failedAssertion.steps.at(-1).type, 'assertText');
    assert.equal(failedAssertion.artifactStatus, 'COMPLETE');
    assert((await stat(failedAssertion.screenshot)).size > 0);
    for (const target of ['submit', 'Sub.it', 'Orders cancelled']) {
      const mismatch = await execute(request('check', [{ type: 'assertText', target }]), { flow, artifactDir });
      assert.equal(mismatch.failureKind, 'BUSINESS_ASSERTION_FAILURE');
      assert.equal(mismatch.modelRequestsUsed, 0);
    }
    const wrongStatus = await execute(request('check', [{ type: 'assertRequest', target: '/evidence', value: '204' }]),
      { flow, artifactDir });
    assert.equal(wrongStatus.failureKind, 'BUSINESS_ASSERTION_FAILURE');
    assert.equal(wrongStatus.modelRequestsUsed, 0);
    const missing = await execute(request('check', [
      { type: 'tap', target: 'Missing', locator: { kind: 'role', role: 'button', name: 'Missing' } },
    ]), { flow, artifactDir });
    assert.equal(missing.status, 'FAILED');
    assert.equal(missing.modelRequestsUsed, 0);
    const standalone = await execute(request(undefined, [{ type: 'navigate', target: '/' }]), { artifactDir });
    assert.equal(standalone.status, 'PASSED');
    assert.equal(standalone.executionMode, 'REAL_BROWSER');
    assert.equal(standalone.modelRequestsUsed, 0);
    const mixed = await execute(request(undefined, [
      { type: 'tap', target: 'Submit', locator: { kind: 'role', role: 'button', name: 'Submit' } },
      { type: 'assert', target: 'Ready' },
    ]), { artifactDir });
    assert.equal(mixed.failureKind, 'MODEL_NOT_CONFIGURED');
    const forged = await runRequest(request(undefined, [
      { type: 'assert', target: 'Ready', locator: { kind: 'label', name: 'Ready' } },
    ]), { artifactDir });
    assert.equal(forged.status, 'REJECTED');
    assert.equal(forged.modelRequestsUsed, 0);
    for (const step of [{ type: 'assert', target: 'Ready' }, { type: 'extract', target: 'Heading' }]) {
      const failed = await execute({ ...request(undefined, [step]), runId: 'no-model-ai' }, { artifactDir });
      assert.equal(failed.status, 'FAILED');
      assert.equal(failed.failureKind, 'MODEL_NOT_CONFIGURED');
      assert.equal(failed.modelRequestsUsed, 0);
    }
  } finally {
    await flow.context?.close();
    await flow.browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(artifactDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
