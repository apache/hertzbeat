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
import { documentOrigin } from './origin-policy.mjs';
import { normalizeTargetPolicy, normalizeTargetAddresses, validateInspectTarget, isPublicTarget, targetAddressSetFingerprint, pendingResetProtocol } from './egress-target-policy.mjs';
import { targetPolicyFailures } from './target-policy-codes.mjs';
import { TargetPolicyDiagnostics } from './target-policy-diagnostics.mjs';

const INSPECT_FAILURE_CODES = new Set(['BROWSER_EGRESS_TARGET_UNCONFIRMED', 'BROWSER_EGRESS_TARGET_REJECTED',
  'BROWSER_EGRESS_TARGET_STALE', 'BROWSER_EGRESS_CLOSED', 'BROWSER_EGRESS_LAUNCH_FAILED',
  'TARGET_POLICY_INVALID', 'DOMAIN_UNVERIFIED']);

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const DECIMAL = /^(0|[1-9][0-9]{0,18})$/;
const HASH = /^[a-f0-9]{64}$/;
const NAVIGATIONS = new Set(['TOP', 'FRAME', 'POPUP', 'REDIRECT']);
const RESOURCES = new Set(['document', 'stylesheet', 'image', 'media', 'font', 'script', 'texttrack',
  'xhr', 'fetch', 'eventsource', 'websocket', 'manifest', 'other']);
