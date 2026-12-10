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
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { prepareBrowserEgress } from './browser-egress.mjs';
import { browserLaunchOptions } from './browser-launch.mjs';
import { BrowserRequestPolicy } from './browser-request-policy.mjs';
import { TargetGateOwner } from './target-gate-owner.mjs';
import { targetGateArtifact } from './target-gate-artifact.mjs';
import { createDocumentPolicyDirectory, NativeDocumentPolicy } from './origin-policy-browser.mjs';

// The final Linux proof provides a private operator config and the real namespace helper.
const isolatedLinux = process.platform === 'linux' && process.env.HERTZBEAT_BROWSER_EGRESS_MODE === 'namespace';
const echoHost = 'echo.websocket.org';
const echoOrigins = ['http://ws.vi-server.org:80', `https://${echoHost}:443`];
const echoEndpoints = { ws: 'ws://ws.vi-server.org/mirror', wss: `wss://${echoHost}/` };
const documentOrigins = [`http://${echoHost}:80`, `https://${echoHost}:443`];
const payload = 'hertzbeat-dnr-synthetic-echo';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const retainTest = t => { const timer = setInterval(() => {}, 1000); t.after(() => clearInterval(timer)); };

async function fixture({ documents = false, documentTransport = false, request, respond, onNativeRequest, documentAllowlist = documentOrigins } = {}) {
  assert(process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG, 'A private operator DNS/realm config is required');
  const binding = { principal: 'synthetic-dnr-operator', workspace: '', rootFlowId: 'dnr-proof', targetId: 'echo',
    collectorZone: 'isolated-proof', browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 120_000 };
  let owner, context, adapter, gate, store, nativeDocuments, failure;
  const observed = [];
  try {
    if (documents) store = await createDocumentPolicyDirectory();
    owner = await prepareBrowserEgress(process.env, { ...(documents ? { policyDirectory: store.directory } : { probeOnly: true }),
      targetPolicy: { protocol: 'managed-target-v1', binding, grants: [] } });
    context = await chromium.launchPersistentContext(owner.persistentProfile, { ...browserLaunchOptions(process.env, undefined, owner), viewport: null });
    const browser = context.browser(), page = context.pages()[0];
    await owner.verifyBrowser(browser);
    if (respond) {
      const createRoot = browser.newBrowserCDPSession.bind(browser);
      browser.newBrowserCDPSession = async () => {
        const root = await createRoot(), send = root.send.bind(root), paused = new Map();
        root.on('Fetch.requestPaused', event => {
          if (/^https?:/.test(event.request.url)) {
            const value = { url: event.request.url, method: event.request.method }; paused.set(event.requestId, value);
            onNativeRequest?.({ ...value, requestId: event.requestId, resourceType: event.resourceType });
          }
        });
        root.send = async (method, params) => {
          if (method === 'Fetch.failRequest') paused.delete(params.requestId);
          if (method === 'Fetch.continueRequest' && paused.has(params.requestId)) {
            const request = paused.get(params.requestId); paused.delete(params.requestId);
            const response = respond(request);
            if (response) return send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: response.status ?? 200,
              responseHeaders: Object.entries(response.headers ?? {}).map(([name, value]) => ({ name, value })),
              body: Buffer.from(response.body ?? '').toString('base64') });
          }
          return send(method, params);
        };
        return root;
      };
    }
    adapter = new TargetGateOwner({ browser, context, owner, binding, onFailure: error => { failure = error?.code; } });
    if (documents) {
      await adapter.initialize();
      nativeDocuments = new NativeDocumentPolicy({ browser, context, store });
      await nativeDocuments.initialize();
      nativeDocuments.observe(intent => intent.discard?.(), error => { failure = error?.code ?? 'DOMAIN_UNVERIFIED'; });
      await nativeDocuments.ready(page);
    }
    gate = new BrowserRequestPolicy({ browser, context, page, targetGate: adapter,
      onFailure: error => { failure = error?.code ?? 'DOMAIN_UNVERIFIED'; }, policy: { request: handle => {
        if (request) return request(handle);
        if (handle.resourceType === 'websocket') { observed.push(handle); return; }
        return handle.resume();
      } } });
    await gate.initialize();
    if (documents) await nativeDocuments.apply(documentAllowlist);
    assert.equal(gate.nativeWebSocketCoverage, true);
    const close = async () => {
      const results = await Promise.allSettled([gate.close(), nativeDocuments?.close(), owner.close(), browser.close()]);
      await store?.close();
      assert(results.every(result => result.status === 'fulfilled'), 'All physical owners must confirm cleanup');
      assert.equal(browser.isConnected(), false);
    };
    const snapshot = async (origins, expiresAt = binding.expiresAt) => {
      const grants = await Promise.all(origins.map(async origin => {
        const target = await owner.inspectTarget(origin);
        assert.equal(target.eligibility, 'APPROVABLE'); assert.equal(target.private, false);
        assert(target.addresses.length > 0); assert(target.addressClasses.every(value => value === 'PUBLIC'));
        return { origin, addresses: target.addresses, private: false };
      }));
      return { protocol: 'managed-target-v1', binding: { ...binding, expiresAt,
        revision: String(BigInt(owner.targetAuthority.revision) + 1n) }, grants };
    };
    const apply = async (policy, revokeOrigins = []) => {
      const generation = owner.capability.generation;
      const dnr = await gate.applyTargetPolicy(policy);
      assert.deepEqual(dnr.binding, policy.binding); assert.equal(dnr.ownerGeneration, generation);
      assert.equal(dnr.revision, policy.binding.revision);
      const native = await owner.applyTargetPolicy(policy, { revokeOrigins });
      assert.equal(native.revision, dnr.revision); assert.equal(native.generation, owner.targetAuthority.generation);
      assert.equal(owner.capability.generation, generation);
      return native;
    };
    if (documentTransport) {
      // HTTPS CONNECT is below browser Fetch. This explicit document pin grants no WebSocket origin.
      const policy = await snapshot([documentOrigins[1]]);
      const dnr = await gate.applyTargetPolicy({ ...policy, grants: [] });
      const native = await owner.applyTargetPolicy(policy);
      assert.equal(native.revision, dnr.revision); assert.equal(native.generation, owner.targetAuthority.generation);
    }
    return { owner, context, browser, page, adapter, gate, binding, observed, snapshot, apply, close, failure: () => failure };
  } catch (error) {
    await Promise.allSettled([gate?.close(), adapter?.close(), nativeDocuments?.close(), owner?.close(), context?.close()]);
    await store?.close();
    throw error;
  }
}

