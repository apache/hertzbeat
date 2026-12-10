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
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { BrowserRequestPolicy } from './browser-request-policy.mjs';
import { pendingResetProtocol, targetAddressSetFingerprint } from './egress-target-policy.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { NativeDocumentPolicy } from './origin-policy-browser.mjs';
import { documentOrigin } from './origin-policy.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';
import { TargetPolicySession } from './target-policy-session.mjs';

const root = 'https://orders.test:443';
const login = 'https://login.example.test:443';
const addresses = ['192.0.2.10'];
function assertDeferred(reply) {
  assert.deepEqual(Object.keys(reply).sort(), ['recordingError', 'steps']);
  assert.equal(reply.recordingError, 'WORKSPACE_BUSY');
  assert.deepEqual(reply.steps, []);
}

// Chromium, its native navigation observer, targeting decisions, recorder and leases are real.
// Routed fixture documents and the network/gate adapters isolate this workflow from host enforcement.
async function fixture(t, { interceptRequests = false, empty = false } = {}) {
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const observer = new NativeDocumentPolicy({ browser, context });
  const events = new EventEmitter();
  let allowed = [], revision = '0', generation = randomUUID();
  const deadline = Date.now() + 60_000;
  let binding = { contextId: randomUUID(), leaseId: randomUUID(), deadline };
  const targetPolicy = { protocol: 'managed-target-v1', grants: [], binding: { principal: 'fixture', workspace: 'test',
    rootFlowId: 'direct-recording:v1:checkpoint', targetId: 'direct-recording', collectorZone: 'fixture',
    browserSessionId: binding.contextId, revision: '0', expiresAt: deadline } };
  const owner = {
    capability: { provider: 'linux-namespace-smokescreen', mode: 'namespace', status: 'VERIFIED',
      generation: randomUUID(), networkPolicyFingerprint: 'a'.repeat(64) }, pendingResetProtocol,
    get targetAuthority() { return { protocol: targetPolicy.protocol, revision, generation }; },
    async inspectTarget(origin) { return { origin, addresses, port: 443, eligibility: 'APPROVABLE', private: false,
      addressClasses: ['PUBLIC'], addressSetFingerprint: targetAddressSetFingerprint(addresses) }; },
    async pendingTargets() { return []; },
    async applyTargetPolicy(policy, options) {
      revision = policy.binding.revision; generation = randomUUID();
      const reset = options.pendingReset;
      return { ...this.targetAuthority, binding: policy.binding, applied: true, closedOrigins: options.revokeOrigins,
        ...(reset ? { pendingReset: { protocol: pendingResetProtocol, phase: reset.phase === 'ARM' ? 'ARMED' : 'CONSUMED',
          generation: reset.phase === 'ARM' ? generation : reset.generation,
          revision: reset.phase === 'ARM' ? revision : options.expectedRevision } } : {}),
        networkPolicyFingerprint: this.capability.networkPolicyFingerprint, authorityFingerprint: 'b'.repeat(64) };
    },
    async close() {},
  };
  const policy = new TargetPolicySession({ owner, deadline, targetPolicy, rootAdmission: { origin: root, source: 'EXPLICIT_USER_START' },
    documentGrants: [], denials: [], native: {
      observe(listener, failed) { observer.observe(intent => { listener(intent); events.emit('document', intent); }, failed); },
      async apply(origins) { allowed = origins; }, close: () => observer.close(),
    } });
  const requestGate = interceptRequests && new BrowserRequestPolicy({ browser, context, page, policy });
  policy.attachGate({ available: true, nativeWebSocketCoverage: true, close: () => requestGate && requestGate.close(),
    applyTargetPolicy: async ({ binding }) => ({ applied: true, protocol: 'dnr-target-v1', binding,
      revision: binding.revision, ownerGeneration: owner.capability.generation }) });
  const flow = { page, context, browser, originPolicy: policy, egress: owner, manualOnly: true,
    ready: true, url: root + '/form', workspaceTransport: 'screenshot', rootDeadline: deadline, workspaceDeadline: deadline };
  const recorder = new SemanticRecorder(), workspace = new FlowWorkspace(flow, { recorder });
  t.after(() => workspace.close());
  let epoch = { bindingId: randomUUID(), permanent: '0', session: '0' };
  let seq = 0;
  const apply = (allowlist, intent = null, decision = 'ALLOW', type = 'domainApply') => {
    const grants = allowlist.map(origin => ({ origin, addresses, private: false }));
    const command = { type, binding, seq: ++seq, nonce: randomUUID(),
      targetPolicy: { ...targetPolicy, grants }, epoch, allowlist, documentGrants: grants,
      denials: [], intentId: intent?.intentId ?? null, intentDecision: intent ? decision : null };
    return seq === 1 ? policy.apply(command) : workspace.domainCommand(command);
  };
  await context.route('**/*', route => allowed.includes(documentOrigin(route.request().url()))
    ? route.fulfill({ contentType: 'text/html', body: '<button>Save</button>' }) : route.abort('blockedbyclient'));
  await observer.ready(page);
  if (requestGate) await requestGate.initialize();
  await apply([root]);
  await page.goto(flow.url);
  const run = (action, more) => workspace.command({ action, ...more });
  await run('take'); const recordReply = await run('record', { originAware: true });
  const live = await run('view');
  const button = await page.getByRole('button').boundingBox();
  const pointer = (frame, type, sequence) => run('interact', { id: randomUUID(), frameId: frame.id,
    interaction: { leaseId: frame.leaseId, sequence, type, x: button.x + 2, y: button.y + 2 } });
  if (!empty) { await pointer(live.frame, 'pointerDown', 1); await pointer(live.frame, 'pointerUp', 2); }
  const prefix = (await run('frame')).steps;
  assert.deepEqual(prefix.map(step => step.type), empty ? [] : ['tap']);
  async function block(url) {
    const observed = once(events, 'document', { signal: AbortSignal.timeout(3000) });
    const committed = page.waitForEvent('load', { timeout: 3000 });
    await assert.rejects(page.goto(url), /ERR_BLOCKED_BY_CLIENT/);
    const [[entry]] = await Promise.all([observed, committed]);
    assert.equal(entry.page, page);
    assert.ok(entry.isCurrent());
    return pending(url);
  }
  async function pending(url) {
    const until = Date.now() + 3000;
    while (!policy.approvalPending(page) && !policy.failure && Date.now() < until) await delay(10);
    const receipt = await workspace.domainCommand({ type: 'domainPending', binding });
    assert.deepEqual(receipt.binding, binding);
    const intent = receipt.intents.find(intent => intent.origin === documentOrigin(url) && intent.kind === 'DOCUMENT');
    assert.equal(intent?.eligibility, 'APPROVABLE');
    assert.equal(intent.generation, owner.capability.generation);
    assert.equal(policy.approvalPending(page), true);
    return intent;
  }
  const reset = () => apply([], null, 'ALLOW', 'domainReset');
  const adopt = () => {
    binding = { ...binding, contextId: randomUUID() };
    epoch = { ...epoch, bindingId: randomUUID() };
    return apply([root]);
  };
  return { page, flow, recorder, run, live, apply, block, pending, pointer, owner, workspace, prefix, recordReply, reset, adopt };
}

