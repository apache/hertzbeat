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
import { isDeepStrictEqual } from 'node:util';
import { withEgressVerificationDeadline } from './browser-egress.mjs';
import { NativeDocumentPolicy } from './origin-policy-browser.mjs';
import { documentOrigin } from './origin-policy.mjs';
import { targetGateArtifact } from './target-gate-artifact.mjs';

const failure = () => Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });
const workerUrl = 'chrome-extension://' + targetGateArtifact.extensionId + '/' + targetGateArtifact.script;
const documentTypes = ['main_frame', 'sub_frame'];
const documentBlockRuleId = 40000;

function rule(id, priority, type, regexFilter) {
  return { id, priority, action: { type }, condition: { regexFilter, isUrlFilterCaseSensitive: false, resourceTypes: documentTypes } };
}

function documentRules(origins) {
  const allowed = origins.map(origin => documentOrigin(origin, true)).sort();
  if (new Set(allowed).size !== allowed.length) throw failure();
  const allowRules = allowed.map((origin, index) => {
    const url = new URL(origin);
    const host = url.hostname.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    // documentOrigin treats one terminal DNS root dot as the same host.
    const dot = url.hostname.startsWith('[') ? '' : '\\.?';
    const defaultPort = url.protocol === 'https:' ? 443 : 80;
    const port = url.port ? ':' + url.port : '(?::' + defaultPort + ')?';
    return rule(documentBlockRuleId + index + 1, 2, 'allow', '^' + url.protocol + '//' + host + dot + port + '/');
  });
  return [rule(documentBlockRuleId, 1, 'block', '^https?://'), ...allowRules];
}

function confirmRules(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) throw failure();
  const normalized = actual.map(({ condition, ...rule }) => ({
    ...rule,
    condition: {
      ...condition,
      isUrlFilterCaseSensitive: condition.isUrlFilterCaseSensitive ?? false,
      resourceTypes: [...condition.resourceTypes].sort(),
    },
  })).sort((a, b) => a.id - b.id);
  if (!isDeepStrictEqual(normalized, expected)) throw failure();
}

