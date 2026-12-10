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
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { createBrowserDnsResolver, normalizeBrowserDnsPolicy } from './browser-egress-dns.mjs';
import { egressFailure, readNativeTargetCapabilities, targetCommandTimeout } from './browser-egress.mjs';
import { normalizeTargetAddresses, normalizeTargetOrigin, normalizeTargetPolicy, pendingResetProtocol,
  targetAddressSetFingerprint, validateInspectTarget } from './egress-target-policy.mjs';
import { createTargetCommandQueue } from './target-command-queue.mjs';

const protocol = 'managed-target-v1';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const lineLimit = 98_304; // Includes the newline in the Go scanner's limit.
const rejected = () => egressFailure('BROWSER_EGRESS_TARGET_REJECTED');
const unconfirmed = () => egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED');
const closed = () => egressFailure('BROWSER_EGRESS_CLOSED');
const cleanupFailed = () => egressFailure('BROWSER_EGRESS_CLEANUP_FAILED');

function bounded(operation, ms, failure) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(failure()), ms); });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

// Only one command is in flight. Unsolicited or oversized output cannot become another reply.
async function readReply(iterator) {
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await iterator.next();
    if (done || (size += value.length) > lineLimit) throw unconfirmed();
    chunks.push(value);
    const newline = value.indexOf(10);
    if (newline < 0) continue;
    if (newline !== value.length - 1) throw unconfirmed();
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  }
}

async function trustedExecutable(binary) {
  try {
    if (typeof binary !== 'string' || !isAbsolute(binary)) throw new Error();
    if (process.platform === 'win32') {
      const { readWindowsFiles } = await import('./windows-file-trust.mjs');
      await readWindowsFiles([{ path: binary, operation: 'executable' }]);
      return binary;
    }
    const path = await realpath(binary);
    const info = await stat(path);
    if (!info.isFile() || info.mode & 0o022 || ![0, process.getuid()].includes(info.uid)) throw new Error();
    return path;
  } catch { throw egressFailure('BROWSER_EGRESS_PROXY_MISSING'); }
}

function endpoint(reply) {
  if (reply?.type !== 'browserProxy' || reply.protocol !== protocol || !Number.isInteger(reply.port)
      || reply.port < 1 || reply.port > 65535 || reply.username !== 'hertzbeat' || typeof reply.password !== 'string'
      || !/^[A-Z2-7]{26,128}$/.test(reply.password)) throw unconfirmed();
  const credentials = { server: `http://127.0.0.1:${reply.port}`, username: reply.username, password: reply.password };
  const redact = () => 'Browser proxy credentials [redacted]';
  return Object.freeze(Object.defineProperties(credentials, { toJSON: { value: redact }, [inspect.custom]: { value: redact } }));
}

function withLocalProtection(policy, capabilities) {
  const protectedAddresses = [...new Set([...policy.protectedAddresses, ...capabilities.protectedLocalAddresses])];
  return normalizeTargetPolicy({ ...policy, protectedAddresses });
}

function applyOptions(options, policy) {
  if (Object.getPrototypeOf(options) !== Object.prototype
      || Object.keys(options).some(key => !['revokeOrigins', 'pendingReset', 'expectedRevision'].includes(key))
      || Object.hasOwn(options, 'revokeOrigins') && (!Array.isArray(options.revokeOrigins) || options.revokeOrigins.length > 64)) throw rejected();
  const revokeOrigins = Object.freeze([...new Set((options.revokeOrigins ?? []).map(normalizeTargetOrigin))].sort());
  if (!Object.hasOwn(options, 'pendingReset')) {
    if (Object.hasOwn(options, 'expectedRevision')) throw rejected();
    return { revokeOrigins };
  }
  const { pendingReset, expectedRevision } = options;
  if (!pendingReset || Object.keys(pendingReset).sort().join(',') !== 'generation,phase'
      || !['ARM', 'CUTOVER'].includes(pendingReset.phase) || typeof pendingReset.generation !== 'string' || !uuid.test(pendingReset.generation)
      || typeof expectedRevision !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(expectedRevision)
      || policy.binding.revision !== String(BigInt(expectedRevision) + 1n)
      || pendingReset.phase === 'ARM' && (expectedRevision === '0' || policy.grants.length)) throw rejected();
  return { revokeOrigins, expectedRevision, pendingReset: { phase: pendingReset.phase, generation: pendingReset.generation } };
}

