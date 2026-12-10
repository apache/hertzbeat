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
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';
import { documentOrigin } from './origin-policy.mjs';

const sourcePins = Object.freeze([
  ["package.json", "428ba2490bb4eec3a9bf62838207d35318ecfb6677801ae770445bfa52007c27"],
  ["lib/inProcessFactory.js", "8b57f4ea5b2ad1de9f335871df7d0b797b29893974069ff1442f121df694f05b"],
  ["lib/client/connection.js", "c3c11953b34ca18ef2d28515fab5d2806944474694d55805f73f8d2abafa94a2"],
  ["lib/client/channelOwner.js", "7052cae26b3fc156572494b9cf8a6cdddc8d3845aea7dec9ef7642f44f866c7e"],
  ["lib/server/chromium/crConnection.js", "e8cf55754bc8804c088dc810bb892261a39297909d5c2f390a9b195270c59d74"],
  ["lib/server/chromium/crBrowser.js", "d048a5d592e4991547bbc276726bcc735f7c1dfbec5f7287f568d9e5893746fc"],
  ["lib/server/chromium/crPage.js", "79a25e4eac0d0fa97dcc6eae4edce83436bcdb4bb1322731f65610adaa8e150f"],
  ["lib/server/chromium/crNetworkManager.js", "55562bd3e4c190d3306c0ff1504655e7521889f25994bd6ac88d3f405693fadb"],
  ["lib/server/page.js", "f954b7dff26e27dac1b0ddbe55e29e8e051b7635661af15f3a03dfef7e338f8d"],
  ["lib/server/protocolError.js", "2b6d9bd97aaa6ab39b66968aaa734bc5c1520f38b3820e0d481f2a18063dea3d"],
]);
export const browserNativeObserverDescriptor = Object.freeze({ version: 'existing-sdk-native-origin-observer-v1',
  delivery: 'BEFORE_NATIVE_EVENT_DELIVERY', targets: 'DEFAULT_MAIN_POPUP_WORKER', playwrightCore: '1.56.1',
  limits: Object.freeze({ pages: 64, lifetimeSessions: 256, lifetimeObservations: 512, urlLength: 16384 }),
  sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),
  sdkSourceFingerprint: createHash('sha256').update(JSON.stringify(sourcePins)).digest('hex') });
const failure = () => Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);

/** Fixed installed code only; no caller-provided SDK path or substitute native event source. */
async function verifyBrowserNativeSources(signal) {
  try {
    const require = createRequire(import.meta.url), playwright = require.resolve('playwright/package.json');
    const core = createRequire(playwright).resolve('playwright-core/package.json');
    await Promise.all(sourcePins.map(async ([path, expected]) => {
      if (createHash('sha256').update(await readFile(join(dirname(core), path), { signal })).digest('hex') !== expected) throw failure();
    }));
    return browserNativeObserverDescriptor;
  } catch { throw failure(); }
}

