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
import { BrowserRequestPolicy } from './browser-request-policy.mjs';

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
function fixture({ blocked = false, protocolError = false, lifetime = 60_000, request, proxyCredentials } = {}) {
  const root = new EventEmitter(), context = new EventEmitter(), handles = [], commands = [], failures = [];
  const main = { targetId: 'main', type: 'page' }, extension = { targetId: 'gate', type: 'service_worker' };
  const popup = { targetId: 'popup', type: 'page', openerId: 'main' }, targets = [main, extension];
  const page = { url: () => 'about:blank', frames: () => [{}] };
  const expiresAt = Date.now() + lifetime; let connected = true, pendingNetwork, continued = false, popupClosed = false;
  const popupPage = { isClosed: () => popupClosed };
  const browser = new EventEmitter(); browser.isConnected = () => connected; browser.newBrowserCDPSession = async () => root;
  const native = { _closed: false, _sessions: new Map() }, sdkRoot = new EventEmitter(), sdkMain = new EventEmitter();
  Object.assign(sdkRoot, { _closed: false, _connection: native, _sessionId: '', _parentSession: null });
  Object.assign(sdkMain, { _closed: false, _connection: native, _sessionId: 'sdk-main', _parentSession: sdkRoot });
  native._sessions.set('', sdkRoot); native._sessions.set('sdk-main', sdkMain);
  const serverContext = {}, serverPage = new EventEmitter(), serverBrowser = { _connection: native, _session: sdkRoot,
    _defaultContext: serverContext, _crPages: new Map() }; serverContext._browser = serverBrowser;
  const delegate = { _targetId: 'main', _browserContext: serverContext, _page: serverPage, _mainFrameSession: { _client: sdkMain } };
  Object.assign(serverPage, { delegate, browserContext: serverContext, _workers: new Map(), _closedState: 'open' });
  serverBrowser._crPages.set('main', delegate);
  const impl = new Map([[browser, serverBrowser], [context, serverContext], [page, serverPage]]), client = { toImpl: value => impl.get(value) };
  browser._connection = client; context._connection = client; page._connection = client; context.browser = () => browser;
  const addSdkWorker = () => {
    const worker = new EventEmitter(), session = new EventEmitter();
    Object.assign(session, { _closed: false, _connection: native, _sessionId: 'sdk-worker', _parentSession: sdkMain });
    native._sessions.set('sdk-worker', session); serverPage._workers.set('sdk-worker', worker); serverPage.emit('worker', worker); return session;
  };
  const reply = (sessionId, id, error) => root.emit('Target.receivedMessageFromTarget', {
    sessionId, message: JSON.stringify({ id, ...(error ? { error: { code: -32000 } } : { result: {} }) }),
  });
  root.detach = async () => {};
  root.send = async (method, params = {}) => {
    if (method === 'Target.getTargets') return { targetInfos: targets };
    if (method === 'Target.attachToTarget') return { sessionId: params.targetId };
    if (method === 'Target.setAutoAttach') root.emit('Target.attachedToTarget', { targetInfo: main, waitingForDebugger: false });
    if (method === 'Target.sendMessageToTarget') {
      const command = JSON.parse(params.message); commands.push({ target: params.sessionId, method: command.method });
      if (params.sessionId === 'popup' && command.method === 'Network.enable') {
        pendingNetwork = () => reply(params.sessionId, command.id, protocolError);
        if (protocolError || continued && !blocked) queueMicrotask(pendingNetwork);
      } else {
        const result = command.method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : {};
        queueMicrotask(() => root.emit('Target.receivedMessageFromTarget', {
          sessionId: params.sessionId, message: JSON.stringify({ id: command.id, result }),
        }));
      }
    }
    if (method === 'Fetch.continueRequest') {
      continued = true; commands.push({ target: 'popup', method });
      if (!blocked && pendingNetwork) queueMicrotask(pendingNetwork);
    }
    return {};
  };
  context.pages = () => [page]; context.close = async () => { connected = false; context.emit('close'); };
  context.newCDPSession = async value => ({ send: async () => ({ targetInfo: value === page ? main : popup }), detach: async () => {} });
  let active = true;
  let applied, initialized = 0;
  const targetGate = { get available() { return active && Date.now() < expiresAt; }, get expiresAt() { return expiresAt; },
    initialize: async () => { initialized++; }, applyTargetPolicy: async value => { applied = value; return { applied: true }; }, matchesTarget: info => info.targetId === 'gate', close: async () => { active = false; } };
  const gate = new BrowserRequestPolicy({ browser, context, page, targetGate, proxyCredentials, onFailure: error => failures.push(error?.code),
    policy: { request: handle => { handles.push(handle); return request?.(handle); } } });
  const openPopup = async () => {
    targets.push(popup); root.emit('Target.attachedToTarget', { targetInfo: popup, waitingForDebugger: false });
    root.emit('Fetch.requestPaused', { requestId: 'original-post', frameId: 'popup', networkId: 'document-loader',
      resourceType: 'Document', request: { url: 'https://service.example/form?synthetic=private', method: 'POST' } });
    await settle(); assert.equal(handles.length, 1); return handles[0];
  };
  const openBlankPopup = async () => {
    targets.push(popup); root.emit('Target.attachedToTarget', { targetInfo: popup, waitingForDebugger: false }); await settle();
    context.emit('page', popupPage); await settle();
  };
  const iframeWebSocket = async () => {
    const frame = { targetId: 'frame', type: 'iframe' }; targets.push(frame);
    root.emit('Target.attachedToTarget', { targetInfo: frame, waitingForDebugger: true }); await settle();
    root.emit('Target.receivedMessageFromTarget', { sessionId: 'frame', message: JSON.stringify({ method: 'Network.webSocketCreated',
      params: { requestId: 'frame.1', url: 'wss://service.example/socket?synthetic=private' } }) });
    await settle();
  };
  return { gate, root, handles, commands, failures, openPopup, openBlankPopup, addSdkWorker, iframeWebSocket, applied: () => applied, initialized: () => initialized, replyNetwork: () => pendingNetwork?.(),
    closePopup: () => { popupClosed = true; root.emit('Target.detachedFromTarget', { sessionId: 'popup' }); } };
}