/** One disposable persistent context. TargetGateOwner owns worker attestation and the separate WebSocket session rules. */
export class PortableDocumentPolicy {
  #browser; #context; #gate; #worker; #target; #observer; #listener; #onFailure;
  #init; #tail = Promise.resolve(); #pendingWrites = 0; #revision = -1n; #rules = []; #closed = false; #closing;
  constructor({ browser, context, targetGate }) {
    if (!browser || context?.browser() !== browser || !targetGate?.matchesTarget) throw failure();
    this.#browser = browser; this.#context = context; this.#gate = targetGate;
  }
  get available() {
    return !this.#closed && this.#pendingWrites === 0 && this.#revision >= 0n && this.#gate.matchesTarget(this.#target);
  }
  observe(listener, onFailure) { this.#listener = listener; this.#onFailure = onFailure; }

  initialize() {
    if (this.#closed) return Promise.reject(failure());
    if (!this.#init) {
      const page = this.#context.pages()[0];
      // The gate already bounds its own worker discovery and script attestation.
      this.#tail = this.#tail.then(() => {
        this.#requireInitialPage(page);
        return this.#gate.initialize();
      });
      this.#init = this.#enqueue(() => this.#initializeRules(page));
    }
    return this.#init;
  }
  #requireInitialPage(page) {
    const pages = this.#context.pages();
    if (this.#closed || !page || pages.length !== 1 || pages[0] !== page || page.isClosed()
        || page.url() !== 'about:blank' || page.frames().length !== 1) throw failure();
  }
  async #initializeRules(page) {
    this.#requireInitialPage(page);
    const workers = this.#context.serviceWorkers().filter(worker => worker.url() === workerUrl);
    if (workers.length !== 1) throw failure();
    const session = await this.#context.newCDPSession(page);
    try {
      const { targetInfos } = await session.send('Target.getTargets');
      const matches = targetInfos.filter(t => t.type === 'service_worker' && t.url === workerUrl);
      if (this.#closed || matches.length !== 1 || !this.#gate.matchesTarget(matches[0])) throw failure();
      this.#target = matches[0];
      this.#worker = workers[0];
      this.#worker.once('close', this.#lost);
    } finally { await session.detach(); }
    await this.#replace(documentRules([]));
    this.#requireInitialPage(page);
    // Share the managed Page observer for blocked-navigation intents.
    this.#observer = new NativeDocumentPolicy({ browser: this.#browser, context: this.#context });
    this.#observer.observe(intent => {
      if (this.#closed || !this.#listener) intent.discard();
      else this.#listener(intent);
    }, this.#lost);
  }

  apply(origins) {
    const snapshot = Array.isArray(origins) && origins.length <= 64 ? [...origins] : null;
    return this.#enqueue(() => {
      if (!snapshot) throw failure();
      return this.#replace(documentRules(snapshot));
    });
  }
  ready(page) {
    return this.#enqueue(async () => {
      if (!this.#observer || page.context() !== this.#context || page.isClosed()) throw failure();
      await this.#observer.ready(page);
      confirmRules(await this.#read(), this.#rules);
      if (page.isClosed()) throw failure();
    }, false);
  }
  #enqueue(action, isWrite = true) {
    if (this.#closed) return Promise.reject(failure());
    if (isWrite) this.#pendingWrites++;
    this.#tail = this.#tail.then(async () => {
      if (this.#closed) throw failure();
      await withEgressVerificationDeadline(action, this.#lost);
      if (this.#closed || !this.#gate.matchesTarget(this.#target)) throw failure();
      if (isWrite) this.#revision++;
      return { revision: String(this.#revision) };
    }).catch(async () => {
      await this.#fail();
      throw failure();
    }).finally(() => {
      if (isWrite) this.#pendingWrites--;
    });
    return this.#tail;
  }
  #read() { return this.#worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules()); }
  async #replace(next, closing = false) {
    const requireWorker = () => {
      if ((!closing && this.#closed) || !this.#worker || !this.#gate.matchesTarget(this.#target)) throw failure();
    };
    requireWorker();
    confirmRules(await this.#read(), this.#rules);
    requireWorker();
    await this.#worker.evaluate(change => chrome.declarativeNetRequest.updateDynamicRules(change), {
      removeRuleIds: this.#rules.map(r => r.id), addRules: next,
    });
    requireWorker();
    confirmRules(await this.#read(), next);
    requireWorker();
    this.#rules = next;
  }
  #lost = () => { void this.#fail().catch(() => {}); };
  #fail() {
    if (!this.#closed) {
      this.#shutdown(true);
      try { this.#onFailure?.(); } catch { /* Browser retirement is already in progress. */ }
    }
    return this.#closing;
  }
  async #retireBrowser() {
    try {
      await withEgressVerificationDeadline(() => this.#browser.close(), () => {}, 2000);
      if (this.#browser.isConnected()) throw failure();
    } catch {
      throw Object.assign(new Error('DOMAIN_CLEANUP_PARTIAL'), { code: 'DOMAIN_CLEANUP_PARTIAL', cleanupStatus: 'PARTIAL' });
    }
  }
  close() { return this.#shutdown(false); }
  #shutdown(force) {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    this.#closing = Promise.resolve().then(async () => {
      this.#worker?.off('close', this.#lost);
      try {
        // An outstanding write could land after a deny-only update.
        if (force || this.#pendingWrites || !this.#worker) throw failure();
        await withEgressVerificationDeadline(() => this.#replace(documentRules([]), true), () => {});
      } catch { await this.#retireBrowser(); }
      finally {
        if (this.#observer) {
          try { await withEgressVerificationDeadline(() => this.#observer.close(), () => {}); }
          catch { await this.#retireBrowser(); }
        }
      }
    });
    return this.#closing;
  }
}