const OWNER_FIELDS = ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId', 'expiresAt'];
const fail = (code, diagnostic) => { throw Object.assign(new Error(code), { code, ...(diagnostic ? { diagnostic } : {}) }); };
function requireApprovableTarget(target) {
  if (target.eligibility === 'HARD_DENY') fail('DOMAIN_TARGET_FORBIDDEN');
  if (target.eligibility !== 'APPROVABLE') fail('DOMAIN_TARGET_UNRESOLVED');
}
const copy = value => structuredClone(value);
const denyKey = value => `${value.kind}\0${value.origin}`;
const pendingKey = value => `${denyKey(value)}\0${value.addressSetFingerprint}`;
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const transportOf = origin => {
  const url = new URL(origin);
  return `${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
};
const transportGrants = (grants, transport) => [...grants.values()]
  .filter(grant => transportOf(grant.origin) === transport)
  .sort((left, right) => left.origin.localeCompare(right.origin));

function managerPolicy(raw, deadline) {
  if (!raw || Object.keys(raw).some(key => !['protocol', 'binding', 'grants', 'realmFingerprint'].includes(key))
      || raw.realmFingerprint != null && !HASH.test(raw.realmFingerprint)) fail('DOMAIN_INVALID');
  let policy;
  const { realmFingerprint, ...native } = raw;
  try { policy = normalizeTargetPolicy(native); } catch { fail('DOMAIN_INVALID'); }
  if (policy.binding.expiresAt !== deadline || !UUID.test(policy.binding.browserSessionId)) fail('DOMAIN_INVALID');
  return { ...policy, realmFingerprint: realmFingerprint ?? null };
}

function epochOf(value) {
  if (!value || Object.keys(value).sort().join(',') !== 'bindingId,permanent,session' || !UUID.test(value.bindingId)
      || !['permanent', 'session'].every(key => typeof value[key] === 'string' && DECIMAL.test(value[key])
        && BigInt(value[key]) <= 9223372036854775807n)) fail('DOMAIN_INVALID');
  return copy(value);
}
function documentPins(value, source, deadline) {
  if (!Array.isArray(value)) fail('DOMAIN_INVALID');
  return new Map(managerPolicy({ protocol: source.protocol, binding: source.binding, grants: value }, deadline)
    .grants.map(grant => [grant.origin, copy(grant)]));
}
function denialSnapshot(values) {
  if (!Array.isArray(values) || values.length > 512) fail('DOMAIN_INVALID');
  const result = new Set();
  for (const value of values) {
    if (!value || Object.keys(value).sort().join(',') !== 'kind,origin'
        || !['DOCUMENT', 'PRIVATE_RESOURCE'].includes(value.kind)) fail('DOMAIN_INVALID');
    const origin = documentOrigin(value.origin, true), key = denyKey({ kind: value.kind, origin });
    if (result.has(key)) fail('DOMAIN_INVALID'); result.add(key);
  }
  return result;
}

/** Manager authority and browser continuations meet only on this private, owner-bound channel. */
export class TargetPolicySession {
  #diagnostics = new TargetPolicyDiagnostics();
  #native; #owner; #deadline; #now; #mode; #source; #root; #rootGrant; #rootReceipt;
  #binding; #epoch; #seq = 0; #last; #version = 0; #queue = Promise.resolve();
  #leaseId; #retired = new Set(); #rebind = false; #permanentFloor = 0n;
  #pendingReset;
  #allowed = new Set(); #grants = new Map(); #documentPins = new Map(); #public = new Map(); #denied = new Set(); #durableDenied = new Set();
  #pending = new Map(); #keys = new Map(); #stale = new Set(); #seen = new WeakSet();
  #inspections = new Map(); #registrations = new Set(); #observers = new Set(); #observations = new Map();
  #ignoredNativeObservations = new Set();
  #observationTask; #syncHolds = new Set();
  #gate; #acknowledged = false; #needsSync = true; #closed = false; #failure; #failureDiagnostic; #closePromise; #waiters = new Set();

  constructor({ native, owner, deadline, targetPolicy, rootAdmission, documentGrants, denials, executionMode = 'INTERACTIVE', now = Date.now }) {
    if (!Number.isSafeInteger(deadline) || now() >= deadline || !['INTERACTIVE', 'UNATTENDED'].includes(executionMode)
        || !owner?.inspectTarget || !owner?.applyTargetPolicy || !rootAdmission
        || Object.keys(rootAdmission).sort().join(',') !== 'origin,source'
        || !['EXPLICIT_USER_START', 'REVIEWED_FLOW'].includes(rootAdmission.source)) fail('DOMAIN_INVALID');
    this.#source = managerPolicy(targetPolicy, deadline);
    this.#documentPins = documentPins(documentGrants, this.#source, deadline);
    this.#durableDenied = denialSnapshot(denials);
    this.#root = { origin: documentOrigin(rootAdmission.origin, true), source: rootAdmission.source };
    this.#native = native; this.#owner = owner; this.#deadline = deadline; this.#now = now; this.#mode = executionMode;
    native.observe(intent => {
      const task = this.request({ ...intent, kind: 'DOCUMENT', resourceType: 'document' });
      this.#observers.add(task); void task.catch(() => {}).finally(() => this.#observers.delete(task));
    }, () => { this.#failure = 'DOMAIN_UNVERIFIED'; void this.close(); });
  }

  attachGate(gate) {
    if (this.#gate || this.#closed || !gate) fail('DOMAIN_INVALID');
    this.#gate = gate;
  }

  #network() {
    const value = this.#owner?.capability;
    return !this.#closed && this.#now() < this.#deadline && this.#native.available !== false && this.#gate?.available
      && this.#gate.nativeWebSocketCoverage === true
      && this.#owner.pendingResetProtocol === pendingResetProtocol
      && value?.status === 'VERIFIED' && (value.provider === 'linux-namespace-smokescreen' && value.mode === 'namespace'
        || value.provider === 'chromium-fixed-proxy' && value.mode === 'chromium-proxy')
      && UUID.test(value.generation) && HASH.test(value.networkPolicyFingerprint) ? value : undefined;
  }

  get capability() {
    const value = this.#network(), verified = Boolean(value && this.#acknowledged);
    const provider = this.#owner.capability?.mode === 'chromium-proxy' ? 'chromium-managed-proxy' : 'linux-managed-chromium';
    return Object.freeze({ provider, mode: 'managed-target-v1',
      status: verified ? 'VERIFIED' : 'UNVERIFIED', generation: verified ? value.generation : null,
      networkPolicyFingerprint: verified ? value.networkPolicyFingerprint : null });
  }
  get failure() { return this.#failure; }
  get failureDiagnostic() { return this.#failureDiagnostic; }
  noteUnsupportedWebSocket(value) {
    if (this.#closed || !this.#binding) return;
    let origin;
    try { origin = documentOrigin(value, true); } catch { return; }
    this.#failure = 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED';
    if (this.#mode === 'UNATTENDED') return;
    this.#addPending({ origin, kind: 'PRIVATE_RESOURCE', navigation: null, resourceType: 'websocket' },
      { addresses: [], port: Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80)),
        addressSetFingerprint: targetAddressSetFingerprint([]), eligibility: 'HARD_DENY', private: false });
  }
  get executionMode() { return this.#mode; }
  allows(url) {
    try { return Boolean(this.#network()) && this.#allowed.has(documentOrigin(url)); }
    catch { return false; }
  }
  approvalPending(page) {
    this.#prune();
    return this.capability.status === 'VERIFIED' && [...this.#pending.values()].some(value =>
      value.kind === 'DOCUMENT' && ['TOP', 'REDIRECT'].includes(value.navigation)
      && value.continuations.some(item => item.native.page === page && item.native.isCurrent()));
  }
  get waiting() { this.#prune(); return this.#pending.size > 0 || this.#syncHolds.size > 0; }
  #isDenied(value) { const key = denyKey(value); return this.#denied.has(key) || this.#durableDenied.has(key); }
  async waitForApproval() {
    this.#prune();
    if (this.#needsSync) await this.#holdForSync();
    await this.observeNetwork();
    if (this.#pending.size) await new Promise(resolve => this.#waiters.add(resolve));
    if (this.#failure) fail(this.#failure);
    if (this.#closed || this.#needsSync || !this.#network()) fail('DOMAIN_UNVERIFIED');
  }

  #holdForSync(native) {
    if (!this.#needsSync) return true;
    if (this.#closed || this.#syncHolds.size >= 32) {
      if (!this.#closed) this.#failure = 'BROWSER_TARGET_LIMIT';
      return false;
    }
    return new Promise(resolve => {
      const value = { native, resolve, expiresAt: Math.min(this.#deadline, this.#now() + 60_000) };
      value.timer = setTimeout(() => {
        this.#failure = 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'; this.#finishSync(value, false);
      }, Math.max(1, value.expiresAt - this.#now())); value.timer.unref?.();
      this.#syncHolds.add(value);
    });
  }
  #finishSync(value, accepted) {
    if (!this.#syncHolds.delete(value)) return;
    clearTimeout(value.timer); value.resolve(accepted);
  }

  #bind(value) {
    if (this.#closed) fail('DOMAIN_CLOSED');
    if (this.#now() >= this.#deadline) fail('DOMAIN_EXPIRED');
    if (!value || Object.keys(value).sort().join(',') !== 'contextId,deadline,leaseId'
        || !UUID.test(value.leaseId) || !UUID.test(value.contextId) || value.deadline !== this.#deadline) fail('DOMAIN_INVALID');
    if (this.#retired.has(value.contextId) || this.#leaseId && this.#leaseId !== value.leaseId) fail('DOMAIN_STALE');
    if (this.#binding && !equal(value, this.#binding)) fail('DOMAIN_STALE');
    if (!this.#binding && !this.#rebind && value.contextId !== this.#source.binding.browserSessionId) fail('DOMAIN_STALE');
    this.#binding ??= copy(value);
    this.#leaseId ??= value.leaseId; this.#rebind = false;
  }
  #serial(action) {
    const work = this.#queue.then(action);
    this.#queue = work.catch(() => {});
    return work;
  }
  async #inspect(origin) {
    if (!this.#inspections.has(origin)) {
      const work = Promise.resolve().then(() => this.#owner.inspectTarget(origin)).then(value => {
        try {
          validateInspectTarget(value);
          if (value.origin !== origin || !this.#network()) fail('DOMAIN_UNVERIFIED');
          return copy(value);
        } catch { fail('DOMAIN_UNVERIFIED'); }
      }).finally(() => this.#inspections.delete(origin));
      this.#inspections.set(origin, work);
    }
    return this.#inspections.get(origin);
  }

  #registerInspection(origin, version, binding) {
    let complete;
    const entry = { transport: transportOf(origin), version, binding, ready: new Promise(resolve => { complete = resolve; }) };
    entry.finish = () => { if (this.#registrations.delete(entry)) complete(); };
    this.#registrations.add(entry);
    return entry;
  }
  #retireRegistrations() { for (const entry of this.#registrations) entry.finish(); }
  #correlatedPending(origin, value) {
    return [...this.#pending.values()].some(pending => pending.expiresAt > this.#now()
      && transportOf(pending.origin) === transportOf(origin)
      && pending.addressSetFingerprint === value.addressSetFingerprint
      && pending.private === value.private && pending.eligibility === value.eligibility);
  }

  #ignoreNativeObservation(key) {
    if (!key) return;
    if (this.#ignoredNativeObservations.size >= 64) this.#ignoredNativeObservations.delete(this.#ignoredNativeObservations.values().next().value);
    this.#ignoredNativeObservations.add(key);
  }

  observeNetwork() {
    this.#observationTask ??= this.#observeNetwork().finally(() => { this.#observationTask = undefined; });
    return this.#observationTask;
  }
  async #observeNetwork() {
    await this.#queue;
    const network = this.#network();
    if (!network || this.#needsSync || !this.#binding) return;
    const version = this.#version, binding = this.#binding, ownerGeneration = network.generation, realm = network.networkPolicyFingerprint;
    // Connection-time DNS changes are native observations, never page-created approvals.
    for (const value of await this.#owner.pendingTargets()) {
      if (this.#closed || this.#needsSync || version !== this.#version || binding !== this.#binding) break;
      if (!UUID.test(value.generation ?? '')) fail('BROWSER_TARGET_POLICY_CONFLICT', 'TARGET_OBSERVATION_GENERATION_INVALID');
      if (value.generation !== undefined && this.#owner.targetAuthority
          && value.generation !== this.#owner.targetAuthority.generation) continue;
      const origin = documentOrigin(value.origin, true);
      if (!this.#isDenied({ kind: 'PRIVATE_RESOURCE', origin }) && this.#pending.size < 32) {
        let addresses;
        try { addresses = normalizeTargetAddresses(value.addresses); } catch { fail('BROWSER_TARGET_POLICY_CONFLICT', 'TARGET_OBSERVATION_METADATA_INVALID'); }
        const metadataMatches = () => equal(addresses, value.addresses) && value.addressSetFingerprint === targetAddressSetFingerprint(addresses)
          && typeof value.private === 'boolean' && ['APPROVABLE', 'HARD_DENY', 'UNRESOLVED'].includes(value.eligibility)
          && value.port === Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80));
        if (!metadataMatches()) fail('BROWSER_TARGET_POLICY_CONFLICT', 'TARGET_OBSERVATION_METADATA_INVALID');
        // Deduplicate only already-refused observations, never a browser request,
        // transport connect, or ALLOW-time inspection. Native generation and the
        // complete validated snapshot isolate a new refusal from an old one.
        const ignoredKey = UUID.test(value.intentId ?? '') ? JSON.stringify([value.generation,
          value.intentId, origin, value.addressSetFingerprint, value.private, value.eligibility, value.port]) : null;
        if (ignoredKey && this.#ignoredNativeObservations.has(ignoredKey)) continue;
        const inspected = await this.#inspect(origin);
        if (this.#closed || this.#needsSync || version !== this.#version || binding !== this.#binding) break;
        if (value.generation !== this.#owner.targetAuthority?.generation) continue;
        const snapshotMatches = () => value.addressSetFingerprint === inspected.addressSetFingerprint && equal(addresses, inspected.addresses)
          && value.private === inspected.private && value.eligibility === inspected.eligibility;
        if (!snapshotMatches()) {
          // Native already refused this exact snapshot. A later DNS answer cannot
          // replace it, grant access, or invent browser purpose. Leave the request
          // refused; only a browser observation can request fresh approval.
          this.#ignoreNativeObservation(ignoredKey);
          continue;
        }
        const metadata = { origin, kind: 'PRIVATE_RESOURCE', navigation: null, resourceType: null };
        if (isPublicTarget(inspected)) {
          // CONNECT has no document/resource purpose. Only a prior browser resource observation can renew a public pin.
          if (this.#documentPins.has(origin)) {
            this.#failure = 'BROWSER_TARGET_POLICY_CONFLICT';
            fail(this.#failure, 'PUBLIC_DOCUMENT_PIN');
          }
          // Browser background CONNECTs have no document/resource authority.
          // Native already refused them; keep that refusal without terminating
          // an unrelated recording or manufacturing an approval intent.
          if (!this.#public.has(origin)) { this.#ignoreNativeObservation(ignoredKey); continue; }
          try {
            await this.#serial(async () => {
              if (this.#needsSync || version !== this.#version || this.#isDenied(metadata)) fail('DOMAIN_STALE');
              const grant = { origin, addresses: inspected.addresses, private: false };
              if (!equal(this.#grants.get(origin), grant)) {
                const grants = new Map(this.#grants); grants.set(origin, grant);
                try { await this.#commit(this.#source, grants, [...this.#allowed], version); }
                catch (error) { await this.close(); throw error; }
              }
              this.#public.set(origin, grant); this.#remember(metadata, inspected);
            });
          } catch (error) {
            if (version !== this.#version || binding !== this.#binding || this.#closed) return;
            await this.close(); throw error;
          }
        } else if (this.#mode === 'UNATTENDED') {
          this.#failure = inspected.eligibility === 'HARD_DENY' ? 'BROWSER_TARGET_HARD_DENY'
            : inspected.eligibility === 'UNRESOLVED' ? 'BROWSER_TARGET_DNS_UNRESOLVED' : 'BROWSER_TARGET_AUTHORIZATION_REQUIRED';
        } else if (!this.#correlatedPending(origin, value)) {
          // Only requests already inside this binding's inspection/registration phase can supply correlation.
          const registrations = [...this.#registrations].filter(entry => entry.version === version && entry.binding === binding
            && entry.transport === transportOf(origin));
          if (registrations.length) {
            await Promise.all(registrations.map(entry => entry.ready));
            if (this.#closed || this.#needsSync || version !== this.#version || binding !== this.#binding) break;
            const current = this.#network();
            if (!current || current.generation !== ownerGeneration || current.networkPolicyFingerprint !== realm) fail('DOMAIN_UNVERIFIED');
            if (!UUID.test(value.generation ?? '')) fail('BROWSER_TARGET_POLICY_CONFLICT', 'TARGET_OBSERVATION_GENERATION_INVALID');
            if (value.generation !== this.#owner.targetAuthority?.generation) continue;
            if (this.#isDenied({ kind: 'PRIVATE_RESOURCE', origin })) continue;
            if (!metadataMatches() || !snapshotMatches()) {
              this.#failure = 'BROWSER_TARGET_POLICY_CONFLICT'; fail(this.#failure);
            }
          }
          // A transport cannot supply a URL scheme or purpose for a new approval.
          if (!this.#correlatedPending(origin, value)) {
            const browserPurpose = registrations.length > 0 || [...this.#pending.values()].some(pending => pending.expiresAt > this.#now()
              && transportOf(pending.origin) === transportOf(origin));
            // Native already denied this empty snapshot; retain its row without inventing browser authority.
            if (!browserPurpose && inspected.eligibility === 'UNRESOLVED' && addresses.length === 0
                && inspected.addressClasses.length === 0 && inspected.private === false) { this.#ignoreNativeObservation(ignoredKey); continue; }
            this.#failure = 'BROWSER_TARGET_POLICY_CONFLICT'; fail(this.#failure, 'PRIVATE_WITHOUT_BROWSER_PURPOSE');
          }
        }
      }
    }
  }
  async pending(binding) {
    this.#bind(binding); await this.#queue; this.#prune(); await this.observeNetwork();
    const intents = this.capability.status !== 'VERIFIED' ? [] : [...this.#pending.values()].map(value => this.#metadata(value));
    return { binding: copy(this.#binding), capability: this.capability, intents,
      observations: [...this.#observations.values()].map(copy) };
  }

  apply(command) { return this.#update(command, false); }
  reset(command) { return this.#update(command, true); }
  async #update(command, reset) {
    if (reset && command.seq === this.#seq && this.#last?.reset) {
      if (this.#last.reset !== JSON.stringify({ ...command, id: undefined }) || this.capability.status !== 'VERIFIED') fail('DOMAIN_STALE');
      return copy(this.#last.reply);
    }
    this.#bind(command.binding);
    if (reset && (this.#seq === 0 || this.#needsSync)) fail('DOMAIN_STALE');
    if (!Number.isSafeInteger(command.seq) || command.seq < 1 || !UUID.test(command.nonce)) fail('DOMAIN_INVALID');
    const epoch = epochOf(command.epoch), source = managerPolicy(command.targetPolicy, this.#deadline);
    const pins = reset ? new Map() : documentPins(command.documentGrants, source, this.#deadline);
    const denied = reset ? new Set() : denialSnapshot(command.denials);
    if (!OWNER_FIELDS.every(key => source.binding[key] === this.#source.binding[key])) fail('DOMAIN_STALE');
    if (!reset && (!Array.isArray(command.allowlist) || command.allowlist.length > 64)) fail('DOMAIN_INVALID');
    const allowed = reset ? [] : command.allowlist.map(value => documentOrigin(value, true))
      .filter(origin => !denied.has(denyKey({ kind: 'DOCUMENT', origin }))).sort();
    if (new Set(allowed).size !== allowed.length) fail('DOMAIN_INVALID');
    if (command.intentDecision === null ? command.intentId !== null
      : !['ALLOW', 'DENY'].includes(command.intentDecision) || !UUID.test(command.intentId)) fail('DOMAIN_INVALID');
    const fingerprint = JSON.stringify({ reset, binding: this.#binding, seq: command.seq, nonce: command.nonce,
      epoch, intentId: command.intentId, intentDecision: command.intentDecision, allowlist: allowed, targetPolicy: source,
      documentGrants: [...pins.values()], denials: [...denied].sort() });
    if (command.seq === this.#seq && fingerprint === this.#last?.fingerprint) {
      if (this.capability.status !== 'VERIFIED') fail('DOMAIN_UNVERIFIED');
      return copy(this.#last.reply);
    }
    if (command.seq <= this.#seq || BigInt(epoch.permanent) < this.#permanentFloor || this.#epoch && (epoch.bindingId !== this.#epoch.bindingId
        || BigInt(epoch.permanent) < BigInt(this.#epoch.permanent) || BigInt(epoch.session) < BigInt(this.#epoch.session))) fail('DOMAIN_STALE');
    this.#prune();
    if (command.intentId !== null && !this.#pending.has(command.intentId)) {
      if (!this.#stale.has(command.intentId)) fail('DOMAIN_INVALID');
      return this.#serial(() => {
        if (this.capability.status !== 'VERIFIED') fail('DOMAIN_UNVERIFIED');
        return this.#receipt(command, epoch, fingerprint, 'STALE_INTENT');
      });
    }
    const version = ++this.#version;
    this.#ignoredNativeObservations.clear();
    this.#retireRegistrations();
    const newlyDeniedOrigins = [...denied].filter(key => !this.#durableDenied.has(key)).map(key => key.slice(key.indexOf('\0') + 1));
    this.#durableDenied = new Set([...this.#durableDenied, ...denied]);
    this.#allowed = new Set([...this.#allowed].filter(origin => allowed.includes(origin)));
    this.#acknowledged = false;
    return this.#serial(async () => {
      this.#bind(command.binding); this.#prune();
      if (version !== this.#version) fail('DOMAIN_STALE');
      let intent = command.intentId === null ? undefined : this.#pending.get(command.intentId);
      if (command.intentId !== null && !intent) {
        if (!this.#stale.has(command.intentId)) fail('DOMAIN_INVALID');
        this.#acknowledged = true;
        return this.#receipt(command, epoch, fingerprint, 'STALE_INTENT');
      }
      try {
        let grants = new Map(reset ? [] : source.grants.map(grant => [grant.origin, copy(grant)]));
        if (!reset && this.#seq === 0) {
          if (this.#root.source === 'REVIEWED_FLOW' && (!source.realmFingerprint
              || source.realmFingerprint !== this.#owner.capability.networkPolicyFingerprint)) fail('DOMAIN_REALM_CHANGED');
          const root = await this.#inspect(this.#root.origin);
          requireApprovableTarget(root);
          const reviewed = pins.get(root.origin);
          if (this.#root.source === 'REVIEWED_FLOW' && (!reviewed || !equal(reviewed.addresses, root.addresses)
              || reviewed.private !== root.private)) fail('DOMAIN_APPROVAL_REQUIRED');
          this.#rootGrant = { origin: root.origin, addresses: root.addresses, private: root.private };
          grants.set(root.origin, this.#rootGrant);
          pins.set(root.origin, copy(this.#rootGrant));
          this.#remember({ origin: root.origin, kind: 'DOCUMENT', navigation: 'TOP', resourceType: 'document' }, root);
        } else if (!reset && this.#rootGrant && allowed.includes(this.#rootGrant.origin)) {
          grants.set(this.#rootGrant.origin, grants.get(this.#rootGrant.origin) ?? this.#rootGrant);
          pins.set(this.#rootGrant.origin, pins.get(this.#rootGrant.origin) ?? this.#documentPins.get(this.#rootGrant.origin));
        }
        if (intent && command.intentDecision === 'ALLOW') {
          if (this.#isDenied(intent)) fail('DOMAIN_STALE');
          const current = await this.#inspect(intent.origin), grant = intent.kind === 'DOCUMENT' ? pins.get(intent.origin) : grants.get(intent.origin);
          requireApprovableTarget(current);
          if (!grant || !equal(current.addresses, intent.addresses) || !equal(grant.addresses, intent.addresses)
              || grant.private !== current.private || intent.kind === 'DOCUMENT' && !allowed.includes(intent.origin)) {
            this.#discard(intent.intentId); this.#acknowledged = true;
            return this.#receipt(command, epoch, fingerprint, 'STALE_INTENT');
          }
        }
        if (intent && command.intentDecision === 'DENY') {
          if (!this.#denied.has(denyKey(intent)) && this.#denied.size >= 128) fail('DOMAIN_INVALID');
          this.#denied.add(denyKey(intent)); this.#public.delete(intent.origin);
          newlyDeniedOrigins.push(intent.origin);
        }
        if (reset) { this.#public.clear(); this.#rootGrant = undefined; this.#clearPending(); }
        for (const [origin, grant] of this.#public) if (!grants.has(origin)) grants.set(origin, grant);
        const documents = allowed.filter(origin => !this.#isDenied({ kind: 'DOCUMENT', origin }));
        if (documents.some(origin => !grants.has(origin) || !pins.get(origin))) fail('DOMAIN_UNVERIFIED');
        let lifecycle;
        if (reset) {
          const authority = this.#owner.targetAuthority;
          lifecycle = { phase: 'ARM', generation: authority?.generation, revision: authority?.revision };
        } else if (this.#needsSync && this.#seq > 0) {
          const ticket = this.#pendingReset, network = this.#network();
          if (!ticket || ticket.leaseId !== this.#binding.leaseId || ticket.contextId === this.#binding.contextId
              || !this.#retired.has(ticket.contextId) || ticket.ownerGeneration !== network?.generation
              || ticket.fingerprint !== network?.networkPolicyFingerprint) fail('DOMAIN_STALE');
          lifecycle = { phase: 'CUTOVER', generation: ticket.generation, revision: ticket.revision };
        }
        const ack = await this.#commit(source, grants, documents, version, pins, [...new Set(newlyDeniedOrigins)].sort(), lifecycle);
        this.#needsSync = reset;
        this.#durableDenied = denied;
        this.#source = source; this.#epoch = epoch;
        this.#permanentFloor = BigInt(epoch.permanent);
        if (!this.#rootReceipt && this.#rootGrant) this.#rootReceipt = {
          ...copy(this.#rootGrant), port: Number(new URL(this.#rootGrant.origin).port || (this.#rootGrant.origin.startsWith('https:') ? 443 : 80)),
          addressSetFingerprint: targetAddressSetFingerprint(this.#rootGrant.addresses),
          generation: ack.generation, revision: ack.revision ?? ack.binding.revision };
        let status = 'APPLIED';
        if (intent) {
          if (command.intentDecision === 'DENY') {
            // A denied subresource stays blocked without cancelling the independently authorized document.
            if (intent.kind !== 'PRIVATE_RESOURCE') this.#failure = 'BROWSER_TARGET_AUTHORIZATION_REQUIRED';
            this.#discard(intent.intentId);
          }
          else {
            status = await this.#resume(intent) ? 'APPLIED' : 'SYNCED';
            this.#discard(intent.intentId);
          }
        }
        const reply = this.#receipt(command, epoch, fingerprint, status);
        if (reset) {
          this.#last.reset = JSON.stringify({ ...command, id: undefined });
          const network = this.#network();
          this.#pendingReset = Object.freeze({ generation: ack.pendingReset.generation, revision: ack.pendingReset.revision,
            ownerGeneration: network.generation, fingerprint: network.networkPolicyFingerprint,
            leaseId: this.#binding.leaseId, contextId: this.#binding.contextId });
          this.#retired.add(this.#binding.contextId); this.#binding = undefined; this.#epoch = undefined; this.#rebind = true;
        } else {
          this.#pendingReset = undefined;
          this.#prune();
          for (const value of this.#syncHolds) this.#finishSync(value, true);
        }
        return reply;
      } catch (error) {
        const stale = version !== this.#version;
        await this.close();
        if (stale) fail('DOMAIN_STALE');
        fail(/^DOMAIN_[A-Z_]+$/.test(error?.code ?? '') || targetPolicyFailures.includes(error?.code) ? error.code : 'DOMAIN_APPLY_FAILED');
      }
    });
  }

  async #commit(source, grants, documents, version = this.#version, pins = this.#documentPins, revokeOrigins = [], lifecycle) {
    if (!this.#network() || grants.size > 64) fail('DOMAIN_UNVERIFIED');
    for (const origin of documents) {
      const transport = grants.get(origin), document = pins.get(origin);
      if (!transport || !document || !equal(transport.addresses, document.addresses) || transport.private !== document.private) fail('BROWSER_TARGET_POLICY_CONFLICT');
    }
    const dnrGrants = [...grants.values()].filter(grant => !this.#isDenied({ kind: 'PRIVATE_RESOURCE', origin: grant.origin }));
    const affected = new Set([...this.#grants.values()].map(grant => transportOf(grant.origin))
      .filter(transport => !equal(transportGrants(this.#grants, transport), transportGrants(grants, transport))));
    const quiesce = dnrGrants.some(grant => affected.has(transportOf(grant.origin)));
    try {
      if (quiesce) {
        // A new scheme must not borrow another scheme's old transport pins between ACKs.
        await this.#networkPhase(source, grants, dnrGrants.filter(grant => !affected.has(transportOf(grant.origin))), version, revokeOrigins);
      }
      const ack = await this.#networkPhase(source, grants, dnrGrants, version, quiesce ? [] : revokeOrigins, lifecycle);
      if (!equal([...this.#allowed].sort(), [...documents].sort()) || !this.#acknowledged) await this.#diagnostics.run('NATIVE_APPLY', () => this.#native.apply(documents));
      if (version !== this.#version || !this.#network()) fail('DOMAIN_STALE');
      this.#grants = grants; this.#documentPins = pins; this.#allowed = new Set(documents); this.#acknowledged = true;
      return ack;
    } catch (error) { this.#acknowledged = false; this.#needsSync = true; throw error; }
  }

  async #networkPhase(source, grants, dnrGrants, version, revokeOrigins, lifecycle) {
    if (version !== this.#version || this.#closed) fail('DOMAIN_STALE');
    const network = this.#network(), authority = this.#owner.targetAuthority;
    if (!network || authority?.protocol !== 'managed-target-v1'
        || !UUID.test(authority.generation ?? '') || !DECIMAL.test(authority.revision ?? '')) fail('DOMAIN_UNVERIFIED');
    if (lifecycle && (lifecycle.generation !== authority.generation || lifecycle.revision !== authority.revision)) fail('DOMAIN_STALE');
    const revision = String(BigInt(authority.revision) + 1n);
    if (!DECIMAL.test(revision)) fail('DOMAIN_UNVERIFIED');
    const policy = { protocol: 'managed-target-v1', binding: { ...copy(source.binding), revision }, grants: [...grants.values()].map(copy) };
    // DNR denies new handshakes first; native revocation then closes established transports.
    const dnr = await this.#diagnostics.run('GATE_APPLY', () => this.#gate.applyTargetPolicy({ ...policy, grants: dnrGrants.map(copy) }));
    if (version !== this.#version || this.#closed) fail('DOMAIN_STALE');
    const gated = this.#network();
    if (!gated || gated.generation !== network.generation || gated.networkPolicyFingerprint !== network.networkPolicyFingerprint
        || this.#owner.targetAuthority?.revision !== authority.revision
        || this.#owner.targetAuthority?.generation !== authority.generation
        || dnr?.protocol !== 'dnr-target-v1' || dnr.applied !== true || dnr.ownerGeneration !== network.generation
        || dnr.revision !== revision || dnr.binding?.revision !== revision
        || !OWNER_FIELDS.every(key => dnr.binding?.[key] === source.binding[key])) fail('DOMAIN_UNVERIFIED');
    const ack = await this.#diagnostics.run('OWNER_APPLY', () => this.#owner.applyTargetPolicy(policy, { revokeOrigins,
      ...(lifecycle ? { pendingReset: { phase: lifecycle.phase, generation: lifecycle.generation }, expectedRevision: lifecycle.revision } : {}) })), applied = this.#network();
    if (version !== this.#version || this.#closed) fail('DOMAIN_STALE');
    if (!applied || applied.generation !== network.generation || applied.networkPolicyFingerprint !== network.networkPolicyFingerprint
        || ack?.protocol !== 'managed-target-v1' || ack.applied !== true || !UUID.test(ack.generation ?? '')
        || ack.generation !== this.#owner.targetAuthority?.generation || this.#owner.targetAuthority?.revision !== revision
        || !OWNER_FIELDS.every(key => ack.binding?.[key] === source.binding[key])
        || ack.revision !== revision || ack.binding?.revision !== revision
        || ack.networkPolicyFingerprint !== network.networkPolicyFingerprint) fail('DOMAIN_UNVERIFIED');
    if (lifecycle) {
      const receipt = ack.pendingReset;
      if (!receipt || Object.keys(receipt).sort().join(',') !== 'generation,phase,protocol,revision' || receipt.protocol !== pendingResetProtocol
          || receipt.phase !== (lifecycle.phase === 'ARM' ? 'ARMED' : 'CONSUMED')
          || receipt.generation !== (lifecycle.phase === 'ARM' ? ack.generation : lifecycle.generation)
          || receipt.revision !== (lifecycle.phase === 'ARM' ? ack.revision : lifecycle.revision)) fail('DOMAIN_UNVERIFIED');
    } else if (Object.hasOwn(ack, 'pendingReset')) fail('DOMAIN_UNVERIFIED');
    return ack;
  }
  #receipt(command, epoch, fingerprint, status) {
    const reply = { binding: copy(this.#binding), seq: command.seq, nonce: command.nonce, epoch: copy(epoch), status,
      capability: this.capability, ...(this.#rootReceipt && this.#seq === 0 ? { rootAdmission: copy(this.#rootReceipt) } : {}) };
    this.#seq = command.seq; this.#last = { fingerprint, reply: copy(reply) };
    return reply;
  }

  /** Only a native request handle is retained; URL paths, bodies, headers and credentials never enter metadata. */
  async request(native) {
    let origin;
    try { origin = documentOrigin(native.origin, true); } catch { await native.discard?.(); return; }
    if (!['DOCUMENT', 'PRIVATE_RESOURCE'].includes(native.kind) || native.kind === 'DOCUMENT' && !NAVIGATIONS.has(native.navigation)
        || native.resourceType !== null && !RESOURCES.has(native.resourceType) || !native.identity
        || this.#seen.has(native.identity) || this.#closed) { await native.discard?.(); return; }
    const entryVersion = this.#version, entryBinding = this.#binding;
    this.#seen.add(native.identity);
    await this.#queue;
    if (entryBinding && (entryVersion !== this.#version || entryBinding !== this.#binding)) { await native.discard?.(); return; }
    if (this.#needsSync) {
      if (!await this.#holdForSync(native)) { await native.discard?.(); return; }
      await this.#queue;
    }
    if (!this.#network() || !this.#binding || this.#needsSync || this.#isDenied({ ...native, origin })) { await native.discard?.(); return; }
    const version = this.#version, binding = this.#binding;
    const registration = this.#registerInspection(origin, version, binding);
    try {
      let inspected;
      try { inspected = await this.#diagnostics.run('REQUEST_INSPECT', () => this.#inspect(origin)); }
      catch (error) {
        registration.finish();
        if (version === this.#version && binding === this.#binding && !this.#closed && !this.#needsSync) {
          this.#failure = 'BROWSER_TARGET_DNS_UNRESOLVED';
          this.#failureDiagnostic = INSPECT_FAILURE_CODES.has(error?.code) ? error.code : 'UNKNOWN';
        }
        await native.discard?.();
        return;
      }
      const metadata = { origin, kind: native.kind, navigation: native.kind === 'DOCUMENT' ? native.navigation : null,
        resourceType: native.resourceType ?? null };
      if (version !== this.#version || binding !== this.#binding || !this.#network() || this.#needsSync
          || this.#isDenied(metadata) || !native.isCurrent()) { registration.finish(); await native.discard?.(); return; }
      this.#remember(metadata, inspected);
      const resourceGrant = this.#grants.get(origin);
      if (native.kind !== 'DOCUMENT' && resourceGrant && inspected.eligibility === 'APPROVABLE'
          && equal(resourceGrant.addresses, inspected.addresses) && resourceGrant.private === inspected.private) {
        registration.finish();
        if (native.isCurrent()) await native.resume(); else await native.discard?.();
        return;
      }
      const documentGrant = this.#documentPins.get(origin);
      if (native.kind === 'DOCUMENT' && this.#allowed.has(origin) && documentGrant
          && equal(documentGrant.addresses, inspected.addresses) && documentGrant.private === inspected.private
          && inspected.eligibility === 'APPROVABLE') {
        registration.finish();
        if (native.isCurrent()) await native.resume(); else await native.discard?.();
        return;
      }
      if (native.kind !== 'DOCUMENT' && isPublicTarget(inspected)) {
        registration.finish();
        try {
          await this.#serial(async () => {
            if (version !== this.#version || binding !== this.#binding || !this.#network() || this.#needsSync || this.#isDenied(metadata)) fail('DOMAIN_STALE');
            const grant = { origin, addresses: inspected.addresses, private: false };
            if (!equal(this.#grants.get(origin), grant)) {
              const grants = new Map(this.#grants); grants.set(origin, grant);
              try { await this.#commit(this.#source, grants, [...this.#allowed], version); }
              catch (error) { await this.close(); throw error; }
              this.#public.set(origin, grant);
            }
          });
          if (version === this.#version && binding === this.#binding && !this.#needsSync && native.isCurrent()
              && this.#grants.has(origin)) await native.resume(); else await native.discard?.();
        } catch {
          await native.discard?.();
          if (version !== this.#version || binding !== this.#binding || this.#closed) return;
          this.#failure = 'BROWSER_TARGET_LIMIT'; await this.close();
        }
        return;
      }
      if (this.#mode === 'UNATTENDED') {
        registration.finish();
        this.#failure = inspected.eligibility === 'HARD_DENY' ? 'BROWSER_TARGET_HARD_DENY'
          : inspected.eligibility === 'UNRESOLVED' ? 'BROWSER_TARGET_DNS_UNRESOLVED' : 'BROWSER_TARGET_AUTHORIZATION_REQUIRED';
        await native.discard?.(); return;
      }
      if (inspected.eligibility !== 'APPROVABLE') { this.#addPending(metadata, inspected); registration.finish(); await native.discard?.(); return; }
      return new Promise(resolve => {
        const value = this.#addPending(metadata, inspected);
        if (!value || value.continuations.length >= 32) { void Promise.resolve(native.discard?.()).finally(resolve); return; }
        value.continuations.push({ native, resolve, done: false });
      });
    } finally {
      // Registration ends before the returned approval-held Promise is adopted.
      registration.finish();
    }
  }

  #remember(metadata, inspected) {
    if (inspected.eligibility !== 'APPROVABLE' || !inspected.addresses.length) return;
    const key = `${metadata.kind}\0${metadata.origin}`;
    if (this.#observations.get(key)?.addressSetFingerprint === inspected.addressSetFingerprint
        || !this.#observations.has(key) && this.#observations.size >= 128) return;
    this.#observations.set(key, { ...metadata,
      kind: metadata.kind === 'DOCUMENT' ? 'DOCUMENT' : inspected.private ? 'PRIVATE_RESOURCE' : 'PUBLIC_RESOURCE',
      addresses: copy(inspected.addresses), port: inspected.port,
      addressSetFingerprint: inspected.addressSetFingerprint, private: inspected.private,
      generation: this.#owner.capability.generation,
      observedAt: this.#now(), expiresAt: this.#deadline });
  }
  #addPending(metadata, inspected) {
    this.#prune();
    const key = pendingKey({ ...metadata, ...inspected });
    if (this.#isDenied(metadata)) return;
    if (this.#keys.has(key)) return this.#pending.get(this.#keys.get(key));
    if (this.#pending.size >= 32 || this.#pending.size + this.#stale.size >= 256) { this.#failure = 'BROWSER_TARGET_LIMIT'; return; }
    // Reserve one second for cross-host clock skew within the manager's 60s ceiling.
    // Larger skew still fails closed; this is not clock synchronization.
    const intentId = randomUUID(), expiresAt = Math.min(this.#deadline, this.#now() + 59_000);
    const value = { ...metadata, addresses: copy(inspected.addresses), port: inspected.port,
      addressSetFingerprint: inspected.addressSetFingerprint, eligibility: inspected.eligibility, private: inspected.private,
      generation: this.#owner.capability.generation, intentId, observedAt: this.#now(), expiresAt, continuations: [], key };
    value.timer = setTimeout(() => { this.#failure = 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'; this.#discard(intentId); }, Math.max(1, expiresAt - this.#now())); value.timer.unref?.();
    this.#pending.set(intentId, value); this.#keys.set(key, intentId); return value;
  }
  #metadata(value) {
    const { intentId, origin, kind, navigation, resourceType, addresses, port, addressSetFingerprint, eligibility, private: privateTarget, generation, observedAt, expiresAt } = value;
    return copy({ intentId, origin, kind, navigation, resourceType, addresses, port, addressSetFingerprint,
      eligibility, private: privateTarget, generation, observedAt, expiresAt });
  }
  #prune() {
    for (const value of this.#syncHolds) {
      if (value.expiresAt <= this.#now()) {
        this.#failure = 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'; this.#finishSync(value, false);
      } else if (value.native && !value.native.isCurrent()) this.#finishSync(value, false);
    }
    for (const value of this.#pending.values()) {
      if (value.expiresAt <= this.#now()) { this.#failure = 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'; this.#discard(value.intentId); }
      else if (value.continuations.length && value.continuations.every(item => item.done || !item.native.isCurrent())) this.#discard(value.intentId);
    }
  }
  async #resume(value) {
    let dispatched = false;
    for (const item of value.continuations) {
      if (item.done) continue;
      if (value.expiresAt <= this.#now() || !item.native.isCurrent() || item.native.canResume?.() === false) continue;
      item.done = true;
      try { if (await item.native.resume() !== false) dispatched = true; } catch { /* The original request was cancelled; do not replay it. */ }
      finally { item.resolve(); }
    }
    return dispatched;
  }
  #discard(id) {
    const value = this.#pending.get(id); if (!value) return;
    clearTimeout(value.timer); this.#pending.delete(id); this.#keys.delete(value.key); this.#stale.add(id);
    for (const item of value.continuations) if (!item.done) {
      item.done = true; void Promise.resolve().then(() => item.native.discard?.()).catch(() => {}).finally(item.resolve);
    }
    if (!this.#pending.size) { for (const resolve of this.#waiters) resolve(); this.#waiters.clear(); }
  }
  #clearPending() { for (const id of this.#pending.keys()) this.#discard(id); }
  async release() {
    await this.#queue;
    if (this.#closed || this.#binding || !this.#rebind || this.#grants.size || this.#allowed.size
        || !this.#acknowledged || !this.#last?.reset) fail('DOMAIN_INVALID');
  }
  close() {
    if (this.#closePromise) return this.#closePromise;
    this.#closed = true; ++this.#version; this.#retireRegistrations(); this.#acknowledged = false; this.#pendingReset = undefined; this.#allowed.clear(); this.#grants.clear();
    for (const value of this.#syncHolds) this.#finishSync(value, false);
    this.#clearPending();
    this.#closePromise = Promise.allSettled([this.#native.close(), this.#owner.close(), this.#gate?.close()]).then(results => {
      if (results.some(value => value.status === 'rejected')) fail('DOMAIN_CLEANUP_PARTIAL');
    });
    return this.#closePromise;
  }
}