test('only the owned loopback proxy challenge receives its session credentials', async () => {
  const endpoint = { server: 'http://127.0.0.1:18080', username: 'fixture-user', password: 'fixture-password' };
  const { gate, root } = fixture({ proxyCredentials: () => endpoint });
  const replies = [], send = root.send;
  root.send = async (method, params) => {
    if (method === 'Fetch.continueWithAuth') replies.push(params.authChallengeResponse);
    return send(method, params);
  };
  try {
    await gate.initialize();
    const challenge = { source: 'Proxy', scheme: 'basic', origin: endpoint.server, realm: 'HertzBeat' };
    for (const change of [{}, { source: 'Server' }, { origin: 'http://127.0.0.1:18081' }, { realm: 'other' }, { scheme: 'digest' }]) {
      root.emit('Fetch.authRequired', { requestId: 'fixture', authChallenge: { ...challenge, ...change } });
    }
    await settle();
    assert.deepEqual(replies, [{ response: 'ProvideCredentials', username: endpoint.username, password: endpoint.password },
      ...Array.from({ length: 4 }, () => ({ response: 'CancelAuth' }))]);
  } finally { await gate.close(); }
});

test('a legal document hold does not start a renderer timer or lose the original POST', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture();
  try {
    await f.gate.initialize(); const handle = await f.openPopup();
    t.mock.timers.tick(2500); await settle();
    assert.equal(f.gate.available, true); assert.equal(handle.isCurrent(), true);
    assert.equal(f.commands.some(value => value.target === 'popup' && value.method === 'Network.enable'), false);
    await handle.resume();
    const methods = f.commands.filter(value => value.target === 'popup').map(value => value.method);
    assert(methods.indexOf('Network.enable') < methods.indexOf('Fetch.continueRequest'));
    assert.equal(methods.filter(value => value === 'Fetch.continueRequest').length, 1);
    assert.deepEqual(f.failures, []);
  } finally { await f.gate.close(); }
});

