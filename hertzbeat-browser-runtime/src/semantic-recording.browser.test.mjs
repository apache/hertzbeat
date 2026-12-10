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
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { runRequest } from './worker.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

async function fixture(action) {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(request.url === '/next'
      ? '<h1>Next page</h1><label>Note<textarea></textarea></label>'
      : '<label>Search<input></label><div role="button" tabindex="0" onclick="sessionStorage.query=document.querySelector(\'input\').value;document.querySelector(\'output\').textContent=\'Applied\'">Apply</div><output></output><a href="/next">Next</a>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions());
    const context = await browser.newContext();
    const page = await context.newPage();
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    const workspace = new FlowWorkspace({ browser, context, page, url: origin + '/', ready: true });
    await workspace.command({ action: 'take' });
    await action({ browser, context, page, workspace, origin });
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test('records semantic input/click/navigation once and stop preserves the original browser', async () => {
  await fixture(async ({ browser, context, page, workspace, origin }) => {
    await page.evaluate(() => sessionStorage.setItem('same-session', 'original'));
    await workspace.command({ action: 'record' });
    await page.getByLabel('Search', { exact: true }).pressSequentially('alpha');
    await page.getByLabel('Search', { exact: true }).press('Tab');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await page.waitForURL(origin + '/next');
    await page.getByLabel('Note', { exact: true }).fill('beta');
    const stopped = await workspace.command({ action: 'stop' });
    assert.deepEqual(stopped.steps, [
      { type: 'input', target: 'Search', value: 'alpha', locator: { kind: 'label', name: 'Search' } },
      { type: 'tap', target: 'Apply', locator: { kind: 'role', role: 'button', name: 'Apply' } },
      { type: 'tap', target: 'Next', locator: { kind: 'role', role: 'link', name: 'Next' }, navigation: '/next' },
      { type: 'input', target: 'Note', value: 'beta', locator: { kind: 'label', name: 'Note' } }
    ]);
    assert.equal(page.isClosed(), false);
    assert.equal(page.context(), context);
    assert.deepEqual(context.pages(), [page]);
    assert.deepEqual(browser.contexts(), [context]);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('same-session')), 'original');
    await page.getByLabel('Note', { exact: true }).fill('after-stop');
    assert.deepEqual((await workspace.command({ action: 'stop' })).steps, stopped.steps);
    assert.equal(await page.evaluate(() => Object.keys(window).filter(key => /^__hb_(record|control)_/.test(key)).length), 0);
    await workspace.command({ action: 'record' });
    await page.getByLabel('Note', { exact: true }).fill('second-recording');
    const second = await workspace.command({ action: 'stop' });
    assert.equal(second.steps.length, 1);
    assert.equal(second.steps[0].value, 'second-recording');
    await workspace.command({ action: 'release' });
    await workspace.execute(async () => assert.equal(await page.getByLabel('Note').inputValue(), 'second-recording'));
  });
});

test('edited semantic steps replay on the retained native page without a model call', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    const directory = await mkdtemp(join(tmpdir(), 'hb-semantic-replay-'));
    const previous = process.env.HERTZBEAT_BROWSER_ADAPTER;
    process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
    try {
      await workspace.command({ action: 'record' });
      await page.getByLabel('Search').fill('recorded query');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await page.getByRole('link', { name: 'Next', exact: true }).click();
      await page.waitForURL(origin + '/next');
      const recorded = await workspace.command({ action: 'stop' });
      const steps = structuredClone(recorded.steps);
      steps[0].value = 'edited query';
      await workspace.command({ action: 'release' });
      const result = await workspace.execute(() => runRequest({ protocolVersion: 2, runId: randomUUID(), timeoutMs: 5000,
        task: { id: '1', url: origin + '/', phase: 'check', steps: [{ type: 'navigate', target: '/' }, ...steps,
          { type: 'assert', target: 'Next page' }] } }, { flow: workspace.flow, artifactDir: directory }));
      assert.equal(result.status, 'PASSED');
      assert.equal(result.modelRequestsUsed, 0);
      assert.equal(await page.evaluate(() => sessionStorage.query), 'edited query');
      assert.equal(page.isClosed(), false);
    } finally {
      if (previous === undefined) delete process.env.HERTZBEAT_BROWSER_ADAPTER;
      else process.env.HERTZBEAT_BROWSER_ADAPTER = previous;
      await rm(directory, { recursive: true, force: true });
    }
  });
});

