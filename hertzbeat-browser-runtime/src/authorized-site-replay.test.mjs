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
import { EventEmitter } from 'node:events';
import { replaySemanticStep, supportsRecordedReplay } from './semantic-replay.mjs';
import { validateRequest, bindReplayProfile } from './protocol.mjs';
const origin = 'https://ordinary.test';
const profile = { replayProfile: 'authorized-site-v1' };
function fixture(type) {
  const page = new EventEmitter();
  let calls = 0, closed = false;
  const frame = { url: () => origin };
  const handle = { ownerFrame: async () => frame, evaluate: async fn => fn.name === 'describeSemanticElement'
    ? { kind: type } : origin, click: async () => { calls++; }, fill: async () => { calls++; }, setChecked: async () => { calls++; } };
  Object.assign(page, { url: () => origin, mainFrame: () => frame, getByLabel: () => ({ waitFor: async () => {}, elementHandle: async () => handle }),
    close: async () => { closed = true; }, isClosed: () => closed });
  const step = { type, target: 'Ordinary', locator: { kind: 'label', name: 'Ordinary' }, sourceOrigin: origin,
    ...(type === 'input' ? { value: 'query' } : type === 'check' ? { checked: true } : {}) };
  return { page, handle, frame, step, calls: () => calls };
}
for (const type of ['tap', 'input', 'check']) test(`explicit ordinary profile supports initial-origin ${type}`, async () => {
  const f = fixture(type);
  await replaySemanticStep(f.page, f.step, origin, 1000, profile);
  assert.equal(f.calls(), 1);
  assert.equal(f.page.listenerCount('framenavigated'), 0);
});
test('profile is task-scoped, explicit, and rejects unknown values', () => {
  const request = { protocolVersion: 2, runId: 'run', timeoutMs: 1000, task: { id: 'task', url: origin, steps: [{ type: 'assert', target: 'Ready' }], ...profile } };
  assert.equal(validateRequest(request).task.replayProfile, profile.replayProfile);
  assert.throws(() => validateRequest({ ...request, task: { ...request.task, replayProfile: 'other' } }), /invalid_task/);
});
test('strict source tagged input remains rejected without explicit profile', async () => {
  const f = fixture('input');
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000), /semantic_action_unsupported/);
  assert.equal(f.calls(), 0);
});
test('ordinary input cannot cross origin', async () => {
  const f = fixture('input'); f.step.sourceOrigin = 'https://other.test';
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 0);
});
test('sensitive controls still reject before dispatch', async () => {
  const f = fixture('input');
  f.handle.evaluate = async (fn, argument) => fn.name === 'describeSemanticElement' ? { error: 'WORKSPACE_RECORDING_LOGIN_REQUIRED' } : origin;
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 0);
});
test('unexpected same-origin document change after input stops without retry', async () => {
  const f = fixture('input'); let calls = 0;
  f.handle.fill = async () => { calls++; f.page.emit('framenavigated', f.frame); };
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), error => error.skipEvidence === true && error.code === 'SEMANTIC_ACTION_UNCERTAIN');
  assert.equal(calls, 1);
  assert.equal(f.page.isClosed(), true);
});


test('profile does not shrink strict existing or legacy capabilities', () => {
  for (const type of ['navigate', 'scroll']) {
    const step = { type, sourceOrigin: 'https://other.test' };
    assert.equal(supportsRecordedReplay(step, origin), true);
    assert.equal(supportsRecordedReplay(step, origin, profile.replayProfile), true);
  }
  for (const mode of [undefined, profile.replayProfile]) {
    assert.equal(supportsRecordedReplay({ type: 'select', sourceOrigin: origin }, origin, mode), true);
    assert.equal(supportsRecordedReplay({ type: 'select', sourceOrigin: 'https://other.test' }, origin, mode), false);
  }
  assert.equal(supportsRecordedReplay({ type: 'input' }, origin, profile.replayProfile), true);
  for (const type of ['key', 'dragdrop']) assert.equal(supportsRecordedReplay({ type, sourceOrigin: origin }, origin, profile.replayProfile), false);
});
test('ordinary tap cannot authorize cross-origin navigation', async () => {
  const f = fixture('tap'); Object.assign(f.step, { navigation: '/next', navigationOrigin: 'https://other.test' });
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 0);
});
test('flow authority is latched at open and not promoted by check or ready', () => {
  const strict = {}; bindReplayProfile({ phase: 'open' }, strict);
  for (const phase of ['check', 'ready', 'login']) assert.throws(() => bindReplayProfile({ phase, ...profile }, strict), /invalid_task/);
  const ordinary = {}; bindReplayProfile({ phase: 'open', ...profile }, ordinary);
  assert.throws(() => bindReplayProfile({ phase: 'check' }, ordinary), /invalid_task/);
  const ready = { phase: 'ready' }; bindReplayProfile(ready, ordinary);
  assert.equal(ready.replayProfile, profile.replayProfile);
  bindReplayProfile({ phase: 'check', ...profile }, ordinary);
});
test('stalled ordinary input closes the owned page and never retries', { timeout: 2000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0; t.mock.method(performance, 'now', () => now);
  const f = fixture('input'); let calls = 0, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  f.handle.fill = () => { calls++; entered(); return new Promise(() => {}); };
  const rejected = assert.rejects(replaySemanticStep(f.page, f.step, origin, 20, profile), error => error.skipEvidence === true && error.code === 'SEMANTIC_ACTION_UNCERTAIN');
  await ready;
  now += 20; t.mock.timers.tick(20);
  await rejected;
  assert.equal(calls, 1); assert.equal(f.page.isClosed(), true);
});

