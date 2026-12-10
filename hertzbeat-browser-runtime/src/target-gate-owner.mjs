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
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inspect } from 'node:util';
import { normalizeTargetPolicy } from './egress-target-policy.mjs';
import { targetGateArtifact, verifyTargetGatePackage } from './target-gate-artifact.mjs';

export const targetGateOwnerDescriptor = Object.freeze({ version: 'privileged-dnr-owner-v1', encodingVersion: 'dnr-owner-typed-sha256-p1-w1-v1' });
const fields = ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash = /^[a-f0-9]{64}$/;
const failure = code => Object.assign(new Error(code), { code });
const deny = () => { throw failure('BROWSER_TARGET_GATE_UNVERIFIED'); };
const contextId = info => info.browserContextId ?? null;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const digest = value => createHash('sha256').update(value).digest('hex');
const baseRule = () => ({ id: 1, priority: 1, action: { type: 'block' }, condition: {
  regexFilter: '^wss?://', isUrlFilterCaseSensitive: false, resourceTypes: ['websocket'],
} });
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function encodeTargetGateOwner(raw) {
  const binding = normalizeTargetPolicy({ protocol: 'managed-target-v1', binding: raw, grants: [] }).binding;
  return Object.freeze(Object.fromEntries(fields.map(key => [key, key === 'principal' || key === 'workspace'
    ? `${key === 'principal' ? 'p1' : 'w1'}:${digest(JSON.stringify([`hertzbeat-dnr-${key}-v1`, binding[key]]))}` : binding[key]])));
}

function rulesFor(origins) {
  return [baseRule(), ...origins.map((origin, index) => {
    const url = new URL(origin), secure = url.protocol === 'https:', port = url.port || (secure ? '443' : '80');
    const authority = escape(url.hostname) + ((secure && port === '443') || (!secure && port === '80') ? `(?::${port})?` : `:${port}`);
    return { id: 100 + index, priority: 2, action: { type: 'allow' }, condition: {
      regexFilter: `^${secure ? 'wss' : 'ws'}://${authority}/`, isUrlFilterCaseSensitive: false, resourceTypes: ['websocket'],
    } };
  })];
}
function canonicalRules(rules) {
  if (!Array.isArray(rules) || rules.length > 65) deny();
  return rules.map(rule => ({ id: rule.id, priority: rule.priority, action: rule.action,
    condition: { ...rule.condition, isUrlFilterCaseSensitive: rule.condition?.isUrlFilterCaseSensitive ?? false } })).sort((a, b) => a.id - b.id);
}

/** One private inherited CDP session; no extension/page messaging or public command endpoint. */
class WorkerChannel extends EventEmitter {
  #root; #id; #next = 0; #pending = new Map(); #receive; #closed = false;
  constructor(root, id) {
    super(); this.#root = root; this.#id = id;
    this.#receive = event => {
      if (event.sessionId !== id || this.#closed) return;
      let message;
      try { message = JSON.parse(event.message); } catch { this.emit('failure'); return; }
      if (message.id !== undefined) {
        const pending = this.#pending.get(message.id); if (!pending) return;
        this.#pending.delete(message.id); clearTimeout(pending.timer);
        if (message.error) pending.reject(failure('BROWSER_TARGET_GATE_UNVERIFIED')); else pending.resolve(message.result);
      } else if (typeof message.method === 'string') this.emit(message.method, message.params ?? {});
    };
    root.on('Target.receivedMessageFromTarget', this.#receive);
  }
  send(method, params = {}) {
    if (this.#closed || this.#pending.size >= 16) return Promise.reject(failure('BROWSER_TARGET_GATE_CLOSED'));
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(id); reject(failure('BROWSER_TARGET_GATE_TIMEOUT')); }, 1500);
      this.#pending.set(id, { resolve, reject, timer });
      void this.#root.send('Target.sendMessageToTarget', { sessionId: this.#id, message: JSON.stringify({ id, method, params }) }).catch(() => {
        const pending = this.#pending.get(id); if (!pending) return;
        this.#pending.delete(id); clearTimeout(timer); pending.reject(failure('BROWSER_TARGET_GATE_UNVERIFIED'));
      });
    });
  }
  close() {
    this.#closed = true; this.#root.off('Target.receivedMessageFromTarget', this.#receive);
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(failure('BROWSER_TARGET_GATE_CLOSED')); }
    this.#pending.clear(); this.removeAllListeners();
  }
}

