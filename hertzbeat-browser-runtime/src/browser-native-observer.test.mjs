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
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFile, writeFile, mkdir, mkdtemp, rm, cp } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { ExistingSdkNativeObserver } from './browser-native-observer.mjs';

const require = createRequire(import.meta.url), core = dirname(createRequire(require.resolve('playwright/package.json')).resolve('playwright-core/package.json'));
const { CRConnection } = require(join(core, 'lib/server/chromium/crConnection.js'));
const { createRootSdkObject } = require(join(core, 'lib/server/instrumentation.js'));
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };

function fixture(onWebSocket) {
  const sends = [], observations = [], failures = [], browser = new EventEmitter(), context = new EventEmitter();
  const native = new CRConnection(createRootSdkObject(), { send: value => sends.push(value), close: () => {} }, () => {}, { recentLogs: () => [] });
  const root = native.rootSession, serverContext = {}, serverBrowser = { _connection: native, _session: root,
    _defaultContext: serverContext, _crPages: new Map() }; serverContext._browser = serverBrowser;
  const clientPage = {}, impl = new Map(), client = { toImpl: value => impl.get(value) };
  browser._connection = client; context._connection = client; clientPage._connection = client;
  browser.isConnected = () => !native._closed; context.browser = () => browser;
  impl.set(browser, serverBrowser); impl.set(context, serverContext);
  const page = (targetId, sessionId) => {
    const sdkPage = new EventEmitter(), session = root.createChildSession(sessionId);
    const delegate = { _targetId: targetId, _browserContext: serverContext, _page: sdkPage, _mainFrameSession: { _client: session } };
    Object.assign(sdkPage, { browserContext: serverContext, delegate, _closedState: 'open', _workers: new Map() });
    serverBrowser._crPages.set(targetId, delegate); return { sdkPage, session, delegate, targetId };
  };
  const main = page('main', 'main-session'); impl.set(clientPage, main.sdkPage);
  const options = { browser, context, page: clientPage, contextId: 'default-context',
    onWebSocket: onWebSocket ?? (value => observations.push(value)), onFailure: value => failures.push(value.code) };
  const observer = new ExistingSdkNativeObserver(options);
  const addPage = (targetId, sessionId, contextId = 'default-context') => {
    const value = page(targetId, sessionId);
    root.emit('Target.attachedToTarget', { targetInfo: { targetId, type: 'page', browserContextId: contextId },
      sessionId, waitingForDebugger: true }); return value;
  };
  const addWorker = (sessionId, owner = main, session = owner.session.createChildSession(sessionId)) => {
    const worker = new EventEmitter(); owner.sdkPage._workers.set(sessionId, worker); owner.sdkPage.emit('worker', worker);
    return { worker, session };
  };
  const created = (session, id = 'native.1', url = 'wss://service.example/socket?synthetic=private') =>
    session._onMessage({ method: 'Network.webSocketCreated', params: { requestId: id, url } });
  return { observer, options, browser, context, serverBrowser, serverContext, native, root, main, sends, observations, failures,
    addPage, addWorker, created };
}

test('existing SDK main, popup and worker sessions project only canonical origins exactly once', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); const popup = f.addPage('popup', 'popup-session'), worker = f.addWorker('worker-session');
    for (const session of [f.main.session, popup.session, worker.session]) {
      f.created(session); f.created(session);
    }
    await settle(); assert.equal(f.observations.length, 3);
    for (const value of f.observations) {
      assert.deepEqual(Object.keys(value).sort(), ['identity', 'isCurrent', 'origin', 'targetId']);
      assert.equal(value.origin, 'https://service.example:443'); assert.equal(value.isCurrent(), true);
      assert.equal(JSON.stringify(value).includes('synthetic'), false); assert.equal(JSON.stringify(value).includes('socket'), false);
    }
    assert.equal(f.observer.available, true); assert.deepEqual(f.sends, []); assert.deepEqual(f.failures, []);
  } finally { f.observer.close(); }
});

