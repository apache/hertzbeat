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
import { replaySemanticStep } from './semantic-replay.mjs';
async function fixture(action) {
  let foreignOrigin;
  const target = createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: foreignOrigin + '/public' }); res.end(); return; }
    res.end(`<button>Before</button><a href="${foreignOrigin}/public">Visit public</a>`);
  });
  const foreign = createServer((req, res) => res.end(`<h1>Public document</h1><button onclick="window.wrongClick=true">Before</button><a href="/next">Next public</a><form onsubmit="return false"><label>Password<input type="password"></label><button>Sign in</button></form><label>Public title<input id="public-field"></label><script>window.reads=0;Object.defineProperty(document.querySelector('#public-field'),'value',{get(){window.reads++;return 'synthetic-private';},set(){}});</script>`));
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  foreignOrigin = `http://127.0.0.1:${foreign.address().port}`;
  const origin = `http://127.0.0.1:${target.address().port}`;
  let browser;
  try { browser = await chromium.launch(browserLaunchOptions()); const page = await browser.newPage(); await page.goto(origin); await action({ page, origin, foreignOrigin, browser }); }
  finally { await browser?.close(); target.closeAllConnections(); foreign.closeAllConnections(); await Promise.all([new Promise(resolve => target.close(resolve)), new Promise(resolve => foreign.close(resolve))]); }
}
async function boundary(recorder) {
  for (let i=0;i<30;i++) { const result=recorder.progress(); if(result.recordingBoundary?.documentId)return result.recordingBoundary; await new Promise(resolve=>setTimeout(resolve,20)); }
  assert.fail('public boundary must be observed');
}
test('explicit public navigation requires separate capture and replays without pointer actions', async () => fixture(async ({ page, origin, foreignOrigin, browser }) => {
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.goto(foreignOrigin + '/public');
    const pending = await boundary(recorder);
    assert.equal(pending.state, 'pending'); assert.equal(recorder.progress().recordingAuthentication, undefined);
    await page.getByLabel('Public title').fill('must-not-capture'); assert.equal(await page.evaluate(() => window.reads), 0);
    await assert.rejects(recorder.captureOrigin(foreignOrigin, 'stale-document'), /INVALID_WORKSPACE_COMMAND/);
    const granted = await recorder.captureOrigin(pending.origin, pending.documentId); assert.equal(granted.recordingBoundary.state, 'active');
    await page.getByLabel('Public title').fill('still-not-captured'); await page.getByLabel('Password').fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    assert.equal(await page.evaluate(() => window.reads), 0);
    await page.goto(foreignOrigin + '/next');
    const result = await recorder.stop(); assert.equal(result.error, undefined); assert.equal(result.steps.length, 2);
    assert.equal(result.steps[0].sourceOrigin, origin); assert.equal(result.steps[0].navigationOrigin, foreignOrigin);
    assert.equal(result.steps[1].sourceOrigin, foreignOrigin); assert.equal(result.steps[1].navigationOrigin, foreignOrigin);
    assert.equal(JSON.stringify(result).includes('synthetic-password'), false);
    const replay = await browser.newPage(); await replay.goto(origin);
    for (const step of result.steps) await replaySemanticStep(replay, step, origin, 4000);
    assert.equal(replay.url(), foreignOrigin + '/next');
  } finally { await recorder.cancel(); }
}));
test('stop at a public boundary retains only confirmed prefix and no authentication metadata', async () => fixture(async ({ page, origin, foreignOrigin }) => {
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.goto(origin + '/confirmed'); await page.goto(foreignOrigin + '/public'); await boundary(recorder);
    const result = await recorder.stop(); assert.equal(result.error, undefined); assert.equal(result.recordingAuthentication, undefined);
    assert.equal(result.steps.length, 1); assert.equal(result.steps[0].target, '/confirmed');
  } finally { await recorder.cancel(); }
}));

for (const stage of ['Page.addScriptToEvaluateOnNewDocument', 'grant', 'Page.removeScriptToEvaluateOnNewDocument', 'verify']) {
  test(`capture grant fails closed when navigation races ${stage}`, async () => fixture(async ({ page, foreignOrigin }) => {
    const context = page.context();
    const original = context.newCDPSession.bind(context);
    let armed = false;
    context.newCDPSession = async target => {
      const session = await original(target); const send = session.send.bind(session);
      session.send = async (method, parameters) => {
        const result = await send(method, parameters);
        if (armed && (method === stage || method === 'Runtime.evaluate' && parameters?.expression?.includes(`?.${stage}(`))) {
          armed = false; await page.goto(foreignOrigin + '/public?code=synthetic-secret');
        }
        return result;
      };
      return session;
    };
    const recorder = new SemanticRecorder();
    try {
      await recorder.start(page, { manualOnly: true, originAware: true });
      await page.goto(foreignOrigin + '/public');
      const pending = await boundary(recorder); armed = true;
      await assert.rejects(recorder.captureOrigin(pending.origin, pending.documentId));
      const result = recorder.progress();
      assert.equal(result.error, 'WORKSPACE_RECORDING_INCOMPLETE');
      assert.deepEqual(result.steps, []);
      assert.equal(JSON.stringify(result).includes('synthetic-secret'), false);
      await page.getByLabel('Public title').fill('must-not-capture');
      assert.equal(await page.evaluate(() => window.reads), 0);
    } finally { await recorder.cancel(); }
  }));
}