test('private reattach after reset and fresh sync rotates input while preserving the live recording', async t => {
  const { page, run, live, prefix, pointer, recordReply, reset, adopt, apply, block } = await fixture(t);
  assert.deepEqual(recordReply, { recordingReattachSupported: true });
  await reset();
  await assert.rejects(run('reattachRecording'));
  await adopt();
  const screenshot = t.mock.method(page, 'screenshot');
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  assert.deepEqual(await run('take'), {});
  assert.equal(screenshot.mock.callCount(), 0);
  const fresh = await run('view');
  assert.notEqual(fresh.frame.leaseId, live.frame.leaseId);
  assert.notEqual(fresh.frame.id, live.frame.id);
  assert.equal(fresh.inputSequence, 0);
  await assert.rejects(pointer(live.frame, 'pointerDown', 3), /WORKSPACE_STALE_FRAME/);
  await pointer(fresh.frame, 'pointerDown', 1);
  await assert.rejects(pointer(live.frame, 'pointerUp', 3), /WORKSPACE_STALE_FRAME/);
  assertDeferred(await run('frame'));
  await pointer(fresh.frame, 'pointerUp', 2);
  assert.deepEqual((await run('frame')).steps, [...prefix, ...prefix]);
  await apply([]);
  const decision = await block(root + '/review');
  assertDeferred(await run('frame'));
  await assert.rejects(run('reattachRecording'));
  const loaded = page.waitForURL('**/review', { waitUntil: 'load' });
  await apply([root], decision);
  await loaded;
  await page.getByRole('button').waitFor();
  assert.ok((await run('frame')).frame);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  assert.deepEqual((await run('stop')).steps.slice(0, 2), [...prefix, ...prefix]);
});

