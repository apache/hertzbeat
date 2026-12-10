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
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { runRequest } from './worker.mjs';
import { WorkspaceFrame } from './workspace-frame.mjs';

test('frames show empty and plaintext-only editable content as rendered in every frame', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    const editable = '<div contenteditable style="width:300px;height:40px">first private value</div>'
      + '<div contenteditable="plaintext-only" style="width:300px;height:40px">second private value</div>';
    await page.setContent(editable + '<iframe></iframe>');
    const child = page.frames().find(frame => frame !== page.mainFrame());
    await child.setContent(editable);
    const workspace = new WorkspaceFrame();
    const before = await workspace.capture(page);
    for (const frame of page.frames()) {
      await frame.locator('[contenteditable]').evaluateAll(elements => {
        for (const element of elements) element.textContent = 'changed private value';
      });
    }
    const after = await workspace.capture(page);
    assert.notEqual(before.image, after.image, 'rendered edits must appear in the transmitted image');
    await workspace.clear();
  } finally { await browser.close(); }
});

test('manual recording and executor replay retain the same native page and session', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  const directory = await mkdtemp(join(tmpdir(), 'hb-workspace-'));
  const previous = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      '<button onclick="sessionStorage.count=Number(sessionStorage.count||0)+1;document.querySelector(\'p\').textContent=\'Count \'+sessionStorage.count">Increment</button><p>Count 0</p>' }));
    const page = await context.newPage();
    const url = 'http://127.0.0.1:18765/fixture';
    await page.goto(url);
    const flow = { browser, context, page, url, ready: true };
    const workspace = new FlowWorkspace(flow);
    await workspace.command({ action: 'take' });
    await workspace.command({ action: 'record' });
    await workspace.command({ action: 'tap', target: 'Increment' });
    const { steps } = await workspace.command({ action: 'stop' });
    assert.equal(await page.locator('p').innerText(), 'Count 1');
    await workspace.command({ action: 'release' });
    const result = await workspace.execute(() => runRequest({ protocolVersion: 2, runId: randomUUID(), timeoutMs: 5000,
      task: { id: '1', url, phase: 'check', steps: [...steps, { type: 'assert', target: 'Count 2' }] } }, { flow, artifactDir: directory }));
    assert.equal(result.status, 'PASSED');
    assert.equal(flow.page, page);
    assert.equal(flow.context, context);
    assert.equal(context.pages().length, 1);
    assert.equal(await page.evaluate(() => sessionStorage.count), '2');
  } finally {
    if (previous === undefined) delete process.env.HERTZBEAT_BROWSER_ADAPTER;
    else process.env.HERTZBEAT_BROWSER_ADAPTER = previous;
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('worker protocol rejects duplicate clicks and execution during human control without losing the session', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const { once } = await import('node:events');
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<button onclick="sessionStorage.count=Number(sessionStorage.count||0)+1;document.querySelector(\'p\').textContent=\'Count \'+sessionStorage.count">Increment</button><p>Count 0</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const directory = await mkdtemp(join(tmpdir(), 'hb-workspace-wire-'));
  const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR: directory },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const iterator = lines[Symbol.asyncIterator]();
  const deadline = Date.now() + 15000;
  const url = `http://127.0.0.1:${server.address().port}/`;
  const send = async command => {
    const id = command.id ?? randomUUID();
    child.stdin.write(JSON.stringify({ ...command, id, deadline }) + '\n');
    const next = await iterator.next();
    assert.equal(next.done, false);
    const reply = JSON.parse(next.value);
    assert.equal(reply.id, id);
    return reply;
  };
  const execute = (phase, steps = []) => send({ type: 'execute', request: {
    protocolVersion: 2, runId: randomUUID(), timeoutMs: 5000, task: { id: '1', url, phase, steps },
  } });
  const command = (action, extra = {}) => send({ type: 'workspace', action, ...extra });
  try {
    assert.equal((await execute('open')).result.status, 'PASSED');
    assert.equal((await execute('ready')).result.status, 'PASSED');
    await command('take');
    assert.equal((await execute('check')).error, 'WORKSPACE_HUMAN_CONTROL');
    await command('record');
    const id = randomUUID();
    assert.equal((await command('tap', { id, target: 'Increment' })).error, undefined);
    assert.equal((await command('tap', { id, target: 'Increment' })).error, 'WORKSPACE_COMMAND_REJECTED');
    const { steps } = await command('stop');
    assert.deepEqual(steps, [{ type: 'tap', target: 'Increment', locator: { kind: 'role', name: 'Increment', role: 'button' } }]);
    await command('release');
    assert.equal((await execute('check', [...steps, { type: 'assert', target: 'Count 2' }])).result.status, 'PASSED');
    await command('take');
    // Six unique workspace commands so far; reaching the cap must close, not strand human control.
    for (let index = 6; index < 256; index++) assert.equal((await command('stop')).error, undefined);
    assert.equal((await command('release')).error, 'WORKSPACE_LIMIT');
  } finally {
    child.stdin.end();
    const killTimer = setTimeout(() => child.kill('SIGTERM'), 3000);
    await closed;
    clearTimeout(killTimer);
    lines.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('native closed pages release safely and uncertain clicks invalidate the recording', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<button>Present</button>');
    const flow = { page, ready: true };
    const workspace = new FlowWorkspace(flow);
    await workspace.command({ action: 'take' });
    await workspace.command({ action: 'record' });
    await workspace.command({ action: 'tap', target: 'Present' });
    await assert.rejects(workspace.command({ action: 'tap', target: 'Absent' }), /WORKSPACE_ACTION_UNCONFIRMED/);
    assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [], error: 'WORKSPACE_ACTION_UNCONFIRMED' });
    await assert.rejects(workspace.command({ action: 'tap', target: 'Present' }), /WORKSPACE_ACTION_UNCONFIRMED/);
    await workspace.command({ action: 'release' });
    await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_ACTION_UNCONFIRMED/);
    const closed = new FlowWorkspace({ page, ready: true });
    await closed.command({ action: 'take' });
    await closed.command({ action: 'record' });
    await page.close();
    assert.deepEqual(await closed.command({ action: 'stop' }), { steps: [], error: 'WORKSPACE_RECORDING_INCOMPLETE' });
    await closed.command({ action: 'release' });
    await assert.rejects(closed.execute(async () => {}), /WORKSPACE_UNAVAILABLE/);
  } finally { await browser.close(); }
});

