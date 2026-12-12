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
import { EventEmitter } from 'node:events';
import { documentOrigin } from './origin-policy.mjs';
import { ExistingSdkNativeObserver, browserNativeObserverDescriptor } from './browser-native-observer.mjs';

const fail = code => Object.assign(new Error(code), { code });
const TYPES = new Set(['page', 'iframe', 'worker']);
const targetMetadata = info => Object.freeze({ targetId: info.targetId, type: info.type,
  browserContextId: info.browserContextId ?? null, openerId: info.openerId });
const RESOURCE_TYPES = new Set(['document', 'stylesheet', 'image', 'media', 'font', 'script', 'texttrack',
  'xhr', 'fetch', 'eventsource', 'manifest', 'other']);
const PASSIVE_TYPES = new Set(['Stylesheet', 'Image', 'Media', 'Font', 'TextTrack', 'Manifest', 'Other']);
export const browserRequestPolicyDescriptor = Object.freeze({ version: 'browser-root-fetch-dnr-v5', rootAutoAttach: 'OBSERVE_WITHOUT_DEBUGGER_PAUSE',
  rendererInit: 'FIRST_DOCUMENT_OWNER_DEADLINE', nativeObserver: browserNativeObserverDescriptor,
  httpEntry: 'BROWSER_SESSION_FETCH', nativeControl: 'BROWSER_UI_NO_HTTP_AUTHORITY', rawFetch: 'SYNCHRONOUS_REGISTRY', scopeClose: 'CONTEXT_BEFORE_DETACH', startup: 'FRESH_SINGLE_PAGE_VERIFIED_EXTENSION_ONLY', httpRedirects: 'HOLD_EVERY_HOP', webSocket: 'VERIFIED_FIXED_DNR_REQUIRED',
  serviceWorkers: 'BLOCK', sharedWorkers: 'BLOCK', http2: 'DISABLED', quic: 'DISABLED' });

/** Nonflat child sessions use the public CDP Target transport, including nested worker targets. */
class TargetChannel extends EventEmitter {
  #parent; #sessionId; #next = 0; #pending = new Map(); #receive; #closed = false;
  constructor(parent, sessionId) {
    super(); this.#parent = parent; this.#sessionId = sessionId;
    this.#receive = event => {
      if (event.sessionId !== sessionId || this.#closed) return;
      let value;
      try { value = JSON.parse(event.message); } catch { this.emit('failure'); return; }
      if (value.id !== undefined) {
        const entry = this.#pending.get(value.id); if (!entry) return;
        this.#pending.delete(value.id); clearTimeout(entry.timer);
        if (value.error) entry.reject(Object.assign(fail('DOMAIN_UNVERIFIED'), { method: entry.method, protocolCode: value.error.code }));
        else entry.resolve(value.result);
      } else if (typeof value.method === 'string') this.emit(value.method, value.params ?? {});
    };
    parent.on('Target.receivedMessageFromTarget', this.#receive);
  }
  async send(method, params = {}, initialDocumentDeadline) {
    if (this.#closed || this.#pending.size >= 256) throw fail('DOMAIN_UNVERIFIED');
    if (initialDocumentDeadline !== undefined && (method !== 'Network.enable' || !Number.isSafeInteger(initialDocumentDeadline)
      || initialDocumentDeadline <= Date.now() || initialDocumentDeadline > Date.now() + 3_600_000)) throw fail('DOMAIN_UNVERIFIED');
    const id = ++this.#next;
    const receipt = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(id); reject(fail('DOMAIN_UNVERIFIED')); },
        initialDocumentDeadline === undefined ? 2000 : initialDocumentDeadline - Date.now());
      this.#pending.set(id, { resolve, reject, timer, method });
    });
    try {
      const [, result] = await Promise.all([this.#parent.send('Target.sendMessageToTarget', {
        sessionId: this.#sessionId, message: JSON.stringify({ id, method, params }),
      }), receipt]);
      return result;
    } catch (error) {
      const entry = this.#pending.get(id);
      if (entry) { this.#pending.delete(id); clearTimeout(entry.timer); entry.reject(error); }
      throw error;
    }
  }
  close() {
    this.#closed = true; this.#parent.off('Target.receivedMessageFromTarget', this.#receive);
    for (const value of this.#pending.values()) { clearTimeout(value.timer); value.reject(fail('DOMAIN_CLOSED')); }
    this.#pending.clear(); this.removeAllListeners();
  }
}

