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
import { FlowWorkspace } from './flow-workspace.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';

for (const kind of ['drag', 'dragdrop']) test(`full Chromium records trusted ${kind} and replays its semantic result on a fresh page`, { timeout: 20000 }, async () => {
  const html = `<style>button{position:absolute;width:100px;height:60px;top:100px}#source{left:100px}#destination{left:400px}</style>
    <button id="source" ${kind === 'dragdrop' ? 'draggable="true"' : ''}>Source</button><button id="destination">Destination</button><output id="result"></output>
    <script>
      window.trustedEvents=0;
      const source=document.querySelector('#source'), destination=document.querySelector('#destination'), result=document.querySelector('#result');
      ${kind === 'drag' ? `let start;
      source.onpointerdown=e=>{if(e.isTrusted)window.trustedEvents++;start={x:e.clientX,y:e.clientY};source.setPointerCapture(e.pointerId);};
      source.onpointerup=e=>{if(e.isTrusted)window.trustedEvents++;result.textContent=(e.clientX-start.x)+','+(e.clientY-start.y);};` : `
      source.ondragstart=e=>{if(e.isTrusted)window.trustedEvents++;e.dataTransfer.setData('text/plain','synthetic-item');};
      destination.ondragover=e=>e.preventDefault();
      destination.ondrop=e=>{e.preventDefault();if(e.isTrusted)window.trustedEvents++;result.textContent=e.dataTransfer.getData('text/plain');};`}
    </script>`;
  const server=createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end(html);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}/`;
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:chromium.executablePath()});
  let workspace;
  try {
    const context=await browser.newContext(), page=await context.newPage();await page.goto(url);
    workspace=new FlowWorkspace({browser,context,page,url,ready:true});
    await workspace.command({action:'take'});await workspace.command({action:'record'});
    if(kind==='drag') {await page.mouse.move(150,130);await page.mouse.down();await page.mouse.move(310,210,{steps:10});await page.mouse.up();}
    else await page.getByRole('button',{name:'Source',exact:true}).dragTo(page.getByRole('button',{name:'Destination',exact:true}));
    const expected=kind==='drag'?'160,80':'synthetic-item';
    assert.equal(await page.locator('output').textContent(),expected);
    assert.equal(await page.evaluate(()=>window.trustedEvents),2);
    const recording=await workspace.command({action:'stop'});
    assert.equal(recording.error,undefined);assert.equal(recording.steps.length,1);assert.equal(recording.steps[0].type,kind);
    await workspace.command({action:'release'});
    const replayContext=await browser.newContext(), replay=await replayContext.newPage();await replay.goto(url);
    await replaySemanticStep(replay,recording.steps[0],url,5000);
    assert.equal(await replay.locator('output').textContent(),expected);
    assert.equal(await replay.evaluate(()=>window.trustedEvents),2);
    console.log(JSON.stringify({kind,steps:recording.steps,replayResult:expected,transport:'Playwright trusted Chromium input; not Neko UI'}));
    await replayContext.close();
  } finally {await workspace?.close();await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
