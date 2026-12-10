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
import { randomUUID } from 'node:crypto';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const NAVIGATIONS = new Set(['TOP', 'FRAME', 'POPUP', 'REDIRECT']);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const copy = value => structuredClone(value);

/** Document permission identity: one DNS root dot is an alias; the browser URL remains opaque. */
export function documentOrigin(value, strict = false) {
  if (typeof value !== 'string' || value.length > (strict ? 512 : 16384)) fail('DOMAIN_INVALID');
  if (strict && /[^\x21-\x7e]/.test(value)) fail('DOMAIN_INVALID');
  let url;
  try { url = new URL(value); } catch { fail('DOMAIN_INVALID'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || strict && (url.pathname !== '/' || /[/?#]/.test(value.slice(value.indexOf('://') + 3)))) fail('DOMAIN_INVALID');
  let hostname = url.hostname;
  if (!hostname.startsWith('[')) {
    if (hostname.endsWith('..') || hostname.startsWith('.') || hostname.includes('..')) fail('DOMAIN_INVALID');
    hostname = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
    if (hostname.length > 253 || hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) fail('DOMAIN_INVALID');
    if (strict && /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
      const authority = value.slice(value.indexOf('://') + 3), rawHost = authority.slice(0, authority.lastIndexOf(':'));
      if (rawHost !== hostname) fail('DOMAIN_INVALID');
    }
  }
  const result = `${url.protocol}//${hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
  if (result.length > 512) fail('DOMAIN_INVALID');
  return result;
}

function checkedBinding(value, deadline, now) {
  if (!value || Object.keys(value).sort().join(',') !== 'contextId,deadline,leaseId'
      || !UUID.test(value.leaseId) || !UUID.test(value.contextId) || value.deadline !== deadline
      || !Number.isSafeInteger(deadline)) fail('DOMAIN_INVALID');
  if (now >= deadline) fail('DOMAIN_EXPIRED');
  return { leaseId: value.leaseId, contextId: value.contextId, deadline: value.deadline };
}

function checkedEpoch(value) {
  if (!value || Object.keys(value).sort().join(',') !== 'bindingId,permanent,session' || !UUID.test(value.bindingId)) fail('DOMAIN_INVALID');
  for (const key of ['permanent', 'session']) {
    if (typeof value[key] !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value[key])
        || BigInt(value[key]) > 9223372036854775807n) fail('DOMAIN_INVALID');
  }
  return { bindingId: value.bindingId, permanent: value.permanent, session: value.session };
}

/** Private IPC state. Native continuations stay opaque and never enter a reply or a log. */
export class OriginPolicySession {
  #native; #owner; #deadline; #now; #binding; #leaseId; #retired = new Set();
  #pending = new Map(); #stale = new Set(); #seen = new WeakSet(); #allowed = new Set();
  #seq = 0; #epoch; #permanentFloor = 0n; #last; #revision = 0; #acknowledged = false; #closed = false;

  constructor({ native, owner, deadline, now = Date.now }) {
    if (!Number.isSafeInteger(deadline)) fail('DOMAIN_INVALID');
    this.#native = native; this.#owner = owner; this.#deadline = deadline; this.#now = now;
    native.observe(intent => this.#observe(intent), () => { void this.close(); });
  }

  #networkCapability() {
    const network = this.#owner?.capability;
    return !this.#closed && this.#native.available !== false && this.#now() < this.#deadline
      && network?.status === 'VERIFIED' && network.provider === 'linux-namespace-smokescreen'
      && network.mode === 'namespace' && UUID.test(network.generation) && HASH.test(network.networkPolicyFingerprint) ? network : undefined;
  }

  get capability() {
    const network = this.#networkCapability(), verified = Boolean(network && this.#acknowledged);
    return Object.freeze({ provider: 'linux-managed-chromium', mode: 'managed-origin-v1',
      status: verified ? 'VERIFIED' : 'UNVERIFIED', generation: verified ? network.generation : null,
      networkPolicyFingerprint: verified ? network.networkPolicyFingerprint : null });
  }

  allows(url) {
    try { return Boolean(this.#networkCapability()) && this.#allowed.has(documentOrigin(url)); }
    catch { return false; }
  }

  approvalPending(page) {
    this.#prune();
    return this.capability.status === 'VERIFIED' && [...this.#pending.values()].some(value =>
      value.native.page === page && ['TOP', 'REDIRECT'].includes(value.navigation));
  }

  pending(binding) {
    this.#bind(binding);
    this.#prune();
    return { binding: copy(this.#binding), capability: this.capability,
      intents: this.capability.status !== 'VERIFIED' ? [] : [...this.#pending.values()].map(({ intentId, origin, navigation, expiresAt }) => ({ intentId, origin, navigation, expiresAt })) };
  }

  async apply(command) { return this.#update(command, false); }
  async reset(command) { return this.#update(command, true); }

  async #update(command, reset) {
    this.#bind(command.binding);
    if (!Number.isSafeInteger(command.seq) || command.seq < 1 || !UUID.test(command.nonce)) fail('DOMAIN_INVALID');
    const epoch = checkedEpoch(command.epoch);
    const origins = reset ? [] : command.allowlist;
    if (!Array.isArray(origins) || origins.length > 128) fail('DOMAIN_INVALID');
    const allowed = origins.map(origin => documentOrigin(origin, true)).sort();
    if (new Set(allowed).size !== allowed.length) fail('DOMAIN_INVALID');
    const fingerprint = JSON.stringify({ reset, binding: this.#binding, seq: command.seq, nonce: command.nonce,
      epoch, intentId: reset ? null : command.intentId, allowlist: allowed });
    if (command.seq === this.#seq && this.#last?.fingerprint === fingerprint) {
      if (this.capability.status !== 'VERIFIED'
          || this.capability.generation !== this.#last.reply.capability.generation
          || this.capability.networkPolicyFingerprint !== this.#last.reply.capability.networkPolicyFingerprint) {
        await this.close(); fail('DOMAIN_UNVERIFIED');
      }
      return copy(this.#last.reply);
    }
    if (command.seq <= this.#seq) fail('DOMAIN_STALE');
    if (BigInt(epoch.permanent) < this.#permanentFloor) fail('DOMAIN_STALE');
    if (this.#epoch && (epoch.bindingId !== this.#epoch.bindingId
      || BigInt(epoch.permanent) < BigInt(this.#epoch.permanent) || BigInt(epoch.session) < BigInt(this.#epoch.session))) fail('DOMAIN_STALE');
    this.#prune();
    let intent;
    if (!reset && command.intentId !== null) {
      if (!UUID.test(command.intentId)) fail('DOMAIN_INVALID');
      intent = this.#pending.get(command.intentId);
      if (!intent) {
        if (!this.#stale.has(command.intentId)) fail('DOMAIN_INVALID');
        if (this.capability.status !== 'VERIFIED') fail('DOMAIN_UNVERIFIED');
        const reply = { binding: copy(this.#binding), seq: command.seq, nonce: command.nonce, epoch,
          status: 'STALE_INTENT', capability: this.capability };
        this.#seq = command.seq; this.#last = { fingerprint, reply: copy(reply) };
        return reply;
      }
      if (!allowed.includes(intent.origin)) fail('DOMAIN_INVALID');
    }
    const revision = ++this.#revision;
    // Keep unchanged navigation usable; revoke immediately and add origins only after the native ACK.
    this.#allowed = new Set([...this.#allowed].filter(origin => allowed.includes(origin)));
    this.#acknowledged = false;
    if (reset) this.#clearIntents();
    try {
      await this.#native.apply(allowed);
      if (revision !== this.#revision || this.#closed) fail('DOMAIN_STALE');
      checkedBinding(command.binding, this.#deadline, this.#now());
      this.#allowed = new Set(allowed); this.#acknowledged = true;
      if (this.capability.status !== 'VERIFIED') fail('DOMAIN_UNVERIFIED');
      let status = 'APPLIED';
      if (intent) {
        if (!intent.native.isCurrent() || intent.expiresAt <= this.#now() || intent.native.canResume?.() === false) status = 'SYNCED';
        else {
          try { await intent.native.resume(); }
          catch { status = 'SYNCED'; }
        }
        if (revision !== this.#revision || this.#closed) fail('DOMAIN_STALE');
        checkedBinding(command.binding, this.#deadline, this.#now());
        if (this.capability.status !== 'VERIFIED') fail('DOMAIN_UNVERIFIED');
        this.#discard(intent.intentId);
      }
      this.#seq = command.seq; this.#epoch = epoch; this.#permanentFloor = BigInt(epoch.permanent);
      const reply = { binding: copy(this.#binding), seq: command.seq, nonce: command.nonce, epoch,
        status, capability: this.capability };
      this.#last = { fingerprint, reply: copy(reply) };
      return reply;
    } catch (error) {
      if (revision !== this.#revision) fail('DOMAIN_STALE');
      await this.close();
      fail(/^DOMAIN_[A-Z_]+$/.test(error?.code ?? '') ? error.code : 'DOMAIN_APPLY_FAILED');
    }
  }

  async release() {
    if (this.#closed) fail('DOMAIN_CLOSED');
    const revision = ++this.#revision;
    this.#clearIntents(); this.#allowed.clear(); this.#acknowledged = false;
    try {
      await this.#native.apply([]);
      if (revision !== this.#revision || this.#closed) fail('DOMAIN_STALE');
      if (this.#binding) this.#retired.add(this.#binding.contextId);
      this.#binding = undefined; this.#epoch = undefined; this.#last = undefined;
      this.#stale.clear();
      this.#acknowledged = true;
    } catch { await this.close(); fail('DOMAIN_APPLY_FAILED'); }
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true; ++this.#revision; this.#acknowledged = false;
    this.#clearIntents(); this.#stale.clear(); this.#allowed.clear();
    await Promise.allSettled([this.#native.close(), this.#owner?.close()]);
  }

  #bind(binding) {
    if (this.#closed) fail('DOMAIN_CLOSED');
    const checked = checkedBinding(binding, this.#deadline, this.#now());
    if (this.#retired.has(checked.contextId) || this.#leaseId && checked.leaseId !== this.#leaseId) fail('DOMAIN_STALE');
    if (this.#binding && ['leaseId', 'contextId', 'deadline'].some(key => this.#binding[key] !== checked[key])) fail('DOMAIN_STALE');
    this.#binding ??= checked; this.#leaseId ??= checked.leaseId;
  }

  #observe(native) {
    if (this.#closed || !this.#binding) { native.discard?.(); return; }
    if (!NAVIGATIONS.has(native.navigation) || !native.identity || this.#seen.has(native.identity)) return;
    let origin;
    try { origin = documentOrigin(native.origin, true); } catch { return; }
    if (this.#allowed.has(origin)) return;
    this.#seen.add(native.identity); this.#prune();
    if (this.#pending.size >= 32 || this.#pending.size + this.#stale.size >= 256) { native.discard?.(); return; }
    const intentId = randomUUID();
    this.#pending.set(intentId, { intentId, origin, navigation: native.navigation,
      expiresAt: Math.min(this.#deadline, this.#now() + 60_000), native });
  }

  #prune() {
    for (const [id, value] of this.#pending) {
      if (value.expiresAt <= this.#now() || !value.native.isCurrent()) this.#discard(id);
    }
  }
  #discard(id) {
    if (this.#pending.has(id)) this.#stale.add(id);
    this.#pending.get(id)?.native.discard?.(); this.#pending.delete(id);
  }
  #clearIntents() { for (const id of this.#pending.keys()) this.#discard(id); }
}
