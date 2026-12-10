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
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { browserLaunchOptions } from './browser-launch.mjs';
import { HumanLogin } from './human-login.mjs';
import { runRequest } from './worker.mjs';

test('a known human value echoed after resume blocks Agent/model input and redacts saved page evidence',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'hb-human-privacy-'));
  const browser=await chromium.launch(browserLaunchOptions());
  const previous={...process.env};
  try {
    delete process.env.HERTZBEAT_BROWSER_ADAPTER;
    Object.assign(process.env,{MIDSCENE_MODEL_BASE_URL:'http://127.0.0.1:48271/model/v1',
      MIDSCENE_MODEL_NAME:'local-fixture',MIDSCENE_MODEL_FAMILY:'qwen3.6',MIDSCENE_MODEL_API_KEY:'synthetic'});
    const context=await browser.newContext();const page=await context.newPage();
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<form method="post"><input autocomplete="one-time-code"><button type="submit">Submit</button></form>'}));
    await page.goto('http://127.0.0.1:48271/login');
    const auth=await HumanLogin.open(page,{origin:'http://127.0.0.1:48271',readyText:'Ready',timeoutMs:5000});
    const view=await auth.command({action:'take'});
    await auth.command({action:'authInput',target:view.authentication.fields[0].id,value:'fixture-private-code'});
    await page.evaluate(()=>{document.querySelector('form').hidden=true;const heading=document.createElement('h1');heading.textContent='Ready';document.body.append(heading);});
    await auth.command({action:'resume'});
    await page.locator('h1').evaluate(element=>{element.textContent='fixture-private-code';});
    let agents=0;
    const flow={browser,context,page,url:'http://127.0.0.1:48271/login',ready:true,cacheIneligible:true,manualPrivacy:auth.privacy};
    const result=await runRequest({protocolVersion:2,runId:randomUUID(),configRevision:'local-fixture',timeoutMs:5000,
      task:{id:'1',url:flow.url,phase:'check',steps:[{type:'assert',target:'Ready'}]}},
      {flow,artifactDir:directory,agentFactory:()=>{agents++;throw new Error('Agent must stay blocked');}});
    assert.equal(result.status,'FAILED');assert.equal(agents,0);assert.equal(result.modelRequestsUsed,0);
    assert.equal(result.artifactStatus,'REDACTED');assert.equal(result.screenshot,null);
    assert.equal(result.cleanupStatus,'COMPLETE');assert.equal((await readdir(directory)).filter(file=>file.endsWith('.png')).length,0);
    assert(!JSON.stringify(result).includes('fixture-private-code'));
  } finally {
    for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];
    Object.assign(process.env,previous);
    await browser.close();await rm(directory,{recursive:true,force:true});
  }
});
