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
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import('playwright');
const { execute } = await import('./worker.mjs');
let pageRequests = 0;
const configuredFixtureUrl = process.env.HERTZBEAT_INSPECTION_FIXTURE_URL;
const server = createServer(async (request, response) => {
  pageRequests += 1;
  response.setHeader('content-type', 'text/html; charset=utf-8');
  const form = '<form method="post" action="/auth"><label>Test username<input name="account"></label>'
    + '<label>Test password<input name="password" type="password"></label><button type="submit">Sign in</button></form>';
  if (request.url === '/login') { response.end(form); return; }
  if (request.url === '/auth' && request.method === 'POST') {
    let body = ''; for await (const chunk of request) body += chunk;
    const fields = new URLSearchParams(body);
    if (fields.get('account') === 'synthetic-user' && fields.get('password') === 'synthetic-password') {
      response.writeHead(303, { Location: '/' }); response.end();
    } else response.end(form);
    return;
  }
  const file = 'fixtures/inspection-page.html';
  createReadStream(resolve(root, file)).pipe(response);
});
let url;
let artifacts;

before(async () => {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    test.skip('Set PLAYWRIGHT_BROWSERS_PATH to an installed Playwright Chromium directory');
  }
  if (configuredFixtureUrl) {
    url = configuredFixtureUrl;
  } else {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    url = `http://127.0.0.1:${server.address().port}/`;
  }
  artifacts = await mkdtemp(resolve(tmpdir(), 'hertzbeat-browser-e2e-'));
  process.env.HERTZBEAT_BROWSER_ALLOWED_ORIGINS = new URL(url).origin;
  process.env.HERTZBEAT_BROWSER_ALLOWED_CIDRS = '127.0.0.1/32';
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  process.env.HERTZBEAT_BROWSER_TEST_ALLOW_LOOPBACK = '1';
});

after(async () => {
  if (server.listening) await new Promise((resolveClose) => server.close(resolveClose));
  if (artifacts) await rm(artifacts, { recursive: true, force: true });
});

test('runs a local visual assertion and stores a screenshot artifact', async () => {
  const result = await execute({
    protocolVersion: 1,
    runId: '101-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    timeoutMs: 10_000,
    task: { id: 'fixture-pass', url, steps: [{ type: 'assert', expectation: 'Account overview' }] },
  }, { artifactDir: artifacts });
  assert.equal(result.status, 'PASSED');
  assert.equal((await stat(result.screenshot)).size > 0, true);
});

test('captures evidence and classifies a failed fixture assertion', async () => {
  const result = await execute({
    protocolVersion: 1,
    runId: '101-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    timeoutMs: 10_000,
    task: { id: 'fixture-fail', url, steps: [{ type: 'assert', expectation: 'A billing page is shown' }] },
  }, { artifactDir: artifacts });
  assert.equal(result.status, 'FAILED');
  assert.equal(result.failureKind, 'BUSINESS_ASSERTION_FAILURE');
  assert.equal((await stat(result.screenshot)).size > 0, true);
});

