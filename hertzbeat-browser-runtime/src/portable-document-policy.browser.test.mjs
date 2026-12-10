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
import { chmod, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { openBrowserStdioProxy } from './browser-stdio-proxy.mjs';
import { PortableDocumentPolicy } from './portable-document-policy.mjs';
import { verifyTargetGatePackage } from './target-gate-artifact.mjs';
import { TargetGateOwner } from './target-gate-owner.mjs';

const binary = process.env.HERTZBEAT_TEST_PUBLIC_STDIO_PROXY;

async function listen(t, handle) {
  const server = createServer(handle);
  server.on('connection', socket => socket.on('error', () => socket.destroy()));
  server.on('connect', (_, socket) => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return 'http://127.0.0.1:' + server.address().port;
}

test('bundled Mac Chromium enforces approved and revoked document origins with the verified worker', {
  skip: process.platform !== 'darwin' || !binary, timeout: 30_000,
}, async t => {
  const hits = { page: 0, before: 0, revoked: 0, closed: 0, frame: 0, image: 0 };
  const other = await listen(t, (req, res) => {
    if (req.url === '/image') {
      hits.image++; res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'); return;
    }
    if (req.url === '/frame') hits.frame++;
    res.end('Local frame');
  });
  const origin = await listen(t, (req, res) => {
    if (!req.url.startsWith('/')) { res.writeHead(403).end(); return; }
    if (Object.hasOwn(hits, req.url.slice(1))) hits[req.url.slice(1)]++;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end('<img id="asset" src="' + other + '/image"><iframe src="' + other + '/frame"></iframe>');
  });
  const artifact = await verifyTargetGatePackage(), dir = await mkdtemp(join(tmpdir(), 'hb-document-test-'));
  const source = join(dir, 'extension'), profile = join(dir, 'profile');
  const disposers = [];
  t.after(async () => {
    const errors = [];
    for (const dispose of disposers.reverse()) {
      try { await dispose(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Document test cleanup failed');
    t.diagnostic('Document policy, target gate, persistent context and stdio proxy closed. Private profile and source copy removed.');
  });
  disposers.push(async () => {
    await chmod(source, 0o700).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(source, { mode: 0o700 }); await mkdir(profile, { mode: 0o700 });
  for (const file of ['manifest.json', artifact.script]) {
    await copyFile(join(artifact.sourceDirectory, file), join(source, file)); await chmod(join(source, file), 0o400);
  }
  await chmod(source, 0o500);
  const binding = { principal: 'test', workspace: '', rootFlowId: 'flow', targetId: 'local', collectorZone: 'test',
    browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 60_000 };
  const proxy = await openBrowserStdioProxy({ binary, targetPolicy: { protocol: 'managed-target-v1', binding, grants: [],
    dns: { version: 'owner-doh-udp-v1', views: [] } } });
  disposers.push(() => proxy.close());
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, chromiumSandbox: true, ignoreDefaultArgs: true, serviceWorkers: 'block',
    env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: tmpdir() },
    args: ['--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile, '--use-mock-keychain',
      '--proxy-server=' + proxy.proxyCredentials().server, '--disable-extensions-except=' + source, '--load-extension=' + source, 'about:blank'],
  });
  disposers.push(() => context.close());
  const browser = context.browser(), page = context.pages()[0];
  // Only the stdio proxy attests the owner identity. The benign HTTP fixtures are local to this document test.
  const owner = { targetGate: artifact, get targetAuthority() { return proxy.targetAuthority; }, close: () => proxy.close(),
    get capability() {
      const identity = proxy.proxyIdentity;
      return identity ? { provider: 'browser-stdio', status: 'VERIFIED', generation: identity.generation,
        networkPolicyFingerprint: identity.networkRealmSha256 } : { status: 'UNVERIFIED' };
    } };
  const targetGate = new TargetGateOwner({ browser, context, owner, binding });
  disposers.push(() => targetGate.close());
  const policy = new PortableDocumentPolicy({ browser, context, targetGate });
  disposers.push(() => policy.close());
  const intents = [];
  policy.observe(intent => { intents.push(intent.navigation); intent.discard(); }, () => {});
  assert.deepEqual(await policy.initialize(), { revision: '0' });
  assert.equal(context.pages().length, 1);
  assert.ok(context.pages()[0] === page);
  assert.equal(page.url(), 'about:blank');
  const worker = context.serviceWorkers().find(w => w.url() === 'chrome-extension://' + artifact.extensionId + '/' + artifact.script);
  const wsRules = () => worker.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
  const baseline = await wsRules();
  assert.deepEqual(baseline[0].condition.resourceTypes, ['websocket']);
  assert.deepEqual(await policy.ready(page), { revision: '0' });
  t.diagnostic('Chromium ' + browser.version() + ', serviceWorkers=block, one owned about:blank page. Real stdio authority revision 0.');
  t.diagnostic('TargetGateOwner attested extension ' + artifact.extensionId + ', ' + artifact.script + ' SHA-256 ' + artifact.scriptSha256);
  await assert.rejects(page.goto(origin + '/before'), /ERR_BLOCKED_BY_CLIENT/);
  assert.deepEqual(await policy.apply([origin]), { revision: '1' });
  const [frame, response] = await Promise.all([
    page.waitForEvent('requestfailed', request => request.url() === other + '/frame'),
    page.goto(origin + '/page'),
  ]);
  assert.equal(response.status(), 200);
  assert.equal(frame.failure().errorText, 'net::ERR_BLOCKED_BY_CLIENT');
  await page.waitForFunction(() => document.querySelector('#asset')?.naturalWidth === 1);
  assert.ok(intents.includes('TOP'));
  assert.deepEqual(await policy.apply([]), { revision: '2' });
  await assert.rejects(page.goto(origin + '/revoked'), /ERR_BLOCKED_BY_CLIENT/);
  assert.deepEqual(await policy.apply([origin]), { revision: '3' });
  await policy.close();
  await assert.rejects(page.goto(origin + '/closed'), /ERR_BLOCKED_BY_CLIENT/);
  assert.deepEqual(await wsRules(), baseline);
  assert.deepEqual(hits, { page: 1, before: 0, revoked: 0, closed: 0, frame: 0, image: 1 });
  t.diagnostic('WebSocket baseline preserved. HTTP fixture hits ' + JSON.stringify(hits));
});