test('a supported child document can record and detach while the root keeps its recording identity', async t => {
  const { page, recorder, run, prefix } = await fixture(t);
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.title = 'Order summary'; frame.src = '/summary'; document.body.append(frame);
  });
  await page.frameLocator('iframe').getByRole('button').click();
  const saved = await recorder.snapshot();
  assert.deepEqual(saved.steps.at(-1).locator.frames, [{ kind: 'title', name: 'Order summary' }]);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  await page.locator('iframe').evaluate(element => element.remove());
  assert.deepEqual(await recorder.snapshot(), saved);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  assert.deepEqual((await run('stop')).steps, [...prefix, saved.steps.at(-1)]);
});

test('handoff observes a renderer gesture without flushing it or reading a pending authentication form', async t => {
  const { page, recorder, run } = await fixture(t, { empty: true });
  const button = await page.getByRole('button').boundingBox();
  await page.mouse.move(button.x + 2, button.y + 2); await page.mouse.down();
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_BUSY' });
  await page.mouse.up();
  const until = Date.now() + 3000;
  let checkpoint = await recorder.snapshot();
  while (checkpoint.error === 'WORKSPACE_BUSY' || !checkpoint.error && !checkpoint.steps.length) {
    assert.ok(Date.now() < until, 'the recorder did not settle the released click');
    await delay(10);
    checkpoint = await recorder.snapshot();
  }
  assert.equal(checkpoint.error, undefined);
  assert.deepEqual(checkpoint.steps.map(step => [step.type, step.target]), [['tap', 'Save']]);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<label>Password<input type="password"></label>'); });
  await page.getByLabel('Password').click();
  assert.equal((await recorder.snapshot()).recordingAuthentication?.state, 'pending');
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_SENSITIVE' });
});

test('a policy revision changed during handoff cannot publish or rotate the input lease', async t => {
  const { run, live, recorder, apply } = await fixture(t);
  const confirm = recorder.confirmHandoff.bind(recorder);
  t.mock.method(recorder, 'confirmHandoff', async (...args) => {
    await confirm(...args);
    await apply([root]);
  }, { times: 1 });
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  assert.equal((await run('view')).frame.leaseId, live.frame.leaseId);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
});

test('an ordinary retake retires the previous recorder owner', async t => {
  const { run, live, pointer } = await fixture(t, { empty: true });
  await pointer(live.frame, 'pointerDown', 1);
  await run('take');
  assert.ok((await run('frame')).frame);
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
});

test('a rejected input that releases a held gesture cannot hand off a completed recording', async t => {
  const { run, live, pointer } = await fixture(t, { empty: true });
  await pointer(live.frame, 'pointerDown', 1);
  await assert.rejects(run('interact', { id: randomUUID(), frameId: live.frame.id,
    interaction: { leaseId: live.frame.leaseId, sequence: 2, type: 'key', key: 'F6' } }), { message: 'INVALID_WORKSPACE_COMMAND' });
  const checkpoint = await run('frame');
  assert.equal(checkpoint.recordingError, 'WORKSPACE_RECORDING_INCOMPLETE');
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_RECORDING_INCOMPLETE' });
});