test('starting on an already navigated public site still requires recording approval', async () => fixture(async ({ page, origin, foreignOrigin }) => {
  const recorder = new SemanticRecorder();
  try {
    await page.goto(foreignOrigin + '/public');
    await recorder.start(page, { manualOnly: true, originAware: true, initialOrigin: origin });
    const pending = await boundary(recorder); assert.equal(pending.origin, foreignOrigin);
    await recorder.captureOrigin(pending.origin, pending.documentId);
    const result = await recorder.stop(); assert.equal(result.error, undefined);
    assert.deepEqual(result.steps, [{type: 'navigate',target:'/public',sourceOrigin:origin,navigationOrigin:foreignOrigin}]);
  } finally { await recorder.cancel(); }
}));


test('origin-aware navigate rejects redirect to an undeclared final origin', async () => fixture(async ({ page, origin }) => {
  await assert.rejects(replaySemanticStep(page, {type:'navigate',target:'/redirect',sourceOrigin:origin,navigationOrigin:origin},origin,3000), /semantic_action_unsupported/);
}));


test('run origin permission never turns an SSO query into a public capture boundary', async () => fixture(async ({ page, foreignOrigin }) => {
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly:true, originAware:true });
    await page.goto(foreignOrigin + '/public');
    const pending=await boundary(recorder); await recorder.captureOrigin(pending.origin,pending.documentId);
    await page.goto(foreignOrigin+'/public?code=synthetic-sso');
    await page.getByLabel('Public title').fill('synthetic-auth-value');
    assert.equal(await page.evaluate(()=>window.reads),0);
    assert.equal(recorder.progress().recordingAuthentication.state,'pending');
    assert.equal(recorder.progress().recordingBoundary,undefined);
    await assert.rejects(recorder.captureOrigin(pending.origin,pending.documentId));
    await page.goto(foreignOrigin+'/public');
    const stopped = await recorder.stop();
    assert.equal(stopped.recordingAuthentication.state, 'pending');
    assert(!JSON.stringify(stopped).includes('synthetic-auth-value'));
  } finally {await recorder.cancel();}
}));


test('origin-aware select remains supported while unbound dragdrop is rejected', async () => fixture(async ({page,origin}) => {
  await page.evaluate(()=>{
    document.body.innerHTML='<label>Title<input></label><label>Enabled<input type="checkbox"></label><label>Choice<select aria-label="Choice"><option value="one">One</option><option value="two">Two</option></select></label><button draggable="true" id="source">Source</button><button id="dest" style="margin-left:100px">Destination</button>';
    document.querySelector('#dest').ondragover=e=>e.preventDefault();
    document.querySelector('#dest').ondrop=e=>{e.preventDefault();window.dropped=true;};
  });
  await replaySemanticStep(page,{type:'select',target:'Choice',locator:{kind:'label',name:'Choice'},value:'two',sourceOrigin:origin},origin,3000);
  assert.equal(await page.getByLabel('Choice').inputValue(),'two');
  await assert.rejects(replaySemanticStep(page, {type:'dragdrop',target:'Source',locator:{kind:'role',role:'button',name:'Source'},destination:{kind:'role',role:'button',name:'Destination'},sourceOrigin:origin},origin,3000), /semantic_action_unsupported/);
  assert.equal(await page.evaluate(()=>window.dropped),undefined);
}));

test('origin-aware recording preserves a real drag as a non-replayable draft', async () => fixture(async ({ page }) => {
  await page.evaluate(() => {
    document.body.innerHTML = '<button draggable="true" id="source">Source</button><button id="dest" style="margin-left:100px">Destination</button>';
    document.querySelector('#dest').ondragover = event => event.preventDefault();
  });
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.locator('#source').dragTo(page.locator('#dest'));
    const result = await recorder.stop();
    assert.equal(result.error, undefined);
    assert.ok(result.steps.some(step => ['drag', 'dragdrop'].includes(step.type)));
    for (const step of result.steps) {
      assert.equal(step.sourceOrigin, new URL(page.url()).origin);
      await assert.rejects(replaySemanticStep(new Proxy({}, { get() { assert.fail('draft must not dispatch'); } }), step, step.sourceOrigin, 1000), /semantic_action_unsupported/);
    }
  } finally { await recorder.cancel(); }
}));

