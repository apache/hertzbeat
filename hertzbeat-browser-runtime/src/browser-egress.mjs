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
import { createTargetCommandQueue } from './target-command-queue.mjs';
import { constants } from 'node:fs';
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createBrowserDnsBudget, createBrowserDnsResolver, describeBrowserDnsPolicy, normalizeBrowserDnsPolicy } from './browser-egress-dns.mjs';
import { normalizeTargetAddress, normalizeTargetOrigin, normalizeTargetPolicy, pendingResetProtocol, readExecutorTargetConfig, validateInspectTarget } from './egress-target-policy.mjs';
import { browserRequestPolicyDescriptor } from './browser-request-policy.mjs';
import { targetGateArtifact, provisionTargetGate, describeTargetGateRuntime, createTargetGateFeatureGuard } from './target-gate-artifact.mjs';

const runFile = promisify(execFile);
const nativeProtocol = 'managed-target-v1';

export async function readNativeTargetCapabilities(binary) {
  try {
    const { stdout } = await runFile(binary, ['--capabilities'], { timeout: 1500, maxBuffer: 32768,
      env: { PATH: '/usr/bin:/bin' } });
    const value = JSON.parse(stdout);
    if (value.protocol !== nativeProtocol || value.profile !== 'target-bound-v1' || value.pendingResetProtocol !== pendingResetProtocol || !/^[a-f0-9]{64}$/.test(value.moduleSha256) || !/^[a-f0-9]{64}$/.test(value.networkRealmSha256) ||
        !Array.isArray(value.protectedLocalAddresses) || value.protectedLocalAddresses.length > 256) throw new Error();
    return Object.freeze({ protocol: nativeProtocol, profile: value.profile, pendingResetProtocol, moduleSha256: value.moduleSha256, networkRealmSha256: value.networkRealmSha256,
      protectedLocalAddresses: Object.freeze([...new Set(value.protectedLocalAddresses.map(normalizeTargetAddress))].sort()) });
  } catch { throw egressFailure('BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED'); }
}

export const browserEgressPolicies = Object.freeze({
  PolicyTestPageEnabled: false,
  ExtensionSettings: Object.freeze({ '*': Object.freeze({ installation_mode: 'blocked' }),
    [targetGateArtifact.extensionId]: Object.freeze({ installation_mode: 'allowed' }) }),
  ExtensionInstallBlocklist: Object.freeze(['*']),
  URLBlocklist: Object.freeze([
    '*',
    'file://*',
    'filesystem://*',
    'data:*',
    'blob:*',
    'javascript:*',
    'chrome://*',
    'chrome-untrusted://*',
    'chrome-extension://*',
    'devtools://*',
  ]),
  URLAllowlist: Object.freeze(['chrome://policy', 'chrome://sandbox']),
});

export const browserEgressReservedRanges = Object.freeze([
  '0.0.0.0/8',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '240.0.0.0/4',
  '64:ff9b:1::/48',
  '100::/64',
  '2001::/23',
  '2001:db8::/32',
  '3fff::/20',
  '5f00::/16',
  'fec0::/10',
]);

export const egressFailure = (code) => Object.assign(new Error(code), { code });
const owners = new WeakSet();
const wrapper = fileURLToPath(new URL('../scripts/browser-egress.sh', import.meta.url));
const fail = () => {
  throw egressFailure('BROWSER_EGRESS_CONFIGURATION_INVALID');
};