/** Read-only listeners on the SDK's existing inherited CDP reader; never owns or resumes an SDK session. */
export class ExistingSdkNativeObserver {
  #browser; #context; #page; #contextId; #onWebSocket; #onFailure; #initialize; #ready = false; #closed = false; #failed = false;
  #connection; #serverBrowser; #serverContext; #pages = new Map(); #sessions = new Map(); #retired = new Set(); #requests = new Set();
  #rootAttached; #contextClosed; #browserClosed; #root; #abort = new AbortController(); #retiredTargets = new Set();
  constructor({ browser, context, page, contextId, onWebSocket, onFailure = () => {} }) {
    if (context?.browser() !== browser || typeof onWebSocket !== 'function' || typeof onFailure !== 'function') throw failure();
    this.#browser = browser; this.#context = context; this.#page = page; this.#contextId = contextId ?? null;
    this.#onWebSocket = onWebSocket; this.#onFailure = onFailure;
    this.#contextClosed = () => this.close(); this.#browserClosed = () => this.close();
    context.on('close', this.#contextClosed); browser.on('disconnected', this.#browserClosed);
  }
  [inspect.custom]() { return 'ExistingSdkNativeObserver [private native sessions redacted]'; }
  toJSON() { return { version: browserNativeObserverDescriptor.version, available: this.available }; }
  get available() { return this.#ready && !this.#closed && !this.#failed && this.#browser.isConnected() && !this.#connection?._closed
      && !this.#root?._closed && this.#connection?._sessions.get(this.#root?._sessionId) === this.#root; }
  initialize() {
    this.#initialize ??= this.#start().catch(() => { this.#fail(); throw failure(); });
    return this.#initialize;
  }
  #live() { if (this.#closed || this.#failed || !this.#browser.isConnected()) throw failure(); }
  async #start() {
    const timer = setTimeout(() => this.#abort.abort(), 1500);
    try { await verifyBrowserNativeSources(this.#abort.signal); } finally { clearTimeout(timer); }
    this.#live();
    const client = this.#browser._connection;
    if (client !== this.#context._connection || client !== this.#page._connection || typeof client?.toImpl !== 'function') throw failure();
    this.#serverBrowser = client.toImpl(this.#browser); this.#serverContext = client.toImpl(this.#context);
    const page = client.toImpl(this.#page);
    if (this.#serverBrowser._defaultContext !== this.#serverContext || this.#serverContext._browser !== this.#serverBrowser
      || page.browserContext !== this.#serverContext) throw failure();
    this.#connection = this.#serverBrowser._connection;
    const root = this.#serverBrowser._session; this.#root = root;
    if (!this.#connection?._sessions || root._connection !== this.#connection || root._closed
      || this.#connection._sessions.get(root._sessionId) !== root) throw failure();
    this.#rootAttached = event => {
      if (this.#closed || this.#failed) return;
      try {
        if (typeof event?.targetInfo?.type !== 'string') throw failure();
        if (event.targetInfo.type !== 'page') return;
        if ((event.targetInfo.browserContextId ?? null) !== this.#contextId || event.waitingForDebugger !== true) throw failure();
        const delegate = this.#serverBrowser._crPages.get(event.targetInfo.targetId);
        if (!delegate || delegate._targetId !== event.targetInfo.targetId
          || delegate._mainFrameSession._client._sessionId !== event.sessionId
          || delegate._mainFrameSession._client._parentSession !== root) throw failure();
        this.#bindPage(delegate._page);
      } catch { this.#fail(); }
    };
    root.on('Target.attachedToTarget', this.#rootAttached);
    this.#bindPage(page); this.#live(); this.#ready = true;
  }
  #bindPage(page) {
    this.#live();
    if (this.#pages.has(page)) return;
    const delegate = page.delegate;
    if (this.#pages.size >= 64 || this.#retiredTargets.has(delegate._targetId) || !validId(delegate._targetId) || page._workers.size !== 0 || page.browserContext !== this.#serverContext || delegate._browserContext !== this.#serverContext
      || this.#serverBrowser._crPages.get(delegate._targetId) !== delegate || delegate._page !== page || page._closedState !== 'open') throw failure();
    const state = { page, live: true };
    state.worker = worker => {
      if (!state.live || this.#closed || this.#failed) return;
      try {
        if (page._workers.size > 64) throw failure();
        const entry = [...page._workers].find(([, value]) => value === worker);
        if (!entry) throw failure();
        const session = this.#connection._sessions.get(entry[0]);
        const bound = this.#bindSession(session, state);
        if (bound.workerClose) { if (bound.workerClose.worker !== worker) throw failure(); return; }
        const closed = () => this.#retireSession(bound);
        worker.once('close', closed); bound.workerClose = { worker, closed };
      } catch { this.#fail(); }
    };
    state.closed = () => this.#retirePage(state);
    this.#pages.set(page, state); page.on('worker', state.worker); page.on('close', state.closed);
    this.#bindSession(delegate._mainFrameSession._client, state);
  }
  #sessionCurrent(state) {
    const session = state.session;
    return !this.#closed && !this.#failed && state.live && state.page.live && state.page.page._closedState === 'open'
      && this.#belongs(session);
  }
  #belongs(session) {
    if (this.#connection._closed) return false;
    const seen = new Set();
    for (let current = session; current; current = current._parentSession) {
      if (seen.has(current) || seen.size >= 64 || current._closed || current._connection !== this.#connection
        || this.#connection._sessions.get(current._sessionId) !== current) return false;
      seen.add(current); if (current === this.#root) return true;
    }
    return false;
  }
  #bindSession(session, page) {
    this.#live();
    if (!session || !validId(session._sessionId) || this.#retired.has(session._sessionId) || !this.#belongs(session)) throw failure();
    const previous = this.#sessions.get(session._sessionId);
    if (previous) { if (previous.session !== session || previous.page !== page) throw failure(); return previous; }
    if (this.#sessions.size + this.#retired.size >= 256) throw failure();
    const state = { id: session._sessionId, session, page, live: true, listeners: [] };
    const on = (name, listener) => { session.on(name, listener); state.listeners.push([name, listener]); };
    on('Network.webSocketCreated', event => {
      if (this.#closed || this.#failed || !state.live || !page.live || page.page._closedState !== 'open') return;
      try {
        if (!this.#sessionCurrent(state)) throw failure();
        if (!validId(event.requestId) || typeof event.url !== 'string' || event.url.length > 16384) throw failure();
        const url = new URL(event.url);
        if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) throw failure();
        url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
        const origin = documentOrigin(url.href);
        const key = state.id + ':' + event.requestId;
        if (this.#requests.has(key)) return;
        if (this.#requests.size >= 512) throw failure();
        const identity = {}; this.#requests.add(key);
        void Promise.resolve(this.#onWebSocket({ identity, origin, targetId: page.page.delegate._targetId,
          isCurrent: () => this.#sessionCurrent(state) })).catch(() => this.#fail());
      } catch { this.#fail(); }
    });
    this.#sessions.set(state.id, state); return state;
  }
  #retireSession(state) {
    if (!state?.live) return;
    state.live = false; this.#retired.add(state.id); this.#sessions.delete(state.id);
    for (const [name, listener] of state.listeners) state.session.off(name, listener);
    if (state.workerClose) state.workerClose.worker.off('close', state.workerClose.closed);
    // Keep the bounded lifetime deduplication fence after target retirement.
  }
  #retirePage(state) {
    if (!state.live) return;
    state.live = false; this.#retiredTargets.add(state.page.delegate._targetId); state.page.off('worker', state.worker); state.page.off('close', state.closed); this.#pages.delete(state.page);
    for (const session of [...this.#sessions.values()]) if (session.page === state) this.#retireSession(session);
  }
  #fail() {
    if (this.#closed || this.#failed) return;
    this.#failed = true; this.#ready = false; this.close();
    try { void Promise.resolve(this.#onFailure(failure())).catch(() => {}); } catch { /* Native lifetime fences remain closed. */ }
  }
  close() {
    if (this.#closed) return;
    this.#closed = true; this.#ready = false; this.#abort.abort();
    this.#context.off('close', this.#contextClosed); this.#browser.off('disconnected', this.#browserClosed);
    if (this.#rootAttached) this.#root.off('Target.attachedToTarget', this.#rootAttached);
    for (const page of [...this.#pages.values()]) this.#retirePage(page);
    this.#requests.clear();
  }
}