/** Fetch pauses every HTTP hop before transmission; target auto-attach covers workers and OOPIFs. */
export class BrowserRequestPolicy {
  #browser; #context; #page; #policy; #onFailure; #root; #contextId; #mainTarget;
  #targets = new Map(); #pages = new Map(); #closed = false; #ready = false; #failed = false;
  #attached; #detached; #pageAdded; #fetchPaused; #proxyCredentials; #authRequired; #closePromise;
  #rawRequests = new Map(); #contextClosed = false; #contextClosedListener; #targetGate; #nativeObserver;
  constructor({ browser, context, page, policy, targetGate, proxyCredentials, onFailure = () => {} }) {
    this.#browser = browser; this.#context = context; this.#page = page; this.#policy = policy; this.#onFailure = onFailure;
    this.#targetGate = targetGate; this.#proxyCredentials = proxyCredentials;
    this.#contextClosedListener = () => { this.#contextClosed = true; };
    context.on('close', this.#contextClosedListener);
  }
  get available() { return this.#ready && !this.#closed && !this.#failed && this.#browser.isConnected(); }
  get nativeWebSocketCoverage() { return this.available && this.#targetGate?.available === true && this.#nativeObserver?.available === true; }
  #failure(error) { if (this.#closed || this.#failed) return; this.#failed = true; this.#nativeObserver?.close(); this.#onFailure(error); }
  applyTargetPolicy(policy) {
    if (!this.nativeWebSocketCoverage) return Promise.reject(fail('DOMAIN_UNVERIFIED'));
    return this.#targetGate.applyTargetPolicy(policy);
  }

  async initialize() {
    try {
      // Existing document factories cannot be retrofitted by browser-session Fetch.
      if (this.#context.pages().length !== 1 || this.#context.pages()[0] !== this.#page || this.#page.url() !== 'about:blank' || this.#page.frames().length !== 1) throw fail('DOMAIN_UNVERIFIED');
      if (this.#targetGate) await this.#targetGate.initialize();
      if (this.#closed) throw fail('DOMAIN_CLOSED');
      // A browser-session Fetch interceptor is installed before any target navigation.
      const identification = await this.#context.newCDPSession(this.#page);
      try {
        if (this.#closed) throw fail('DOMAIN_CLOSED');
        const info = targetMetadata((await identification.send('Target.getTargetInfo')).targetInfo);
        this.#contextId = info.browserContextId; this.#mainTarget = info.targetId; this.#pages.set(info.targetId, this.#page);
        if (info.type !== 'page') throw fail('DOMAIN_UNVERIFIED');
      } finally { await identification.detach(); }
      if (this.#targetGate) {
        this.#nativeObserver = new ExistingSdkNativeObserver({ browser: this.#browser, context: this.#context,
          page: this.#page, contextId: this.#contextId, onWebSocket: value => this.#observeWebSocket(value),
          onFailure: error => this.#failure(error) });
        await this.#nativeObserver.initialize();
      }
      const root = await this.#browser.newBrowserCDPSession();
      if (this.#closed) { await root.detach().catch(() => {}); throw fail('DOMAIN_CLOSED'); }
      this.#root = root;
      const initial = (await this.#root.send('Target.getTargets')).targetInfos.map(targetMetadata);
      if (this.#closed) throw fail('DOMAIN_CLOSED');
      if (initial.some(info => !this.#targetGate?.matchesTarget(info) && ['page', 'iframe', 'worker', 'shared_worker', 'service_worker'].includes(info.type)
        && (info.type !== 'page' || info.targetId !== this.#mainTarget || info.browserContextId !== this.#contextId))) throw fail('DOMAIN_UNVERIFIED');
      this.#attached = event => { void this.#attach(this.#root, event, true).catch(error => this.#failure(error)); };
      this.#detached = event => {
        const state = [...this.#targets.values()].find(value => value.sessionId === event.sessionId);
        if (state) this.#retire(state);
      };
      this.#root.on('Target.attachedToTarget', this.#attached); this.#root.on('Target.detachedFromTarget', this.#detached);
      this.#fetchPaused = event => {
        // Register before lookup can yield; context destruction is the final close barrier.
        const raw = { requestId: event.requestId, current: true,
          passiveRead: PASSIVE_TYPES.has(event.resourceType) && ['GET', 'HEAD'].includes(event.request.method) };
        this.#rawRequests.set(event.requestId, raw);
        if (this.#closed) { void this.#finishRaw(raw, false).catch(() => {}); return; }
        let projected;
        try {
          projected = Object.freeze({ requestId: event.requestId, frameId: event.frameId, networkId: event.networkId,
            resourceType: event.resourceType, redirectedRequestId: event.redirectedRequestId,
            origin: documentOrigin(event.request.url) });
        } catch { void this.#finishRaw(raw, false).catch(() => this.#failure()); return; }
        event = undefined;
        void this.#browserPaused(projected, raw).catch(error => {
          void this.#finishRaw(raw, false).catch(() => {}); this.#failure(error);
        });
      };
      this.#root.on('Fetch.requestPaused', this.#fetchPaused);
      if (this.#proxyCredentials) {
        this.#authRequired = ({ requestId, authChallenge }) => {
          let response = { response: 'CancelAuth' };
          if (!this.#closed && !this.#failed && authChallenge?.source === 'Proxy' && authChallenge.scheme === 'basic'
              && authChallenge.realm === 'HertzBeat') {
            try {
              const credentials = this.#proxyCredentials();
              if (authChallenge.origin === credentials.server) response = { response: 'ProvideCredentials',
                username: credentials.username, password: credentials.password };
            } catch { /* A retired owner cannot authenticate another request. */ }
          }
          void root.send('Fetch.continueWithAuth', { requestId, authChallengeResponse: response }).catch(() => this.#failure());
        };
        root.on('Fetch.authRequired', this.#authRequired);
      }
      await this.#root.send('Fetch.enable', { ...(this.#authRequired ? { handleAuthRequests: true } : {}), patterns: [
        { urlPattern: '*', requestStage: 'Request' },
      ] });
      if (this.#closed) throw fail('DOMAIN_CLOSED');
      // Browser Fetch owns the first request independently of popup renderer initialization.
      await this.#root.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
      if (this.#closed) throw fail('DOMAIN_CLOSED');
      const main = this.#targets.get(this.#mainTarget);
      if (!main) throw fail('DOMAIN_UNVERIFIED');
      await Promise.all([...this.#targets.values()].map(value => value.ready));
      if (this.#closed || this.#failed) throw fail('DOMAIN_UNVERIFIED');
      this.#pageAdded = page => { void this.#identify(page).catch(error => { if (!page.isClosed()) this.#failure(error); }); };
      this.#context.on('page', this.#pageAdded);
      if (this.#closed || this.#failed) throw fail('DOMAIN_UNVERIFIED');
      this.#ready = true;
    } catch { await this.close(); throw fail('DOMAIN_UNVERIFIED'); }
  }
  async #identify(page) {
    const session = await this.#context.newCDPSession(page);
    try {
      const info = targetMetadata((await session.send('Target.getTargetInfo')).targetInfo);
      if (this.#closed) return;
      if (info.browserContextId !== this.#contextId) throw fail('DOMAIN_UNVERIFIED');
      this.#pages.set(info.targetId, page);
      const state = this.#targets.get(info.targetId); if (state) { state.page = page; await this.#rendererSetup(state); }
    } finally { await session.detach(); }
  }
  async #attach(parent, event, browserLevel = false) {
    event = { targetInfo: targetMetadata(event.targetInfo), sessionId: event.sessionId, waitingForDebugger: event.waitingForDebugger };
    const info = event.targetInfo;
    if (this.#targetGate?.matchesTarget(info)) return;
    if (this.#targetGate && !this.#closed && (info.type === 'service_worker' || info.type === 'shared_worker')) {
      await this.#root.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
      throw fail('DOMAIN_UNVERIFIED');
    }
    if (this.#closed || (browserLevel ? info.browserContextId !== this.#contextId
      : info.browserContextId && info.browserContextId !== this.#contextId)) return;
    if (info.type === 'browser_ui') {
      // Chromium's native UI is never a business frame or an HTTP authority.
      const actual = targetMetadata((await this.#root.send('Target.getTargetInfo', { targetId: info.targetId })).targetInfo);
      if (this.#closed) return;
      if (actual.type !== 'browser_ui' || actual.targetId !== info.targetId || actual.browserContextId !== this.#contextId) throw fail('DOMAIN_UNVERIFIED');
      return;
    }
    if (this.#targets.has(info.targetId)) return;
    if (!TYPES.has(info.type) || this.#targets.size >= 64) {
      await this.#root.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
      throw fail('DOMAIN_UNVERIFIED');
    }
    const state = { targetId: info.targetId, type: info.type, popup: Boolean(info.openerId), parent,
      page: this.#pages.get(info.targetId), mainFrameId: info.targetId, paused: new Map(), redirects: new Set(), closed: false };
    this.#targets.set(info.targetId, state);
    state.ready = (async () => {
      state.sessionId = browserLevel
        ? (await this.#root.send('Target.attachToTarget', { targetId: info.targetId, flatten: false })).sessionId : event.sessionId;
      if (this.#closed || state.closed) return;
      state.channel = new TargetChannel(parent, state.sessionId);
      const channel = state.channel;
      channel.on('failure', () => this.#failure());
      channel.on('Target.attachedToTarget', child => { void this.#attach(channel, child).catch(error => this.#failure(error)); });
      channel.on('Target.detachedFromTarget', value => {
        const child = [...this.#targets.values()].find(item => item.sessionId === value.sessionId); if (child) this.#retire(child);
      });
      channel.on('Audits.issueAdded', value => {
        const details = value.issue?.details?.contentSecurityPolicyIssueDetails;
        if (details?.isReportOnly || !/^connect-src(?:\s|$)/.test(details?.violatedDirective ?? '')) return;
        try {
          const url = new URL(details.blockedURL);
          if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) return;
          url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
          this.#policy.noteUnsupportedWebSocket?.(documentOrigin(url.href));
        } catch { /* Only native CSP WebSocket violations have a destination projection. */ }
      });
      channel.on('Network.requestWillBeSent', value => { if (value.redirectResponse) state.redirects.add(value.requestId); });
      channel.on('Network.loadingFailed', value => {
        for (const paused of state.paused.values()) if (paused.networkId === value.requestId) void this.#discardPaused(state, paused);
        state.redirects.delete(value.requestId);
      });
      channel.on('Network.loadingFinished', value => state.redirects.delete(value.requestId));
      if (this.#targetGate && state.type === 'iframe') channel.on('Network.webSocketCreated', value => this.#webSocketCreated(state, value));
      const setup = [];
      // These browser-side ACKs do not depend on a cross-process popup's initial navigation.
      // Per-target Fetch cannot adopt a popup POST chain that already began.
      setup.push(channel.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false }));
      await Promise.all(setup);
      if (this.#closed) throw fail('DOMAIN_CLOSED');
      if (this.#targetGate && (state.type !== 'page' || state.page)) { state.networkReady = channel.send('Network.enable'); await state.networkReady; }
      if (state.type === 'worker') {
        await (state.networkReady ??= channel.send('Network.enable'));
        await channel.send('Runtime.runIfWaitingForDebugger');
      } else if (state.page) {
        await this.#rendererSetup(state);
      } else if (event.waitingForDebugger) {
        void channel.send('Runtime.runIfWaitingForDebugger').catch(error => this.#failure(error));
      }
    })();
    await state.ready;
  }

  async #browserPaused(event, raw) {
    if (!this.#rawCurrent(raw)) return;
    const targets = (await this.#root.send('Target.getTargets')).targetInfos.map(targetMetadata);
    if (!this.#rawCurrent(raw)) return;
    // This policy owns its entire browser. A second page context is never implicit authority.
    if (targets.some(info => ['page', 'iframe'].includes(info.type) && info.browserContextId !== this.#contextId)) {
      await this.#finishRaw(raw, false);
      throw fail('DOMAIN_UNVERIFIED');
    }
    const info = targets.find(value => value.targetId === event.frameId && value.browserContextId === this.#contextId);
    if (info && !TYPES.has(info.type)) { await this.#finishRaw(raw, false); throw fail('DOMAIN_UNVERIFIED'); }
    if (info && !this.#targets.has(info.targetId)) await this.#attach(this.#root, { targetInfo: info }, true);
    if (!this.#rawCurrent(raw)) return;
    let owner = this.#targets.get(event.frameId);
    if (!owner) {
      const contains = tree => tree.frame.id === event.frameId || (tree.childFrames ?? []).some(contains);
      for (const state of this.#targets.values()) {
        if (state.type !== 'page' || !state.page) continue;
        const { frameTree } = await state.channel.send('Page.getFrameTree');
        if (!this.#rawCurrent(raw)) return;
        if (contains(frameTree)) { owner = state; break; }
      }
    }
    if (!owner || owner.closed) {
      await this.#finishRaw(raw, false);
      throw fail('DOMAIN_UNVERIFIED');
    }
    await owner.ready;
    if (!this.#rawCurrent(raw)) return;
    this.#paused(owner, event, raw);
  }

  #rawCurrent(raw) {
    return !this.#closed && raw.current && this.#rawRequests.get(raw.requestId) === raw;
  }
  #finishRaw(raw, allow) {
    if (raw.settled) return allow ? Promise.reject(fail('DOMAIN_STALE')) : raw.settled;
    if (allow && !this.#rawCurrent(raw)) return Promise.reject(fail('DOMAIN_STALE'));
    raw.current = false;
    raw.settled = this.#root.send(allow ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
      requestId: raw.requestId, ...(allow ? {} : { errorReason: 'BlockedByClient' }),
    }).catch(error => {
      // Navigation may retire a favicon or image before its authorized read resumes. Never issue a second request.
      const method = allow ? 'Fetch.continueRequest' : 'Fetch.failRequest';
      if (allow && !raw.passiveRead || !error?.message?.endsWith(`Protocol error (${method}): Invalid InterceptionId.`)) throw error;
      return false;
    }).finally(() => { if (this.#rawRequests.get(raw.requestId) === raw) this.#rawRequests.delete(raw.requestId); });
    return raw.settled;
  }

  async #rendererSetup(state) {
    if (this.#closed || state.closed) return;
    if (!state.rendererReady) state.rendererReady = (async () => {
      // PW emits a popup Page only after its initial navigation has committed or failed.
      await (state.networkReady ??= state.channel.send('Network.enable'));
      await Promise.all([state.channel.send('Page.enable'),
        state.channel.send('Runtime.runIfWaitingForDebugger')]);
      if (this.#closed || state.closed) return;
      const frame = (await state.channel.send('Page.getFrameTree')).frameTree.frame.id;
      if (this.#closed || state.closed) return;
      if (frame !== state.targetId) throw fail('DOMAIN_UNVERIFIED');
      state.mainFrameId = frame;
      await state.channel.send('Audits.enable');
    })();
    return state.rendererReady;
  }

  #webSocketCreated(state, event) {
    if (this.#closed || state.closed || !this.nativeWebSocketCoverage) return;
    let origin;
    try {
      if (typeof event.url !== 'string' || event.url.length > browserNativeObserverDescriptor.limits.urlLength) throw fail('DOMAIN_UNVERIFIED');
      const url = new URL(event.url);
      if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) throw fail('DOMAIN_UNVERIFIED');
      url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
      origin = documentOrigin(url.href);
    } catch { this.#failure(); return; }
    void Promise.resolve().then(() => this.#observeWebSocket({ identity: {}, origin, targetId: state.targetId,
      isCurrent: () => !state.closed })).catch(error => this.#failure(error));
  }

  #observeWebSocket({ identity, origin, targetId, isCurrent }) {
    if (!this.nativeWebSocketCoverage) return;
    let current = true;
    // This observation can authorize a future application retry; no constructor is replayed.
    const handle = { identity, origin, kind: 'PRIVATE_RESOURCE', resourceType: 'websocket', navigation: null,
      page: this.#pages.get(targetId), isCurrent: () => current && !this.#closed && isCurrent(), canResume: () => false,
      resume: async () => { current = false; }, discard: () => { current = false; } };
    return this.#policy.request(handle);
  }

  #paused(state, event, raw) {
    if (!this.#rawCurrent(raw)) return;
    const requestId = event.requestId, frameId = event.frameId, networkId = event.networkId;
    const origin = event.origin;
    const kind = event.resourceType === 'Document' ? 'DOCUMENT' : 'PRIVATE_RESOURCE';
    const rawType = String(event.resourceType).toLowerCase(), resourceType = RESOURCE_TYPES.has(rawType) ? rawType : 'other';
    const navigation = kind !== 'DOCUMENT' ? null : state.type === 'iframe' || frameId !== state.mainFrameId ? 'FRAME'
      : event.redirectedRequestId || state.redirects.has(networkId) ? 'REDIRECT' : state.popup ? 'POPUP' : 'TOP';
    if (kind === 'DOCUMENT') for (const old of state.paused.values()) {
      if (old.frameId === frameId && old.kind === 'DOCUMENT') void this.#discardPaused(state, old);
    }
    const paused = { requestId, frameId, networkId, kind, raw, current: true }; state.paused.set(requestId, paused);
    const current = () => this.#rawCurrent(raw) && !state.closed && paused.current && state.paused.get(requestId) === paused;
    const dispatch = async allow => {
      if (!current()) { await this.#discardPaused(state, paused); if (allow) throw fail('DOMAIN_STALE'); return; }
      paused.current = false; state.paused.delete(requestId);
      if (allow && this.#targetGate && !this.nativeWebSocketCoverage) {
        await this.#finishRaw(raw, false); throw fail('DOMAIN_UNVERIFIED');
      }
      if (allow && this.#targetGate && kind === 'DOCUMENT' && state.type === 'page' && !state.networkReady) {
        // A first response can legitimately hold renderer initialization until this owner's deadline.
        state.networkReady = state.channel.send('Network.enable', {}, this.#targetGate.expiresAt);
        void state.networkReady.catch(error => this.#failure(error));
        await Promise.all([this.#finishRaw(raw, true), state.networkReady]);
      } else return this.#finishRaw(raw, allow);
    };
    const handle = { identity: paused, origin, kind, resourceType, navigation, page: state.page,
      isCurrent: current, resume: () => dispatch(true), discard: () => dispatch(false) };
    void Promise.resolve(this.#policy.request(handle)).catch(() => {
      void dispatch(false).catch(() => {}); this.#failure();
    });
  }
  #discardPaused(state, paused) {
    paused.current = false;
    if (state.paused.get(paused.requestId) === paused) state.paused.delete(paused.requestId);
    // Native cancellation can retire the request before the abort ACK arrives.
    return this.#finishRaw(paused.raw, false).catch(() => {});
  }
  #retire(state) {
    state.closed = true;
    for (const value of state.paused.values()) void this.#discardPaused(state, value);
    state.paused.clear(); state.channel?.close(); this.#targets.delete(state.targetId); this.#pages.delete(state.targetId);
    if (state.targetId === this.#mainTarget && !this.#closed) this.#failure();
  }
  close() {
    if (this.#closePromise) return this.#closePromise;
    this.#closed = true; this.#ready = false; this.#nativeObserver?.close();
    if (this.#pageAdded) this.#context.off('page', this.#pageAdded);
    this.#closePromise = (async () => {
      let targetGateError;
      try { await this.#targetGate?.close(); } catch (error) { targetGateError = error; }
      for (const state of this.#targets.values()) for (const paused of state.paused.values()) paused.current = false;
      // Fetch detach resumes pending work. Abort known IDs, then destroy the owned context first.
      for (const raw of this.#rawRequests.values()) void this.#finishRaw(raw, false).catch(() => {});
      let timer;
      try {
        await Promise.race([
          Promise.resolve().then(() => this.#context.close()).catch(() => {}),
          new Promise(resolve => { timer = setTimeout(resolve, 500); }),
        ]);
      } finally { clearTimeout(timer); }
      for (const state of this.#targets.values()) { state.closed = true; state.channel?.close(); }
      this.#targets.clear();
      if (!this.#contextClosed && this.#browser.isConnected()) {
        // The still-live browser keeps this listener: every late request is failed, never detached.
        throw Object.assign(fail('DOMAIN_CLEANUP_PARTIAL'), { cleanupStatus: 'PARTIAL' });
      }
      this.#context.off('close', this.#contextClosedListener);
      this.#rawRequests.clear();
      if (this.#root) {
        if (this.#fetchPaused) this.#root.off('Fetch.requestPaused', this.#fetchPaused);
        if (this.#authRequired) this.#root.off('Fetch.authRequired', this.#authRequired);
        if (this.#attached) this.#root.off('Target.attachedToTarget', this.#attached);
        if (this.#detached) this.#root.off('Target.detachedFromTarget', this.#detached);
        await this.#root.detach().catch(() => {});
      }
      if (targetGateError) throw Object.assign(fail('DOMAIN_CLEANUP_PARTIAL'), { cleanupStatus: 'PARTIAL' });
    })();
    return this.#closePromise;
  }
}
