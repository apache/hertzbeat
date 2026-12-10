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
import { SemanticRecorder } from './semantic-recorder.mjs';

test('private inputs and button activations produce value-free observations outside the replay steps', async () => {
  const form = `<form>
    <label>Account<input autocomplete="username"></label>
    <label>Password<input type="password"></label>
    <label>Verification<input autocomplete="one-time-code"></label>
    <button type="button">Script sign in</button>
    <button>Sign in</button>
    <div role="button"><span>Other sign-in method</span></div>
  </form>`;
  const server = createServer((request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(form));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  const recorder = new SemanticRecorder();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const payloads = [];
    const original = context.newCDPSession.bind(context);
    context.newCDPSession = async page => {
      const session = await original(page);
      session.on('Runtime.bindingCalled', event => payloads.push(event.payload));
      return session;
    };
    await page.evaluate(() => {
      document.querySelector('form').onsubmit = event => event.preventDefault();
      window.privateReads = 0;
      for (const field of document.querySelectorAll('input')) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        Object.defineProperty(field, 'value', { get() { window.privateReads++; throw new Error('PRIVATE_READ'); }, set(value) { descriptor.set.call(this, value); } });
      }
    });
    await recorder.start(page, { manualOnly: true });
    await page.getByLabel('Account', { exact: true }).click();
    assert.equal((await recorder.snapshot()).recordingAuthentication.actions, undefined, 'focus alone is not input');
    await page.keyboard.type('synthetic-account');
    await page.getByLabel('Password', { exact: true }).click();
    await page.keyboard.type('synthetic-password');
    await page.getByLabel('Password', { exact: true }).evaluate(field => { field.type = 'text'; });
    await page.keyboard.type('still-private');
    await page.getByLabel('Verification', { exact: true }).click();
    await page.keyboard.type('synthetic-otp');
    await page.getByRole('button', { name: 'Script sign in' }).press('Enter');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Other sign-in method', { exact: true }).click();
    const result = await recorder.snapshot();
    const actions = ['username', 'password', 'verification', 'buttonClick', 'submit', 'buttonClick'];
    assert.deepEqual(result.recordingAuthentication, { afterStep: 0, state: 'pending', actions });
    assert.deepEqual(result.steps, []);
    assert.equal(await page.evaluate(() => window.privateReads), 0);
    const serialized = JSON.stringify([result, payloads]);
    for (const value of ['synthetic-account', 'synthetic-password', 'still-private', 'synthetic-otp']) assert.equal(serialized.includes(value), false);
    await page.evaluate(() => { document.body.innerHTML = '<div>Loading next step</div>'; });
    assert.equal((await recorder.snapshot()).recordingAuthentication.state, 'complete');
    await page.evaluate(() => { document.body.innerHTML = '<input autocomplete="one-time-code" aria-label="Code">'; });
    await page.getByLabel('Code').fill('synthetic-second-stage');
    const nextStage = await recorder.snapshot();
    assert.deepEqual(nextStage.recordingAuthentication.actions, [...actions, 'verification']);
    assert.equal(nextStage.recordingAuthentication.state, 'pending');
    const stopped = await recorder.stop();
    assert.deepEqual(stopped, nextStage);
    await page.keyboard.type('not-recorded');
    assert.deepEqual(await recorder.stop(), stopped);
    await recorder.start(page, { manualOnly: true });
    assert.equal((await recorder.snapshot()).recordingAuthentication, undefined, 'a new capture does not inherit old actions');
    await page.evaluate(() => { document.body.innerHTML = '<label>Challenge<input id="captcha"></label>'; });
    await page.getByLabel('Challenge', { exact: true }).fill('synthetic-captcha');
    const challenge = await recorder.snapshot();
    assert.deepEqual(challenge.recordingAuthentication?.actions, ['verification']);
    assert.deepEqual(challenge.steps, []);
    assert.equal(JSON.stringify([challenge, payloads]).includes('synthetic-captcha'), false);
    await recorder.cancel();
  } finally {
    await recorder.cancel(); await browser.close();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
});