test('logs in with a private synthetic payload and emits no credential values in the result', async () => {
  const loginUrl = configuredFixtureUrl
    ? new URL('/src/features/inspection/fixtures/login-page.html', url).href : new URL('/login', url).href;
  const login = { origin: new URL(loginUrl).origin, username: 'synthetic-user', password: 'synthetic-password',
    usernameLabel: 'Test username', passwordLabel: 'Test password', submitLabel: 'Sign in', readyText: 'Account overview' };
  // Privacy success is not a cold-start latency test. Dedicated login deadline tests retain tight limits.
  const result = await execute({ protocolVersion: 2, runId: 'login-fixture-pass', timeoutMs: 10_000,
    task: { id: 'login-fixture', url: loginUrl, login, steps: [
      { type: 'tap', target: 'Run check' }, { type: 'assert', target: 'Check completed' },
    ] } }, { artifactDir: artifacts });
  assert.equal(result.status, 'PASSED', JSON.stringify({ failureKind: result.failureKind, stage: result.stage, durationMs: result.durationMs }));
  assert(result.steps.some(step => step.type === 'login' && step.status === 'PASSED'));
  assert(result.steps.some(step => step.type === 'login-credential-release' && step.status === 'PASSED'));
  assert.equal(result.steps[0].status, 'PASSED');
  assert.equal(result.modelRequestsUsed, 0);
  assert.equal(result.artifactStatus, 'COMPLETE');
  assert.equal(result.cleanupStatus, 'COMPLETE');
  assert.equal(JSON.stringify(result).includes(login.username), false);
  assert.equal(JSON.stringify(result).includes(login.password), false);
  const failed = await execute({ protocolVersion: 2, runId: 'login-fixture-fail', timeoutMs: 5_000,
    task: { id: 'login-fixture', url: loginUrl, login: { ...login, password: 'synthetic-wrong-password' },
      steps: [{ type: 'assert', target: 'Account overview' }] } }, { artifactDir: artifacts });
  // Leave startup room so this privacy proof actually reaches credential release.
  assert(failed.steps.some(step => step.type === 'login-credential-release'));
  assert(['LOGIN_TIMEOUT', 'RUNTIME_TIMEOUT'].includes(failed.failureKind));
  assert(['LOGIN', 'TIMEOUT'].includes(failed.stage));
  assert(['REDACTED', 'MISSING', 'CAPTURE_FAILED'].includes(failed.artifactStatus), 'A sensitive or closed page cannot produce retained evidence');
  assert.equal(failed.screenshot, null);
  assert.equal(failed.modelRequestsUsed, 0);
  assert.equal(JSON.stringify(failed).includes('synthetic-wrong-password'), false);
});

test('executes typed wait, click and assertion steps and captures report evidence on the local fixture', async () => {
  const result = await execute({ protocolVersion: 2, runId: '101-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    configRevision: 'deterministic-test', timeoutMs: 10_000,
    task: { id: 'typed-local-fixture', url, steps: [
      { type: 'wait', target: 'Account overview' },
      { type: 'tap', target: 'Run check' },
      { type: 'assert', target: 'Check completed' },
    ] } }, { artifactDir: artifacts });
  assert.equal(result.status, 'PASSED');
  assert.deepEqual(result.steps.map((step) => step.status), ['PASSED', 'PASSED', 'PASSED']);
  assert.equal(result.modelRequestsUsed, 0);
  assert.equal((await stat(result.screenshot)).size > 0, true);
});

test('dispatches ordered typed steps through the Midscene adapter contract and always destroys the agent', async () => {
  const names = ['MIDSCENE_MODEL_BASE_URL', 'MIDSCENE_MODEL_API_KEY', 'MIDSCENE_MODEL_NAME',
    'MIDSCENE_MODEL_FAMILY'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { HERTZBEAT_BROWSER_ADAPTER: 'midscene',
    MIDSCENE_MODEL_BASE_URL: 'https://model.invalid/v1', MIDSCENE_MODEL_API_KEY: 'test-only-fake-key',
    MIDSCENE_MODEL_NAME: 'fixture-model', MIDSCENE_MODEL_FAMILY: 'qwen3-vl' });
  const calls = [];
  try {
    const result = await execute({ protocolVersion: 2, runId: '101-cccccccccccccccccccccccccccccccc',
      configRevision: 'fixture-config-1', timeoutMs: 10_000,
      task: { id: 'typed-fixture', url, steps: [
        { type: 'wait', target: 'Account overview is visible' },
        { type: 'tap', target: 'Run check' },
        { type: 'input', target: 'Search', value: 'fixture query' },
        { type: 'assert', target: 'Check completed and the search value is fixture query' },
      ] } }, { artifactDir: artifacts, agentFactory: async (page, options) => {
      assert.equal(options.modelConfig.MIDSCENE_MODEL_API_KEY, 'test-only-fake-key');
      return {
        async aiWaitFor(prompt) {
          calls.push(['wait', prompt]);
          assert.match(await page.locator('h1').innerText(), /Account overview/);
        },
        async aiTap(prompt) {
          calls.push(['tap', prompt]);
          await page.getByRole('button', { name: prompt }).click();
        },
        async aiInput(prompt, input) {
          calls.push(['input', prompt, input.value]);
          await page.getByLabel(prompt).fill(input.value);
        },
        async aiAssert(prompt, message, options) {
          calls.push(['assert', prompt]);
          assert.equal(message, undefined);
          assert.deepEqual(options, { keepRawResponse: true, domIncluded: false });
          return { pass: (await page.locator('#result').innerText()) === 'Check completed'
            && (await page.getByLabel('Search').inputValue()) === 'fixture query' };
        },
        async destroy() { calls.push(['destroy']); },
      };
    } });
    assert.equal(result.status, 'PASSED', JSON.stringify({ failureKind: result.failureKind, stage: result.stage,
      steps: result.steps }));
    assert.deepEqual(calls.map((call) => call[0]), ['wait', 'tap', 'input', 'assert', 'destroy']);
    assert.equal(result.reportStatus, 'FLUSHED_NO_HTML');
    assert.equal(result.configRevision, 'fixture-config-1');
    const malformed = await execute({ protocolVersion: 2, runId: '101-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      configRevision: 'fixture-config-1', timeoutMs: 10_000,
      task: { id: 'typed-fixture', url, steps: [{ type: 'assert', target: 'A valid raw result is required' }] } },
    { artifactDir: artifacts, agentFactory: async () => ({
      async aiAssert() { return undefined; },
      async destroy() {},
    }) });
    assert.equal(malformed.status, 'FAILED');
    assert.equal(malformed.failureKind, 'ASSERTION_RESPONSE_INVALID');
    assert.equal(malformed.cleanupStatus, 'COMPLETE');
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  }
});