async function startAttempt(page, name, url, { worker = false, keepOpen = false } = {}) {
  await page.evaluate(({ name, url, worker, keepOpen, payload }) => {
    window.fixtureSockets ??= {};
    const record = { events: [] }; window.fixtureSockets[name] = record;
    if (worker) {
      const source = `const socket=new WebSocket(${JSON.stringify(url)});\n`
        + `socket.onopen=()=>{postMessage('open');socket.send(${JSON.stringify(payload)})};\n`
        + `socket.onmessage=event=>{if(event.data===${JSON.stringify(payload)}){postMessage('echo');${keepOpen ? '' : 'socket.close();'}}};\n`
        + "socket.onerror=()=>postMessage('error');socket.onclose=()=>postMessage('closed');onmessage=()=>socket.close();";
      record.worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'application/javascript' })));
      record.worker.onmessage = event => { record.events.push(event.data); };
    } else {
      const socket = new WebSocket(url); record.socket = socket;
      socket.onopen = () => { record.events.push('open'); socket.send(payload); };
      socket.onmessage = event => { if (event.data === payload) { record.events.push('echo'); if (!keepOpen) socket.close(); } };
      socket.onerror = () => { record.events.push('error'); };
      socket.onclose = () => { record.events.push('closed'); };
    }
  }, { name, url, worker, keepOpen, payload });
}

