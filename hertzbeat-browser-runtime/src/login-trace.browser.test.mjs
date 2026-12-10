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
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createLoginTrace } from './login-trace.mjs';
import { performLogin } from './login.mjs';

test('login trace records real controls and click stages without values; images are bounded and prefill-only', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const dir = await mkdtemp(join(tmpdir(), 'hb-login-trace-'));
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `<form><label>Account<input></label>
      <label>Password<input type="password"></label></form><button type="button">Sign in</button>
      <script>document.querySelector('button').onclick=()=>{document.body.textContent='Workspace';};</script>` }));
    await page.goto('https://fixture.invalid/');
    const steps = [];
    const trace = createLoginTrace(page, join(dir, '1-00000000000000000000000000000001.png'), step => steps.push(step));
    await trace.phase('login-navigation', async () => {}, {}, true);
    await performLogin(page, { origin: 'https://fixture.invalid', mode: 'manual', username: 'private-account', password: 'private-password',
      usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Workspace' }, 3000, { trace });
    for (const type of ['login-navigation', 'login-discovery', 'login-controls', 'login-validation', 'login-account-fill',
      'login-password-fill', 'login-submit', 'login-success-check']) assert(steps.some(step => step.type === type && step.status === 'PASSED'), type);
    assert(steps.every(step => step.evidence.startedAt > 0 && step.durationMs >= 0));
    assert.deepEqual(steps.find(step => step.type === 'login-controls').evidence.controls.map(item => item.role), ['account', 'password', 'submit']);
    assert.doesNotMatch(JSON.stringify(steps), /private-account|private-password|value|cookie|token/);
    assert.equal((await readdir(dir)).length, 2);
    for (const name of await readdir(dir)) assert((await readFile(join(dir, name))).length <= 2 * 1024 * 1024);
    assert.equal(steps.find(step => step.type === 'login-password-fill').evidence.screenshotStatus, 'SECRET_PHASE');
    const selected = steps.find(step => step.type === 'login-controls').evidence;
    const png = await readFile(join(dir, selected.screenshotRef + '.png'));
    const pixel = await page.evaluate(async ({ source, box }) => {
      const image = new Image(); image.src = source; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      return [...context.getImageData(Math.floor(box.x + box.width / 2), Math.floor(box.y + box.height / 2), 1, 1).data];
    }, { source: 'data:image/png;base64,' + png.toString('base64'), box: selected.controls[0].rect });
    assert.deepEqual(pixel, [17, 24, 39, 255], 'actual screenshot pixels mask the selected account input');

    await page.close();
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('prefilled authentication fields prevent screenshot retention and challenge is never invented as a selected control', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const dir = await mkdtemp(join(tmpdir(), 'hb-login-trace-'));
  try {
    const page = await browser.newPage();
    await page.setContent('<input value="prefilled-secret"><input autocomplete="one-time-code" value="secret-otp"><canvas></canvas>');
    const steps = [];
    const trace = createLoginTrace(page, join(dir, 'proof.png'), step => steps.push(step));
    await trace.phase('login-navigation', async () => {}, { challenge: 'UNKNOWN' }, true);
    assert.equal(steps[0].evidence.screenshotStatus, 'PREFILLED_FIELDS');
    assert.equal(steps[0].evidence.challenge, 'UNKNOWN');
    assert.deepEqual(await readdir(dir), []);
    await assert.rejects(trace.phase('login-account-fill', async () => { throw new Error('raw-secret-value'); }));
    assert.equal(steps[1].failureKind, 'LOGIN_FAILED');
    assert.doesNotMatch(JSON.stringify(steps), /prefilled-secret|secret-otp|raw-secret-value/);
    await assert.rejects(trace.phase('login-submit', async () => { throw new Error('runtime_cancelled'); }));
    assert.equal(steps[2].status, 'CANCELLED');
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('actual missing success signal records the failed success phase and leaves no secret screenshot', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      '<label>Account<input></label><label>Password<input type="password"></label><button type="button">Sign in</button>' }));
    await page.goto('https://fixture.invalid/');
    const steps = [];
    await assert.rejects(performLogin(page, { origin: 'https://fixture.invalid', mode: 'manual',
      username: 'synthetic-user', password: 'synthetic-secret', usernameLabel: 'Account', passwordLabel: 'Password',
      submitLabel: 'Sign in', readyText: 'Workspace' }, 1000, { onStep: step => steps.push(step) }), /login_timeout/);
    const failed = steps.find(step => step.status === 'FAILED');
    assert.equal(failed.type, 'login-success-check');
    assert.equal(failed.failureKind, 'LOGIN_TIMEOUT');
    assert.equal(failed.evidence.screenshotStatus, 'SECRET_PHASE');
    assert.doesNotMatch(JSON.stringify(steps), /synthetic-user|synthetic-secret/);
  } finally { await browser.close(); }
});