test('Midscene 1.9.8 aiAssert success and failure contract is preserved without model transport', async () => {
  const { PlaywrightAgent } = await import('@midscene/web/playwright');
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const page = await browser.newPage();
  let output = true;
  const agent = new PlaywrightAgent(page, { generateReport: false, autoPrintReportMsg: false });
  agent.resolveModelRuntime = () => ({});
  agent.taskExecutor.createTypeQueryExecution = async () => ({ output, thought: 'offline contract fixture' });
  try {
    const explicitSuccess = await agent.aiAssert('the local assertion passes', undefined, { keepRawResponse: true });
    assert.equal(explicitSuccess.pass, true);
    assert.equal(await agent.aiAssert('the local assertion passes'), undefined);
    output = 'Order 42';
    assert.equal(await agent.aiString('Read the order number'), 'Order 42');
    output = false;
    const explicitFailure = await agent.aiAssert('the local assertion fails', undefined, { keepRawResponse: true });
    assert.equal(explicitFailure.pass, false);
    await assert.rejects(agent.aiAssert('the local assertion fails'), /^Error: Assertion failed:/);
  } finally {
    await agent.destroy();
    await browser.close();
  }
});

test('rejects a model family unsupported by the pinned SDK before launching Chromium or visiting the target', async () => {
  const names = ['MIDSCENE_MODEL_BASE_URL', 'MIDSCENE_MODEL_API_KEY', 'MIDSCENE_MODEL_NAME',
    'MIDSCENE_MODEL_FAMILY'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { HERTZBEAT_BROWSER_ADAPTER: 'midscene',
    MIDSCENE_MODEL_BASE_URL: 'https://model.fixture.invalid/v1', MIDSCENE_MODEL_API_KEY: 'test-only-fake-key',
    MIDSCENE_MODEL_NAME: 'fixture-model', MIDSCENE_MODEL_FAMILY: 'xopqwen36v35b' });
  const beforeRequests = pageRequests;
  let agentCreated = false;
  try {
    const result = await execute({ protocolVersion: 2, runId: '101-dddddddddddddddddddddddddddddddd',
      configRevision: 'fixture-config-unsupported-family', timeoutMs: 10_000,
      task: { id: 'unsupported-family', url, steps: [{ type: 'assert', target: 'Account overview' }] } },
    { artifactDir: artifacts, agentFactory: async () => { agentCreated = true; throw new Error('unexpected_agent'); } });
    assert.equal(result.status, 'FAILED');
    assert.equal(result.failureKind, 'MODEL_FAMILY_UNSUPPORTED');
    assert.equal(result.stage, 'MODEL_CONFIG');
    assert.equal(result.modelRequestsUsed, 0);
    assert.equal(agentCreated, false);
    if (!configuredFixtureUrl) assert.equal(pageRequests, beforeRequests);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  }
});
