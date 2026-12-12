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
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserLaunchOptions } from './browser-launch.mjs';
import {
  browserEgressMode,
  prepareBrowserEgress,
  checkBrowserEgressDependencies,
  browserEgressPolicies,
  withEgressVerificationDeadline,
  readNativeTargetCapabilities,
  checkBrowserEgressPolicyDirectory,
} from './browser-egress.mjs';
import { mkdtemp, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('portable egress requires its own launcher and cannot start the generic browser', async () => {
  const env = { HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' };
  assert.equal(browserEgressMode(env), 'chromium-proxy');
  assert.throws(() => browserLaunchOptions(env), { code: 'BROWSER_EGRESS_REQUIRED' });
  await assert.rejects(prepareBrowserEgress(env), { code: 'BROWSER_EGRESS_REQUIRED' });
});

test('namespace egress is opt-in and cannot silently use the unrestricted executable', async () => {
  assert.equal(await prepareBrowserEgress({}), undefined);
  assert.throws(() => browserLaunchOptions({ HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' }), {
    message: 'BROWSER_EGRESS_REQUIRED',
  });
  await assert.rejects(prepareBrowserEgress({ HERTZBEAT_BROWSER_EGRESS_MODE: 'other' }), {
    code: 'BROWSER_EGRESS_CONFIGURATION_INVALID',
  });
});

test('unsupported platform and missing operator dependencies return fixed codes without private paths', async () => {
  await assert.rejects(
    checkBrowserEgressDependencies({ HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' }, { platform: 'darwin' }),
    { code: 'BROWSER_EGRESS_UNSUPPORTED_PLATFORM' },
  );
  await assert.rejects(
    checkBrowserEgressDependencies(
      {
        HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace',
        HERTZBEAT_BROWSER_SMOKESCREEN_BINARY: 'relative/private-binary',
      },
      { platform: 'linux' },
    ),
    { code: 'BROWSER_EGRESS_CONFIGURATION_INVALID' },
  );
});

test('mandatory hardening blocks policy mutation and extensions while preserving controlled management pages', () => {
  assert.equal(browserEgressPolicies.PolicyTestPageEnabled, false);
  assert.equal(browserEgressPolicies.ExtensionSettings['*'].installation_mode, 'blocked');
  for (const scheme of ['file://*', 'filesystem://*', 'data:*', 'blob:*', 'javascript:*', 'chrome://*']) {
    assert(browserEgressPolicies.URLBlocklist.includes(scheme));
  }
  assert.deepEqual(browserEgressPolicies.URLAllowlist, ['chrome://policy', 'chrome://sandbox']);
});

test('operator policies cannot permit another extension, use a legacy override or omit the fixed gate', async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'hb-gate-policy-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'policy.json');
  const set = policy => writeFile(path, JSON.stringify(policy), { mode: 0o600 });
  await set(browserEgressPolicies);
  await checkBrowserEgressPolicyDirectory(directory);
  for (const policy of [
    { ...browserEgressPolicies, ExtensionSettings: { ...browserEgressPolicies.ExtensionSettings, ['a'.repeat(32)]: { installation_mode: 'allowed' } } },
    { ...browserEgressPolicies, ExtensionInstallAllowlist: ['*'] },
    { ...browserEgressPolicies, ExtensionInstallForcelist: ['a'.repeat(32)] },
    { ...browserEgressPolicies, ExtensionSettings: { '*': { installation_mode: 'blocked' } } },
    { ...browserEgressPolicies, URLAllowlist: [...browserEgressPolicies.URLAllowlist, 'chrome-extension://ancgonhnnbgkmcapkdbcpnjdjphonimp/*'] },
    { ...browserEgressPolicies, URLAllowlist: [...browserEgressPolicies.URLAllowlist, 'https://*'] },
  ]) {
    await set(policy);
    await assert.rejects(checkBrowserEgressPolicyDirectory(directory), { code: 'BROWSER_EGRESS_CONFIGURATION_INVALID' });
  }
  await set({ ...browserEgressPolicies, URLAllowlist: [...browserEgressPolicies.URLAllowlist, 'https://.example.test:443', 'http://[2001:db8::1]:80'] });
  await checkBrowserEgressPolicyDirectory(directory);
});

test('an established but stalled CDP verification cancels its private owner within the total budget', async () => {
  let cancelled = 0;
  await assert.rejects(
    withEgressVerificationDeadline(
      () => new Promise(() => {}),
      () => {
        cancelled++;
      },
      20,
    ),
    { code: 'BROWSER_EGRESS_UNVERIFIED' },
  );
  assert.equal(cancelled, 1);
  assert.equal(
    await withEgressVerificationDeadline(
      () => 'VERIFIED',
      () => {
        cancelled++;
      },
      20,
    ),
    'VERIFIED',
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(cancelled, 1);
});

test('cancellation registered before allocation cannot leave a usable or verified owner', async () => {
  let owner;
  await assert.rejects(
    prepareBrowserEgress(
      { HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' },
      {
        register: (allocated) => {
          owner = allocated;
          void owner.close();
        },
      },
    ),
    { code: 'BROWSER_EGRESS_CLOSED' },
  );
  await owner.close();
  assert.equal(owner.capability.status, 'UNVERIFIED');
  assert.throws(() => owner.launchOptions, { code: 'BROWSER_EGRESS_REQUIRED' });
});

test('legacy proxy capabilities cannot claim target-bound authority', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-native-capabilities-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const legacy = join(directory, 'legacy');
  await writeFile(legacy, `#!${process.execPath}\nconsole.log(JSON.stringify({protocol:'legacy',profile:'public-ip-v1'}));\n`, { mode: 0o700 });
  await assert.rejects(readNativeTargetCapabilities(legacy), { code: 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED' });
  const managed = join(directory, 'managed');
  await writeFile(managed, `#!${process.execPath}\nconsole.log(JSON.stringify({protocol:'managed-target-v1',profile:'target-bound-v1',pendingResetProtocol:'ack-reset-cutover-v1',moduleSha256:'${'a'.repeat(64)}',networkRealmSha256:'${'b'.repeat(64)}',protectedLocalAddresses:['127.0.0.1','::ffff:127.0.0.1']}));\n`, { mode: 0o700 });
  const capabilities = await readNativeTargetCapabilities(managed);
  const oldTargetBound = join(directory, 'old-target-bound');
  await writeFile(oldTargetBound, `#!${process.execPath}\nconsole.log(JSON.stringify({protocol:'managed-target-v1',profile:'target-bound-v1',moduleSha256:'${'a'.repeat(64)}',networkRealmSha256:'${'b'.repeat(64)}',protectedLocalAddresses:['127.0.0.1']}));\n`, { mode: 0o700 });
  await assert.rejects(readNativeTargetCapabilities(oldTargetBound), { code: 'BROWSER_EGRESS_NATIVE_PROTOCOL_REQUIRED' });
  assert.equal(capabilities.pendingResetProtocol, 'ack-reset-cutover-v1');
  assert.equal(capabilities.protocol, 'managed-target-v1');
  assert.deepEqual(capabilities.protectedLocalAddresses, ['127.0.0.1']);
});


test('DNS readiness failure maps to existing unverified code instead of blaming configuration', async () => {
  await assert.rejects(prepareBrowserEgress({ HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' }, {
    register(owner) { owner.prepare = async () => { throw Object.assign(new Error('hidden'), { code: 'BROWSER_DNS_PROBE_FAILED' }); }; },
  }), { code: 'BROWSER_EGRESS_UNVERIFIED' });
});


test('target inspect budget is bounded by root expiry and other commands keep their ceiling', async () => {
  const { targetCommandTimeout } = await import('./browser-egress.mjs');
  assert.equal(targetCommandTimeout('inspect', 20000, 10000), 5500);
  assert.equal(targetCommandTimeout('apply', 20000, 10000), 4000);
  assert.equal(targetCommandTimeout('inspect', 10100, 10000), 100);
  assert.throws(() => targetCommandTimeout('inspect', 10000, 10000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  assert.throws(() => targetCommandTimeout('inspect', NaN, 10000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
});
