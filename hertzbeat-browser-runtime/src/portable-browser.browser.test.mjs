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
import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { openPortableBrowser } from './portable-browser.mjs';
import { documentOrigin } from './origin-policy.mjs';
import { openOwnedBrowser } from './owned-browser.mjs';

const binary = process.env.HERTZBEAT_TEST_PUBLIC_STDIO_PROXY;
const config = process.env.HERTZBEAT_TEST_PORTABLE_CONFIG;
const target = process.env.HERTZBEAT_TEST_PORTABLE_URL || 'https://www.selenium.dev/selenium/web/dynamic.html';
const denied = 'https://example.org/';
const environment = { ...process.env, HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy', HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot',
  HERTZBEAT_BROWSER_SMOKESCREEN_BINARY: binary, HERTZBEAT_BROWSER_EGRESS_CONFIG: config };
const blankPolicy = () => ({ protocol: 'managed-target-v1', binding: { principal: 'test', workspace: '', rootFlowId: 'flow',
  targetId: 'application', collectorZone: 'test', browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 40_000 }, grants: [] });

test('an owned recording and fresh reviewed replay use the same managed realm on a public application', {
  skip: !binary || !config, timeout: 90_000,
}, async t => {
  const origin = documentOrigin(target);
  let realm, generation, pin, firstCredentials;
  for (const purpose of ['recording', 'replay']) {
    const record = purpose === 'recording', deadline = Date.now() + 40_000;
    const binding = { contextId: randomUUID(), leaseId: randomUUID(), deadline };
    const targetBinding = { principal: 'test', workspace: 'portable', rootFlowId: record ? 'direct-recording:v1:test' : 'flow',
      targetId: record ? 'direct-recording' : 'application', collectorZone: 'test', browserSessionId: binding.contextId, expiresAt: deadline, revision: '0' };
    const command = { binding, seq: 1, nonce: randomUUID(), epoch: { bindingId: randomUUID(), permanent: '0', session: '0' },
      allowlist: [origin], intentId: null, intentDecision: null, executionMode: record ? 'INTERACTIVE' : 'UNATTENDED',
      rootAdmission: { source: record ? 'EXPLICIT_USER_START' : 'REVIEWED_FLOW', origin },
      denials: [], documentGrants: record ? [] : [pin], targetPolicy: { protocol: 'managed-target-v1', binding: targetBinding,
        grants: record ? [] : [pin], ...(record ? {} : { realmFingerprint: realm }) } };
    const stages = [], owned = await openOwnedBrowser({ environment, purpose, deadline, url: target, domainBootstrap: command,
      register: resource => { assert.equal(Object.keys(resource).length, 1); stages.push(Object.keys(resource)[0]); } });
    let profile, checkpoint = 'bootstrap';
    try {
      const { egress, targetGate, nativePolicy, domainReply, browser, context, page } = owned;
      assert.deepEqual(stages.slice(0, 6), ['egress', 'context', 'browser', 'page', 'targetGate', 'nativePolicy']);
      assert.equal(domainReply.status, 'APPLIED');
      assert.equal(domainReply.capability.status, 'VERIFIED');
      assert.equal(domainReply.capability.provider, 'chromium-managed-proxy');
      assert.equal(egress.capability.provider, 'chromium-fixed-proxy');
      assert.ok(targetGate.available && nativePolicy.available);
      assert.deepEqual(context.pages(), [page]);
      assert.equal(page.url(), 'about:blank');
      const root = await browser.newBrowserCDPSession();
      try { profile = (await root.send('Browser.getBrowserCommandLine')).arguments.find(s => s.startsWith('--user-data-dir=')).split('=')[1]; }
      finally { await root.detach(); }
      const credentials = egress.proxyCredentials();
      assert.ok(!JSON.stringify(credentials).includes(credentials.password));
      checkpoint = 'public navigation';
      const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 15_000 });
      assert.equal(response.status(), 200);
      assert.equal(documentOrigin(page.url()), origin);
      if (record) {
        realm = egress.capability.networkPolicyFingerprint; generation = egress.capability.generation; firstCredentials = credentials;
        const { addresses, private: isPrivate } = domainReply.rootAdmission;
        pin = { origin, addresses, private: isPrivate };
        assert.equal(isPrivate, false);
        checkpoint = 'pending denied document';
        const attempt = page.goto(denied, { waitUntil: 'commit', timeout: 12_000 }).then(() => 'committed', error => error.message);
        const until = Date.now() + 7000;
        let intent;
        do {
          const pending = await owned.originPolicy.pending(binding);
          intent = pending.intents.find(value => value.kind === 'DOCUMENT' && value.origin === documentOrigin(denied));
          if (!intent) await delay(40);
        } while (!intent && Date.now() < until);
        assert.ok(intent, 'the managed session reported the denied document');
        checkpoint = 'denial receipt';
        const decision = await owned.originPolicy.apply({ ...command, seq: 2, nonce: randomUUID(), intentId: intent.intentId, intentDecision: 'DENY' });
        assert.equal(decision.status, 'APPLIED');
        assert.match(await attempt, /net::ERR_BLOCKED_BY_CLIENT/);
        assert.equal(egress.capability.status, 'VERIFIED');
      } else {
        assert.equal(egress.capability.networkPolicyFingerprint, realm);
        assert.notEqual(egress.capability.generation, generation);
        assert.ok(firstCredentials.password !== credentials.password, 'fresh proxy authentication');
      }
      t.diagnostic(purpose + ' HTTP ' + response.status() + ', ' + browser.version() + ', managed realm ' + egress.capability.networkPolicyFingerprint);
    } catch (error) {
      t.diagnostic(purpose + ' at ' + checkpoint + ', policy ' + owned.originPolicy.failure + ', detail ' + JSON.stringify(owned.originPolicy.failureDiagnostic));
      throw error;
    } finally {
      await owned.originPolicy.close();
      await owned.egress.close();
      assert.equal(owned.browser.isConnected(), false);
      assert.equal(owned.egress.capability.status, 'UNVERIFIED');
      assert.equal(owned.egress.targetAuthority, undefined);
      assert.throws(() => owned.egress.proxyCredentials(), { code: 'BROWSER_EGRESS_CLOSED' });
      if (profile) await assert.rejects(access(profile), { code: 'ENOENT' });
    }
  }
});