/** The signed worker sees typed digests; the complete raw owner remains in this private Node owner. */
export class TargetGateOwner {
  #browser; #context; #owner; #binding; #encoded; #generation; #realm; #onFailure; #root; #channel; #target; #session;
  #initialize; #operation = Promise.resolve(); #close; #closed = false; #failed = false; #verified = false; #watching = false;
  #revision = '0'; #expiresAt; #timer; #destroyed; #detached; #crashed; #contextClosed; #browserDisconnected;
  #abort = new AbortController(); #termination; #initialAuthority;
  constructor({ browser, context, owner, binding, onFailure = () => {} }) {
    this.#binding = normalizeTargetPolicy({ protocol: 'managed-target-v1', binding, grants: [] }).binding;
    if (this.#binding.revision !== '0' || !owner?.targetGate || !uuid.test(owner.capability?.generation ?? '')
        || owner.capability.status !== 'VERIFIED' || !hash.test(owner.capability.networkPolicyFingerprint ?? '') || owner.targetAuthority?.revision !== '0'
        || typeof onFailure !== 'function' || !browser?.newBrowserCDPSession || context?.browser() !== browser) deny();
    this.#browser = browser; this.#context = context; this.#owner = owner; this.#onFailure = onFailure;
    this.#encoded = encodeTargetGateOwner(this.#binding); this.#generation = owner.capability.generation; this.#expiresAt = this.#binding.expiresAt;
    this.#realm = owner.capability.networkPolicyFingerprint;
    this.#initialAuthority = structuredClone(owner.targetAuthority);
    this.#contextClosed = () => { if (!this.#closed) this.#fail(); };
    this.#browserDisconnected = () => { if (!this.#closed) this.#fail(); };
    context.on('close', this.#contextClosed); browser.on?.('disconnected', this.#browserDisconnected);
  }
  [inspect.custom]() { return 'TargetGateOwner [private owner redacted]'; }
  toJSON() { return { protocol: targetGateArtifact.protocol, status: this.available ? 'VERIFIED' : 'UNVERIFIED' }; }
  get available() {
    return this.#verified && !this.#closed && !this.#failed && Date.now() < this.#expiresAt && this.#browser.isConnected()
      && this.#owner.capability.status === 'VERIFIED' && this.#owner.capability.generation === this.#generation
      && this.#owner.capability.networkPolicyFingerprint === this.#realm;
  }
  get expiresAt() { return this.#expiresAt; }
  matchesTarget(info) {
    return this.available && info?.type === 'service_worker' && info.targetId === this.#target
      && (info.url === undefined || info.url === `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`);
  }
  initialize() { this.#initialize ??= this.#start().catch(async error => { this.#fail(); throw error; }); return this.#initialize; }
  #live() {
    if (this.#closed || this.#failed || !this.#browser.isConnected() || Date.now() >= this.#expiresAt
        || this.#owner.capability.status !== 'VERIFIED' || this.#owner.capability.generation !== this.#generation
        || this.#owner.capability.networkPolicyFingerprint !== this.#realm) deny();
  }
  #bounded(work, timeout = 1500, closing = false) {
    if (!closing && this.#abort.signal.aborted) return Promise.reject(failure('BROWSER_TARGET_GATE_CLOSED'));
    let timer, abort;
    return Promise.race([work, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(failure('BROWSER_TARGET_GATE_TIMEOUT')), timeout);
      if (!closing) { abort = () => reject(failure('BROWSER_TARGET_GATE_CLOSED')); this.#abort.signal.addEventListener('abort', abort, { once: true }); }
    })]).finally(() => { clearTimeout(timer); if (abort) this.#abort.signal.removeEventListener('abort', abort); });
  }
  async #send(method, params) {
    this.#live();
    const value = await this.#bounded(this.#root.send(method, params)); this.#live(); return value;
  }
  async #start() {
    const artifact = await verifyTargetGatePackage(); this.#live();
    for (const key of Object.keys(targetGateArtifact)) if (this.#owner.targetGate[key] !== targetGateArtifact[key]) deny();
    const root = await this.#bounded(this.#browser.newBrowserCDPSession().then(async value => {
      if (this.#closed || this.#failed) { await value.detach().catch(() => {}); deny(); } return value;
    }));
    if (this.#closed || this.#failed) { await root.detach().catch(() => {}); deny(); }
    this.#root = root;
    const page = this.#context.pages()[0]; if (!page) deny();
    const identification = await this.#bounded(this.#context.newCDPSession(page).then(async value => {
      if (this.#closed || this.#failed) { await value.detach().catch(() => {}); deny(); } return value;
    }));
    let main;
    try { main = (await this.#bounded(identification.send('Target.getTargetInfo'))).targetInfo; }
    finally { await this.#bounded(identification.detach(), 50); }
    if (main?.type !== 'page' || typeof main.targetId !== 'string' || !main.targetId) deny();
    const contexts = (await this.#send('Target.getBrowserContexts')).browserContextIds;
    if (!Array.isArray(contexts) || contexts.includes(contextId(main))) deny();
    const url = `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`;
    const end = Math.min(this.#expiresAt, Date.now() + 5000);
    let worker;
    while (Date.now() < end) {
      this.#live();
      const targets = (await this.#send('Target.getTargets')).targetInfos;
      const matches = targets.filter(info => info.type === 'service_worker' && info.url === url);
      if (matches.length > 1) deny();
      if (matches.length === 1) { worker = matches[0]; break; }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    if (!worker || worker.browserContextId != null && contextId(worker) !== contextId(main)) deny();
    this.#target = worker.targetId;
    this.#destroyed = event => { if (event.targetId === this.#target && !this.#closed) this.#fail(); };
    this.#crashed = event => { if (event.targetId === this.#target && !this.#closed) this.#fail(); };
    this.#detached = event => { if (event.sessionId === this.#session && !this.#closed) this.#fail(); };
    root.on('Target.targetDestroyed', this.#destroyed); root.on('Target.targetCrashed', this.#crashed); root.on('Target.detachedFromTarget', this.#detached);
    await this.#send('Target.setDiscoverTargets', { discover: true });
    this.#session = (await this.#send('Target.attachToTarget', { targetId: this.#target, flatten: false })).sessionId;
    this.#live(); this.#channel = new WorkerChannel(root, this.#session);
    this.#channel.on('failure', () => this.#fail());
    this.#channel.on('Inspector.targetCrashed', () => this.#fail());
    this.#channel.on('Inspector.detached', () => this.#fail());
    this.#channel.on('Runtime.executionContextsCleared', () => { if (this.#watching) this.#fail(); });
    this.#channel.on('Runtime.executionContextDestroyed', () => { if (this.#watching) this.#fail(); });
    const scripts = [];
    this.#channel.on('Debugger.scriptParsed', script => { if (script.url === url) scripts.push(script.scriptId); });
    await this.#channel.send('Debugger.enable');
    await this.#channel.send('Runtime.enable');
    this.#watching = true;
    while (!scripts.length && Date.now() < end) { this.#live(); await new Promise(resolve => setTimeout(resolve, 10)); }
    if (scripts.length !== 1) deny();
    const { scriptSource } = await this.#channel.send('Debugger.getScriptSource', { scriptId: scripts[0] });
    if (typeof scriptSource !== 'string' || digest(scriptSource) !== targetGateArtifact.scriptSha256) deny();
    const identity = await this.#evaluate('({id:chrome.runtime.id,manifest:chrome.runtime.getManifest(),snapshot:globalThis.__hertzbeatTargetGate?.snapshot()})');
    const manifestBytes = await readFile(new URL('../target-gate/source/manifest.json', import.meta.url));
    if (digest(manifestBytes) !== targetGateArtifact.manifestSha256) deny();
    const expectedManifest = JSON.parse(manifestBytes.toString('utf8'));
    if (identity.id !== artifact.extensionId || !equal(identity.manifest, expectedManifest) || identity.snapshot?.status !== 'UNBOUND') deny();
    const ack = await this.#invoke('initialize', { protocol: targetGateArtifact.protocol, owner: this.#encoded, generation: this.#generation,
      revision: '0', expiresAt: this.#expiresAt, sourceFingerprint: targetGateArtifact.sourceFingerprint });
    await this.#readback(ack, 'READY', '0', [], this.#expiresAt); this.#live();
    await this.#verifyFreshTargets(main, page); this.#live();
    this.#verified = true; this.#watching = true;
    this.#timer = setTimeout(() => this.#fail(), Math.max(1, this.#expiresAt - Date.now())); this.#timer.unref?.();
    return this.#receipt(this.#binding);
  }
  async #verifyFreshTargets(main, page) {
    const zero = () => {
      this.#live();
      if (this.#revision !== '0' || this.#owner.targetAuthority?.revision !== '0'
          || !equal(this.#owner.targetAuthority, this.#initialAuthority)) deny();
      const pages = this.#context.pages();
      if (pages.length !== 1 || pages[0] !== page || page.url() !== 'about:blank' || page.frames().length !== 1) deny();
    };
    zero();
    const targets = (await this.#send('Target.getTargets')).targetInfos;
    if (!Array.isArray(targets) || targets.length > 64 || new Set(targets.map(info => info.targetId)).size !== targets.length) deny();
    const known = info => contextId(info) === contextId(main) && (info.targetId === main.targetId && info.type === 'page'
      || info.targetId === this.#target && info.type === 'service_worker'
        && info.url === `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`);
    if (targets.length !== 2 || targets.some(info => !known(info))) deny();
    zero();
  }
  async #evaluate(expression, closing = false) {
    if (!closing) this.#live();
    const response = await this.#bounded(this.#channel.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }), 1500, closing);
    if (response.exceptionDetails || !response.result || !Object.hasOwn(response.result, 'value')) deny();
    return response.result.value;
  }
  #invoke(method, input, closing = false) { return this.#evaluate(`globalThis.__hertzbeatTargetGate.${method}(${JSON.stringify(input)})`, closing); }
  async #readback(ack, status, revision, origins, expiresAt, closing = false) {
    const expected = { protocol: targetGateArtifact.protocol, status, owner: this.#encoded, generation: this.#generation,
      revision, expiresAt, sourceFingerprint: targetGateArtifact.sourceFingerprint, origins };
    if (!equal(ack, expected) || !equal(await this.#evaluate('globalThis.__hertzbeatTargetGate.snapshot()', closing), expected)) deny();
    const rules = await this.#evaluate('chrome.declarativeNetRequest.getSessionRules()', closing);
    if (!equal(canonicalRules(rules), rulesFor(origins))) deny();
  }
  #receipt(binding) {
    return Object.freeze({ protocol: targetGateArtifact.protocol, applied: true, binding: structuredClone(binding),
      ownerGeneration: this.#generation, revision: binding.revision });
  }
  applyTargetPolicy(raw) {
    let policy;
    try { policy = normalizeTargetPolicy(structuredClone(raw)); } catch { this.#fail(); return Promise.reject(failure('BROWSER_TARGET_GATE_UNVERIFIED')); }
    const action = this.#operation.then(async () => {
      await this.initialize(); this.#live();
      if (!this.available || !fields.every(key => policy.binding[key] === this.#binding[key]) || policy.binding.expiresAt > this.#expiresAt
          || BigInt(policy.binding.revision) !== BigInt(this.#revision) + 1n || this.#owner.targetAuthority.revision !== this.#revision) deny();
      const origins = policy.grants.map(grant => grant.origin).sort();
      const ack = await this.#invoke('apply', { protocol: targetGateArtifact.protocol, owner: this.#encoded, generation: this.#generation,
        expectedRevision: this.#revision, revision: policy.binding.revision, expiresAt: policy.binding.expiresAt, origins });
      await this.#readback(ack, 'READY', policy.binding.revision, origins, policy.binding.expiresAt); this.#live();
      this.#revision = policy.binding.revision; this.#expiresAt = policy.binding.expiresAt;
      clearTimeout(this.#timer); this.#timer = setTimeout(() => this.#fail(), Math.max(1, this.#expiresAt - Date.now())); this.#timer.unref?.();
      return this.#receipt(policy.binding);
    });
    this.#operation = action.catch(() => {});
    return action.catch(error => { this.#fail(); throw error; });
  }
  #fail() {
    if (this.#failed || this.#closed) return;
    this.#failed = true; this.#verified = false; clearTimeout(this.#timer); this.#abort.abort();
    this.#terminate();
    try { this.#onFailure(failure('BROWSER_TARGET_GATE_UNVERIFIED')); } catch { /* The private owner is still terminated. */ }
  }
  #terminate() {
    this.#termination ??= Promise.allSettled([Promise.resolve().then(() => this.#owner.close()), Promise.resolve().then(() => this.#browser.close())]);
    return this.#termination;
  }
  close() {
    if (this.#close) return this.#close;
    this.#closed = true; this.#verified = false; this.#watching = false; clearTimeout(this.#timer); this.#abort.abort();
    this.#context.off('close', this.#contextClosed); this.#browser.off?.('disconnected', this.#browserDisconnected);
    this.#close = (async () => {
      let confirmed = false;
      try {
        if (this.#channel && !this.#failed && Date.now() < this.#expiresAt) {
          await this.#bounded((async () => {
            const ack = await this.#invoke('close', { protocol: targetGateArtifact.protocol, owner: this.#encoded,
              generation: this.#generation, expectedRevision: this.#revision }, true);
            await this.#readback(ack, 'CLOSED', this.#revision, [], this.#expiresAt, true);
          })(), 500, true); confirmed = true;
        }
      } catch { /* Unconfirmed DNR cleanup requires physical browser and native-owner termination. */
      } finally {
        this.#channel?.close();
        if (this.#root) {
          if (this.#destroyed) this.#root.off('Target.targetDestroyed', this.#destroyed);
          if (this.#crashed) this.#root.off('Target.targetCrashed', this.#crashed);
          if (this.#detached) this.#root.off('Target.detachedFromTarget', this.#detached);
          try { await this.#bounded(this.#root.detach(), 50, true); } catch { confirmed = false; }
        }
        if (!confirmed) {
          let results;
          try { results = await this.#bounded(this.#terminate(), 1000, true); } catch { /* Keep the retained termination promise for the owner. */ }
          if (!results || results.some(result => result.status === 'rejected') || this.#browser.isConnected())
            throw Object.assign(failure('DOMAIN_CLEANUP_PARTIAL'), { cleanupStatus: 'PARTIAL' });
        }
      }
    })();
    return this.#close;
  }
}