function resetReceipt(reply, pendingReset, expectedRevision) {
  if (!pendingReset) {
    if (Object.hasOwn(reply, 'pendingReset')) throw unconfirmed();
    return;
  }
  const armed = pendingReset.phase === 'ARM';
  const expected = { protocol: pendingResetProtocol, phase: armed ? 'ARMED' : 'CONSUMED',
    generation: armed ? reply.generation : pendingReset.generation, revision: armed ? reply.revision : expectedRevision };
  if (!isDeepStrictEqual(reply.pendingReset, expected)) throw unconfirmed();
  return Object.freeze(reply.pendingReset);
}

function pendingObservation(value) {
  const { intentId, origin, kind, navigation, resourceType, port, eligibility, observedAt, expiresAt, generation } = value;
  const addresses = normalizeTargetAddresses(value.addresses);
  if (typeof intentId !== 'string' || !uuid.test(intentId) || typeof generation !== 'string' || !uuid.test(generation)
      || kind !== 'PRIVATE_RESOURCE' || navigation !== null || resourceType !== null || origin !== normalizeTargetOrigin(origin)
      || port !== Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80))
      || !isDeepStrictEqual(addresses, value.addresses) || value.addressSetFingerprint !== targetAddressSetFingerprint(addresses)
      || typeof value.private !== 'boolean' || !['APPROVABLE', 'HARD_DENY', 'UNRESOLVED'].includes(eligibility)
      || (eligibility === 'UNRESOLVED') !== (addresses.length === 0) || !Number.isSafeInteger(observedAt)
      || !Number.isSafeInteger(expiresAt) || observedAt >= expiresAt) throw unconfirmed();
  return { intentId, origin, kind, navigation, resourceType, addresses, port, addressSetFingerprint: value.addressSetFingerprint,
    eligibility, observedAt, expiresAt, generation, private: value.private };
}

class BrowserStdioProxy {
  #policy; #authority; #identity; #credentials; #dns; #native; #capabilityRead;
  #child; #output; #exited; #rootTimer; #closing; #onFailure;
  #operations = createTargetCommandQueue({ error: egressFailure, onExpired: () => this.#lost() });

  static async open({ binary, targetPolicy, register, onFailure }) {
    if (onFailure !== undefined && typeof onFailure !== 'function') throw rejected();
    const owner = new BrowserStdioProxy();
    owner.#onFailure = onFailure;
    try {
      register?.(owner);
      await owner.#start(binary, targetPolicy);
      return owner;
    } catch (error) {
      await owner.close();
      if (['BROWSER_EGRESS_CLOSED', 'BROWSER_EGRESS_PROXY_MISSING', 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED',
        'BROWSER_EGRESS_TARGET_REJECTED', 'BROWSER_EGRESS_TARGET_UNCONFIRMED',
        'BROWSER_DNS_PROBE_FAILED', 'BROWSER_DNS_START_FAILED'].includes(error?.code)) throw egressFailure(error.code);
      throw unconfirmed();
    }
  }