test('the deny-all native document guard reports the actual blocked navigation and closes on browser loss', {
  skip: !binary || !config, timeout: 30_000,
}, async () => {
  const surface = await openPortableBrowser({ chromium, environment, targetPolicy: blankPolicy() });
  const observed = Promise.withResolvers();
  try {
    surface.nativePolicy.observe(intent => observed.resolve(intent), () => observed.reject(new Error('native policy lost')));
    await assert.rejects(surface.page.goto(denied, { waitUntil: 'commit', timeout: 5000 }), /ERR_BLOCKED_BY_CLIENT/);
    let timer, intent;
    try { intent = await Promise.race([observed.promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('no native document intent')), 2500);
    })]); } finally { clearTimeout(timer); }
    assert.equal(intent.page, surface.page);
    assert.equal(intent.navigation, 'TOP');
    assert.equal(intent.origin, documentOrigin(denied));
    assert.equal(intent.isCurrent(), true);
    intent.discard();
    assert.equal(intent.isCurrent(), false);
    await surface.browser.close();
    assert.equal(surface.egress.capability.status, 'UNVERIFIED');
    assert.throws(() => surface.egress.proxyCredentials(), { code: 'BROWSER_EGRESS_CLOSED' });
  } finally { await surface.egress.close(); }
});

test('operator DNS and protected-address changes produce distinct live managed realms', {
  skip: !binary || !config, timeout: 45_000,
}, async t => {
  const original = JSON.parse(await readFile(config, 'utf8'));
  const path = await mkdtemp(join(await realpath(tmpdir()), 'hb-test-realm-'));
  try {
    const fingerprints = new Set();
    for (const edit of ['original', 'dns', 'protected']) {
      const copy = structuredClone(original);
      if (edit === 'dns') copy.dns.views[0].queryNames.push('portable-realm-test.example');
      if (edit === 'protected') copy.protectedAddresses.push('192.0.2.45');
      const configPath = join(path, edit);
      await writeFile(configPath, JSON.stringify(copy), { mode: 0o600, flag: 'wx' });
      const surface = await openPortableBrowser({ chromium, environment: { ...environment, HERTZBEAT_BROWSER_EGRESS_CONFIG: configPath },
        targetPolicy: blankPolicy() });
      try { fingerprints.add(surface.egress.capability.networkPolicyFingerprint); }
      finally { await surface.egress.close(); }
    }
    assert.equal(fingerprints.size, 3);
    t.diagnostic('Three fresh owners produced three distinct managed fingerprints.');
  } finally { await rm(path, { recursive: true, force: true }); }
});

test('cancellation at context registration retires the process even if its first context close fails', {
  skip: !binary || !config, timeout: 20_000,
}, async t => {
  let egress, browser;
  await assert.rejects(openPortableBrowser({ chromium, environment, targetPolicy: blankPolicy(), register: resource => {
    if (resource.egress) egress = resource.egress;
    if (resource.context) {
      const context = resource.context, close = context.close.bind(context);
      browser = context.browser();
      t.after(() => browser.close());
      context.close = async () => { context.close = close; throw new Error('test context close failure'); };
      throw new Error('runtime_cancelled');
    }
  } }), { message: 'runtime_cancelled', cleanupStatus: 'PARTIAL' });
  await assert.rejects(egress.close(), { code: 'BROWSER_EGRESS_CLEANUP_FAILED' });
  assert.equal(browser.isConnected(), false);
  assert.equal(egress.capability.status, 'UNVERIFIED');
});