async function events(page, name, checkpoint) {
  await page.waitForFunction(({ name, checkpoint }) => window.fixtureSockets[name].events.includes(checkpoint),
    { name, checkpoint }, { timeout: 12_000 });
  return page.evaluate(name => [...window.fixtureSockets[name].events], name);
}

test('signed DNR gates native page and first-inline worker WS/WSS with exact origins and future retries',
  { skip: !isolatedLinux, timeout: 120_000 }, async t => {
    retainTest(t);
    const f = await fixture();
    try {
      assert.equal(await f.page.evaluate(() => typeof window.__pwWebSocketDispatch), 'undefined');
      assert.match(await f.page.evaluate(() => WebSocket.toString()), /\[native code\]/);
      for (const worker of [false, true]) for (const protocol of ['ws', 'wss']) {
        const name = `denied-${worker}-${protocol}`;
        const url = echoEndpoints[protocol] + (protocol === 'wss' ? '?synthetic=not-authority' : '');
        await startAttempt(f.page, name, url, { worker });
        const seen = await events(f.page, name, 'closed');
        assert.equal(seen.includes('open'), false); assert.equal(seen.includes('error'), true);
      }
      for (let i = 0; f.observed.length < 4 && i < 100; i++) await delay(10);
      assert.equal(f.observed.length, 4);
      assert(f.observed.every(value => echoOrigins.includes(value.origin) && value.canResume() === false));
      const handleKeys = ['identity', 'origin', 'kind', 'resourceType', 'navigation', 'page', 'isCurrent', 'canResume', 'resume', 'discard'].sort();
      for (const handle of f.observed) assert.deepEqual(Object.keys(handle).sort(), handleKeys);
      const metadata = f.observed.map(({ origin, kind, resourceType, navigation }) => ({ origin, kind, resourceType, navigation }));
      assert.equal(JSON.stringify(metadata).includes('synthetic'), false);
      assert.equal(JSON.stringify(metadata).includes('mirror'), false);

      // A WSS permission never grants the plain scheme, a different host, or a different port.
      await f.apply(await f.snapshot([echoOrigins[1]]));
      for (const [name, url] of [['wrong-scheme', `ws://${echoHost}/`],
        ['wrong-host', 'wss://ws.vi-server.org/mirror'], ['unapproved-host', 'wss://unapproved.invalid/'],
        ['wrong-port', `wss://${echoHost}:444/`]]) {
        await startAttempt(f.page, name, url);
        assert.equal((await events(f.page, name, 'closed')).includes('open'), false);
      }
      for (const worker of [false, true]) {
        const name = `trusted-wss-${worker}`;
        await startAttempt(f.page, name, echoEndpoints.wss, { worker, keepOpen: true });
        assert((await events(f.page, name, 'echo')).includes('open'));
      }
      // Permission synchronizes future requests; the four failed native constructors stay failed.
      for (const worker of [false, true]) for (const protocol of ['ws', 'wss']) {
        assert.equal((await f.page.evaluate(name => window.fixtureSockets[name].events,
          `denied-${worker}-${protocol}`)).includes('open'), false);
      }
      await f.apply(await f.snapshot(echoOrigins));
      for (const worker of [false, true]) {
        await startAttempt(f.page, `allowed-ws-${worker}`, echoEndpoints.ws, { worker });
        assert((await events(f.page, `allowed-ws-${worker}`, 'echo')).includes('open'));
      }

      // DNR readback closes the future-request gate; native ACK retires established transports.
      const revoked = await f.snapshot([]), dnr = await f.gate.applyTargetPolicy(revoked);
      await startAttempt(f.page, 'during-revoke', `wss://${echoHost}/`);
      assert.equal((await events(f.page, 'during-revoke', 'closed')).includes('open'), false);
      const native = await f.owner.applyTargetPolicy(revoked, { revokeOrigins: echoOrigins });
      assert.equal(native.revision, dnr.revision);
      for (const worker of [false, true]) await events(f.page, `trusted-wss-${worker}`, 'closed');
      assert.equal(f.failure(), undefined);
    } finally { await f.close(); }
  });