test('navigation-dependent Network ACK waits within the trusted root lifetime', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture({ blocked: true }); let work;
  try {
    await f.gate.initialize(); const handle = await f.openPopup(); work = handle.resume(); void work.catch(() => {});
    await settle(); t.mock.timers.tick(2500); await settle();
    assert.equal(f.gate.available, true); assert.deepEqual(f.failures, []);
    f.replyNetwork(); await work;
  } finally { await f.gate.close(); }
});

test('the trusted root deadline bounds a missing renderer ACK', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture({ blocked: true, lifetime: 5000 }); let work;
  try {
    await f.gate.initialize(); const handle = await f.openPopup(); work = handle.resume(); void work.catch(() => {});
    await settle(); t.mock.timers.tick(4999); await settle(); assert.deepEqual(f.failures, []);
    t.mock.timers.tick(1); await settle(); await assert.rejects(work, /DOMAIN_UNVERIFIED/);
    assert.equal(f.gate.available, false); assert.equal(f.failures.length, 1);
  } finally { await f.gate.close(); }
});

test('a native renderer protocol error fails immediately before the root deadline', async () => {
  const f = fixture({ protocolError: true });
  try {
    await f.gate.initialize(); const handle = await f.openPopup();
    await assert.rejects(handle.resume(), /DOMAIN_UNVERIFIED/); await settle();
    assert.equal(f.gate.available, false); assert.equal(f.failures.length, 1);
  } finally { await f.gate.close(); }
});

test('an expired owner cannot continue the held original request', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100_000 });
  const f = fixture({ lifetime: 5000 });
  try {
    await f.gate.initialize(); const handle = await f.openPopup(); t.mock.timers.tick(5000);
    await assert.rejects(handle.resume(), /DOMAIN_UNVERIFIED/);
    assert.equal(f.commands.some(value => value.method === 'Fetch.continueRequest'), false);
  } finally { await f.gate.close(); }
});

test('close rejects a pending renderer ACK and a late native reply cannot restore it', async () => {
  const f = fixture({ blocked: true }); let work;
  try {
    await f.gate.initialize(); const handle = await f.openPopup(); work = handle.resume(); void work.catch(() => {}); await settle();
    await f.gate.close(); await assert.rejects(work, /DOMAIN_CLOSED/);
    f.replyNetwork(); await settle(); assert.equal(f.gate.available, false); assert.deepEqual(f.failures, []);
    assert.equal(f.root.listenerCount('Target.receivedMessageFromTarget'), 0);
  } finally { await f.gate.close(); }
});

test('normal popup retirement during identification keeps its live owner usable', async () => {
  const f = fixture({ blocked: true });
  try {
    await f.gate.initialize(); await f.openBlankPopup(); f.closePopup(); await settle();
    assert.deepEqual(f.failures, []); assert.equal(f.gate.available, true);
    f.replyNetwork(); await settle(); assert.deepEqual(f.failures, []);
  } finally { await f.gate.close(); }
});

