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
import { replaySemanticStep } from './semantic-replay.mjs';
const step = { type: 'drag', target: 'drag', locator: { kind: 'id', name: 'drag' }, dx: 160, dy: 80 };
async function fixture(action) {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext({viewport:{width:1280,height:720}});
    await context.route('**/*', route => route.abort());
    const page = await context.newPage(); await action(page);
  } finally { await browser.close(); }
}
const button = '<button id="drag" style="position:absolute;left:100px;top:100px;width:100px;height:60px;border:0;padding:0">Drag</button>';
async function record(frame) { await frame.evaluate(() => {
  window.events=[]; for (const type of ['mousedown','mouseup']) document.addEventListener(type,event => window.events.push({type,x:event.clientX,y:event.clientY,target:event.target.id||event.target.tagName}));
}); }

test('ancestor clips a locally valid frame endpoint', async () => {
  await fixture(async page => {
    await page.setContent('<div style="position:absolute;left:100px;top:100px;width:200px;height:400px;overflow:clip"><iframe title="Editor" style="width:600px;height:400px;border:0"></iframe></div><button id="outside" style="position:absolute;left:380px;top:280px;width:100px;height:100px">Outside</button>');
    const frame=page.frames()[1]; await frame.setContent(button); await record(page); await record(frame);
    let error; try { await replaySemanticStep(page,{...step,locator:{...step.locator,frames:[{kind:'title',name:'Editor'}]}},'about:blank',1000); } catch(e){error=e.message.split('\n')[0];}
    assert.equal(error, undefined);
    assert.deepEqual(await page.evaluate(()=>window.events), []);
    assert.deepEqual(await frame.evaluate(()=>window.events.map(e=>[e.type,e.x,e.y])), [['mousedown',150,130],['mouseup',310,210]]);
    console.log(JSON.stringify({case:'ancestor-clip',error,top:await page.evaluate(()=>window.events),frame:await frame.evaluate(()=>window.events)}));
  });
});

test('scroll on pointer down changes root coordinate mapping', async () => {
  await fixture(async page => {
    await page.setContent(button+'<div style="height:2400px"></div>'); await record(page);
    await page.evaluate(()=>document.querySelector('#drag').addEventListener('mousedown',()=>window.scrollTo(0,400)));
    let error; try {await replaySemanticStep(page,step,'about:blank',1000);}catch(e){error=e.message.split('\n')[0];}
    assert.equal(error, undefined);
    assert.equal(await page.evaluate(()=>window.scrollY), 400);
    assert.deepEqual(await page.evaluate(()=>window.events.map(e=>[e.type,e.x,e.y])), [['mousedown',150,130],['mouseup',310,210]]);
    console.log(JSON.stringify({case:'scroll-on-down',error,events:await page.evaluate(()=>window.events),scroll:await page.evaluate(()=>window.scrollY)}));
  });
});

test('source starts in a frame clipped by top viewport', async () => {
  await fixture(async page => {
    await page.setContent('<style>html,body{overflow:clip}</style><iframe title="Editor" style="position:absolute;left:1000px;top:0;width:600px;height:400px;border:0"></iframe>');
    const frame=page.frames()[1]; await frame.setContent(button); await record(page); await record(frame);
    let error;try {await replaySemanticStep(page,{...step,locator:{...step.locator,frames:[{kind:'title',name:'Editor'}]}},'about:blank',1000);}catch(e){error=e.message.split('\n')[0];}
    assert.equal(error, undefined);
    assert.deepEqual(await page.evaluate(()=>window.events), []);
    assert.deepEqual(await frame.evaluate(()=>window.events.map(e=>[e.type,e.x,e.y])), [['mousedown',150,130],['mouseup',310,210]]);
    console.log(JSON.stringify({case:'top-viewport-clip',error,top:await page.evaluate(()=>window.events),frame:await frame.evaluate(()=>window.events)}));
  });
});