  #checkLive() {
    if (this.#closing) throw closed();
    if (this.#policy.binding.expiresAt <= Date.now()) throw unconfirmed();
  }
  #armDeadline() {
    clearTimeout(this.#rootTimer);
    this.#rootTimer = setTimeout(() => this.#lost(), Math.max(1, this.#policy.binding.expiresAt - Date.now()));
  }
  async #start(binary, snapshot) {
    try {
      this.#policy = normalizeTargetPolicy({ ...snapshot, dns: normalizeBrowserDnsPolicy(snapshot.dns) });
      if (this.#policy.binding.revision !== '0' || this.#policy.grants.length) throw rejected();
    } catch { throw rejected(); }
    this.#checkLive();
    this.#armDeadline();
    const path = await trustedExecutable(binary);
    this.#checkLive();
    this.#capabilityRead = readNativeTargetCapabilities(path);
    this.#native = await this.#capabilityRead;
    this.#checkLive();
    try { this.#policy = withLocalProtection(this.#policy, this.#native); } catch { throw rejected(); }
    this.#dns = createBrowserDnsResolver({ policy: this.#policy.dns, binding: this.#policy.binding,
      rootDeadline: this.#policy.binding.expiresAt, onFailure: () => this.#lost() });
    // Probe before spawning. The native child requires its first command within two seconds.
    await this.#dns.probe();
    this.#checkLive();
    const env = process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
    const child = spawn(path, ['--browser-stdio'], { cwd: dirname(path), env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.#child = child;
    this.#exited = new Promise(resolve => child.once('close', resolve));
    const lost = () => this.#lost();
    child.once('error', lost);
    child.once('exit', lost);
    child.stdin.on('error', lost);
    child.stdin.once('close', lost);
    child.stdout.on('error', lost);
    child.stdout.once('end', lost);
    child.stdout.once('close', lost);
    this.#output = child.stdout[Symbol.asyncIterator]();
    const credentials = endpoint(await this.#receive('start', this.#policy.binding.expiresAt));
    await this.#apply(this.#policy, { revokeOrigins: [] });
    this.#checkLive();
    this.#identity = Object.freeze({ generation: this.#authority.generation, networkRealmSha256: this.#native.networkRealmSha256 });
    this.#credentials = credentials;
  }

  async #receive(type, expiresAt) {
    try {
      const timeout = targetCommandTimeout(type, expiresAt);
      return await bounded(readReply(this.#output), timeout, unconfirmed);
    } catch { throw unconfirmed(); }
  }
  async #command(command, expiresAt) {
    this.#checkLive();
    const id = randomUUID();
    const line = JSON.stringify({ ...command, id }) + '\n';
    if (Buffer.byteLength(line) > lineLimit) throw rejected();
    this.#child.stdin.write(line);
    const reply = await this.#receive(command.type, expiresAt);
    this.#checkLive();
    if (Date.now() >= expiresAt || reply?.id !== id || reply.protocol !== protocol || reply.networkRealmSha256 !== this.#native.networkRealmSha256
        || Object.hasOwn(reply, 'error')) throw unconfirmed();
    return reply;
  }
  async #apply(policy, { revokeOrigins, pendingReset, expectedRevision = this.#authority?.revision ?? '0' }) {
    const reply = await this.#command({ type: 'apply', policy, resolverAddress: this.#dns.address,
      expectedRevision, revokeOrigins, ...(pendingReset ? { pendingReset } : {}) }, policy.binding.expiresAt);
    this.#checkLive();
    if (Date.now() >= policy.binding.expiresAt || reply.applied !== true || !isDeepStrictEqual(reply.binding, policy.binding) || reply.revision !== policy.binding.revision
        || typeof reply.generation !== 'string' || !uuid.test(reply.generation) || reply.generation === this.#authority?.generation
        || typeof reply.authorityFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(reply.authorityFingerprint)
        || !isDeepStrictEqual(reply.closedOrigins, revokeOrigins)) throw unconfirmed();
    const receipt = resetReceipt(reply, pendingReset, expectedRevision);
    this.#authority = Object.freeze({ protocol, revision: reply.revision, generation: reply.generation, authorityFingerprint: reply.authorityFingerprint });
    this.#policy = policy;
    this.#armDeadline();
    return Object.freeze({ ...this.#authority, binding: policy.binding, applied: true, closedOrigins: Object.freeze(reply.closedOrigins),
      networkPolicyFingerprint: reply.networkRealmSha256, ...(receipt ? { pendingReset: receipt } : {}) });
  }

  get targetAuthority() {
    if (!this.#closing && this.#credentials && Date.now() < this.#policy.binding.expiresAt) return this.#authority;
  }
  get proxyIdentity() {
    if (this.targetAuthority) return this.#identity;
  }
  get pendingResetProtocol() {
    if (this.targetAuthority) return this.#native.pendingResetProtocol;
  }
  proxyCredentials() {
    if (!this.targetAuthority) throw closed();
    return this.#credentials;
  }
  async inspectTarget(value) {
    if (!this.targetAuthority) throw closed();
    let origin;
    try { origin = normalizeTargetOrigin(value); } catch { throw rejected(); }
    return this.#query({ type: 'inspect', origin }, reply => {
      const target = validateInspectTarget(reply.target);
      if (target.origin !== origin || target.generation !== this.#authority.generation) throw unconfirmed();
      const { port, eligibility, addresses, addressClasses, addressSetFingerprint, generation } = target;
      if (eligibility === 'APPROVABLE' && (!addresses.length || addressClasses.includes('HARD_DENY')
          || target.private !== addressClasses.includes('PRIVATE'))) throw unconfirmed();
      return { origin, port, eligibility, private: target.private, addresses, addressClasses, addressSetFingerprint, generation };
    });
  }
  async pendingTargets() {
    if (!this.targetAuthority) throw closed();
    return this.#query({ type: 'pending' }, reply => {
      if (!Array.isArray(reply.targets) || reply.targets.length > 32) throw unconfirmed();
      const now = Date.now();
      return reply.targets.map(pendingObservation).filter(target => target.generation === this.#authority.generation && target.expiresAt > now);
    });
  }
  #query(command, read) {
    const deadline = () => this.#policy.binding.expiresAt;
    return this.#operations.run(async () => {
      try {
        const reply = await this.#command(command, deadline());
        this.#checkLive();
        return read(reply);
      } catch { this.#lost(); throw unconfirmed(); }
    }, deadline(), deadline);
  }
  async applyTargetPolicy(snapshot, options = {}) {
    if (!this.targetAuthority) throw closed();
    let next, update;
    try {
      update = applyOptions(options, snapshot);
      const { dns, protectedAddresses, binding } = this.#policy;
      if (Object.hasOwn(snapshot, 'dns') && !isDeepStrictEqual(normalizeBrowserDnsPolicy(snapshot.dns), dns)) throw rejected();
      next = withLocalProtection(normalizeTargetPolicy({ protectedAddresses, ...snapshot, dns }), this.#native);
      if (!isDeepStrictEqual(next.protectedAddresses, protectedAddresses) || !isDeepStrictEqual(
        { ...next.binding, revision: binding.revision, expiresAt: binding.expiresAt }, binding)) throw rejected();
    } catch { throw rejected(); }
    const deadline = () => this.#policy.binding.expiresAt;
    return this.#operations.run(async () => {
      if (next.binding.expiresAt > deadline() || BigInt(next.binding.revision) !== BigInt(this.#authority.revision) + 1n
          || update.pendingReset && (this.pendingResetProtocol !== pendingResetProtocol || update.expectedRevision !== this.#authority.revision
            || update.pendingReset.generation !== this.#authority.generation))
        throw egressFailure('BROWSER_EGRESS_TARGET_STALE');
      try { return await this.#apply(next, update); }
      catch { this.#lost(); throw unconfirmed(); }
    }, Math.min(deadline(), next.binding.expiresAt), deadline);
  }

  #lost() {
    if (this.#closing) return;
    const reason = unconfirmed();
    void this.#finish(reason).catch(() => {});
    try { Promise.resolve(this.#onFailure?.(reason)).catch(() => {}); } catch { /* Retirement already started. */ }
  }
  close() { return this.#finish(closed()); }
  #finish(reason) {
    if (this.#closing) return this.#closing;
    this.#credentials = undefined;
    clearTimeout(this.#rootTimer);
    this.#operations.close(reason);
    this.#closing = Promise.resolve().then(async () => {
      const dnsClosed = this.#dns?.close();
      const child = this.#child;
      let killTimer;
      try {
        if (child) {
          child.stdin.end();
          killTimer = setTimeout(() => child.kill('SIGKILL'), 500);
          await bounded(this.#exited, 2000, cleanupFailed);
        }
      } finally {
        clearTimeout(killTimer);
        child?.stdin.destroy();
        child?.stdout.destroy();
        if (this.#capabilityRead) await bounded(this.#capabilityRead.catch(() => {}), 2000, cleanupFailed);
        if (dnsClosed && (await dnsClosed).status !== 'COMPLETE') throw cleanupFailed();
      }
    });
    return this.#closing;
  }
}

/** A private proxy endpoint and native target receipts; browser-wide network enforcement has a separate owner. */
export const openBrowserStdioProxy = BrowserStdioProxy.open;
