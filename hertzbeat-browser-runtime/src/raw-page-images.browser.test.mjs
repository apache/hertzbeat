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
import { mkdtemp,access,rm,mkdir,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserLaunchOptions } from './browser-launch.mjs';
import { WorkspaceFrame } from './workspace-frame.mjs';
import { captureScreenshot } from './screenshot.mjs';
import { HumanLogin } from './human-login.mjs';

async function saveImage(name,bytes) {
  const directory=process.env.HERTZBEAT_BROWSER_IMAGE_PROOF_DIR;
  if(!directory)return;
  await mkdir(directory,{recursive:true,mode:0o700});await writeFile(join(directory,name),bytes,{mode:0o600});
}
function expectedOperatorImage(page) {
  return page.screenshot({ type:'jpeg', quality:45, timeout:3000, animations:'disabled',
    mask:[page.locator('input[autocomplete="one-time-code"]')], maskColor:'#111827' });
}
test('workspace snapshots conceal verification codes and preserve native password stars and business fields',async()=>{
  const browser=await chromium.launch(browserLaunchOptions());
  try {
    const page=await browser.newPage();
    await page.setContent('<h1>Local business status</h1><p>Balance: 42</p><label>Password<input type="password" value="synthetic-password"></label>'
      + '<label>Verification code<input autocomplete="one-time-code" value="246802"></label><label>Search<input value="ordinary query"></label>'
      + '<div contenteditable>Editable page content</div><button>Continue</button>');
    const frame=await new WorkspaceFrame().capture(page);
    const expected=await expectedOperatorImage(page);
    assert.ok(Buffer.from(frame.image,'base64').equals(expected));
    await saveImage('raw-workspace.jpg',expected);
    const directory=await mkdtemp(join(tmpdir(),'hb-raw-image-'));
    try {
      const path=join(directory,'page.png');
      assert.equal(await captureScreenshot(page,path,true),'REDACTED','Persisted evidence stays suppressed in a sensitive phase');
      await assert.rejects(access(path), { code: 'ENOENT' });
    } finally {await rm(directory,{recursive:true,force:true});}
  } finally {await browser.close();}
});

test('human handoff exposes the code-masked page image and keeps credential recording disabled',async()=>{
  const browser=await chromium.launch(browserLaunchOptions());
  try {
    const page=await browser.newPage();const origin='http://127.0.0.1:48271';
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<h1>Local sign in</h1><form method="post">'
      + '<label>Password<input type="password"></label><label>Code<input autocomplete="one-time-code"></label><button type="submit">Sign in</button></form>'}));
    await page.goto(origin+'/login');
    const auth=await HumanLogin.open(page,{origin,readyText:'Ready',timeoutMs:5000});
    const view=await auth.command({action:'take'});
    for(const field of view.authentication.fields)await auth.command({action:'authInput',target:field.id,value:field.kind==='password'?'synthetic-password':'246802'});
    const viewFrame=await auth.command({action:'frame'});
    assert.equal(viewFrame.authentication.state,'input');assert(viewFrame.frame.image.length>100);
    assert.deepEqual(viewFrame.frame.buttons,[],'Login actions still use the explicit login controls');
    const expected=await expectedOperatorImage(page);
    assert.ok(Buffer.from(viewFrame.frame.image,'base64').equals(expected));
    assert(!JSON.stringify(viewFrame.authentication).includes('synthetic-password'));
    await assert.rejects(auth.command({action:'record'}),/WORKSPACE_SENSITIVE/);
    await saveImage('raw-handoff.jpg',expected);
  } finally {await browser.close();}
});