test('raw frame buttons act on the same page and verification pages remain visible', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<input value="private fixture value"><button onclick="document.querySelector(\'p\').textContent=\'Clicked\'">Increment</button><p>Ready</p>');
    const workspace = new FlowWorkspace({ page, ready: true });
    await workspace.command({ action: 'take' });
    const { frame } = await workspace.command({ action: 'frame' });
    assert(frame.image.length > 100);
    assert.equal(frame.buttons.length, 1);
    assert.equal(frame.buttons[0].target, 'Increment');
    await workspace.command({ action: 'tap', target: 'Increment', frameId: frame.id });
    assert.equal(await page.locator('p').innerText(), 'Clicked');
    await assert.rejects(workspace.command({ action: 'tap', target: 'Increment', frameId: frame.id }), /WORKSPACE_STALE_FRAME/);
    await page.setContent('<input autocomplete="one-time-code"><button>Verify</button>');
    const verification = await workspace.command({ action: 'frame' });
    assert(verification.frame.image.length > 100);
    assert.deepEqual(verification.frame.buttons, []);
    await assert.rejects(workspace.command({ action: 'tap', target: 'Verify' }), /WORKSPACE_SENSITIVE/);
    await workspace.command({ action: 'release' });
  } finally { await browser.close(); }
});
