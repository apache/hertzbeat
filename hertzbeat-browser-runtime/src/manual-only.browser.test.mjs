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
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';

const descriptor = { provider: 'neko', sessionId: 'synthetic-session', serverUrl: 'http://127.0.0.1:12345',
  token: 'synthetic-private-token', width: 1280, height: 720 };

test('manual-only native login remains usable and skips credential values while recording business actions', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.fulfill({contentType:'text/html',body:
    '<form><label>Account<input name="account"></label><label>Password<input type="password" name="password"></label>'
    + '<button type="button" onclick="this.form.remove();document.querySelector(\'main\').hidden=false">Sign in</button></form>'
    + '<main hidden><label>Title<input id="title"></label><button onclick="sessionStorage.applied=\'yes\'">Apply</button></main>'}));
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:18765/');
  await page.evaluate(() => {
    window.privateValueReads = 0;
    const original = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(HTMLInputElement.prototype, 'value', {...original, get() {
      if (this.type === 'password' || this.name === 'account') { window.privateValueReads++; throw new Error('private value read'); }
      return original.get.call(this);
    }});
  });
  let taken = 0;
  const flow = { browser, context, page, ready: true, manualOnly: true, desktop: {
    take: async () => { taken++; return descriptor; }, view: () => descriptor,
    release: async () => {}, close: async () => {}, connected: async () => true,
  }};
  const workspace = new FlowWorkspace(flow);
  try {
    assert.equal((await workspace.command({action:'take'})).desktop, descriptor);
    assert.equal(taken, 1);
    await workspace.command({action:'record'});
    await page.getByLabel('Account').click(); await page.keyboard.type('synthetic-account');
    await page.getByLabel('Password').click(); await page.keyboard.type('synthetic-password');
    await page.getByRole('button',{name:'Sign in'}).click();
    await page.getByLabel('Title').fill('Business title');
    await page.getByRole('button',{name:'Apply'}).click();
    const recorded = await workspace.command({action:'stop'});
    assert.equal(recorded.error, undefined);
    assert.deepEqual(recorded.steps.map(step => step.type), ['input','tap']);
    assert.equal(recorded.steps[0].value, 'Business title');
    assert(!JSON.stringify(recorded).includes('synthetic-password'));
    assert(!JSON.stringify(recorded).includes('synthetic-account'));
    assert.equal(await page.evaluate(() => window.privateValueReads), 0);
    assert.equal(await page.evaluate(() => sessionStorage.applied), 'yes');
    await workspace.command({action:'release'});
    await assert.rejects(workspace.execute(async () => assert.fail('manual page must not execute')), /WORKSPACE_MANUAL_ONLY/);
    assert.equal(flow.page, page); assert.equal(flow.context, context);
  } finally { await workspace.close(); await browser.close(); }
});

test('ordinary recorder still rejects credentials rather than skipping them', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({contentType:'text/html',body:'<label>Password<input type="password"></label>'}));
    await page.goto('http://127.0.0.1:18765/');
    const recorder = new SemanticRecorder();
    await recorder.start(page);
    await page.getByLabel('Password').fill('synthetic-password');
    assert.equal((await recorder.stop()).error, 'WORKSPACE_RECORDING_LOGIN_REQUIRED');
  } finally { await browser.close(); }
});

test('manual-only privacy policy permits dynamically added credential controls without reading them', async () => {
  const browser=await chromium.launch(browserLaunchOptions());
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<button id="open">Open login</button>'}));
  const page=await context.newPage();
  await page.goto('http://127.0.0.1:18765/');
  const flow={browser,context,page,ready:true,manualOnly:true,desktop:{take:async()=>descriptor,view:()=>descriptor,
    close:async()=>assert.fail('credential field must not revoke manual desktop'),release:async()=>{}}};
  const workspace=new FlowWorkspace(flow);
  try {
    await workspace.command({action:'take'});
    await workspace.command({action:'record'});
    await page.evaluate(()=>{
      document.querySelector('button').remove();
      document.body.insertAdjacentHTML('beforeend','<label>Password<input type="password" id="private"></label>');
      const field=document.querySelector('input');
      Object.defineProperty(field,'value',{get(){throw new Error('private value read');}});
    });
    await page.getByLabel('Password').click(); await page.keyboard.type('synthetic-only');
    await page.locator('input').evaluate(input=>{input.type='text';input.removeAttribute('id');});
    await page.keyboard.type('still-private');
    const recorded=await workspace.command({action:'stop'});
    assert.equal(recorded.error,undefined);
    assert.deepEqual(recorded.steps,[]);
    await workspace.command({action:'release'});
    await assert.rejects(workspace.execute(async()=>{}),/WORKSPACE_MANUAL_ONLY/);
  } finally {
    flow.desktop.close=async()=>{};
    await workspace.close(); await browser.close();
  }
});