test('recording progress frames retain coalesced steps without stopping the same page recorder', async () => {
  await fixture(async ({ page, context, workspace }) => {
    await workspace.command({ action: 'record' });
    await page.getByLabel('Search', { exact: true }).fill('alpha');
    const first = await workspace.command({ action: 'frame' });
    assert.ok(first.frame?.image);
    assert.deepEqual(first.steps, [{ type: 'input', target: 'Search', value: 'alpha', locator: { kind: 'label', name: 'Search' } }]);
    await page.getByLabel('Search', { exact: true }).fill('edited');
    const next = await workspace.command({ action: 'frame' });
    assert.equal(next.steps.length, 1);
    assert.equal(next.steps[0].value, 'edited');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    const stopped = await workspace.command({ action: 'stop' });
    assert.equal(stopped.steps.length, 2);
    assert.equal(stopped.steps[0].value, 'edited');
    assert.equal(page.context(), context);
    assert.deepEqual(context.pages(), [page]);
    assert.equal(page.isClosed(), false);
  });
});

test('recording progress invalidates unsupported prefixes without withholding the raw frame', async () => {
  await fixture(async ({ page, workspace }) => {
    await workspace.command({ action: 'record' });
    await page.getByLabel('Search', { exact: true }).fill('ordinary');
    assert.equal((await workspace.command({ action: 'frame' })).steps.length, 1);
    await page.evaluate(() => {
      const input = document.createElement('input'); input.readOnly = true; input.setAttribute('aria-label', 'Unsupported control');
      document.body.append(input);
    });
    await page.getByLabel('Unsupported control', { exact: true }).click();
    const progress = await workspace.command({ action: 'frame' });
    assert.equal(progress.recordingError, 'WORKSPACE_RECORDING_UNSUPPORTED');
    assert.deepEqual(progress.steps, []);
    assert.ok(progress.frame?.image);
    assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [], error: 'WORKSPACE_RECORDING_UNSUPPORTED' });
  });
});

test('workspace input and link controls operate and record in the same executor page', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    await workspace.command({ action: 'record' });
    const frame = (await workspace.command({ action: 'frame' })).frame;
    const input = frame.inputs.find(item => item.label === 'Search');
    await workspace.command({ action: 'input', target: input.target, frameId: frame.id, value: 'remote ordinary query' });
    const refreshed = (await workspace.command({ action: 'frame' })).frame;
    assert(refreshed.buttons.some(item => item.target === 'Next'));
    await workspace.command({ action: 'tap', target: 'Next', frameId: refreshed.id });
    await page.waitForURL(origin + '/next');
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.steps.length, 2);
    assert.equal(result.steps[0].value, 'remote ordinary query');
    assert.equal(result.steps[1].navigation, '/next');
    assert.equal(page.isClosed(), false);
  });
});

test('records and replays a native input button by its visible caption without collecting a field value', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    await page.evaluate(() => {
      const button = document.createElement('input');
      button.type = 'button';
      button.value = 'Show selected';
      button.onclick = () => { document.querySelector('output').textContent += 'clicked '; };
      document.body.append(button);
    });
    await workspace.command({ action: 'record' });
    await page.getByRole('button', { name: 'Show selected' }).click();
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, undefined);
    const step = { type: 'tap', target: 'Show selected', locator: { kind: 'role', role: 'button', name: 'Show selected' } };
    assert.deepEqual(result.steps, [step]);
    await replaySemanticStep(page, { ...step, sourceOrigin: origin }, origin, 3000, { replayProfile: 'authorized-site-v1' });
    assert.equal(await page.locator('output').textContent(), 'clicked clicked ');
  });
});