test('expected same-origin tap navigation is permitted without retry', async () => {
  const f = fixture('tap'); f.step.navigation = '/next';
  let current = origin;
  f.frame.url = () => current; f.page.url = () => current;
  f.page.waitForEvent = (_event, options) => new Promise(resolve => {
    const listener = frame => { if (options.predicate(frame)) { f.page.off('framenavigated', listener); resolve(frame); } };
    f.page.on('framenavigated', listener);
  });
  f.page.waitForLoadState = async () => {};
  f.handle.click = async () => { current = `${origin}/next`; f.page.emit('framenavigated', f.frame); };
  await replaySemanticStep(f.page, f.step, origin, 1000, profile);
  assert.equal(f.page.isClosed(), false);
});
test('existing explicit navigation retains profile parity', async () => {
  for (const options of [{}, profile]) {
    let url = origin;
    const page = { url: () => url, goto: async target => { url = target; } };
    await replaySemanticStep(page, { type: 'navigate', target: '/page', sourceOrigin: origin,
      navigationOrigin: 'https://other.test' }, origin, 1000, options);
    assert.equal(url, 'https://other.test/page');
  }
});

test('same-origin frame is allowed but opaque target frame rejects before input', async () => {
  const f = fixture('input');
  f.step.locator.frames = [{ kind: 'id', name: 'editor' }];
  f.page.frameLocator = () => ({ getByLabel: () => ({ waitFor: async () => {}, elementHandle: async () => f.handle }) });
  const child = { url: () => origin }; f.handle.ownerFrame = async () => child;
  await replaySemanticStep(f.page, f.step, origin, 1000, profile);
  assert.equal(f.calls(), 1);
  f.handle.evaluate = async (fn, argument) => fn.name === 'describeSemanticElement' ? { kind: 'input' } : 'null';
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 1);
});

test('failed owned-page closure and rejecting abort owner retain uncertain evidence suppression', async () => {
  const f = fixture('input');
  f.handle.fill = async () => { throw new Error('dispatch interrupted'); };
  f.page.close = async () => { throw new Error('close failed'); };
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, {
    ...profile, onAbortFailure: async () => { throw new Error('owner failed'); },
  }), error => error.skipEvidence === true && error.code === 'SEMANTIC_ACTION_UNCERTAIN');
});

test('ordinary frame origin checks use SOP access rather than document URL origin', async () => {
  const f = fixture('input');
  f.handle.evaluate = async (fn, argument) => fn.name === 'describeSemanticElement' ? { kind: 'input' }
    : fn({ ownerDocument: { location: { origin: 'null' }, defaultView: { origin, top: { location: { origin } } } } }, argument);
  await replaySemanticStep(f.page, f.step, origin, 1000, profile);
  assert.equal(f.calls(), 1);
  f.handle.evaluate = async (fn, argument) => fn.name === 'describeSemanticElement' ? { kind: 'input' }
    : fn({ ownerDocument: { location: { origin }, defaultView: { origin, top: {
      get location() { throw new Error('Blocked a frame from accessing a cross-origin frame'); },
    } } } }, argument);
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 1);
});


for (const stage of ['handle', 'evaluate']) {
  test(`late ${stage} resolution after deadline cannot dispatch ordinary input`, { timeout: 2000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 0; t.mock.method(performance, 'now', () => now);
    const f = fixture('input');
    let release;
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    const stalled = () => { started(); return new Promise(resolve => { release = resolve; }); };
    if (stage === 'handle') f.page.getByLabel = () => ({ waitFor: async () => {}, elementHandle: stalled });
    else f.handle.evaluate = stalled;
    const pending = replaySemanticStep(f.page, f.step, origin, 20, profile);
    const rejected = assert.rejects(pending, error => error.skipEvidence === true && error.code === 'SEMANTIC_ACTION_UNCERTAIN');
    await ready;
    now += 20; t.mock.timers.tick(20);
    await rejected;
    release(stage === 'handle' ? f.handle : origin);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.equal(f.calls(), 0);
    assert.equal(f.page.isClosed(), true);
  });
}


test('relaxed cross-subdomain SOP access does not authorize a foreign serialized frame origin', async () => {
  const f = fixture('input');
  f.handle.evaluate = async (fn, argument) => fn.name === 'describeSemanticElement' ? { kind: 'input' }
    : fn({ ownerDocument: { location: { origin: 'https://child.ordinary.test' },
      defaultView: { origin: 'https://child.ordinary.test', top: { location: { origin } } } } }, argument);
  await assert.rejects(replaySemanticStep(f.page, f.step, origin, 1000, profile), /semantic_action_unsupported/);
  assert.equal(f.calls(), 0);
});