test('the ordinary checkpoint defers unfinished page input before writer reset', async t => {
  const { page, run, live, pointer } = await fixture(t, { empty: true });
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<label>City<input></label><label>Region<select><option>East</option></select></label>');
  });
  const { frame } = live;
  const send = (sequence, interaction) => run('interact', { id: randomUUID(), frameId: frame.id,
    interaction: { leaseId: frame.leaseId, sequence, ...interaction } });
  const screenshot = t.mock.method(page, 'screenshot');
  await pointer(frame, 'pointerDown', 1);
  assertDeferred(await run('frame'));
  await pointer(frame, 'pointerUp', 2);
  await page.getByLabel('City').focus();
  await send(3, { type: 'compose', text: 'draft' });
  assertDeferred(await run('frame'));
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_BUSY' });
  await send(4, { type: 'text', text: 'City' });
  const { x, y } = await page.getByLabel('Region').boundingBox();
  await send(5, { type: 'pointerDown', x: x + 2, y: y + 2 });
  await send(6, { type: 'pointerUp', x: x + 2, y: y + 2 });
  assertDeferred(await run('frame'));
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_BUSY' });
  assert.equal(screenshot.mock.callCount(), 0);
  await send(7, { type: 'blur' });
  assert.ok((await run('frame')).frame);
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
});

test('private reattach distinguishes an active empty recorder, unfinished input and detached empty history', async t => {
  const { flow, recorder, run, pointer, owner } = await fixture(t, { empty: true });
  assert.deepEqual(await run('reattachRecording'), { recordingContinues: true });
  const { frame } = await run('view');
  await pointer(frame, 'pointerDown', 1);
  await assert.rejects(run('reattachRecording'), /WORKSPACE_BUSY/);
  await pointer(frame, 'pointerUp', 2);
  const expiry = flow.workspaceDeadline, generation = owner.capability.generation;
  flow.workspaceDeadline = Date.now();
  await assert.rejects(run('reattachRecording'));
  flow.workspaceDeadline = expiry;
  await assert.rejects(run('reattachRecording', { value: 'unexpected' }), { message: 'INVALID_WORKSPACE_COMMAND' });
  const context = flow.context;
  flow.context = undefined;
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  flow.context = context;
  const browser = flow.browser;
  flow.browser = undefined;
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  flow.browser = browser;
  owner.capability.generation = randomUUID();
  await assert.rejects(run('reattachRecording'));
  owner.capability.generation = generation;
  await recorder.cancel();
  await assert.rejects(run('reattachRecording'), /WORKSPACE_RECORDING_INCOMPLETE/);
  await run('stop');
  await assert.rejects(run('reattachRecording'));
});

test('a held Direct recorder defers its durable frame during a current native document decision', { timeout: 20_000 }, async t => {
  const { page, recorder, run, live, apply, block, pointer, workspace, prefix } = await fixture(t);
  await apply([]);
  const read = t.mock.method(recorder, 'snapshot');
  const screenshot = t.mock.method(page, 'screenshot');
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  assert.equal(read.mock.callCount(), 0);
  const intent = await block(root + '/review');
  assert.deepEqual(await recorder.snapshot(), { steps: [], error: 'WORKSPACE_BUSY' });
  assertDeferred(await run('frame'));
  await assert.rejects(run('view'), /WORKSPACE_FRAME_UNAVAILABLE/);
  await assert.rejects(pointer(live.frame, 'pointerDown', 3), /WORKSPACE_FRAME_UNAVAILABLE/);
  await assert.rejects(workspace.workspaceState({ readyText: 'Save' }), /SESSION_SNAPSHOT_REJECTED/);
  assert.equal(screenshot.mock.callCount(), 0);
  const loaded = page.waitForURL(root.replace(':443', '') + '/review', { waitUntil: 'domcontentloaded' });
  const decision = await apply([root], intent);
  assert.equal(decision.status, 'APPLIED');
  await loaded;
  const resumed = await run('view');
  assert.equal(resumed.frame.leaseId, live.frame.leaseId);
  assert.notEqual(resumed.frame.id, live.frame.id);
  assert.equal(resumed.inputSequence, 2);
  const checkpoint = await run('frame');
  assert.ok(checkpoint.frame.image);
  assert.deepEqual(checkpoint.steps.slice(0, prefix.length), prefix);
  assert.deepEqual((await run('stop')).steps, checkpoint.steps);
  await assert.rejects(pointer(live.frame, 'pointerDown', 3), /WORKSPACE_STALE_FRAME/);
  assert.equal((await run('view')).inputSequence, 2);
});

