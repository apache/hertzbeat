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
import { HumanLogin } from './human-login.mjs';

const origin='http://127.0.0.1:48271';
const form='<form method="post"><input autocomplete="one-time-code"><button type="submit">Submit</button></form>';
async function fixture(html,action,config={}) {
  const browser=await chromium.launch(browserLaunchOptions());
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}));
    await page.goto(origin+'/login');
    const auth=await HumanLogin.open(page,{origin,readyText:'Authenticated workspace',timeoutMs:5000,...config});
    await action(auth,page);
  } finally {await browser.close();}
}
for (const html of [form.replace('method="post"','method="get"'),form.replace('<form','<form target="another-window"')]) {
  test('rejects unsafe form submission semantics before receiving a value',()=>fixture(html,async auth=>{
    await assert.rejects(auth.command({action:'take'}),/AUTH_FORM_UNSUPPORTED/);
  }));
}
test('rejects stale controls and unconfirmed success without resuming',()=>fixture(form,async(auth,page)=>{
  const first=await auth.command({action:'take'});
  await assert.rejects(auth.command({action:'resume'}),/AUTH_SUCCESS_NOT_CONFIRMED/);
  assert.equal(auth.resumed,false);
  await page.locator('input').evaluate(element=>element.replaceWith(element.cloneNode()));
  await assert.rejects(auth.command({action:'authInput',target:first.authentication.fields[0].id,value:'fixture-code'}),/AUTH_STALE_CONTROL/);
}));

test('a named MFA field keeps the session paused until verification finishes', () => fixture(
  '<h1>Authenticated workspace</h1><form method="post"><input name="totpmfa"><button type="submit">Verify</button></form>',
  async (auth, page) => {
    const view = await auth.command({ action: 'take' });
    assert.deepEqual(view.authentication.fields.map(field => field.kind), ['code']);
    const image = async () => (await auth.command({ action: 'frame' })).frame.image;
    const before = await image();
    await auth.command({ action: 'authInput', target: view.authentication.fields[0].id, value: 'synthetic-entry' });
    await page.locator('input').blur();
    assert.ok(await image() === before, 'Refreshing the human workspace must hide the verification code');
    await assert.rejects(auth.command({ action: 'resume' }), /AUTH_SUCCESS_NOT_CONFIRMED/);
    await page.locator('input').evaluate(field => { field.name = 'postalCode'; });
    await assert.rejects(auth.command({ action: 'authInput', target: view.authentication.fields[0].id, value: 'fixture' }), /AUTH_FORM_UNSUPPORTED/);
    assert.equal(await page.locator('input').inputValue(), 'synthetic-entry');
  }
));
test('clears used SPA controls before resuming and rejects an echoed value',()=>fixture(form,async(auth,page)=>{
  const view=await auth.command({action:'take'});
  await auth.command({action:'authInput',target:view.authentication.fields[0].id,value:'fixture-secret-code'});
  await page.evaluate(()=>{
    document.querySelector('form').hidden=true;
    const heading=document.createElement('h1');heading.textContent='Authenticated workspace';document.body.append(heading);
  });
  await auth.command({action:'take'});
  assert.equal((await auth.command({action:'resume'})).authentication.state,'resumed');
  assert.equal(await page.locator('input').inputValue(),'');
  await page.locator('h1').evaluate(element=>{element.textContent='fixture-secret-code';});
  await assert.rejects(auth.privacy.check(),/login_sensitive_content/);
}));
test('cancellation closes the sensitive page without returning entered values',async()=>{
  let cancelled=false;
  await fixture(form,async(auth,page)=>{
    const view=await auth.command({action:'take'});
    await auth.command({action:'authInput',target:view.authentication.fields[0].id,value:'fixture-code'});
    cancelled=true;
    await assert.rejects(auth.command({action:'resume'}),/^Error: runtime_cancelled$/);
    assert(page.isClosed());
  },{cancelled:()=>cancelled});
});
test('expired handoff closes the page and accepts no late input',()=>fixture(form,async(auth,page)=>{
  await new Promise(resolve=>setTimeout(resolve,40));
  await assert.rejects(auth.command({action:'take'}),/login_timeout/);
  assert(page.isClosed());
},{timeoutMs:20}));

test('release clears filled browser controls before another client can take over',()=>fixture(form,async(auth,page)=>{
  const view=await auth.command({action:'take'});
  await auth.command({action:'authInput',target:view.authentication.fields[0].id,value:'fixture-private-code'});
  await auth.command({action:'release'});
  assert.equal(await page.locator('input').inputValue(),'');
  await assert.rejects(auth.command({action:'authSubmit'}),/WORKSPACE_HUMAN_CONTROL_REQUIRED/);
  const renewed=await auth.command({action:'take'});
  assert.notEqual(renewed.authentication.fields[0].id,view.authentication.fields[0].id);
}));