test('synchronous close removes listeners before an already queued native SDK delivery', async () => {
  const f = fixture();
  await f.observer.initialize(); f.created(f.main.session); f.observer.close(); await settle();
  assert.deepEqual(f.observations, []); assert.deepEqual(f.failures, []);
  assert.equal(f.root.listenerCount('Target.attachedToTarget'), 0);
  assert.equal(f.main.session.listenerCount('Network.webSocketCreated'), 0); assert.deepEqual(f.sends, []);
});

test('async projection rejection fails closed without an unhandled callback rejection', async () => {
  const f = fixture(async () => { throw new Error('SYNTHETIC_DISPATCH_FAILED'); });
  try {
    await f.observer.initialize(); f.created(f.main.session); await settle();
    assert.equal(f.observer.available, false); assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']);
    assert.equal(f.main.session.listenerCount('Network.webSocketCreated'), 0); assert.deepEqual(f.sends, []);
  } finally { f.observer.close(); }
});

test('a callback rejection after cancellation is consumed without reviving the closed observer', async () => {
  let reject; const pending = new Promise((resolve, failure) => { reject = failure; });
  const f = fixture(() => pending);
  await f.observer.initialize(); f.created(f.main.session); await settle(); f.observer.close();
  reject(new Error('SYNTHETIC_LATE_REJECTION')); await settle();
  assert.deepEqual(f.failures, []); assert.equal(f.observer.available, false); assert.deepEqual(f.sends, []);
});

test('a foreign DEFAULT-context identifier is rejected before its session can project', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); const popup = f.addPage('foreign', 'foreign-session', 'other-context'); f.created(popup.session); await settle();
    assert.equal(f.observer.available, false); assert.deepEqual(f.observations, []); assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']);
  } finally { f.observer.close(); }
});

test('closed workers and reused retired SIDs cannot become an event source again', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); const old = f.addWorker('worker-session'); old.worker.emit('close');
    f.created(old.session); await settle(); assert.deepEqual(f.observations, []);
    old.session.dispose(); const next = f.addWorker('worker-session'); f.created(next.session); await settle();
    assert.equal(f.observer.available, false); assert.deepEqual(f.observations, []); assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']);
  } finally { f.observer.close(); }
});

test('SDK SID-map replacement fails before a queued event from the previous instance projects', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); f.created(f.main.session); f.root.createChildSession('main-session'); await settle();
    assert.deepEqual(f.observations, []); assert.equal(f.observer.available, false); assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']);
  } finally { f.observer.close(); }
});

test('sessions from a different native connection cannot be adopted through an owned page', async () => {
  const f = fixture(), other = fixture();
  try {
    await f.observer.initialize(); f.native._sessions.set('foreign-worker', other.main.session);
    f.addWorker('foreign-worker', f.main, other.main.session); await settle();
    assert.equal(f.observer.available, false); assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']); assert.deepEqual(f.sends, []);
  } finally { f.observer.close(); other.observer.close(); }
});

test('normal page retirement invalidates handles and ignores its queued native delivery', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); const popup = f.addPage('popup', 'popup-session'); f.created(popup.session); await settle();
    assert.equal(f.observations[0].isCurrent(), true);
    f.created(popup.session, 'native.2'); popup.sdkPage._closedState = 'closed'; popup.sdkPage.emit('close'); await settle();
    assert.equal(f.observations.length, 1); assert.equal(f.observations[0].isCurrent(), false);
    assert.equal(f.observer.available, true); assert.deepEqual(f.failures, []);
  } finally { f.observer.close(); }
});