test('a native pending redirect cannot hide an actual recorder failure', async t => {
  const { page, recorder, run, block } = await fixture(t);
  const broken = t.mock.method(page, 'screenshot', async () => { throw new Error('capture failed'); });
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  broken.mock.restore();
  await block(login + '/redirect');
  const screenshot = t.mock.method(page, 'screenshot');
  assert.deepEqual(await recorder.snapshot(), { error: 'PAGE_LOAD_FAILED', steps: [] });
  await assert.rejects(run('frame'), { message: 'PAGE_LOAD_FAILED' });
  assert.equal(screenshot.mock.callCount(), 0);
  assert.deepEqual(await run('stop'), { error: 'PAGE_LOAD_FAILED', steps: [] });
});

test('a navigating recorder defers the checkpoint before taking any screenshot', async t => {
  const { page, recorder, run } = await fixture(t);
  const snapshot = t.mock.method(recorder, 'snapshot', async () => ({ steps: [], error: 'WORKSPACE_BUSY' }));
  const screenshot = t.mock.method(page, 'screenshot', async () => { throw new Error('no stable document'); });
  assertDeferred(await run('frame'));
  assert.equal(screenshot.mock.callCount(), 0);
  snapshot.mock.restore();
  screenshot.mock.restore();
  assert.ok((await run('frame')).frame.image);
});

test('switching approved same-origin documents withholds stale pixels until a stable checkpoint', async t => {
  const { page, run, prefix } = await fixture(t);
  const screenshot = page.screenshot.bind(page);
  t.mock.method(page, 'screenshot', async options => {
    const oldDocument = await screenshot(options);
    await page.goto(root + '/signed-in');
    return oldDocument;
  }, { times: 1 });
  assertDeferred(await run('frame'));
  const deadline = Date.now() + 3000;
  let next = await run('frame');
  while (!next.frame) {
    assertDeferred(next);
    assert.ok(Date.now() < deadline, 'the signed-in page did not produce a stable checkpoint');
    await delay(20);
    next = await run('frame');
  }
  assert.ok(next.frame.image);
  assert.deepEqual(next.steps.slice(0, prefix.length), prefix);
  assert.equal(next.steps.at(-1).target, '/signed-in');
  assert.deepEqual((await run('stop')).steps, next.steps);
});

test('a pending document needs the original recording, policy generation and unexpired lease', async t => {
  const { flow, owner, recorder, run, apply, block } = await fixture(t);
  await apply([]);
  await block(root + '/review');
  flow.workspaceDeadline = Date.now() - 1;
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  flow.workspaceDeadline = flow.rootDeadline;
  const generation = owner.capability.generation;
  owner.capability.generation = randomUUID();
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  owner.capability.generation = generation;
  await recorder.cancel();
  await assert.rejects(run('frame'), { message: 'WORKSPACE_RECORDING_INCOMPLETE' });
  await run('take');
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
});

for (const stage of ['snapshot', 'screenshot']) {
  test(`a native document decision during ${stage} withholds the durable checkpoint`, async t => {
    const { page, recorder, run, apply, block } = await fixture(t);
    const receiver = stage === 'snapshot' ? recorder : page;
    const original = receiver[stage].bind(receiver);
    const capture = stage === 'snapshot' && t.mock.method(page, 'screenshot');
    t.mock.method(receiver, stage, async (...args) => {
      const result = await original(...args);
      await apply([]);
      await block(root + '/review');
      return result;
    }, { times: 1 });
    assertDeferred(await run('frame'));
    if (capture) assert.equal(capture.mock.callCount(), 0);
  });
}

test('a terminal recorder error during pixel capture takes precedence over the new decision', async t => {
  const { page, run, block } = await fixture(t);
  const screenshot = page.screenshot.bind(page);
  t.mock.method(page, 'screenshot', async options => {
    const image = await screenshot(options);
    await block(login + '/redirect');
    return image;
  }, { times: 1 });
  await assert.rejects(run('frame'), { message: 'PAGE_LOAD_FAILED' });
});

