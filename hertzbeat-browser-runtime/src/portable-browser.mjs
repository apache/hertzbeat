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
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { inspect } from 'node:util';
import { describeBrowserDnsPolicy } from './browser-egress-dns.mjs';
import { egressFailure, withEgressVerificationDeadline } from './browser-egress.mjs';
import { openBrowserStdioProxy } from './browser-stdio-proxy.mjs';
import { normalizeTargetPolicy, readExecutorTargetConfig } from './egress-target-policy.mjs';
import { describePortableRuntime, portableLaunchOptions, portablePreferences, portableRealmFingerprint, verifyPortableBrowser, watchPortablePolicies } from './portable-browser-guard.mjs';
import { HiddenPolicyTarget } from './origin-policy-target.mjs';
import { PortableDocumentPolicy } from './portable-document-policy.mjs';
import { verifyTargetGatePackage } from './target-gate-artifact.mjs';
import { TargetGateOwner } from './target-gate-owner.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const closed = () => egressFailure('BROWSER_EGRESS_CLOSED');
const unverified = () => egressFailure('BROWSER_EGRESS_UNVERIFIED');
const gateSources = ['portable-browser.mjs', 'portable-browser-guard.mjs', 'portable-document-policy.mjs',
  'browser-stdio-proxy.mjs', 'browser-egress.mjs', 'browser-launch.mjs', 'target-command-queue.mjs', 'browser-request-policy.mjs', 'browser-native-observer.mjs', 'origin-policy-browser.mjs', 'origin-policy-target.mjs',
  'origin-policy.mjs', 'target-gate-artifact.mjs', 'target-policy-session.mjs', 'egress-target-policy.mjs',
  'windows-file-trust.mjs', 'windows-file-trust-source.mjs'];
export async function portableGuardDigest() {
  const hash = createHash('sha256');
  for (const name of gateSources) hash.update(name).update('\0').update(await readFile(new URL(name, import.meta.url)));
  return hash.digest('hex');
}

async function startInstalledProxy(path, start) {
  const missing = () => egressFailure('BROWSER_EGRESS_PROXY_MISSING');
  if (process.platform === 'win32') {
    const { withWindowsProxyExecutable, readWindowsFiles } = await import('./windows-file-trust.mjs');
    try {
      const hash = await withWindowsProxyExecutable(path, () => start(path));
      return { digest: hash, async verify() {
        const [current] = await readWindowsFiles([{ path, operation: 'sha256', limit: 67_108_864 }]);
        if (current !== hash) throw unverified();
      } };
    } catch (error) {
      if (error?.message === 'WINDOWS_FILE_TRUST_UNAVAILABLE') throw missing();
      throw error;
    }
  }
  if (!isAbsolute(path ?? '')) throw missing();
  const binary = await realpath(path).catch(() => { throw missing(); });
  const before = await stat(binary, { bigint: true });
  if (!before.isFile() || before.size > 67_108_864n) throw missing();
  const hash = digest(await readFile(binary));
  await start(binary);
  return { digest: hash, async verify() {
    const after = await stat(binary, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs) throw unverified();
  } };
}

async function prepareProfile(profile, extension, artifact) {
  await mkdir(profile, { mode: 0o700 });
  await mkdir(join(profile, 'Default'), { mode: 0o700 });
  await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify(portablePreferences), { mode: 0o600, flag: 'wx' });
  await writeFile(join(profile, 'Local State'), JSON.stringify({ policy_test_page_enabled: false, dns_over_https: { mode: 'off' } }),
    { mode: 0o600, flag: 'wx' });
  await mkdir(extension, { mode: 0o700 });
  for (const [name, hash] of [['manifest.json', artifact.manifestSha256], [artifact.script, artifact.scriptSha256]]) {
    const bytes = await readFile(join(artifact.sourceDirectory, name));
    if (digest(bytes) !== hash) throw egressFailure('BROWSER_TARGET_GATE_PACKAGE_REJECTED');
    await writeFile(join(extension, name), bytes, { mode: 0o400, flag: 'wx' });
  }
  await chmod(extension, 0o500);
}

function requireInitialPolicy(targetPolicy) {
  try {
    if (Object.keys(targetPolicy).some(key => !['binding', 'grants', 'protocol'].includes(key))) throw Error();
    const initial = normalizeTargetPolicy(targetPolicy);
    if (initial.binding.revision !== '0' || initial.grants.length) throw Error();
    return initial;
  } catch { throw egressFailure('BROWSER_EGRESS_TARGET_REJECTED'); }
}