test('keeps a native input button inside a private form outside ordinary capture', async () => {
  await fixture(async ({ page, workspace }) => {
    await workspace.command({ action: 'record' });
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.innerHTML = '<input type="password" value="fixture-private"><input type="button" value="Continue">';
      document.body.append(form);
    });
    await page.getByRole('button', { name: 'Continue' }).click();
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, 'WORKSPACE_RECORDING_LOGIN_REQUIRED');
    assert.deepEqual(result.steps, []);
  });
});

test('an ordinary form with a hidden CSRF field does not become a credential recording', async () => {
  await fixture(async ({ page, workspace }) => {
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.innerHTML = '<input type="hidden" name="csrf_token" value="synthetic-csrf"><label>Filter<input></label><button type="button">Filter results</button>';
      document.body.append(form);
    });
    await workspace.command({ action: 'record' });
    await page.getByLabel('Filter', { exact: true }).fill('ordinary');
    await page.getByRole('button', { name: 'Filter results', exact: true }).click();
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, undefined);
    assert.equal(result.steps.length, 2);
    assert.equal(JSON.stringify(result).includes('synthetic-csrf'), false);
  });
});

test('a late frame invalidates recording instead of silently missing frame actions', async () => {
  await fixture(async ({ page, workspace }) => {
    await workspace.command({ action: 'record' });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.evaluate(() => { const frame = document.createElement('iframe'); document.body.append(frame); });
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, 'WORKSPACE_RECORDING_UNSUPPORTED');
    assert.deepEqual(result.steps, []);
    assert.equal(page.isClosed(), false);
  });
});

test('a delayed renderer navigation belongs to its click while address navigation stays explicit', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    await page.evaluate(() => {
      const button = document.createElement('button'); button.textContent = 'Delayed navigation';
      button.onclick = () => setTimeout(() => { location.href = '/next'; }, 20); document.body.append(button);
    });
    await workspace.command({ action: 'record' });
    await page.getByRole('button', { name: 'Delayed navigation', exact: true }).click();
    await page.waitForURL(origin + '/next');
    const delayed = await workspace.command({ action: 'stop' });
    assert.equal(delayed.steps.length, 1);
    assert.equal(delayed.steps[0].navigation, '/next');
    await page.goto(origin);
    await workspace.command({ action: 'record' });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.goto(origin + '/next');
    const explicit = await workspace.command({ action: 'stop' });
    assert.equal(explicit.steps.length, 2);
    assert.equal(explicit.steps[0].navigation, undefined);
    assert.deepEqual(explicit.steps[1], { type: 'navigate', target: '/next' });
  });
});

test('navigation submitted by an input change is rejected instead of approximating a form POST with GET', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    await page.evaluate(() => {
      const form = document.createElement('form'); form.method = 'post'; form.action = '/next';
      form.innerHTML = '<label>Automatic filter<input></label><button type="button">Focus next</button>';
      form.querySelector('input').onchange = () => form.submit(); document.body.append(form);
    });
    await workspace.command({ action: 'record' });
    await page.getByLabel('Automatic filter').fill('ordinary');
    await page.getByLabel('Automatic filter').press('Tab');
    await page.waitForURL(origin + '/next');
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, 'WORKSPACE_RECORDING_UNSUPPORTED');
    assert.deepEqual(result.steps, []);
  });
});