test('scaled iframe uses physical screen deltas', async () => {
  await fixture(async page => {
    await page.setContent('<iframe title="Editor" style="position:absolute;left:0;top:0;width:600px;height:350px;border:0;transform:scale(2);transform-origin:top left"></iframe>');
    const frame=page.frames()[1]; await frame.setContent(button); await record(page); await record(frame);
    let error;try {await replaySemanticStep(page,{...step,locator:{...step.locator,frames:[{kind:'title',name:'Editor'}]}},'about:blank',1000);}catch(e){error=e.message.split('\n')[0];}
    assert.equal(error, undefined);
    assert.deepEqual(await frame.evaluate(()=>window.events.map(e=>[e.type,e.x,e.y])), [['mousedown',150,130],['mouseup',230,170]]);
    console.log(JSON.stringify({case:'scaled-frame',variant:process.env.REPLAY_VARIANT||'candidate',error,top:await page.evaluate(()=>window.events),frame:await frame.evaluate(()=>window.events)}));
  });
});

for (const framed of [false, true]) test(`ordinary ${framed ? 'frame' : 'viewport'} drag preserves the raw endpoint`, async () => {
  await fixture(async page => {
    let target = page;
    if (framed) { await page.setContent('<iframe title="Editor" style="width:600px;height:400px;border:0"></iframe>'); target=page.frames()[1]; }
    await target.setContent(button); await record(target);
    const action = framed ? {...step,locator:{...step.locator,frames:[{kind:'title',name:'Editor'}]}} : step;
    await replaySemanticStep(page,action,'about:blank',1000);
    assert.deepEqual(await target.evaluate(()=>window.events.map(e=>[e.type,e.x,e.y])), [['mousedown',150,130],['mouseup',310,210]]);
  });
});

test('blocked input times out only after owned page closure and sends no late move or release', async () => {
  await fixture(async page => {
    const origin = 'https://drag.fixture.test';
    let rendererBlocked = false;
    await page.route(origin + '/**', route => {
      if (new URL(route.request().url()).pathname === '/hold') {
        // Closing the page cancels this request, releasing the synchronous mousedown handler.
        rendererBlocked = true;
        return;
      }
      return route.fulfill({ contentType: 'text/html', body: button });
    });
    await page.goto(origin);
    await page.locator('#drag').evaluate(element => element.addEventListener('mousedown', () => {
      const request = new XMLHttpRequest();
      request.open('GET', '/hold', false);
      request.send();
    }));
    const calls = [];
    const downFinished = Promise.withResolvers();
    for (const name of ['move', 'down', 'up']) {
      const original = page.mouse[name].bind(page.mouse);
      page.mouse[name] = async (...args) => {
        calls.push(name);
        try { return await original(...args); }
        finally { if (name === 'down') downFinished.resolve(); }
      };
    }
    let aborts = 0;
    await assert.rejects(replaySemanticStep(page, step, origin, 2000, {
      onAbortFailure: async () => { aborts++; await page.context().close(); },
    }), error => error.code === 'RUNTIME_TIMEOUT' && error.skipEvidence === true);
    assert.equal(rendererBlocked, true);
    assert.equal(page.isClosed(), true);
    assert(aborts <= 1);
    await downFinished.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['move', 'down']);
  });
});

for (const change of ['move', 'remove']) test(`raw relative endpoint stays fixed when source ${change}s on pointer down`, async () => {
  await fixture(async page => {
    await page.setContent(button); await record(page);
    await page.evaluate(change => document.querySelector('#drag').addEventListener('mousedown', event => {
      if (change === 'move') event.currentTarget.style.left = '200px';
      else event.currentTarget.remove();
    }), change);
    await replaySemanticStep(page, step, 'about:blank', 1000);
    const events = await page.evaluate(() => window.events);
    const up = events.find(event => event.type === 'mouseup');
    assert.deepEqual([up.x, up.y], [310, 210]);
  });
});

test('raw relative drag still delivers HTML drag/drop to its coordinate destination', async () => {
  await fixture(async page => {
    await page.setContent(button);
    await page.evaluate(() => {
      document.querySelector('#drag').draggable = true;
      const target = document.createElement('div');
      target.style.cssText = 'position:absolute;left:280px;top:180px;width:100px;height:80px';
      target.ondragover = event => event.preventDefault(); target.ondrop = () => { window.dropped = true; };
      document.body.append(target);
    });
    await replaySemanticStep(page, step, 'about:blank', 1000);
    assert.equal(await page.evaluate(() => window.dropped), true);
  });
});