async function checkpoint(work) {
  let timer;
  try { return await Promise.race([work, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('MANAGED_REQUEST_CHECKPOINT_NOT_REACHED')), 6000);
  })]); } finally { clearTimeout(timer); }
}

for (const mode of ['popup-post-redirect', 'cross-process-iframe', 'worker-script']) {
  test(`managed DNR HTTP keeps the original request held beyond renderer setup: ${mode}`,
    { skip: !isolatedLinux, timeout: 45_000 }, async t => {
      retainTest(t);
      let reached, held, armed = false, workerRequest;
      const hold = new Promise(resolve => { reached = resolve; });
      const received = { redirect: 0, final: 0, frame: 0, worker: 0 };
      const f = await fixture({ documents: true, documentTransport: true, onNativeRequest: value => {
        if (mode === 'worker-script' && new URL(value.url).pathname === '/controlled-worker.js')
          workerRequest = { requestId: value.requestId, resourceType: value.resourceType.toLowerCase() };
      }, request: handle => {
        const matches = mode === 'worker-script' ? workerRequest && handle.identity?.requestId === workerRequest.requestId
          : handle.kind === 'DOCUMENT' && handle.origin === echoOrigins[1];
        if (armed && matches && !held) { held = handle; reached(); return; }
        return handle.resume();
      }, respond: request => {
          const url = new URL(request.url);
          assert.equal(url.hostname, echoHost);
          if (url.pathname === '/controlled-parent') return { headers: { 'content-type': 'text/html' }, body: '<title>Managed HTTP fixture</title>' };
          if (url.pathname === '/controlled-redirect') {
            received.redirect++; assert.equal(request.method, 'POST');
            return { status: 307, headers: { location: `http://${echoHost}/controlled-final` }, body: '' };
          }
          if (url.pathname === '/controlled-final') {
            received.final++; assert.equal(request.method, 'POST');
            return { headers: { 'content-type': 'text/html' }, body: '<title>Original POST completed</title>' };
          }
          if (url.pathname === '/controlled-frame') {
            received.frame++;
            return { headers: { 'content-type': 'text/html' }, body: '<title>Controlled frame completed</title>' };
          }
          if (url.pathname === '/controlled-worker.js') {
            received.worker++;
            return { headers: { 'content-type': 'application/javascript' }, body: "postMessage('ready')" };
          }
          return { status: 204, body: '' };
      } });
      try {
        await f.page.goto(`http://${echoHost}/controlled-parent`); armed = true;
        const popup = mode === 'popup-post-redirect'
          ? f.context.waitForEvent('page', { timeout: 10_000 }).catch(error => error) : undefined;
        await f.page.evaluate(({ mode, host }) => {
          if (mode === 'popup-post-redirect') {
            const form = document.createElement('form'); form.method = 'POST'; form.target = '_blank';
            form.action = `https://${host}/controlled-redirect`; document.body.append(form); form.submit();
          } else if (mode === 'cross-process-iframe') {
            const frame = document.createElement('iframe'); frame.src = `https://${host}/controlled-frame`; document.body.append(frame);
          } else {
            const worker = new Worker('/controlled-worker.js'); worker.onmessage = () => { window.controlledWorkerReady = true; };
          }
        }, { mode, host: echoHost });
        await checkpoint(hold); assert(held); assert.equal(held.isCurrent(), true);
        if (mode === 'worker-script') assert.equal(held.resourceType, workerRequest.resourceType);
        await delay(2300);
        assert.equal(f.failure(), undefined); assert.equal(f.gate.available, true); assert.equal(held.isCurrent(), true);
        assert.deepEqual(received, { redirect: 0, final: 0, frame: 0, worker: 0 });
        await held.resume(); await assert.rejects(held.resume(), /DOMAIN_STALE/);
        if (popup) {
          const page = await popup; if (page instanceof Error) throw page;
          await page.waitForURL(`http://${echoHost}/controlled-final`);
        }
        else if (mode === 'cross-process-iframe') await f.page.frameLocator('iframe').locator('title').waitFor({ state: 'attached' });
        else await f.page.waitForFunction(() => window.controlledWorkerReady === true);
        assert.deepEqual(received, { redirect: mode === 'popup-post-redirect' ? 1 : 0,
          final: mode === 'popup-post-redirect' ? 1 : 0, frame: mode === 'cross-process-iframe' ? 1 : 0, worker: mode === 'worker-script' ? 1 : 0 });
        assert.equal(f.failure(), undefined); assert.equal(f.owner.targetAuthority.revision, '1');
      } finally { await f.close(); }
    });
}