export async function withEgressVerificationDeadline(action, cancel, timeoutMs = 4500) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(action),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try {
            Promise.resolve(cancel()).catch(() => {});
          } catch {
            /* Still settle the verification. */
          }
          reject(egressFailure('BROWSER_EGRESS_UNVERIFIED'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function browserEgressMode(environment) {
  const mode = environment.HERTZBEAT_BROWSER_EGRESS_MODE || 'disabled';
  if (!['disabled', 'namespace', 'chromium-proxy'].includes(mode)) fail();
  return mode;
}

async function executable(path) {
  try {
    const canonical = await realpath(path),
      info = await lstat(canonical);
    await access(canonical, constants.X_OK);
    if (!info.isFile() || info.mode & 0o022 || ![0, process.getuid()].includes(info.uid)) return;
    return canonical;
  } catch {
    return undefined;
  }
}

async function nativeChromium(path) {
  const canonical = await executable(path);
  if (!canonical) return undefined;
  const file = await open(canonical, 'r');
  const magic = Buffer.alloc(4);
  try {
    await file.read(magic, 0, 4, 0);
  } finally {
    await file.close();
  }
  if (magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return canonical;
  // Debian's shell launcher imports machine-wide shell snippets; use its installed native binary instead.
  if (canonical === '/usr/bin/chromium') return nativeChromium('/usr/lib/chromium/chromium');
  return undefined;
}

/** Operator executables only; these paths are never accepted from a workspace command. */
export async function checkBrowserEgressDependencies(environment, { platform = process.platform } = {}) {
  if (platform !== 'linux' || process.getuid?.() === 0)
    throw egressFailure('BROWSER_EGRESS_UNSUPPORTED_PLATFORM');
  const binary = environment.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY;
  if (binary && (!isAbsolute(binary) || binary.includes('\0'))) fail();
  const smokescreen = binary && (await executable(binary));
  if (!smokescreen) throw egressFailure('BROWSER_EGRESS_PROXY_MISSING');
  const tools = { smokescreen };
  for (const name of [
    'unshare',
    'setpriv',
    'ip',
    'socat',
    'mount',
    'pivot_root',
    'umount',
    'chroot',
    'sh',
    'mkdir',
    'touch',
    'ln',
    'rmdir',
  ]) {
    for (const path of ['/usr/bin', '/usr/sbin', '/bin', '/sbin']) {
      tools[name] ??= await executable(join(path, name));
    }
    if (!tools[name] || !tools[name].startsWith('/usr/')) throw egressFailure('BROWSER_EGRESS_TOOL_MISSING');
  }
  return tools;
}

export async function privatePath(path, directory) {
  if (!isAbsolute(path ?? '') || (await realpath(path).catch(() => '')) !== path) fail();
  const info = await lstat(path);
  if (
    info.uid !== process.getuid() ||
    info.mode & 0o077 ||
    info.isSymbolicLink() ||
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
  )
    fail();
  return path;
}

export async function checkBrowserEgressPolicyDirectory(path) {
  await privatePath(path, true);
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(path);
  if (files.length !== 1 || !files[0].endsWith('.json')) fail();
  const file = join(path, files[0]);
  await privatePath(file, false);
  const text = await readFile(file, 'utf8');
  if (text.length > 131072) fail();
  let policy;
  try {
    policy = JSON.parse(text);
  } catch {
    fail();
  }
  if (
    JSON.stringify(Object.keys(policy).sort()) !== JSON.stringify(Object.keys(browserEgressPolicies).sort()) ||
    policy.PolicyTestPageEnabled !== false ||
    policy.ExtensionSettings?.['*']?.installation_mode !== 'blocked' ||
    policy.ExtensionSettings?.[targetGateArtifact.extensionId]?.installation_mode !== 'allowed' ||
    JSON.stringify(Object.keys(policy.ExtensionSettings ?? {}).sort()) !== JSON.stringify(['*', targetGateArtifact.extensionId].sort()) ||
    Object.values(policy.ExtensionSettings).some(value => JSON.stringify(Object.keys(value)) !== JSON.stringify(['installation_mode'])) ||
    !Array.isArray(policy.ExtensionInstallBlocklist) ||
    JSON.stringify(policy.ExtensionInstallBlocklist) !== JSON.stringify(['*'])
  )
    fail();
  for (const key of ['URLBlocklist', 'URLAllowlist']) {
    if (
      !Array.isArray(policy[key]) ||
      browserEgressPolicies[key].some((value) => !policy[key].includes(value))
    )
      fail();
  }
  for (const value of policy.URLAllowlist) {
    if (browserEgressPolicies.URLAllowlist.includes(value)) continue;
    try {
      const canonical = normalizeTargetOrigin(value.replace(/^(https?:\/\/)\./, '$1'));
      const url = new URL(canonical);
      const expected = `${url.protocol}//${url.hostname.startsWith('[') ? '' : '.'}${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
      if (value !== expected) fail();
    } catch { fail(); }
  }
}

// The outer inspection allows bounded transport overhead, never a later root expiry.
export function targetCommandTimeout(type, expiresAt, now = Date.now()) {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) throw egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED');
  return Math.min(type === 'inspect' ? 5500 : 4000, expiresAt - now);
}

class BrowserEgress {
  #directory;
  #server;
  #socket;
  #closed = false;
  #closing;
  #ready;
  #resolveReady;
  #rejectReady;
  #closedReceipt;
  #resolveClosed;
  #verified = false;
  #browser;
  #generation = randomUUID();
  #config;
  #prepared = Promise.resolve();
  #finishPreparing;
  #fingerprint;
  #stage = 'UNVERIFIED';
  #tools;
  #connections = new Set();
  #dnsResolvers = new Set();
  #dns;
  #targetPolicy;
  #nativeState;
  #nativeReady;
  #resolveNative;
  #rejectNative;
  #commands = new Map();
  #targetOperations = createTargetCommandQueue({ error: egressFailure, onExpired: () => { void this.close().catch(() => {}); } });
  #targetDnsConfigured = false;
  #targetDnsReady = false;
  #dnsBudget = createBrowserDnsBudget();
  #nativeNetworkSignature;
  #pendingResetProtocol;
  #targetGate;
  #launchFeatures = createTargetGateFeatureGuard();
  constructor() {
    owners.add(this);
    this.#ready = new Promise((resolve, reject) => {
      this.#resolveReady = resolve;
      this.#rejectReady = reject;
    });
    this.#ready.catch(() => {});
    this.#nativeReady = new Promise((resolve, reject) => { this.#resolveNative = resolve; this.#rejectNative = reject; });
    this.#nativeReady.catch(() => {});
    this.#closedReceipt = new Promise((resolve) => {
      this.#resolveClosed = resolve;
    });
  }
  [inspect.custom]() {
    return 'BrowserEgress [private configuration redacted]';
  }
  toJSON() {
    return this.capability;
  }
  get diagnosticCode() {
    return `BROWSER_EGRESS_${this.#stage}`;
  }
  get targetAuthority() {
    return !this.#closed && this.#nativeState ? Object.freeze({ protocol: nativeProtocol, ...this.#nativeState }) : undefined;
  }
  get pendingResetProtocol() { return this.#closed ? undefined : this.#pendingResetProtocol; }
  get persistentProfile() {
    if (this.#closed || !this.#config) throw egressFailure('BROWSER_EGRESS_REQUIRED');
    return this.#targetGate.profilePlaceholder;
  }
  get targetGate() {
    if (this.#closed || !this.#config) throw egressFailure('BROWSER_EGRESS_REQUIRED');
    return this.#targetGate;
  }
  get capability() {
    const verified = this.#verified && !this.#closed && this.#launchFeatures.ready;
    return Object.freeze({
      provider: 'linux-namespace-smokescreen',
      mode: 'namespace',
      generation: this.#generation,
      protocol: nativeProtocol,
      profile: 'target-bound-v1',
      targetDnsConfigured: this.#targetDnsConfigured,
      targetDnsReady: this.#targetDnsReady,
      ...(this.#fingerprint ? { networkPolicyFingerprint: this.#fingerprint } : {}),
      status: verified ? 'VERIFIED' : 'UNVERIFIED',
      reasonCode: this.#closed
        ? 'BROWSER_EGRESS_CLOSED'
        : verified
          ? 'BROWSER_EGRESS_READY'
          : 'BROWSER_EGRESS_UNVERIFIED',
    });
  }
  get launchOptions() {
    if (this.#closed || !this.#config) throw egressFailure('BROWSER_EGRESS_REQUIRED');
    return {
      executablePath: wrapper,
      env: {
        HERTZBEAT_BROWSER_EGRESS_NODE: process.execPath,
        HERTZBEAT_BROWSER_EGRESS_UNSHARE: this.#tools.unshare,
        HERTZBEAT_BROWSER_EGRESS_SETPRIV: this.#tools.setpriv,
        HERTZBEAT_BROWSER_EGRESS_CONFIG: this.#config,
      },
    };
  }
  async prepare(environment, { desktop, policyDirectory, probeOnly, targetPolicy }) {
    this.#prepared = new Promise((resolve) => {
      this.#finishPreparing = resolve;
    });
    try {
      await this.#allocate(environment, { desktop, policyDirectory, probeOnly, targetPolicy });
    } finally {
      this.#finishPreparing();
    }
  }
  async #allocate(environment, { desktop, policyDirectory, probeOnly, targetPolicy }) {
    if (this.#closed) throw egressFailure('BROWSER_EGRESS_CLOSED');
    const tools = await checkBrowserEgressDependencies(environment);
    this.#tools = tools;
    const proxyInfo = await lstat(tools.smokescreen);
    if (proxyInfo.size > 67108864) fail();
    const binaryHash = createHash('sha256')
      .update(await readFile(tools.smokescreen))
      .digest('hex');
    const capabilities = await readNativeTargetCapabilities(tools.smokescreen);
    this.#pendingResetProtocol = capabilities.pendingResetProtocol;
    this.#nativeNetworkSignature = capabilities.networkRealmSha256;
    const configPath = environment.HERTZBEAT_BROWSER_EGRESS_CONFIG;
    let executorConfig;
    if (configPath !== undefined) {
      executorConfig = await readExecutorTargetConfig(configPath);
      this.#targetDnsConfigured = true;
    } else if (probeOnly !== true) throw egressFailure('BROWSER_EGRESS_OPERATOR_CONFIG_REQUIRED');
    if (probeOnly === true && targetPolicy === undefined) targetPolicy = {
      protocol: nativeProtocol,
      binding: { principal: 'runtime-probe', workspace: 'local-probe', rootFlowId: randomUUID(), targetId: randomUUID(),
        collectorZone: 'runtime-probe', browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 15000 },
      grants: [],
    };
    if (!targetPolicy) throw egressFailure('BROWSER_EGRESS_TARGET_BINDING_REQUIRED');
    const initial = normalizeTargetPolicy({ ...targetPolicy, binding: { ...targetPolicy.binding, revision: '0' },
      protectedAddresses: executorConfig?.protectedAddresses ?? [],
      dns: executorConfig?.dns ?? { version: 'owner-doh-udp-v1', views: [] } });
    if (initial.grants.length) throw egressFailure('BROWSER_EGRESS_TARGET_BINDING_REQUIRED');
    const dnsPolicy = normalizeBrowserDnsPolicy(initial.dns);
    const dnsDescription = await describeBrowserDnsPolicy(dnsPolicy);
    const chromium = await nativeChromium(
      environment.HERTZBEAT_BROWSER_EXECUTABLE_PATH || (await import('playwright')).chromium.executablePath(),
    );
    if (!chromium) throw egressFailure('BROWSER_EGRESS_CHROMIUM_MISSING');
    const targetGateRuntime = await describeTargetGateRuntime(chromium);
    this.#targetPolicy = normalizeTargetPolicy({ ...initial, dns: dnsPolicy });
    this.#dns = await this.#startDns(this.#targetPolicy);
    this.#targetDnsReady = dnsPolicy.views.length > 0;
    this.#fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          profile: 'target-bound-v1',
          protocol: nativeProtocol,
          browserRequestPolicy: browserRequestPolicyDescriptor,
          targetGateRuntime,
          binaryHash,
          nativeModuleSha256: capabilities.moduleSha256,
          pendingResetProtocol: capabilities.pendingResetProtocol,
          executorRealm: executorConfig?.realm ?? { id: 'unconfigured-probe', version: '0' },
          networkRealmSha256: capabilities.networkRealmSha256,
          dns: dnsDescription,
          protectedAddresses: this.#targetPolicy.protectedAddresses,
          protectedLocalAddresses: capabilities.protectedLocalAddresses,
          reserved: browserEgressReservedRanges,
        }),
      )
      .digest('hex');
    if (desktop) {
      if (!/^:[0-9]{1,5}$/.test(desktop.display ?? '')) fail();
      await privatePath(desktop.xauthority, false);
      const socket = await lstat(`/tmp/.X11-unix/X${desktop.display.slice(1)}`);
      if (!socket.isSocket() || socket.uid !== process.getuid()) fail();
    }
    if (this.#closed) throw egressFailure('BROWSER_EGRESS_CLOSED');
    this.#directory = await mkdtemp(join(tmpdir(), 'hertzbeat-egress-'));
    if (this.#directory.length > 70 || /[,\r\n:]/.test(this.#directory)) fail();
    this.#targetGate = await provisionTargetGate(this.#directory);
    if (probeOnly === true) {
      if (policyDirectory !== undefined) fail();
      policyDirectory = join(this.#directory, 'policy');
      await mkdir(policyDirectory, { mode: 0o700 });
      await writeFile(join(policyDirectory, 'policy.json'), JSON.stringify(browserEgressPolicies), {
        mode: 0o600,
        flag: 'wx',
      });
    }
    await checkBrowserEgressPolicyDirectory(policyDirectory);
    const nonce = randomBytes(32).toString('hex');
    const control = join(this.#directory, 'control.sock');
    this.#server = createServer((socket) => {
      this.#connections.add(socket);
      let buffer = '',
        authenticated = false;
      socket.setTimeout(2000, () => {
        if (!authenticated) socket.destroy();
      });
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.length > 196608) {
          socket.destroy();
          return;
        }
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!authenticated) {
            if (line !== nonce || this.#socket || this.#closed) {
              socket.destroy();
              return;
            }
            authenticated = true;
            this.#socket = socket;
            socket.setTimeout(0);
            socket.write('GO\n');
          } else if (line === 'READY') {
            try { this.#launchFeatures.markReady(); this.#resolveReady(); }
            catch { this.#verified = false; socket.destroy(); }
          }
          else if (line === 'CLOSED') this.#resolveClosed();
          else if (/^STAGE:[A-Z_]{1,32}$/.test(line)) this.#stage = line.slice(6);
          else if (line.startsWith('{')) {
            try {
              const reply = JSON.parse(line);
              if (reply.kind === 'TARGET_READY' && !this.#nativeState) {
                this.#acceptNativeState(reply, this.#targetPolicy);
                this.#launchFeatures.nativeReady();
                this.#resolveNative();
              } else if (reply.kind === 'TARGET_LAUNCH_FEATURES') {
                if (Object.keys(reply).sort().join(',') !== 'features,kind') throw new Error();
                this.#launchFeatures.accept(reply.features);
              } else if (reply.kind === 'TARGET_REPLY' && this.#commands.has(reply.id)) {
                const pending = this.#commands.get(reply.id);
                this.#commands.delete(reply.id);
                clearTimeout(pending.timer);
                if (reply.protocol !== nativeProtocol || reply.error) pending.reject(egressFailure('BROWSER_EGRESS_TARGET_REJECTED'));
                else pending.resolve(reply);
              } else throw new Error();
            } catch { this.#verified = false; socket.destroy(); }
          }
          else {
            socket.destroy();
            return;
          }
        }
      });
      socket.on('close', () => {
        this.#connections.delete(socket);
        if (this.#socket === socket) {
          this.#verified = false;
          this.#rejectReady(egressFailure('BROWSER_EGRESS_LAUNCH_FAILED'));
          this.#rejectNative(egressFailure('BROWSER_EGRESS_LAUNCH_FAILED'));
          const failure = egressFailure(this.#stage === 'RELAY_NATIVE_TIMEOUT' ? 'BROWSER_EGRESS_TARGET_UNCONFIRMED' : 'BROWSER_EGRESS_LAUNCH_FAILED');
          for (const pending of this.#commands.values()) { clearTimeout(pending.timer); pending.reject(failure); }
          this.#commands.clear();
          if (!this.#closed) void this.close(failure).catch(() => {});
        }
      });
    });
    await new Promise((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(control, resolve);
    });
    await chmod(control, 0o600);
    await mkdir(join(this.#directory, 'root'), { mode: 0o700 });
    const config = {
      version: 3,
      directory: this.#directory,
      control,
      nonce,
      tools,
      chromium,
      targetGate: this.#targetGate,
      policyDirectory,
      targetPolicy: this.#targetPolicy,
      resolverAddress: this.#dns.address,
      ...(desktop ? { display: desktop.display, xauthority: desktop.xauthority } : {}),
    };
    this.#config = join(this.#directory, 'config.json');
    await writeFile(this.#config, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
    if (this.#closed) throw egressFailure('BROWSER_EGRESS_CLOSED');
  }
  async #startDns(policy) {
    if (this.#closed) throw egressFailure('BROWSER_EGRESS_CLOSED');
    const resolver = createBrowserDnsResolver({ policy: policy.dns, binding: policy.binding,
      rootDeadline: policy.binding.expiresAt, budget: this.#dnsBudget, onFailure: () => { void this.close().catch(() => {}); } });
    this.#dnsResolvers.add(resolver);
    await resolver.start();
    await resolver.probe();
    if (this.#closed) throw egressFailure('BROWSER_EGRESS_CLOSED');
    return resolver;
  }
  #acceptNativeState(reply, policy) {
    if (reply.protocol !== nativeProtocol || reply.applied !== true || reply.revision !== policy.binding.revision || reply.networkRealmSha256 !== this.#nativeNetworkSignature ||
        JSON.stringify(reply.binding) !== JSON.stringify(policy.binding) || !/^[a-f0-9-]{36}$/.test(reply.generation) ||
        !/^[a-f0-9]{64}$/.test(reply.authorityFingerprint)) throw egressFailure('BROWSER_EGRESS_TARGET_REJECTED');
    this.#nativeState = Object.freeze({ generation: reply.generation, revision: reply.revision, authorityFingerprint: reply.authorityFingerprint });
  }
  async #targetCommand(command) {
    await this.#nativeReady;
    if (this.#closed || !this.#socket || this.#socket.destroyed) throw egressFailure('BROWSER_EGRESS_CLOSED');
    const timeout = targetCommandTimeout(command.type, Math.min(this.#targetPolicy.binding.expiresAt,
      command.policy?.binding?.expiresAt ?? this.#targetPolicy.binding.expiresAt));
    const id = randomUUID();
    const frame = JSON.stringify({ type: 'TARGET_COMMAND', command: { ...command, id } });
    if (Buffer.byteLength(JSON.stringify({ ...command, id })) > 98303) throw egressFailure('BROWSER_EGRESS_TARGET_LIMIT');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { const failure = egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED'); this.#commands.delete(id); reject(failure); void this.close(failure).catch(() => {}); }, timeout);
      this.#commands.set(id, { resolve, reject, timer });
      this.#socket.write(`${frame}\n`);
    });
  }
  inspectTarget(origin) {
    return this.#targetOperations.run(async () => {
      const reply = await this.#targetCommand({ type: 'inspect', origin: normalizeTargetOrigin(origin) });
      const target = validateInspectTarget(reply.target);
      if (target.generation !== this.#nativeState.generation) throw egressFailure('BROWSER_EGRESS_TARGET_STALE');
      return target;
    }, this.#targetPolicy.binding.expiresAt, () => this.#targetPolicy.binding.expiresAt);
  }
  pendingTargets() {
    return this.#targetOperations.run(async () => {
      const reply = await this.#targetCommand({ type: 'pending' });
      if (!Array.isArray(reply.targets) || reply.targets.length > 32) throw egressFailure('BROWSER_EGRESS_TARGET_REJECTED');
      const keys = ['intentId', 'origin', 'kind', 'navigation', 'resourceType', 'addresses', 'port', 'addressSetFingerprint', 'eligibility', 'observedAt', 'expiresAt', 'generation', 'private'];
      return reply.targets.map(target => Object.fromEntries(keys.map(key => [key, target[key]])));
    }, this.#targetPolicy.binding.expiresAt, () => this.#targetPolicy.binding.expiresAt);
  }
  applyTargetPolicy(snapshot, options = {}) {
    let supplied, revokeOrigins, lifecycle, expectedRevision;
    try {
      if (!options || Object.keys(options).some(key => !['revokeOrigins', 'pendingReset', 'expectedRevision'].includes(key)) || !Array.isArray(options.revokeOrigins ?? []) || (options.revokeOrigins?.length ?? 0) > 64) throw new Error();
      if (Object.hasOwn(options, 'pendingReset')) {
        const value = options.pendingReset;
        if (!value || Object.keys(value).sort().join(',') !== 'generation,phase' || !['ARM', 'CUTOVER'].includes(value.phase)
            || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.generation ?? '')
            || typeof options.expectedRevision !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(options.expectedRevision)) throw new Error();
        lifecycle = Object.freeze({ phase: value.phase, generation: value.generation });
        expectedRevision = options.expectedRevision;
        if (snapshot.binding.revision !== String(BigInt(expectedRevision) + 1n)) throw new Error();
      } else if (Object.hasOwn(options, 'expectedRevision')) throw new Error();
      revokeOrigins = Object.freeze([...new Set((options.revokeOrigins ?? []).map(normalizeTargetOrigin))].sort());
      supplied = normalizeTargetPolicy({ ...snapshot, dns: this.#targetPolicy.dns, protectedAddresses: this.#targetPolicy.protectedAddresses,
        binding: { ...snapshot.binding, revision: '0' } });
    } catch { return Promise.reject(egressFailure('BROWSER_EGRESS_TARGET_REJECTED')); }
    return this.#targetOperations.run(async (assertActive) => {
      await this.#nativeReady;
      if (lifecycle && (this.#pendingResetProtocol !== pendingResetProtocol || this.#nativeState.revision !== expectedRevision
          || this.#nativeState.generation !== lifecycle.generation)) throw egressFailure('BROWSER_EGRESS_TARGET_STALE');
      const next = normalizeTargetPolicy({ ...supplied, dns: this.#targetPolicy.dns,
        protectedAddresses: this.#targetPolicy.protectedAddresses,
        binding: { ...supplied.binding, revision: String(BigInt(this.#nativeState.revision) + 1n) } });
      const before = this.#targetPolicy.binding;
      for (const key of ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId'])
        if (next.binding[key] !== before[key]) throw egressFailure('BROWSER_EGRESS_TARGET_REJECTED');
      if (next.binding.expiresAt > before.expiresAt) throw egressFailure('BROWSER_EGRESS_TARGET_REJECTED');
      try {
        const resolver = await this.#startDns(next);
        const reply = await this.#targetCommand({ type: 'apply', policy: next, resolverAddress: resolver.address,
          expectedRevision: lifecycle ? expectedRevision : this.#nativeState.revision, revokeOrigins,
          ...(lifecycle ? { pendingReset: lifecycle } : {}) });
        if (lifecycle) {
          const receipt = reply.pendingReset;
          if (!receipt || Object.keys(receipt).sort().join(',') !== 'generation,phase,protocol,revision' || receipt.protocol !== pendingResetProtocol
              || receipt.phase !== (lifecycle.phase === 'ARM' ? 'ARMED' : 'CONSUMED')
              || receipt.generation !== (lifecycle.phase === 'ARM' ? reply.generation : lifecycle.generation)
              || receipt.revision !== (lifecycle.phase === 'ARM' ? reply.revision : expectedRevision)) throw egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED');
        } else if (Object.hasOwn(reply, 'pendingReset')) throw egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED');
        if (JSON.stringify(reply.closedOrigins) !== JSON.stringify(revokeOrigins)) throw egressFailure('BROWSER_EGRESS_TARGET_UNCONFIRMED');
        const previous = this.#dns;
        if ((await previous.close()).status !== 'COMPLETE') throw egressFailure('BROWSER_EGRESS_CLEANUP_FAILED');
        assertActive();
        this.#dnsResolvers.delete(previous);
        this.#acceptNativeState(reply, next);
        this.#dns = resolver;
        this.#targetPolicy = next;
        return Object.freeze({ protocol: nativeProtocol, binding: next.binding, ...this.#nativeState,
          closedOrigins: revokeOrigins, applied: true, networkPolicyFingerprint: this.#fingerprint,
          ...(lifecycle ? { pendingReset: Object.freeze({ ...reply.pendingReset }) } : {}) });
      } catch (error) { await this.close(error).catch(() => {}); throw error; }
    }, Math.min(this.#targetPolicy.binding.expiresAt, supplied.binding.expiresAt), () => this.#targetPolicy.binding.expiresAt);
  }
  async verifyBrowser(browser) {
    if (this.#closed || (this.#browser && this.#browser !== browser))
      throw egressFailure('BROWSER_EGRESS_UNVERIFIED');
    if (this.#verified && this.#launchFeatures.ready && this.#browser === browser && browser.isConnected() && !this.#socket?.destroyed)
      return this.capability;
    let context;
    const verify = async () => {
      await this.#ready;
      await this.#nativeReady;
      if (!browser.isConnected()) throw new Error();
      context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.goto('chrome://sandbox', { timeout: 2000 });
      if (!(await page.locator('body').innerText({ timeout: 1000 })).includes('adequately sandboxed'))
        throw new Error();
      const session = await browser.newBrowserCDPSession();
      try {
        const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
        if (args.includes('--no-sandbox') || !args.includes('--remote-debugging-pipe') ||
            !args.includes('--disable-http2') || !args.includes('--disable-quic') ||
            args.includes('--disable-extensions') || args.includes('--disable-default-apps') ||
            args.filter(value => value.startsWith('--user-data-dir=')).join() !== '--user-data-dir=/home/browser/profile') throw new Error();
        this.#launchFeatures.verify(args);
      } finally {
        await session.detach();
      }
      if (this.#closed || !browser.isConnected() || this.#socket?.destroyed) throw new Error();
      this.#browser = browser;
      this.#verified = true;
      browser.once('disconnected', () => {
        this.#verified = false;
      });
      return this.capability;
    };
    try {
      return await withEgressVerificationDeadline(verify, () => this.close());
    } catch {
      await this.close().catch(() => {});
      throw egressFailure('BROWSER_EGRESS_UNVERIFIED');
    } finally {
      await Promise.race([
        context?.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 200)),
      ]);
    }
  }
  close(reason) {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    this.#targetOperations.close(reason);
    for (const pending of this.#commands.values()) { clearTimeout(pending.timer); pending.reject(egressFailure('BROWSER_EGRESS_CLOSED')); }
    this.#commands.clear();
    this.#launchFeatures.close();
    this.#verified = false;
    this.#targetDnsReady = false;
    this.#rejectReady(egressFailure('BROWSER_EGRESS_CLOSED'));
    this.#rejectNative(egressFailure('BROWSER_EGRESS_CLOSED'));
    const dnsClosing = Promise.all([...this.#dnsResolvers].map(resolver => resolver.close()));
    this.#closing = (async () => {
      await this.#prepared;
      this.#dnsResolvers.clear();
      for (const socket of this.#connections) if (socket !== this.#socket) socket.destroy();
      let confirmed = true;
      if (this.#socket && !this.#socket.destroyed) {
        this.#socket.write('STOP\n');
        confirmed = await Promise.race([
          this.#closedReceipt.then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), 500)),
        ]);
        this.#socket.destroy();
      }
      await new Promise((resolve) => (this.#server?.listening ? this.#server.close(resolve) : resolve()));
      if (this.#directory) await rm(this.#directory, { recursive: true, force: true });
      const dnsReceipts = await dnsClosing;
      if (!confirmed || dnsReceipts.some(receipt => receipt.status !== 'COMPLETE')) throw egressFailure('BROWSER_EGRESS_CLEANUP_FAILED');
    })();
    return this.#closing;
  }
}

export function preparedEgressOptions(owner) {
  if (!owners.has(owner)) throw egressFailure('BROWSER_EGRESS_REQUIRED');
  return owner.launchOptions;
}

/** Allocate before launch; register immediately so cancellation owns partial startup. */
export async function prepareBrowserEgress(environment = process.env, options = {}) {
  const mode = browserEgressMode(environment);
  if (mode === 'disabled') return undefined;
  if (mode !== 'namespace') throw egressFailure('BROWSER_EGRESS_REQUIRED');
  const owner = new BrowserEgress();
  try {
    options.register?.(owner);
    await owner.prepare(environment, options);
    return owner;
  } catch (error) {
    await owner.close().catch(() => {});
    throw egressFailure(
      error?.code === 'BROWSER_DNS_PROBE_FAILED' ? 'BROWSER_EGRESS_UNVERIFIED'
        : error?.code?.startsWith('BROWSER_EGRESS_') ? error.code : 'BROWSER_EGRESS_CONFIGURATION_INVALID',
    );
  }
}
