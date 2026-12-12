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
import { SemanticRecorder } from './semantic-recorder.mjs';

async function fixture(action) {
  const session = new EventEmitter(); let binding; let installed = false; let markerCalls = 0;
  let marker = { documentId: 'doc1', sequence: 1 }; let intercept;
  const ready = (id, documentId) => {
    session.emit('Runtime.executionContextCreated', { context: { id, auxData: { isDefault: true, frameId: 'root' } } });
    session.emit('Runtime.bindingCalled', { name: binding, executionContextId: id,
      payload: JSON.stringify({ epoch: binding.slice('__hb_record_'.length), documentId, sequence: 0, kind: 'ready', frames: [] }) });
  };
  session.send = async (method, params) => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'root', url: 'https://example.org/' } } };
    if (method === 'Runtime.enable') session.emit('Runtime.executionContextCreated', { context: { id: 1, auxData: { isDefault: true, frameId: 'root' } } });
    if (method === 'Runtime.addBinding') binding = params.name;
    if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'script' };
    if (method === 'Runtime.evaluate' && !installed) { installed = true; ready(1, 'doc1'); }
    if (method === 'Runtime.evaluate' && params.expression.includes('?.marker()')) {
      markerCalls++; if (intercept) return intercept();
      return { result: { value: marker } };
    }
    return {};
  };
  session.detach = async () => {};
  const root = {};const page = { url: () => 'https://example.org/', mainFrame: () => root, frames: () => [root],
    context: () => ({pages: () => [page], newCDPSession: async () => session}) };
  const recorder = new SemanticRecorder(); await recorder.start(page, { manualOnly: true, originAware: true });
  try { await action({ recorder, session, ready, markerCalls: () => markerCalls,
    intercept: fn => { intercept = fn; }, marker: value => { marker = value; },
    step: () => session.emit('Runtime.bindingCalled', { name: binding, executionContextId: 1,
      payload: JSON.stringify({ epoch: binding.slice('__hb_record_'.length), documentId: 'doc1', sequence: 1,
        kind: 'step', step: {type: 'tap', target: 'Next', locator: { kind: 'role', role: 'link', name: 'Next' }} }) }) });
  } finally { await recorder.cancel(); }
}

test('same-generation missing or mismatched marker remains incomplete', async () => fixture(async f => {
  f.marker(undefined); assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_INCOMPLETE');
  f.marker({ documentId: 'doc1', sequence: 9 }); assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_INCOMPLETE');
  f.intercept(() => { throw new Error('Cannot find context with specified id'); });
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_INCOMPLETE');
}));
test('navigation during marker evaluation is busy and recovers after current document ready', async () => fixture(async f => {
  f.intercept(() => {
    f.session.emit('Runtime.executionContextsCleared');
    f.session.emit('Page.frameNavigated', { frame: { id: 'root', url: 'https://example.org/next' } });
    f.ready(2, 'doc2'); f.marker({ documentId: 'doc2', sequence: 1 }); f.intercept(undefined);
    throw new Error('Cannot find context with specified id');
  });
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_BUSY');
  const recovered = await f.recorder.snapshot(); assert.equal(recovered.error, undefined);
  assert.equal(recovered.steps[0].target, '/next');
}));
test('loading defers markers but unsettled tap still checks evidence; explicit failure wins', async () => fixture(async f => {
  f.session.emit('Page.frameStartedLoading', { frameId: 'root' });
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_BUSY'); assert.equal(f.markerCalls(), 0);
  f.session.emit('Page.frameStoppedLoading', { frameId: 'root' }); f.step();
  f.marker({ documentId: 'doc1', sequence: 2 });
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_BUSY'); assert.equal(f.markerCalls(), 1);
  f.marker(undefined);
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_INCOMPLETE');
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_INCOMPLETE');
  f.recorder.invalidate('WORKSPACE_RECORDING_UNSUPPORTED');
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_UNSUPPORTED');
}));
test('explicit failure during a navigation race is never downgraded to busy', async () => fixture(async f => {
  f.intercept(() => {
    f.session.emit('Page.frameNavigated', { frame: { id: 'root', url: 'https://example.org/next' } });
    f.recorder.invalidate('WORKSPACE_RECORDING_UNSUPPORTED'); throw new Error('context gone');
  });
  assert.equal((await f.recorder.snapshot()).error, 'WORKSPACE_RECORDING_UNSUPPORTED');
}));

test('successful stale marker response cannot return pre-navigation evidence as stable', async () => fixture(async f => {
  f.intercept(() => {
    f.session.emit('Page.frameRequestedNavigation', { frameId: 'root', url: 'https://example.org/next' });
    return { result: { value: { documentId: 'doc1', sequence: 1 } } };
  });
  const snapshot = await f.recorder.snapshot();
  assert.equal(snapshot.error, 'WORKSPACE_BUSY'); assert.deepEqual(snapshot.steps, []);
}));