test('signed worker retirement terminates its owner and a fresh owner cannot resurrect session rules',
  { skip: !isolatedLinux, timeout: 60_000 }, async t => {
    retainTest(t);
    const f = await fixture();
    try {
      await f.apply(await f.snapshot([echoOrigins[1]]));
      const root = await f.browser.newBrowserCDPSession();
      const url = `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`;
      const targets = (await root.send('Target.getTargets')).targetInfos;
      const worker = targets.find(value => value.type === 'service_worker' && value.url === url);
      assert(worker && f.adapter.matchesTarget(worker));
      await root.send('Target.closeTarget', { targetId: worker.targetId }).catch(() => {});
      for (let i = 0; f.browser.isConnected() && i < 200; i++) await delay(10);
      assert.equal(f.gate.nativeWebSocketCoverage, false); assert.equal(f.browser.isConnected(), false);
      assert.equal(f.owner.capability.status, 'UNVERIFIED');
    } finally { await f.close(); }
    const fresh = await fixture();
    try {
      assert.notEqual(fresh.owner.capability.generation, f.owner.capability.generation);
      await startAttempt(fresh.page, 'fresh-default-deny', `wss://${echoHost}/`);
      assert.equal((await events(fresh.page, 'fresh-default-deny', 'closed')).includes('open'), false);
    } finally { await fresh.close(); }
  });

test('signed owner expiry invalidates capability and confirms physical cleanup',
  { skip: !isolatedLinux, timeout: 30_000 }, async t => {
    retainTest(t);
    const f = await fixture();
    try {
      await f.apply(await f.snapshot([], Date.now() + 5000));
      for (let i = 0; f.browser.isConnected() && i < 700; i++) await delay(10);
      assert.equal(f.gate.nativeWebSocketCoverage, false); assert.equal(f.browser.isConnected(), false);
      assert.equal(f.owner.capability.status, 'UNVERIFIED');
    } finally { await f.close(); }
  });