test('approval during the final recorder check discards the old image under the same lease', async t => {
  const { page, recorder, run, apply, block, live } = await fixture(t);
  const screenshot = page.screenshot.bind(page), snapshot = recorder.snapshot.bind(recorder);
  let intent, decision;
  t.mock.method(page, 'screenshot', async options => {
    const image = await screenshot(options);
    await apply([]);
    intent = await block(root + '/review');
    return image;
  }, { times: 1 });
  t.mock.method(recorder, 'snapshot', async () => {
    const result = await snapshot();
    if (intent && !decision) {
      const loaded = page.waitForURL('**/review', { waitUntil: 'domcontentloaded' });
      decision = await apply([root], intent);
      await loaded;
    }
    return result;
  });
  assertDeferred(await run('frame'));
  assert.equal(decision.status, 'APPLIED');
  assert.equal((await run('view')).frame.leaseId, live.frame.leaseId);
  assert.ok((await run('frame')).frame.image);
});

test('a cross-origin redirect held by Chromium Fetch withholds an already captured image', { timeout: 15_000 }, async t => {
  const { page, recorder, run, apply, pending, prefix } = await fixture(t, { interceptRequests: true });
  await page.context().route('**/handoff', route => route.fulfill({ status: 302, headers: { location: login + '/redirect' } }));
  const screenshot = page.screenshot.bind(page);
  let intent, refused, previousUrl;
  t.mock.method(page, 'screenshot', async options => {
    const image = await screenshot(options);
    refused = assert.rejects(page.goto(root + '/handoff', { timeout: 8000 }), /ERR_BLOCKED_BY_CLIENT/);
    intent = await pending(login + '/redirect');
    previousUrl = page.url();
    return image;
  }, { times: 1 });
  assertDeferred(await run('frame'));
  assert.equal(intent.navigation, 'REDIRECT');
  assert.equal(previousUrl, new URL(root + '/form').href);
  const handoff = t.mock.method(recorder, 'confirmHandoff');
  await assert.rejects(run('reattachRecording'), { message: 'WORKSPACE_BUSY' });
  assert.equal(handoff.mock.callCount(), 0);
  assert.deepEqual(recorder.progress(), { steps: prefix });
  assertDeferred(await run('frame'));
  // A different held request cannot authorize a recorder probe in a revoked, still-rendered document.
  await apply([]);
  assert.equal((await pending(login + '/redirect')).intentId, intent.intentId);
  const reads = t.mock.method(recorder, 'snapshot');
  await assert.rejects(run('frame'), { message: 'WORKSPACE_FRAME_UNAVAILABLE' });
  assert.equal(reads.mock.callCount(), 0);
  assert.equal((await apply([root], intent, 'DENY')).status, 'APPLIED');
  await refused;
});

test('the private fill retains target-policy admission across real Chromium request interception', { timeout: 15000 }, async t => {
  const { page, flow, workspace, run } = await fixture(t, { interceptRequests: true, empty: true });
  await page.evaluate(() => { document.body.innerHTML = '<form method="post" action="/session">'
    + '<label>Member<input></label><label>Passphrase<input type="password"></label><button>Sign in</button></form>'; });
  const { frame } = await run('view');
  assert.equal(frame.credentialFillSupported, true);
  let releases = 0;
  await workspace.fillRecordingCredential({ id: randomUUID(), type: 'recordingFill', deadline: flow.rootDeadline, origin: root,
    loginMode: 'manual', usernameLabel: 'Member', passwordLabel: 'Passphrase', submitLabel: 'Sign in',
    frameId: frame.id, leaseId: frame.leaseId }, async identity => {
    assert.deepEqual(identity, { origin: new URL(root).origin, frameOrigin: new URL(root).origin }); releases++;
    return { username: 'synthetic-member', password: 'synthetic-passphrase' };
  });
  assert.equal(releases, 1);
  assert.equal(new URL(page.url()).pathname, '/form');
  assert.deepEqual((await run('frame')).recordingAuthentication.actions, ['username', 'password']);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/session');
  await run('view');
  await page.getByRole('button', { name: 'Save' }).click();
  const stopped = await run('stop');
  assert.equal(stopped.recordingAuthentication.state, 'complete');
  assert.deepEqual(stopped.steps.map(step => step.target), ['Save']);
});
