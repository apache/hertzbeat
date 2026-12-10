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
import { createHash, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';
import { readNativeTargetCapabilities } from './browser-egress.mjs';
import { normalizeBrowserDnsPolicy } from './browser-egress-dns.mjs';
import { browserEnvironment } from './browser-launch.mjs';
import { openBrowserStdioProxy } from './browser-stdio-proxy.mjs';
import { isPublicTarget, normalizeTargetOrigin, normalizeTargetPolicy } from './egress-target-policy.mjs';

const binary = process.env.HERTZBEAT_TEST_PUBLIC_STDIO_PROXY;
const fixture = new URL('https://www.selenium.dev/selenium/web/dynamic.html');
const origin = normalizeTargetOrigin(fixture.origin);
const digest = 'c707bf7b439847362f587a18159eb60d6ee21b565f688d86bfc533b3a009857f';

function connectStatus({ server, username, password }) {
  return new Promise((resolve, reject) => {
    const authority = fixture.hostname + ':443';
    const req = request(server, { method: 'CONNECT', path: authority, agent: false, headers: {
      Host: authority, 'Proxy-Authorization': 'Basic ' + Buffer.from(username + ':' + password).toString('base64'),
    } });
    req.setTimeout(6000, () => req.destroy(new Error('PROXY_CONNECT_TIMEOUT')));
    req.once('error', reject);
    req.once('connect', (response, socket) => { socket.destroy(); resolve(response.statusCode); });
    req.end();
  });
}

test('source-built stdio proxy serves an authorized public document and acknowledges revocation and close',
  { skip: !binary, timeout: 60_000 }, async t => {
    const binding = { principal: 'stdio-proof', workspace: 'local-proof', rootFlowId: randomUUID(),
      targetId: 'selenium-fixture', collectorZone: 'local', browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 55_000 };
    const dns = { version: 'owner-doh-udp-v1', views: [{ id: 'public', kind: 'public', endpoint: 'https://cloudflare-dns.com/dns-query',
      queryNames: [fixture.hostname], readinessName: fixture.hostname, cnameEdges: [], discovery: 'public-only' }] };
    const targetPolicy = { protocol: 'managed-target-v1', binding, grants: [], dns, protectedAddresses: ['192.0.2.47'] };
    const capabilities = await readNativeTargetCapabilities(binary);
    const owner = await openBrowserStdioProxy({ binary, targetPolicy });
    t.after(() => owner.close());
    const identity = owner.proxyIdentity;
    assert.deepEqual(identity, { generation: owner.targetAuthority.generation, networkRealmSha256: capabilities.networkRealmSha256 });
    // The Go child hashes its complete applied policy; verify its bootstrap commitment independently of the owner.
    const protectedAddresses = [...new Set([...targetPolicy.protectedAddresses, ...capabilities.protectedLocalAddresses])];
    const expected = normalizeTargetPolicy({ ...targetPolicy, protectedAddresses, dns: normalizeBrowserDnsPolicy(dns) });
    assert.equal(owner.targetAuthority.authorityFingerprint, createHash('sha256').update(JSON.stringify(expected)).digest('hex'));
    const credentials = owner.proxyCredentials();
    const other = await openBrowserStdioProxy({ binary, targetPolicy: { ...targetPolicy, dns: { ...dns, views: [] },
      binding: { ...binding, browserSessionId: randomUUID() } } });
    try { assert.ok(credentials.password !== other.proxyCredentials().password, 'native sessions must issue distinct credentials'); }
    finally { await other.close(); }
    assert.equal(owner.targetAuthority.revision, '0');
    assert.equal(await connectStatus(credentials), 403);
    const target = await owner.inspectTarget(origin);
    assert.ok(isPublicTarget(target));
    const applied = await owner.applyTargetPolicy({ ...targetPolicy, binding: { ...binding, revision: '1' },
      grants: [{ origin, addresses: target.addresses, private: false }] });
    assert.equal(applied.revision, '1');
    assert.notEqual(applied.generation, target.generation);
    assert.equal(owner.proxyIdentity, identity);
    const browser = await chromium.launch({ executablePath: chromium.executablePath(), chromiumSandbox: true, headless: true,
      env: browserEnvironment(), proxy: credentials, args: ['--disable-http2', '--disable-quic',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1'] });
    try {
      const page = await browser.newPage({ javaScriptEnabled: false, serviceWorkers: 'block', acceptDownloads: false });
      await page.route('**/*', route => route.request().url() === fixture.href && route.request().method() === 'GET' ? route.continue() : route.abort());
      const response = await page.goto(fixture.href, { waitUntil: 'domcontentloaded', timeout: 15_000 });
      assert.equal(response.status(), 200);
      assert.match((await response.securityDetails()).protocol, /^TLS/);
      assert.equal(createHash('sha256').update(await response.body()).digest('hex'), digest);
      t.diagnostic(`Chromium ${browser.version()} received HTTP 200 over TLS. Fixture SHA-256 ${digest}.`);
    } finally { await browser.close(); }
    const revoked = await owner.applyTargetPolicy({ ...targetPolicy, binding: { ...binding, revision: '2' }, grants: [] }, { revokeOrigins: [origin] });
    assert.deepEqual(revoked.closedOrigins, [origin]);
    assert.equal(revoked.revision, '2');
    assert.equal(owner.proxyIdentity, identity);
    assert.equal(await connectStatus(credentials), 403);
    await owner.close();
    assert.equal(owner.targetAuthority, undefined);
    assert.equal(owner.proxyIdentity, undefined);
    assert.throws(() => owner.proxyCredentials(), { code: 'BROWSER_EGRESS_CLOSED' });
    t.diagnostic('Distinct session credentials, revisions 0/1/2, authenticated CONNECT 403 after revocation, and owner close confirmed.');
    t.diagnostic(`Native bootstrap fingerprint covered all ${capabilities.protectedLocalAddresses.length} reported local addresses and the operator policy.`);
  });