for (const mode of ['main', 'popup', 'popup-https', 'popup-blank', 'OOPIF', 'worker']) {
  test(`signed DNR observes the first native WS/WSS statement in a ${mode} target`,
    { skip: !isolatedLinux, timeout: 20_000 }, async t => {
      retainTest(t);
      const attempts = []; let reached;
      const f = await fixture({ documents: !['worker', 'popup-blank'].includes(mode), documentTransport: !['worker', 'popup-blank'].includes(mode),
        documentAllowlist: [...documentOrigins, 'http://ws.vi-server.org:80'],
        request: handle => {
          if (handle.resourceType !== 'websocket') return handle.resume();
          attempts.push(handle); reached?.();
        }, respond: request => {
          const url = new URL(request.url);
          if (url.pathname === '/first-parent') return { headers: { 'content-type': 'text/html' }, body: '<title>First script fixture</title>' };
          const protocol = url.pathname.endsWith('-wss') ? 'wss' : 'ws';
          if (url.pathname.startsWith('/first-script-')) return { headers: { 'content-type': 'text/html' },
            body: `<body><script>window.firstOpened=false;const socket=new WebSocket(${JSON.stringify(echoEndpoints[protocol])});`
              + `socket.onopen=()=>{window.firstOpened=true};socket.onerror=()=>{};socket.onclose=()=>{document.body.dataset.firstClosed='yes'};</script>` };
          return { status: 204, body: '' };
        } });
      try {
        if (!['worker', 'popup-blank'].includes(mode)) await f.page.goto(`http://${echoHost}/first-parent`);
        for (const protocol of mode === 'popup-https' ? ['wss'] : ['ws', 'wss']) {
          const count = attempts.length, observed = new Promise(resolve => { reached = resolve; });
          const targetUrl = mode === 'OOPIF' ? `http://ws.vi-server.org/first-script-${protocol}`
            : `${mode === 'popup-https' ? 'https' : 'http'}://${echoHost}/first-script-${protocol}`;
          let target;
          if (mode === 'worker') {
            await startAttempt(f.page, `first-worker-${protocol}`, echoEndpoints[protocol], { worker: true });
            assert.equal((await events(f.page, `first-worker-${protocol}`, 'closed')).includes('open'), false);
          } else if (mode === 'popup-blank') {
            const popup = f.context.waitForEvent('page', { timeout: 6000 }).catch(error => error);
            await f.page.evaluate(url => {
              const child = window.open('about:blank');
              const script = child.document.createElement('script');
              script.textContent = `window.firstOpened=false;const socket=new WebSocket(${JSON.stringify(url)});socket.onopen=()=>{window.firstOpened=true};socket.onerror=()=>{};socket.onclose=()=>{document.body.dataset.firstClosed='yes'};`;
              child.document.body.append(script);
            }, echoEndpoints[protocol]);
            target = await popup; if (target instanceof Error) throw target;
          } else if (mode === 'main') { await f.page.goto(targetUrl); target = f.page; }
          else if (['popup', 'popup-https'].includes(mode)) {
            const popup = f.context.waitForEvent('page', { timeout: 6000 }).catch(error => error);
            await f.page.evaluate(url => { window.open(url); }, targetUrl); target = await popup;
            if (target instanceof Error) throw target;
          } else {
            await f.page.evaluate(url => { const frame=document.createElement('iframe');frame.src=url;frame.id='first-native-frame';document.body.append(frame); }, targetUrl);
            await f.page.frameLocator('#first-native-frame').locator('body[data-first-closed="yes"]').waitFor({ state: 'attached', timeout: 6000 });
            target = f.page.frames().find(frame => frame !== f.page.mainFrame() && frame.url() === targetUrl);
            assert(target, 'The controlled cross-site frame must exist');
            const root = await f.browser.newBrowserCDPSession();
            try {
              const info = (await root.send('Target.getTargets')).targetInfos.find(value => value.type === 'iframe' && value.url === targetUrl);
              assert(info, 'This contract requires a real native OOPIF target');
            } finally { await root.detach(); }
          }
          await checkpoint(observed);
          if (target) {
            await target.waitForFunction(() => document.body.dataset.firstClosed === 'yes', null, { timeout: 6000 });
            assert.equal(await target.evaluate(() => window.firstOpened), false);
          }
          assert.equal(attempts.length, count + 1);
          assert.equal(attempts[count].origin, echoOrigins[protocol === 'wss' ? 1 : 0]);
          assert.equal(attempts[count].canResume(), false);
          assert.equal(f.failure(), undefined); assert.equal(f.owner.targetAuthority.revision, ['worker', 'popup-blank'].includes(mode) ? '0' : '1');
          if (['popup', 'popup-https', 'popup-blank'].includes(mode)) await target.close();
          if (mode === 'OOPIF') await f.page.locator('#first-native-frame').evaluate(frame => frame.remove());
        }
      } finally { await f.close(); }
      assert(attempts.every(handle => handle.isCurrent() === false));
    });
}