/** A fresh server Chromium and its authenticated proxy share one cancellation and expiry boundary. */
export async function openPortableBrowser({ chromium, environment = process.env, targetPolicy, viewport = null,
  register = () => {}, onFailure = () => {} }) {
  if (environment.HERTZBEAT_BROWSER_EGRESS_MODE !== 'chromium-proxy' || environment.HERTZBEAT_BROWSER_EXECUTABLE_PATH
      || typeof register !== 'function' || typeof onFailure !== 'function') throw egressFailure('BROWSER_EGRESS_CONFIGURATION_INVALID');
  const initial = requireInitialPolicy(targetPolicy);
  // Leave time for attestation and cleanup inside the 17s doctor and 20s operator exchange.
  const launchDeadline = performance.now() + 12_000;
  if (!environment.HERTZBEAT_BROWSER_EGRESS_CONFIG) throw egressFailure('BROWSER_EGRESS_OPERATOR_CONFIG_REQUIRED');
  const done = Promise.withResolvers();
  let directory, extension, profile, proxy, browser, context, page, targetGate, nativePolicy, policyEvents, identity, fingerprint;
  const policyControl = new HiddenPolicyTarget();
  let retiring = false, cleanup, ready = false, stage = 'CONFIGURATION';
  const live = () => !retiring && identity && proxy.proxyIdentity === identity && browser?.isConnected();
  const available = () => Boolean(ready && live() && policyControl.available && targetGate.available && nativePolicy.available);
  const active = () => { if (!available()) throw closed(); };
  function close() {
    if (cleanup) return cleanup;
    retiring = true;
    // Cancellation can arrive while Playwright is still launching. The empty-grant endpoint can already be revoked.
    const earlyProxyClose = !ready && !context && proxy ? Promise.allSettled([proxy.close()]) : [];
    cleanup = done.promise.then(async () => {
      // A persistent context owns its process. Wait for it before retiring the endpoint and removing its profile.
      const results = [...await earlyProxyClose, ...await Promise.allSettled([nativePolicy?.close(), policyControl.close(), policyEvents?.detach().catch(() => {})])];
      results.push(...await Promise.allSettled([targetGate?.close()]));
      results.push(...await Promise.allSettled([withEgressVerificationDeadline(() => context?.close(), () => proxy?.close(), 2000)]));
      if (browser?.isConnected()) results.push(...await Promise.allSettled([
        withEgressVerificationDeadline(() => browser.close(), () => proxy?.close(), 2000),
      ]));
      results.push(...await Promise.allSettled([proxy?.close()]));
      if (directory && !browser?.isConnected()) {
        if (extension) await chmod(extension, 0o700).catch(error => { if (error.code !== 'ENOENT') throw error; });
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
      }
      if (browser?.isConnected() || results.some(value => value.status === 'rejected')) throw egressFailure('BROWSER_EGRESS_CLEANUP_FAILED');
    });
    return cleanup;
  }
  function lost() {
    if (retiring) return;
    void close().catch(() => {});
    try { Promise.resolve(onFailure(unverified())).catch(() => {}); } catch { /* Retirement is already underway. */ }
  }
  const check = () => {
    if (retiring || Date.now() >= initial.binding.expiresAt) throw closed();
  };
  const adopt = resource => { register(resource); check(); };
  const egress = Object.freeze({
    [inspect.custom]: () => 'Portable browser egress [private owner]',
    toJSON() { return this.capability; },
    get capability() {
      const verified = available();
      const state = verified ? 'BROWSER_EGRESS_READY' : 'BROWSER_EGRESS_UNVERIFIED';
      return Object.freeze({ provider: 'chromium-fixed-proxy', mode: 'chromium-proxy', protocol: 'managed-target-v1', profile: 'target-bound-v1',
        status: verified ? 'VERIFIED' : 'UNVERIFIED', reasonCode: retiring ? 'BROWSER_EGRESS_CLOSED' : state,
        targetDnsConfigured: verified, targetDnsReady: verified,
        ...(verified ? { generation: identity.generation, networkPolicyFingerprint: fingerprint } : {}) });
    },
    get diagnosticCode() { return 'BROWSER_EGRESS_' + stage; },
    get targetAuthority() { return available() ? proxy.targetAuthority : undefined; },
    get pendingResetProtocol() { return available() ? proxy.pendingResetProtocol : undefined; },
    proxyCredentials() { active(); return proxy.proxyCredentials(); },
    async inspectTarget(origin) { active(); const result = await proxy.inspectTarget(origin); active(); return result; },
    async pendingTargets() { active(); const result = await proxy.pendingTargets(); active(); return result; },
    async applyTargetPolicy(snapshot, options) {
      active();
      const ack = await proxy.applyTargetPolicy(snapshot, options);
      active();
      if (ack.networkPolicyFingerprint !== identity.networkRealmSha256 || ack.generation !== proxy.targetAuthority?.generation
          || ack.revision !== proxy.targetAuthority?.revision) { lost(); throw unverified(); }
      return Object.freeze({ ...ack, networkPolicyFingerprint: fingerprint });
    },
    close,
  });

  try {
    adopt({ egress });
    if (chromium !== (await import('playwright')).chromium) throw egressFailure('BROWSER_EGRESS_CHROMIUM_MISSING');
    const config = await readExecutorTargetConfig(environment.HERTZBEAT_BROWSER_EGRESS_CONFIG);
    if (!config.dns.views.length) throw egressFailure('BROWSER_EGRESS_OPERATOR_CONFIG_INVALID');
    stage = 'PROXY';
    const installed = await startInstalledProxy(environment.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY, binary => {
      check();
      return openBrowserStdioProxy({ binary, targetPolicy: { ...initial, protectedAddresses: config.protectedAddresses, dns: config.dns },
        register: value => { proxy = value; check(); }, onFailure: lost });
    });
    check();
    identity = proxy.proxyIdentity;
    const server = proxy.proxyCredentials().server;
    if (!identity || !proxy.pendingResetProtocol || proxy.targetAuthority?.revision !== '0') throw unverified();
    stage = 'PACKAGE';
    const executable = chromium.executablePath();
    const [artifact, runtime, dnsPolicy, guard] = await Promise.all([verifyTargetGatePackage(), describePortableRuntime(executable),
      describeBrowserDnsPolicy(config.dns), portableGuardDigest()]);
    await installed.verify();
    fingerprint = portableRealmFingerprint({ nativeRealm: identity.networkRealmSha256, executor: { realm: { id: config.realm.id, version: config.realm.version },
      protectedAddresses: config.protectedAddresses }, dnsPolicy, guardDigest: guard, proxyDigest: installed.digest, runtime });
    check();
    if (process.platform === 'win32') {
      const { createWindowsSessionDirectory } = await import('./windows-file-trust.mjs');
      directory = await createWindowsSessionDirectory().catch(() => { throw egressFailure('BROWSER_EGRESS_CONFIGURATION_INVALID'); });
    } else directory = await mkdtemp(join(await realpath(tmpdir()), 'hb-browser-'));
    check();
    if (/[,\r\n]/.test(directory)) throw egressFailure('BROWSER_EGRESS_CONFIGURATION_INVALID');
    profile = join(directory, 'profile'); extension = join(directory, 'extension');
    await prepareProfile(profile, extension, artifact); check();
    const remaining = Math.min(Math.floor(launchDeadline - performance.now()), initial.binding.expiresAt - Date.now());
    if (remaining <= 0) throw unverified();
    stage = 'LAUNCH';
    context = await chromium.launchPersistentContext(profile, portableLaunchOptions(environment, extension, server, viewport, remaining));
    browser = context.browser();
    adopt({ context });
    if (!browser?.isConnected()) throw unverified();
    adopt({ browser }); browser.once('disconnected', lost);
    [page] = context.pages();
    if (context.pages().length !== 1 || page?.url() !== 'about:blank' || page.frames().length !== 1) throw unverified();
    adopt({ page });
    stage = 'VERIFICATION';
    await withEgressVerificationDeadline(() => verifyPortableBrowser(browser, context, { executable, profile, extension, server }), lost);
    check();
    stage = 'TARGET_GATE';
    // The gate binds the acknowledged proxy generation before the outward browser capability becomes available.
    const gateOwner = { targetGate: artifact, get targetAuthority() { return proxy.targetAuthority; }, close: () => proxy.close(),
      get capability() { return live() ? { status: 'VERIFIED', generation: identity.generation, networkPolicyFingerprint: fingerprint }
        : { status: 'UNVERIFIED' }; } };
    targetGate = new TargetGateOwner({ browser, context, owner: gateOwner, binding: initial.binding, onFailure: lost });
    adopt({ targetGate });
    await targetGate.initialize(); check();
    stage = 'DOCUMENT_POLICY';
    nativePolicy = new PortableDocumentPolicy({ browser, context, targetGate }); adopt({ nativePolicy });
    await nativePolicy.initialize();
    await nativePolicy.ready(page); check();
    stage = 'PLATFORM_POLICY';
    policyEvents = await withEgressVerificationDeadline(() => watchPortablePolicies(policyControl, browser, initial.binding.expiresAt, lost), lost);
    check(); ready = true;
    if (!available()) throw unverified();
    stage = 'READY';
    return { browser, context, page, egress, targetGate, nativePolicy };
  } catch (cause) {
    // Chromium launch errors can contain the complete command line. Keep process details private.
    const fallback = stage === 'LAUNCH' ? 'BROWSER_EGRESS_LAUNCH_FAILED' : 'BROWSER_EGRESS_UNVERIFIED';
    const reason = /^(BROWSER_(EGRESS|TARGET_GATE|DNS)_[A-Z_]+|DOMAIN_UNVERIFIED)$/.test(cause?.code ?? '') ? cause.code : fallback;
    const error = cause?.message === 'runtime_cancelled' ? new Error('runtime_cancelled') : egressFailure(reason);
    done.resolve();
    try { await close(); } catch { error.cleanupStatus = 'PARTIAL'; }
    throw error;
  } finally { done.resolve(); }
}