for (const kind of ['password', 'account', 'code', 'token']) {
  test(`a late ${kind} field never has its value read or enter raw collector events`, async () => {
    await fixture(async ({ page, context, workspace }) => {
      const value = `synthetic-${kind}-value`;
      let rawContainsValue = false;
      const open = context.newCDPSession.bind(context);
      context.newCDPSession = async target => {
        const session = await open(target);
        session.on('Runtime.bindingCalled', event => { rawContainsValue ||= event.payload.includes(value); });
        return session;
      };
      await workspace.command({ action: 'record' });
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await page.evaluate(kind => {
        const form = document.createElement('form');
        const input = document.createElement('input');
        input.setAttribute('aria-label', 'Late private control');
        if (kind === 'password') input.type = 'password';
        if (kind === 'account') input.autocomplete = 'username';
        if (kind === 'code') input.autocomplete = 'one-time-code';
        if (kind === 'token') input.name = 'api_token';
        window.fixtureReads = 0;
        const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        Object.defineProperty(input, 'value', { get() { window.fixtureReads++; return native.get.call(this); },
          set(value) { native.set.call(this, value); } });
        form.append(input); document.body.append(form);
      }, kind);
      await page.getByLabel('Late private control', { exact: true }).focus();
      await page.keyboard.type(value);
      const progress = await workspace.command({ action: 'frame' });
      assert.equal(progress.recordingError, 'WORKSPACE_RECORDING_LOGIN_REQUIRED');
      assert.deepEqual(progress.steps, []);
      assert.ok(progress.frame.image);
      assert.equal(JSON.stringify({ steps: progress.steps, recordingError: progress.recordingError }).includes(value), false);
      const result = await workspace.command({ action: 'stop' });
      assert.equal(result.error, 'WORKSPACE_RECORDING_LOGIN_REQUIRED');
      assert.deepEqual(result.steps, []);
      assert.equal(await page.evaluate(() => window.fixtureReads), 0);
      assert.equal(rawContainsValue, false);
      assert.equal(JSON.stringify(result).includes(value), false);
      assert.equal(page.isClosed(), false);
    });
  });
}

test('an unsupported action invalidates all prior steps instead of producing a partial draft', async () => {
  await fixture(async ({ page, workspace }) => {
    await workspace.command({ action: 'record' });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.readOnly = true; input.setAttribute('aria-label', 'Unsupported control'); document.body.append(input);
    });
    await page.getByLabel('Unsupported control', { exact: true }).click();
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, 'WORKSPACE_RECORDING_UNSUPPORTED');
    assert.deepEqual(result.steps, []);
    assert.equal(page.isClosed(), false);
  });
});

test('removing a late token field identifier cannot turn its value into ordinary recorded input', async () => {
  await fixture(async ({ page, context, workspace }) => {
    const value = 'synthetic-renamed-token';
    let rawContainsValue = false;
    const open = context.newCDPSession.bind(context);
    context.newCDPSession = async target => {
      const session = await open(target);
      session.on('Runtime.bindingCalled', event => { rawContainsValue ||= event.payload.includes(value); });
      return session;
    };
    await workspace.command({ action: 'record' });
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.name = 'api_token'; input.setAttribute('aria-label', 'Changed field'); document.body.append(input);
      input.name = 'ordinary';
      window.fixtureReads = 0;
      const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      Object.defineProperty(input, 'value', { get() { window.fixtureReads++; return native.get.call(this); },
        set(value) { native.set.call(this, value); } });
    });
    await page.getByLabel('Changed field').focus();
    await page.keyboard.type(value);
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.error, 'WORKSPACE_RECORDING_LOGIN_REQUIRED');
    assert.deepEqual(result.steps, []);
    assert.equal(await page.evaluate(() => window.fixtureReads), 0);
    assert.equal(rawContainsValue, false);
  });
});

test('associates a scripted same-document transition with the recorded button', async () => {
  await fixture(async ({ page, workspace, origin }) => {
    await page.getByRole('button', { name: 'Apply' }).evaluate(button => {
      button.onclick = () => setTimeout(() => history.pushState({}, '', '/next'), 20);
    });
    await workspace.command({ action: 'record', originAware: true });
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.waitForURL(origin + '/next');
    const result = await workspace.command({ action: 'stop' });
    assert.equal(result.steps.length, 1);
    assert.equal(result.steps[0].navigation, '/next');
  });
});
