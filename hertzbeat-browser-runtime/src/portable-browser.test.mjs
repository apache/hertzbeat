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
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { portableLaunchOptions, portablePreferences, portableRealmFingerprint, verifyPortableArguments } from './portable-browser-guard.mjs';
import { openPortableBrowser, portableGuardDigest } from './portable-browser.mjs';

const initial = () => ({ protocol: 'managed-target-v1', binding: {
  principal: 'test', workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'test',
  browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 30_000,
}, grants: [] });

test('portable launch requires explicit mode and the bundled executable before it opens a proxy', async () => {
  for (const environment of [{}, { HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' },
    { HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy', HERTZBEAT_BROWSER_EXECUTABLE_PATH: '/other/chromium' }]) {
    await assert.rejects(openPortableBrowser({ environment, targetPolicy: initial() }), { code: 'BROWSER_EGRESS_CONFIGURATION_INVALID' });
  }
});

test('portable launch rejects pre-grants and nonzero bootstrap revisions before allocating a profile', async () => {
  const initialPolicy = initial();
  for (const targetPolicy of [
    { ...initialPolicy, binding: { ...initialPolicy.binding, revision: '1' } },
    { ...initialPolicy, grants: [{ origin: 'https://example.org', addresses: ['93.184.216.34'], private: false }] },
  ]) {
    await assert.rejects(openPortableBrowser({ environment: { HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' },
      targetPolicy }), { code: 'BROWSER_EGRESS_TARGET_REJECTED' });
  }
});


test('live command-line readback requires a single fixed proxy and the original SDK safety features', () => {
  const expected = { profile: '/owned/profile', extension: '/owned/extension', server: 'http://127.0.0.1:54321', executable: '/bundled/chromium' };
  const options = portableLaunchOptions({ ALL_PROXY: 'unused', no_proxy: '*', PATH: '/bin' }, expected.extension, expected.server, null, 1000);
  assert.deepEqual(options.env, { PATH: '/bin' });
  assert.deepEqual(options.proxy, { server: expected.server, bypass: '<-loopback>' });
  assert.ok(options.chromiumSandbox && options.serviceWorkers === 'block' && !options.acceptDownloads);
  const args = [expected.executable, '--headless', '--enable-automation', '--remote-debugging-pipe',
    '--disable-background-networking', '--disable-back-forward-cache', '--disable-component-update', '--user-data-dir=' + expected.profile,
    '--proxy-server=' + expected.server, '--proxy-bypass-list=<-loopback>', ...options.args];
  verifyPortableArguments(args, expected);
  for (const changed of [args.filter(arg => arg !== '--disable-quic'), [...args, '--proxy-bypass-list=*'],
    [...args, '--no-sandbox'], [...args, '--proxy-pac-url=http://example.org/config'], [...args, '--ignore-certificate-errors'],
    args.map(arg => arg.startsWith('--proxy-server=') ? arg + ',direct://' : arg),
    args.map(arg => arg.startsWith('--disable-features=') ? '--disable-features=MediaRouter' : arg)]) {
    assert.throws(() => verifyPortableArguments(changed, expected));
  }
});

test('the managed realm covers the protected addresses, DNS, proxy, browser and packaged guards', () => {
  const input = { nativeRealm: 'native-realm', executor: { realm: { id: 'test', version: '1' }, protectedAddresses: ['127.0.0.1'] },
    dnsPolicy: { version: 'owner-doh-udp-v1', views: [] }, guardDigest: 'guard', proxyDigest: 'binary', runtime: { chromiumSha256: 'chromium' } };
  const baseline = portableRealmFingerprint(input);
  assert.match(baseline, /^[a-f0-9]{64}$/);
  assert.equal(portableRealmFingerprint(structuredClone(input)), baseline);
  for (const field of Object.keys(input)) {
    assert.notEqual(portableRealmFingerprint({ ...input, [field]: 'changed' }), baseline, field);
  }
  assert.notEqual(portableRealmFingerprint({ ...input, executor: { ...input.executor, protectedAddresses: ['::1'] } }), baseline);
});

test('changing either packaged Windows file checker changes the portable guard digest', async t => {
  const read = fs.readFile;
  let changed;
  const spy = t.mock.method(fs, 'readFile', async (path, ...options) => {
    const bytes = await read(path, ...options);
    return path.href === changed ? Buffer.concat([bytes, Buffer.from('\n')]) : bytes;
  });
  syncBuiltinESMExports();
  try {
    const original = await portableGuardDigest();
    for (const file of ['windows-file-trust.mjs', 'windows-file-trust-source.mjs']) {
      changed = new URL(file, import.meta.url).href;
      assert.notEqual(await portableGuardDigest(), original, file);
    }
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test('a caller cannot substitute a browser type for the packaged Playwright launcher', async () => {
  await assert.rejects(openPortableBrowser({ chromium: { executablePath: () => '/another/browser' },
    environment: { HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy', HERTZBEAT_BROWSER_EGRESS_CONFIG: '/unused' },
    targetPolicy: initial() }), { code: 'BROWSER_EGRESS_CHROMIUM_MISSING' });
});

export { normalizeTargetPolicy } from './egress-target-policy.mjs';
export { portableLaunchOptions, portablePreferences, portableRealmFingerprint, verifyPortableBrowser, watchPortablePolicies } from './portable-browser-guard.mjs';
export const describePortableRuntime = async () => ({});
export const verifyTargetGatePackage = async () => fixedArtifact;
export const readExecutorTargetConfig = async () => ({ realm: { id: 'test', version: '1' }, protectedAddresses: [],
  dns: { version: 'owner-doh-udp-v1', views: [{ id: 'public', kind: 'public', endpoint: 'https://resolver.example/dns-query',
    queryNames: ['app.example'], cnameEdges: [], readinessName: 'app.example' }] } });
let startupTrace, acceptProxy, installedHash, sessionRoot, fixedArtifact;
export async function withWindowsProxyExecutable(binary, start) {
  startupTrace.push(['lock', binary]);
  await start();
  return 'a'.repeat(64);
}
export async function openBrowserStdioProxy({ binary, register }) {
  startupTrace.push(['start', binary]);
  if (!acceptProxy) throw Object.assign(new Error('BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED'), { code: 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED' });
  register({ proxyIdentity: { networkRealmSha256: 'test' }, targetAuthority: { revision: '0' }, pendingResetProtocol: 'test',
    proxyCredentials: () => ({ server: 'http://127.0.0.1:12345' }), close: () => {} });
}
export async function createWindowsSessionDirectory() {
  startupTrace.push('private-directory');
  if (sessionRoot) return sessionRoot;
  throw Error('WINDOWS_FILE_TRUST_UNAVAILABLE');
}
export async function readWindowsFiles(requests) {
  startupTrace.push(['recheck', requests]);
  return [installedHash];
}

test('Windows uses the original installer pathname and prepares the profile only inside the acknowledged session', async t => {
  const { chromium } = await import('playwright');
  fixedArtifact = await (await import('./target-gate-artifact.mjs')).verifyTargetGatePackage();
  const root = await fs.mkdtemp(join(tmpdir(), 'hb-checked-session-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const launch = t.mock.method(chromium, 'launchPersistentContext', async path => {
    startupTrace.push(['launch', path, JSON.parse(await fs.readFile(join(path, 'Default', 'Preferences')))]);
    throw Error('fixture launch stop');
  });
  const url = new URL('./portable-browser.mjs?installed-proxy', import.meta.url).href;
  const boundaries = ['./windows-file-trust.mjs', './browser-stdio-proxy.mjs', './egress-target-policy.mjs',
    './portable-browser-guard.mjs', './target-gate-artifact.mjs'];
  const hook = registerHooks({ resolve(spec, context, next) {
    if (context.parentURL === url && boundaries.includes(spec)) return { url: import.meta.url, shortCircuit: true };
    return next(spec, context);
  } });
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const ordinary = t.mock.method(fs, 'mkdtemp', () => { throw Error('ordinary temp allocation'); });
  syncBuiltinESMExports();
  try {
    const { openPortableBrowser } = await import(url);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    const binary = 'C:\\Service Files\\target-proxy.exe';
    const open = (targetPolicy = initial(), register) => openPortableBrowser({ chromium, targetPolicy, register, environment: {
      HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy', HERTZBEAT_BROWSER_EGRESS_CONFIG: 'fixture',
      HERTZBEAT_BROWSER_SMOKESCREEN_BINARY: binary,
    } });
    startupTrace = []; acceptProxy = false; sessionRoot = undefined;
    await assert.rejects(open(), { code: 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED' });
    assert.deepEqual(startupTrace, [['lock', binary], ['start', binary]]);
    const recheck = ['recheck', [{ path: binary, operation: 'sha256', limit: 67108864 }]];
    startupTrace = []; acceptProxy = true; installedHash = 'b'.repeat(64);
    await assert.rejects(open(), { code: 'BROWSER_EGRESS_UNVERIFIED' });
    assert.deepEqual(startupTrace, [['lock', binary], ['start', binary], recheck]);
    startupTrace = []; installedHash = 'a'.repeat(64);
    await assert.rejects(open(), { code: 'BROWSER_EGRESS_CONFIGURATION_INVALID' });
    assert.deepEqual(startupTrace, [['lock', binary], ['start', binary], recheck, 'private-directory']);
    assert.equal(launch.mock.callCount(), 0);
    startupTrace = []; sessionRoot = root;
    await assert.rejects(open(), { code: 'BROWSER_EGRESS_LAUNCH_FAILED' });
    assert.deepEqual(startupTrace.slice(-2), ['private-directory', ['launch', join(root, 'profile'), portablePreferences]]);
    await assert.rejects(fs.stat(root), { code: 'ENOENT' });
    await t.test('Chromium launch charges preparation to its startup window and binding expiry', async t => {
      let now = Date.now(), elapsed = 0;
      t.mock.method(Date, 'now', () => now);
      t.mock.method(performance, 'now', () => elapsed);
      async function attempt(lifetime, preparation, code, wallElapsed = preparation) {
        const policy = initial();
        policy.binding.expiresAt = now + lifetime;
        const before = launch.mock.callCount();
        await fs.mkdir(root, { mode: 0o700 });
        await assert.rejects(open(policy, () => { now += wallElapsed; elapsed += preparation; }), { code });
        await assert.rejects(fs.stat(root), { code: 'ENOENT' });
        return launch.mock.calls[before]?.arguments[1].timeout;
      }
      assert.equal(await attempt(60_000, 1500, 'BROWSER_EGRESS_LAUNCH_FAILED'), 10_500);
      assert.equal(await attempt(60_000, 1500, 'BROWSER_EGRESS_LAUNCH_FAILED', -5000), 10_500);
      assert.equal(await attempt(9000, 1500, 'BROWSER_EGRESS_LAUNCH_FAILED'), 7500);
      assert.equal(await attempt(60_000, 12_000, 'BROWSER_EGRESS_UNVERIFIED'), undefined);
    });
    assert.equal(ordinary.mock.callCount(), 0);
  } finally {
    ordinary.mock.restore(); syncBuiltinESMExports();
    Object.defineProperty(process, 'platform', platform);
    hook.deregister();
  }
});