for (const [method, reason, available] of [
  ['Fetch.failRequest', 'Invalid InterceptionId.', true],
  ['Fetch.failRequest', 'Session closed.', false],
  ['Fetch.continueRequest', 'Invalid InterceptionId.', false],
]) {
  test(`settling a cancelled XHR: ${method} / ${reason}`, async () => {
    const f = fixture({ request: handle => method === 'Fetch.failRequest' ? handle.discard() : handle.resume() });
    const sent = [];
    const send = f.root.send.bind(f.root);
    f.root.send = async (command, params) => {
      if (command === method && params?.requestId === 'retired-xhr') {
        sent.push(command);
        throw new Error(`cdpSession.send: Protocol error (${command}): ${reason}`);
      }
      return send(command, params);
    };
    try {
      await f.gate.initialize();
      f.root.emit('Fetch.requestPaused', { requestId: 'retired-xhr', frameId: 'main', networkId: 'xhr',
        resourceType: 'XHR', request: { url: 'https://service.example/status' } });
      await settle();
      assert.deepEqual(sent, [method]);
      assert.equal(f.gate.available, available);
      assert.equal(f.failures.length, available ? 0 : 1);
      assert.equal(f.handles[0].isCurrent(), false);
    } finally { await f.gate.close(); }
  });
}


test('a retired passive read stays retired without aborting the recording or reporting dispatch', async () => {
  for (const [resourceType, method, passive] of [['Other', 'GET', true], ['Image', 'HEAD', true],
    ['Other', 'POST', false], ['XHR', 'GET', false], ['Document', 'GET', false]]) {
    let result, sends = 0;
    const f = fixture({ request: async handle => { result = await handle.resume(); } });
    const send = f.root.send.bind(f.root);
    f.root.send = async (name, params) => {
      if (name === 'Fetch.continueRequest' && params.requestId === 'retired') {
        sends++;
        throw new Error('cdpSession.send: Protocol error (Fetch.continueRequest): Invalid InterceptionId.');
      }
      return send(name, params);
    };
    try {
      await f.gate.initialize();
      f.root.emit('Fetch.requestPaused', { requestId: 'retired', frameId: 'main', networkId: 'read',
        resourceType, request: { url: 'https://service.example/icon', method } });
      await settle();
      assert.equal(sends, 1);
      assert.equal(f.gate.available, passive);
      assert.equal(f.handles[0].isCurrent(), false);
      if (passive) assert.equal(result, false);
    } finally { await f.gate.close(); }
  }
});

test('verified DEFAULT SDK and fixed extension delegate the private gate without public authority fields', async () => {
  const f = fixture();
  try {
    assert.equal(f.gate.nativeWebSocketCoverage, false); await f.gate.initialize();
    const policy = { protocol: 'managed-target-v1' };
    assert.equal(f.gate.nativeWebSocketCoverage, true); assert.equal(f.initialized(), 1);
    assert.deepEqual(await f.gate.applyTargetPolicy(policy), { applied: true }); assert.equal(f.applied(), policy);
  } finally { await f.gate.close(); }
});

test('native SDK worker projection keeps the constructor failed and synchronizes only future attempts', async () => {
  const f = fixture();
  try {
    await f.gate.initialize(); const session = f.addSdkWorker();
    session.emit('Network.webSocketCreated', { requestId: 'native.1', url: 'wss://service.example/socket?synthetic=private' });
    await settle(); assert.equal(f.handles.length, 1); const handle = f.handles[0];
    assert.equal(handle.origin, 'https://service.example:443'); assert.equal(handle.resourceType, 'websocket');
    assert.equal(handle.canResume(), false); await handle.resume(); assert.equal(handle.isCurrent(), false);
    assert.equal(f.commands.some(value => value.method === 'Fetch.continueRequest'), false);
    assert.equal(JSON.stringify(handle).includes('synthetic'), false);
  } finally { await f.gate.close(); }
});

test('iframe projection consumes a synchronous dispatch failure and closes its capability', async () => {
  const f = fixture({ request: () => { throw new Error('SYNTHETIC_DISPATCH_FAILED'); } });
  try {
    await f.gate.initialize(); await f.iframeWebSocket();
    assert.equal(f.failures.length, 1); assert.equal(f.gate.nativeWebSocketCoverage, false);
  } finally { await f.gate.close(); }
});