test('lifetime event limits stay bounded and fail closed on excess', async () => {
  const f = fixture();
  try {
    await f.observer.initialize(); for (let i = 0; i < 513; i++) f.created(f.main.session, 'native.' + i);
    await settle(); assert.equal(f.observations.length, 512); assert.equal(f.observer.available, false);
    assert.deepEqual(f.failures, ['DOMAIN_UNVERIFIED']); assert.deepEqual(f.sends, []);
  } finally { f.observer.close(); }
});

test('cancellation during source verification cannot install late subscriptions', async () => {
  const f = fixture(); const start = f.observer.initialize(); f.observer.close(); await assert.rejects(start, /DOMAIN_UNVERIFIED/);
  assert.equal(f.root.listenerCount('Target.attachedToTarget'), 0); assert.deepEqual(f.failures, []);
});

test('a different installed SDK fails source verification without a resolver fallback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-sdk-source-contract-')), f = fixture();
  try {
    for (const name of ['browser-native-observer.mjs', 'origin-policy.mjs'])
      await writeFile(join(directory, name), await readFile(new URL(name, import.meta.url)));
    for (const name of ['playwright', 'playwright-core']) {
      await mkdir(join(directory, 'node_modules', name), { recursive: true });
      await writeFile(join(directory, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.56.1' }));
    }
    const { ExistingSdkNativeObserver: IsolatedObserver } = await import(pathToFileURL(join(directory, 'browser-native-observer.mjs')));
    const observer = new IsolatedObserver(f.options);
    try { await assert.rejects(observer.initialize(), /DOMAIN_UNVERIFIED/); }
    finally { observer.close(); }
    assert.equal(f.root.listenerCount('Target.attachedToTarget'), 0); assert.deepEqual(f.sends, []);
  } finally { f.observer.close(); await rm(directory, { recursive: true, force: true }); }
});


test('the pinned approved SDK is accepted but a changed native connection source is rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-sdk-native-source-tamper-')), f = fixture();
  try {
    for (const name of ['browser-native-observer.mjs', 'origin-policy.mjs'])
      await writeFile(join(directory, name), await readFile(new URL(name, import.meta.url)));
    const copiedCore = join(directory, 'node_modules', 'playwright-core');
    await cp(core, copiedCore, { recursive: true });
    await mkdir(join(directory, 'node_modules', 'playwright'), { recursive: true });
    await writeFile(join(directory, 'node_modules', 'playwright', 'package.json'),
      await readFile(require.resolve('playwright/package.json')));
    const { ExistingSdkNativeObserver: IsolatedObserver } = await import(pathToFileURL(join(directory, 'browser-native-observer.mjs')));
    const official = new IsolatedObserver(f.options);
    try { await official.initialize(); assert.equal(official.available, true); }
    finally { official.close(); }
    const source = join(copiedCore, 'lib/server/chromium/crConnection.js');
    await writeFile(source, await readFile(source, 'utf8') + '\n// synthetic unauthorized source change\n');
    const changed = new IsolatedObserver(f.options);
    try { await assert.rejects(changed.initialize(), /DOMAIN_UNVERIFIED/); assert.equal(changed.available, false); }
    finally { changed.close(); }
    assert.equal(f.root.listenerCount('Target.attachedToTarget'), 0);
    assert.equal(f.main.session.listenerCount('Network.webSocketCreated'), 0);
    assert.deepEqual(f.sends, []);
  } finally { f.observer.close(); await rm(directory, { recursive: true, force: true }); }
});

test('approved SDK close rejects pending commands on every native session', async () => {
  const f = fixture();
  try {
    await f.observer.initialize();
    const worker = f.addWorker('worker-close-session');
    const sessions = [f.root, f.main.session, worker.session];
    const pending = sessions.map(session => assert.rejects(session.send('Runtime.evaluate', { expression: '1' }), /closed/));
    f.native._onClose('synthetic transport closed');
    await Promise.all(pending);
    assert.equal(f.native._sessions.size, 0);
    assert.equal(f.observer.available, false);
    for (const session of sessions) assert.equal(session._closed, true);
  } finally { f.observer.close(); }
});