for (const action of ['tap', 'input', 'check', 'key']) {
  test(`origin-aware recording preserves ${action} as a draft while replay remains denied`, async () => fixture(async ({ page }) => {
    await page.evaluate(() => {
      document.body.innerHTML = '<button>Button</button><label>Title<input></label><label>Enabled<input type="checkbox"></label>';
    });
    const recorder = new SemanticRecorder();
    try {
      await recorder.start(page, { manualOnly: true, originAware: true });
      if (action === 'tap') await page.getByRole('button').click();
      if (action === 'input') await page.getByLabel('Title').fill('synthetic');
      if (action === 'check') await page.getByLabel('Enabled').check();
      if (action === 'key') await page.getByLabel('Title').press('Enter');
      const result = await recorder.stop();
      assert.equal(result.error, undefined);
      assert.ok(result.steps.some(step => step.type === action));
      for (const step of result.steps) {
        assert.equal(step.sourceOrigin, new URL(page.url()).origin);
        await assert.rejects(replaySemanticStep(new Proxy({}, { get() { assert.fail('draft must not dispatch'); } }), step, step.sourceOrigin, 1000), /semantic_action_unsupported/);
      }
    } finally { await recorder.cancel(); }
  }));
}

test('real cross-site clicks remain reviewable drafts without exposing foreign form values', async () => fixture(async ({ page, origin, foreignOrigin }) => {
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.getByRole('link', { name: 'Visit public', exact: true }).click();
    const pending = await boundary(recorder);
    await recorder.captureOrigin(pending.origin, pending.documentId);
    await page.getByLabel('Public title').fill('synthetic-foreign-private');
    await page.getByLabel('Password').fill('synthetic-password');
    await page.getByRole('link', { name: 'Next public', exact: true }).click();
    const result = await recorder.stop();
    assert.equal(result.error, undefined);
    assert.equal(result.steps.length, 2);
    assert.deepEqual(result.steps.map(step => step.type), ['tap', 'tap']);
    assert.equal(result.steps[0].sourceOrigin, origin);
    assert.equal(result.steps[0].navigationOrigin, foreignOrigin);
    assert.equal(result.steps[1].sourceOrigin, foreignOrigin);
    assert.equal(result.steps[1].navigation, '/next');
    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes('synthetic-foreign-private'), false);
    assert.equal(serialized.includes('synthetic-password'), false);
    for (const step of JSON.parse(serialized).steps) {
      await assert.rejects(replaySemanticStep(new Proxy({}, { get() { assert.fail('draft cannot access the browser'); } }), step, origin, 1000), /semantic_action_unsupported/);
    }
  } finally { await recorder.cancel(); }
}));

test('origin-aware human draft omits initial-site account password and verification controls', async () => fixture(async ({ page, origin }) => {
  await page.evaluate(() => {
    document.body.innerHTML = '<form onsubmit="return false"><label>Account<input name="account"></label><label>Password<input type="password"></label><label>Verification<input autocomplete="one-time-code"></label><button>Sign in</button></form><button>Inspect</button>';
  });
  const recorder = new SemanticRecorder();
  try {
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.getByLabel('Account').fill('synthetic-account');
    await page.getByLabel('Password').fill('synthetic-password');
    await page.getByLabel('Verification').fill('synthetic-code');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Inspect', exact: true }).click();
    const pending = await recorder.snapshot();
    assert.equal(pending.recordingAuthentication.state, 'pending');
    assert.equal(pending.recordingAuthentication.afterStep, 0);
    assert.equal(pending.steps.length, 0);
    assert.equal(JSON.stringify(pending).includes('synthetic-'), false);
    await page.locator('form').evaluate(form => form.remove());
    await page.getByRole('button', { name: 'Inspect', exact: true }).click();
    const result = await recorder.stop();
    assert.equal(result.error, undefined);
    assert.equal(result.recordingAuthentication.state, 'complete');
    assert.equal(result.recordingAuthentication.afterStep, 0);
    assert.equal(result.steps.length, 1);
    assert.equal(result.steps[0].target, 'Inspect');
    assert.equal(result.steps[0].sourceOrigin, origin);
    assert.equal(JSON.stringify(result).includes('synthetic-'), false);
  } finally { await recorder.cancel(); }
}));
