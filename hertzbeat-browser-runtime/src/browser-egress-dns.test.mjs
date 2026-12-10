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
import { createSocket } from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { performance } from 'node:perf_hooks';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { browserDnsLimits, createBrowserDnsBudget, createBrowserDnsResolver, describeBrowserDnsPolicy, normalizeBrowserDnsPolicy } from './browser-egress-dns.mjs';
import { makeDnsQuery, makeDnsReply, readDnsQuery, readDnsResponse } from './browser-egress-dns-wire.mjs';

const view = (overrides = {}) => ({ id: 'public', kind: 'public', endpoint: 'https://resolver.example/dns-query', queryNames: ['app.example'], cnameEdges: [], readinessName: 'app.example', ...overrides });
const policy = (views = [view()]) => ({ version: 'owner-doh-udp-v1', views });
const edgeSet = edges => new Set(edges.map(edge => edge.join('\0')));
const address = (question, value = '8.8.8.8') => ({ name: question.name, type: question.type, ttl: 300,
  data: question.type === 1 ? Buffer.from(value.split('.').map(Number)) : Buffer.from('24014860000000000000000000008888', 'hex') });

function fakeProvider(handler = question => ({ rcode: 0, records: [address(question)] })) {
  const calls = [], bootstraps = [], requests = new Set();
  const dependencies = {
    lookup(hostname, options, callback) {
      bootstraps.push({ hostname, options });
      queueMicrotask(() => callback(null, [{ address: '8.8.8.8', family: 4 }]));
    },
    request(url, options, callback) {
      const req = new EventEmitter();
      requests.add(req);
      let destroyed = false, response;
      const abort = () => req.destroy();
      options.signal.addEventListener('abort', abort, { once: true });
      req.destroy = () => {
        if (destroyed) return;
        destroyed = true;
        options.signal.removeEventListener('abort', abort);
        requests.delete(req);
        response?.destroy();
        queueMicrotask(() => { req.emit('error', new Error('fixture abort')); req.emit('close'); });
      };
      req.end = body => {
        const question = readDnsQuery(body);
        const call = { url, options, body: Buffer.from(body), question };
        calls.push(call);
        queueMicrotask(async () => {
          const result = await handler(question, call);
          if (destroyed || result === null) return;
          if (result.transportFailure) { req.destroy(); return; }
          response = new PassThrough();
          response.statusCode = result.httpStatus ?? 200;
          response.headers = result.headers ?? { 'content-type': 'application/dns-message' };
          callback(response);
          if (result.hangBody) return;
          const bytes = result.bytes ?? makeDnsReply(question, { rcode: result.rcode ?? 2, records: result.records ?? [] }, 3600);
          response.end(bytes);
          response.once('end', () => { requests.delete(req); options.signal.removeEventListener('abort', abort); });
        });
      };
      return req;
    },
  };
  return { calls, bootstraps, requests, dependencies };
}

async function startFixture(t, options = {}) {
  const provider = options.provider ?? fakeProvider();
  const failures = [];
  const resolver = createBrowserDnsResolver({ policy: options.policy ?? policy(), binding: options.binding ?? { contextId: 'fixture', generation: 'one', revision: 1 }, rootDeadline: options.rootDeadline ?? Date.now() + 20000, onFailure: code => failures.push(code), onDiagnostic: options.onDiagnostic, ...(options.budget ? { budget: options.budget } : {}) }, provider.dependencies);
  t.after(() => resolver.close());
  await resolver.start();
  return { resolver, provider, failures };
}

async function query(resolver, name = 'app.example', { type = 1, id = 123, packet, timeout = 5500 } = {}) {
  const socket = createSocket('udp4');
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('fixture timeout')), timeout);
      socket.once('error', error => { clearTimeout(timer); reject(error); });
      socket.once('message', bytes => { clearTimeout(timer); resolve(bytes); });
      socket.send(packet ?? makeDnsQuery({ name, type, id }), Number(resolver.address.split(':')[1]), '127.0.0.1');
    });
  } finally { socket.close(); }
}
const rcode = bytes => bytes.readUInt16BE(2) & 15;

test('operator scope is canonical, immutable and independent of suffix heuristics', async () => {
  const normalized = normalizeBrowserDnsPolicy(policy([view({ queryNames: ['APP.Example.'] })]));
  assert.deepEqual(normalized.views[0].queryNames, ['app.example']);
  assert(Object.isFrozen(normalized.views[0].queryNames));
  assert.throws(() => normalized.views[0].queryNames.push('secret.corp'));
  for (const change of [
    { endpoint: 'http://resolver.example/dns-query' }, { endpoint: 'https://user:secret@resolver.example/dns-query' },
    { endpoint: 'https:resolver.example/dns-query' }, { endpoint: 'https:\\resolver.example\\dns-query' },
    { endpoint: 'https://resolver.example/dns-query?secret=1' }, { endpoint: 'https://resolver.example/dns-query#' },
    { endpoint: 'https://resolver.example:444/dns-query' }, { endpoint: 'https://127.0.0.1/dns-query' },
    { queryNames: ['*.example'] }, { queryNames: ['127.0.0.1'] }, { queryNames: ['app.example', 'APP.example.'] },
    { cnameEdges: [['app.example', 'cdn.example'], ['cdn.example', 'app.example']] },
    { cnameEdges: [['unrelated.example', 'cdn.example']] }, { resolver: '8.8.8.8' },
  ]) assert.throws(() => normalizeBrowserDnsPolicy(policy([view(change)])), { code: 'BROWSER_DNS_POLICY_INVALID' });
  assert.throws(() => normalizeBrowserDnsPolicy(policy([view(), view({ id: 'enterprise', kind: 'enterprise' })])), { code: 'BROWSER_DNS_POLICY_INVALID' });
  const first = await describeBrowserDnsPolicy(policy());
  const second = await describeBrowserDnsPolicy(policy([view({ queryNames: ['other.example', 'app.example'] })]));
  assert.match(first.helperSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(first.limits, browserDnsLimits);
  assert.equal(first.bootstrapPolicy.version, 'vm-system-exact-endpoint-tls-v1');
  assert.notEqual(JSON.stringify(first), JSON.stringify(second));
});

test('unknown/private/secret/suffix-lookalike and alias-only questions make zero HTTPS or bootstrap calls', async t => {
  const { resolver, provider } = await startFixture(t, { policy: policy([view({ cnameEdges: [['app.example', 'cdn.example']] })]) });
  for (const name of ['secret.corp', 'private', 'metadata.internal', 'app.example.attacker', 'cdn.example']) assert.equal(rcode(await query(resolver, name)), 5);
  assert.equal(provider.calls.length, 0);
  assert.equal(provider.bootstraps.length, 0);
});

test('retained UDP carries fresh bounded A/AAAA questions and honest public answers', async t => {
  const { resolver, provider } = await startFixture(t);
  const held = resolver.address;
  for (const type of [1, 28]) {
    const bytes = await query(resolver, 'APP.Example.', { type });
    const result = readDnsResponse(bytes, { id: 123, name: 'app.example', type }, new Set());
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0].type, type);
    assert(result.records[0].ttl <= 20);
  }
  assert.equal(resolver.address, held);
  assert.equal(provider.bootstraps.length, 1);
  assert.equal(provider.bootstraps[0].hostname, 'resolver.example');
  for (const call of provider.calls) {
    assert.equal(call.options.rejectUnauthorized, true);
    assert.equal(call.options.servername, 'resolver.example');
    assert.deepEqual(Object.keys(call.options.headers).sort(), ['Accept', 'Accept-Encoding', 'Content-Length', 'Content-Type']);
    assert.equal(call.body.readUInt16BE(2), 0x0100);
    assert.deepEqual([4, 6, 8, 10].map(offset => call.body.readUInt16BE(offset)), [1, 0, 0, 0]);
  }
});

test('approved directed CNAME is causal; unknown edge/disjoint/CNAME-only response never triggers a follow-up', async t => {
  const edges = [['app.example', 'cdn.example']];
  let mode = 'approved';
  const provider = fakeProvider(question => {
    const alias = { name: question.name, type: 5, ttl: 60, data: mode === 'unknown' ? 'unapproved.example' : 'cdn.example' };
    const terminal = address({ ...question, name: mode === 'disjoint' ? 'unrelated.example' : alias.data });
    return { rcode: 0, records: mode === 'only' ? [alias] : [terminal, alias] };
  });
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ cnameEdges: edges })]) });
  assert.equal(readDnsResponse(await query(resolver), { id: 123, type: 1, name: 'app.example' }, edgeSet(edges)).records.length, 2);
  for (mode of ['unknown', 'disjoint', 'only']) assert.equal(rcode(await query(resolver)), 2);
  assert.equal(provider.calls.length, 4);
  assert(provider.calls.every(call => call.question.name === 'app.example'));
});

test('a public view refuses complete responses with any private/reserved/Fake-IP address', async t => {
  let candidate = '10.0.0.1';
  const provider = fakeProvider(question => ({ rcode: 0, records: [address(question), address(question, candidate)] }));
  const { resolver } = await startFixture(t, { provider });
  for (candidate of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '198.18.0.42', '192.168.1.1', '224.0.0.1']) assert.equal(rcode(await query(resolver)), 2);
});

test('enterprise answers retain private addresses for native per-grant checks, without public fallback', async t => {
  const provider = fakeProvider(question => ({ rcode: 0, records: [address(question, '10.12.0.7')] }));
  provider.dependencies.lookup = (hostname, _options, callback) => { assert.equal(hostname, 'enterprise.example'); callback(null, [{ address: '10.0.0.53', family: 4 }]); };
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ id: 'enterprise', kind: 'enterprise', endpoint: 'https://enterprise.example/dns-query', queryNames: ['portal.corp'], readinessName: 'portal.corp' })]) });
  const result = readDnsResponse(await query(resolver, 'portal.corp'), { id: 123, name: 'portal.corp', type: 1 }, new Set());
  assert.deepEqual([...result.records[0].data], [10, 12, 0, 7]);
  assert.equal(rcode(await query(resolver, 'private.other')), 5);
  assert(provider.calls.every(call => call.url.hostname === 'enterprise.example'));
});

test('empty EDNS0/AD is consumed locally; ECS, duplicate sections and malformed questions are never transferred', async t => {
  const { resolver, provider } = await startFixture(t);
  const packet = makeDnsQuery({ name: 'app.example', type: 1, id: 123 });
  packet.writeUInt16BE(0x0120, 2);
  packet.writeUInt16BE(1, 10);
  const opt = Buffer.from('00002904d0000000000000', 'hex');
  assert.equal(rcode(await query(resolver, 'app.example', { packet: Buffer.concat([packet, opt]) })), 0);
  assert.equal(provider.calls[0].body.readUInt16BE(10), 0);
  assert.equal(provider.calls[0].body.readUInt16BE(2), 0x0100);
  const ecs = Buffer.from(opt); ecs.writeUInt16BE(4, 9);
  for (const bytes of [Buffer.concat([packet, ecs, Buffer.from('00080000', 'hex')]), Buffer.concat([packet, opt, Buffer.from([0])]), Buffer.from([0])]) {
    await assert.rejects(query(resolver, 'app.example', { packet: bytes, timeout: 60 }), /fixture timeout/);
  }
  assert.equal(provider.calls.length, 1);
});

test('DNS/HTTP mismatches, truncation, redirects, encoding and size errors fail without fallback', async t => {
  let mode = 'id';
  const provider = fakeProvider(question => {
    const bytes = makeDnsReply(question, { rcode: 0, records: [address(question)] }, 60);
    if (mode === 'id') bytes.writeUInt16BE((question.id + 1) & 65535, 0);
    if (mode === 'tc') bytes.writeUInt16BE(bytes.readUInt16BE(2) | 0x0200, 2);
    if (mode === 'redirect') return { httpStatus: 302, headers: { location: 'https://other.example/dns-query' }, bytes };
    if (mode === 'encoding') return { headers: { 'content-type': 'application/dns-message', 'content-encoding': 'gzip' }, bytes };
    if (mode === 'type') return { headers: { 'content-type': 'application/json' }, bytes };
    if (mode === 'size') return { bytes: Buffer.alloc(browserDnsLimits.responseBytes + 1) };
    return { bytes };
  });
  const { resolver } = await startFixture(t, { provider });
  for (mode of ['id', 'tc', 'redirect', 'encoding', 'type', 'size']) assert.equal(rcode(await query(resolver)), 2);
  assert.equal(provider.calls.length, 6);
  assert.equal(provider.bootstraps.length, 1);
});

test('same client ID across distinct ports/questions never shares a provider response context', async t => {
  const provider = fakeProvider(async question => {
    if (question.name === 'app.example') await new Promise(resolve => setTimeout(resolve, 25));
    return { rcode: 0, records: [address(question, question.name === 'app.example' ? '8.8.8.8' : '1.1.1.1')] };
  });
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ queryNames: ['app.example', 'other.example'] })]) });
  const results = await Promise.all(['app.example', 'other.example'].map(async name => readDnsResponse(await query(resolver, name, { id: 7 }), { id: 7, name, type: 1 }, new Set())));
  assert.deepEqual([...results[0].records[0].data], [8, 8, 8, 8]);
  assert.deepEqual([...results[1].records[0].data], [1, 1, 1, 1]);
});

test('probe goes through the retained UDP listener and verifies approved A and AAAA provider results', async t => {
  const { resolver, provider } = await startFixture(t);
  assert.deepEqual(await resolver.probe(), { status: 'READY', views: 1, queries: 2 });
  assert.deepEqual(provider.calls.map(call => call.question.type), [1, 28]);
  assert(provider.calls.every(call => call.question.name === 'app.example'));
});

test('closing a hung provider aborts requests immediately and repeated close shares a bounded receipt', async t => {
  const provider = fakeProvider(() => null);
  const { resolver } = await startFixture(t, { provider });
  const pending = query(resolver, 'app.example', { timeout: 150 }).catch(error => error.message);
  while (!provider.calls.length) await new Promise(resolve => setImmediate(resolve));
  const started = performance.now();
  const first = resolver.close();
  assert.equal(resolver.close(), first);
  assert.deepEqual(await first, { status: 'COMPLETE' });
  assert(performance.now() - started < 250);
  assert.equal(resolver.address, undefined);
  assert.equal(provider.requests.size, 0);
  assert.equal(await pending, 'fixture timeout');
  await assert.rejects(resolver.start(), { code: 'BROWSER_DNS_CLOSED' });
  await assert.rejects(resolver.probe(), { code: 'BROWSER_DNS_CLOSED' });
});

test('close during endpoint bootstrap fences late callbacks and makes no HTTPS request', async t => {
  const provider = fakeProvider();
  let bootstrap;
  provider.dependencies.lookup = (_hostname, _options, callback) => { bootstrap = callback; };
  const { resolver } = await startFixture(t, { provider });
  const pending = query(resolver, 'app.example', { timeout: 120 }).catch(() => {});
  while (!bootstrap) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await resolver.close(), { status: 'COMPLETE' });
  bootstrap(null, [{ address: '8.8.8.8', family: 4 }]);
  await pending;
  assert.equal(provider.calls.length, 0);
});

test('root expiry closes the socket without renewing the original deadline', async t => {
  const { resolver, failures } = await startFixture(t, { rootDeadline: Date.now() + 40 });
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(resolver.address, undefined);
  assert.deepEqual(failures, ['BROWSER_DNS_EXPIRED']);
  assert.deepEqual(await resolver.close(), { status: 'COMPLETE' });
});

test('cancelled/failed partial startup never leaves a usable DNS owner', async () => {
  const failures = [];
  const options = { policy: policy(), binding: { contextId: 'fixture' }, rootDeadline: Date.now() + 10000, onFailure: code => failures.push(code) };
  const before = createBrowserDnsResolver(options);
  assert.deepEqual(await before.close(), { status: 'COMPLETE' });
  await assert.rejects(before.start(), { code: 'BROWSER_DNS_CLOSED' });
  const failing = createBrowserDnsResolver(options, { createSocket() { throw new Error('fixture bind failure'); } });
  await assert.rejects(failing.start(), { code: 'BROWSER_DNS_START_FAILED' });
  assert.equal(failing.address, undefined);
  assert.deepEqual(await failing.close(), { status: 'COMPLETE' });
  assert.deepEqual(failures, ['BROWSER_DNS_START_FAILED']);
});

test('deny-all DNS remains explicit and does not claim a provider exchange', async t => {
  const { resolver, provider } = await startFixture(t, { policy: policy([]) });
  assert.equal(rcode(await query(resolver)), 5);
  assert.deepEqual(await resolver.probe(), { status: 'READY', views: 0, queries: 0 });
  assert.equal(provider.calls.length, 0);
});

test('in-flight work is capped with no queue and a stalled provider reaches the fixed request deadline', async t => {
  const provider = fakeProvider(() => null);
  const { resolver } = await startFixture(t, { provider });
  const pending = Array.from({ length: browserDnsLimits.inFlight }, (_, id) => query(resolver, 'app.example', { id, timeout: 5500 }));
  while (provider.calls.length < browserDnsLimits.inFlight) await new Promise(resolve => setImmediate(resolve));
  assert.equal(rcode(await query(resolver, 'app.example', { id: 100 })), 2);
  assert.equal(provider.calls.length, browserDnsLimits.inFlight);
  assert((await Promise.all(pending)).every(bytes => rcode(bytes) === 2));
  assert.equal(provider.requests.size, 0);
});

test('public endpoint bootstrap refuses private/self/metadata/reserved candidates with zero HTTPS requests', async t => {
  for (const candidate of ['10.0.0.7', '127.0.0.1', '169.254.169.254', '198.51.100.1']) {
    const provider = fakeProvider();
    provider.dependencies.lookup = (_hostname, _options, callback) => callback(null, [{ address: candidate, family: 4 }]);
    const { resolver } = await startFixture(t, { provider });
    assert.equal(rcode(await query(resolver)), 2);
    assert.equal(provider.calls.length, 0);
    await resolver.close();
  }
});

test('Fake-IP is provider infrastructure only: exact endpoint bootstrap plus standard TLS, never a target answer', async t => {
  let target = '8.8.8.8';
  const provider = fakeProvider((question, { options }) => {
    options.lookup('resolver.example', {}, (error, value, family) => {
      assert.equal(error, null); assert.equal(value, '198.18.0.101'); assert.equal(family, 4);
    });
    options.lookup('secret.corp', {}, error => assert.equal(error.code, 'BROWSER_DNS_CLOSED'));
    return { rcode: 0, records: [address(question, target)] };
  });
  provider.dependencies.lookup = (hostname, _options, callback) => {
    assert.equal(hostname, 'resolver.example');
    callback(null, [{ address: '198.18.0.101', family: 4 }]);
  };
  const { resolver } = await startFixture(t, { provider });
  assert.equal(rcode(await query(resolver)), 0);
  const { options } = provider.calls[0];
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.servername, 'resolver.example');
  target = '198.18.0.42';
  assert.equal(rcode(await query(resolver)), 2);
  assert.equal(provider.calls.length, 2);
});

test('enterprise provider failure never consults an available public view', async t => {
  const provider = fakeProvider(() => ({ httpStatus: 503 }));
  const { resolver } = await startFixture(t, { provider, policy: policy([view(), view({ id: 'enterprise', kind: 'enterprise', endpoint: 'https://enterprise.example/dns-query', queryNames: ['portal.corp'], readinessName: 'portal.corp' })]) });
  assert.equal(rcode(await query(resolver, 'portal.corp')), 2);
  assert.equal(provider.calls.length, 1);
  assert.equal(provider.calls[0].url.hostname, 'enterprise.example');
  assert(provider.bootstraps.every(item => item.hostname === 'enterprise.example'));
});

test('public IPv6 answers reject embedded/private/reserved destinations', async t => {
  let value;
  const provider = fakeProvider(question => ({ rcode: 0, records: [{ ...address(question), data: Buffer.from(value, 'hex') }] }));
  const { resolver } = await startFixture(t, { provider });
  for (value of ['00000000000000000000000000000001', '00000000000000000000ffff7f000001', 'fd000000000000000000000000000001', 'fe800000000000000000000000000001', '20010db8000000000000000000000001', '20027f00000100000000000000000001']) assert.equal(rcode(await query(resolver, 'app.example', { type: 28 })), 2);
});

test('cancellation during UDP bind and unexpected socket death cannot leave a live owner', async () => {
  let socket;
  const failures = [];
  const options = { policy: policy(), binding: { contextId: 'fixture' }, rootDeadline: Date.now() + 5000, onFailure: code => failures.push(code) };
  const dependencies = { createSocket(type) { socket = createSocket(type); return socket; } };
  const cancelled = createBrowserDnsResolver(options, dependencies);
  const starting = cancelled.start();
  const closing = cancelled.close();
  await assert.rejects(starting, { code: 'BROWSER_DNS_CLOSED' });
  assert.deepEqual(await closing, { status: 'COMPLETE' });
  assert.throws(() => socket.address(), { code: 'ERR_SOCKET_DGRAM_NOT_RUNNING' });
  const failed = createBrowserDnsResolver(options, dependencies);
  await failed.start();
  await new Promise(resolve => socket.close(resolve));
  assert.deepEqual(await failed.close(), { status: 'COMPLETE' });
  assert.equal(failed.address, undefined);
  assert.deepEqual(failures, ['BROWSER_DNS_SOCKET_FAILED']);
});

test('unconfirmed UDP closure is reported PARTIAL within the fixed cleanup budget', async () => {
  const socket = new EventEmitter();
  socket.bind = () => queueMicrotask(() => socket.emit('listening'));
  socket.address = () => ({ port: 30000 });
  socket.close = () => {};
  const resolver = createBrowserDnsResolver({ policy: policy(), binding: { contextId: 'fixture' }, rootDeadline: Date.now() + 5000, onFailure() {} }, { createSocket: () => socket });
  await resolver.start();
  const started = performance.now();
  assert.deepEqual(await resolver.close(), { status: 'PARTIAL' });
  assert(performance.now() - started < 300);
  assert.equal(resolver.address, undefined);
});

async function tlsResolverFixture(t, answer) {
  const directory = await mkdtemp(join(tmpdir(), 'hb-dns-tls-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const keyPath = join(directory, 'key.pem'), certPath = join(directory, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=resolver.example', '-addext', 'subjectAltName=DNS:resolver.example', '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  const key = await readFile(keyPath), cert = await readFile(certPath);
  const counts = { requests: 0, connections: 0, resumed: 0 };
  const server = createHttpsServer({ key, cert }, (req, res) => {
    counts.requests++;
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => answer(readDnsQuery(Buffer.concat(chunks)), req, res));
  });
  server.on('secureConnection', socket => {
    counts.connections++;
    if (socket.isSessionReused()) counts.resumed++;
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const request = (url, options, callback, trust = true) => httpsRequest(url, {
    ...options, port: server.address().port, ...(trust ? { ca: cert } : {}),
    lookup: (_host, opts, done) => opts.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4),
  }, callback);
  const provider = fakeProvider();
  provider.dependencies.request = request;
  return { server, request, provider, counts };
}

function answerOverHttps(res, question, record = address(question)) {
  res.writeHead(200, { 'Content-Type': 'application/dns-message' });
  res.end(makeDnsReply(question, { rcode: 0, records: [record] }, 60));
}

test('real TLS validates both CA and hostname; no redirect target is contacted', async t => {
  let received = 0, mode = 'answer';
  const tls = await tlsResolverFixture(t, (question, _req, res) => {
    received++;
    if (mode === 'redirect') { res.writeHead(302, { Location: 'https://never-contact.example/dns-query' }); res.end(); return; }
    answerOverHttps(res, question);
  });
  const calls = [];
  const localTransport = trust => (url, options, callback) => {
    calls.push(url.href);
    return tls.request(url, options, callback, trust);
  };
  for (const trust of [false, true]) {
    const provider = fakeProvider(); provider.dependencies.request = localTransport(trust);
    provider.dependencies.lookup = (_hostname, _options, callback) => callback(null, [{ address: '198.18.0.101', family: 4 }]);
    const { resolver } = await startFixture(t, { provider });
    assert.equal(rcode(await query(resolver)), trust ? 0 : 2);
    assert.deepEqual(await resolver.close(), { status: 'COMPLETE' });
  }
  assert.equal(received, 1);
  const provider = fakeProvider(); provider.dependencies.request = localTransport(true);
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ endpoint: 'https://wrong.example/dns-query' })]) });
  assert.equal(rcode(await query(resolver)), 2);
  assert.equal(received, 1);
  mode = 'redirect';
  const redirectProvider = fakeProvider(); redirectProvider.dependencies.request = localTransport(true);
  const redirect = await startFixture(t, { provider: redirectProvider });
  assert.equal(rcode(await query(redirect.resolver)), 2);
  assert.equal(received, 2);
  assert(calls.every(url => !url.includes('never-contact')));
});

test('independent A and AAAA lookups reuse one TLS connection and keep fetching fresh answers', async t => {
  const types = [], closeListeners = [];
  let client;
  const tls = await tlsResolverFixture(t, (question, _req, res) => {
    types.push(question.type);
    const record = address(question);
    record.data[record.data.length - 1] = types.length;
    answerOverHttps(res, question, record);
  });
  tls.provider.dependencies.request = (...args) => tls.request(...args).once('socket', socket => { client = socket; });
  const { resolver } = await startFixture(t, { provider: tls.provider });
  const expected = Array.from({ length: 12 }, (_, i) => i % 2 ? 28 : 1);
  const start = performance.now();
  for (const [i, type] of expected.entries()) {
    const question = { name: 'app.example', type, id: i + 1 };
    const bytes = await query(resolver, question.name, question);
    const { records } = readDnsResponse(bytes, question, new Set());
    assert.equal(records[0].data.at(-1), i + 1);
    closeListeners.push(client.listenerCount('close'));
  }
  t.diagnostic(JSON.stringify({ ...tls.counts, closeListeners, elapsedMs: Number((performance.now() - start).toFixed(2)) }));
  assert.deepEqual(types, expected);
  assert.equal(tls.counts.connections, 1);
  assert.equal(new Set(closeListeners).size, 1);
  assert.deepEqual(await resolver.close(), { status: 'COMPLETE' });
  assert.ok(client.closed);
});

test('HTTPS sockets stay within each view and owner and close with outstanding work', { timeout: 7000 }, async t => {
  const seen = [], entered = Promise.withResolvers();
  let hold = false;
  const tls = await tlsResolverFixture(t, (question, req, res) => {
    seen.push(req.socket);
    if (hold) entered.resolve();
    else answerOverHttps(res, question);
  });
  const secondView = view({ id: 'corp', kind: 'enterprise', queryNames: ['app.corp'], readinessName: 'app.corp' });
  const options = { policy: policy([view(), secondView]), provider: tls.provider };
  const first = await startFixture(t, { ...options, binding: { contextId: 'first' } });
  const second = await startFixture(t, { ...options, binding: { contextId: 'second' } });
  for (const [owner, name] of [[first, 'app.example'], [first, 'app.corp'], [second, 'app.example']]) {
    assert.equal(rcode(await query(owner.resolver, name)), 0);
  }
  const [active, idle, independent] = seen;
  assert.equal(new Set(seen).size, 3);
  const peersClosed = Promise.all([once(active, 'close'), once(idle, 'close')]);
  hold = true;
  const pending = assert.rejects(query(first.resolver, 'app.example', { timeout: 500 }), /fixture timeout/);
  await entered.promise;
  assert.ok(seen.at(-1) === active);
  assert.deepEqual(await first.resolver.close(), { status: 'COMPLETE' });
  await peersClosed;
  hold = false;
  assert.equal(rcode(await query(second.resolver)), 0);
  assert.ok(seen.at(-1) === independent);
  await pending;
});

test('parallel HTTPS lookups retain at most one idle socket until its idle timeout', { timeout: 12_000 }, async t => {
  const waiting = [];
  const tls = await tlsResolverFixture(t, (question, _req, res) => {
    waiting.push({ question, res });
    if (waiting.length === 2) {
      for (const item of waiting.splice(0)) answerOverHttps(item.res, item.question);
    }
  });
  tls.server.keepAliveTimeout = 30_000;
  const activeTimeouts = [];
  let agent;
  tls.provider.dependencies.request = (url, options, callback) => {
    agent = options.agent;
    return tls.request(url, options, callback).once('socket', socket => activeTimeouts.push(socket.timeout ?? 0));
  };
  const { resolver } = await startFixture(t, { provider: tls.provider });
  const start = performance.now();
  for (let pair = 0; pair < 6; pair++) {
    const replies = await Promise.all([1, 28].map(type => query(resolver, 'app.example', { type, id: pair + 1 })));
    assert.deepEqual(replies.map(rcode), [0, 0]);
  }
  t.diagnostic(JSON.stringify({ ...tls.counts, pairs: 6, elapsedMs: Number((performance.now() - start).toFixed(2)) }));
  assert.equal(tls.counts.connections, 7);
  assert.deepEqual(activeTimeouts, Array(12).fill(0));
  const retained = Object.values(agent.freeSockets).flat();
  assert.equal(retained.length, 1);
  assert.equal(retained[0].timeout, browserDnsLimits.timeoutMs);
  await once(retained[0], 'close');
  assert.equal(Object.values(agent.freeSockets).flat().length, 0);
  assert.ok(resolver.address);
});

test('replacement resolvers share the complete browser-session exchange ceiling and cannot borrow another context', async t => {
  let now = Date.now();
  const started = now, rootDeadline = started + 120000;
  t.mock.method(Date, 'now', () => now);
  const budget = createBrowserDnsBudget();
  const diagnostics = [];
  const binding = { contextId: 'shared', generation: 'one', revision: '1', expiresAt: rootDeadline };
  const first = await startFixture(t, { budget, binding, rootDeadline });
  for (let index = 0; index < 256; index++) {
    now = started + index * 100;
    assert.equal(rcode(await query(first.resolver)), 0);
  }
  await first.resolver.close();
  const second = await startFixture(t, { onDiagnostic: row => diagnostics.push(row), budget, binding: { ...binding, revision: '2', expiresAt: rootDeadline - 1 }, rootDeadline: rootDeadline - 1 });
  for (let index = 256; index < 512; index++) {
    now = started + index * 100;
    assert.equal(rcode(await query(second.resolver)), 0);
  }
  now += 100;
  assert.equal(rcode(await query(second.resolver)), 2);
  assert.equal(first.provider.calls.length + second.provider.calls.length, browserDnsLimits.exchanges);
  assert.equal(diagnostics.at(-1).stage, 'BUDGET_TOTAL');
  assert.equal(diagnostics.at(-1).exchanges, 512);
  assert.equal(diagnostics.at(-1).active, 0);
  const options = { policy: policy(), binding, rootDeadline, onFailure() {}, budget };
  assert.throws(() => createBrowserDnsResolver(options), { code: 'BROWSER_DNS_POLICY_INVALID' });
  assert.throws(() => createBrowserDnsResolver({ ...options, binding: { ...binding, contextId: 'other' } }), { code: 'BROWSER_DNS_POLICY_INVALID' });
  assert.throws(() => createBrowserDnsResolver({ ...options, rootDeadline: rootDeadline + 1 }), { code: 'BROWSER_DNS_POLICY_INVALID' });
  assert.throws(() => createBrowserDnsResolver({ ...options, policy: policy([view({ queryNames: ['app.example', 'other.example'] })]) }), { code: 'BROWSER_DNS_POLICY_INVALID' });
});

test('overlapping replacements share the in-flight ceiling', async t => {
  const budget = createBrowserDnsBudget(), rootDeadline = Date.now() + 20000;
  const first = await startFixture(t, { budget, rootDeadline, provider: fakeProvider(() => null) });
  const second = await startFixture(t, { budget, rootDeadline, provider: fakeProvider(() => null) });
  const pending = [first, second].flatMap(fixture => Array.from({ length: 4 }, (_, id) => query(fixture.resolver, 'app.example', { id, timeout: 100 }).catch(() => {})));
  while (first.provider.calls.length + second.provider.calls.length < 8) await new Promise(resolve => setImmediate(resolve));
  assert.equal(rcode(await query(second.resolver)), 2);
  assert.equal(first.provider.calls.length + second.provider.calls.length, 8);
  await Promise.all([first.resolver.close(), second.resolver.close(), ...pending]);
});

test('replacement cannot reset the shared dispatch burst', async t => {
  const now = Date.now(), rootDeadline = now + 20000;
  t.mock.method(Date, 'now', () => now);
  const budget = createBrowserDnsBudget();
  const first = await startFixture(t, { budget, rootDeadline });
  for (let index = 0; index < 8; index++) assert.equal(rcode(await query(first.resolver)), 0);
  await first.resolver.close();
  const second = await startFixture(t, { budget, rootDeadline });
  for (let index = 0; index < 8; index++) assert.equal(rcode(await query(second.resolver)), 0);
  assert.equal(rcode(await query(second.resolver)), 2);
  assert.equal(first.provider.calls.length + second.provider.calls.length, browserDnsLimits.burst);
});

test('public discovery is explicit, fingerprinted and forbidden for enterprise views', async () => {
  const raw = policy([view({ discovery: 'public-only' })]);
  assert.equal(normalizeBrowserDnsPolicy(raw).views[0].discovery, 'public-only');
  assert.throws(() => normalizeBrowserDnsPolicy(policy([view({ kind: 'enterprise', discovery: 'public-only' })])));
  assert.throws(() => normalizeBrowserDnsPolicy(policy([view({ discovery: true })])));
  assert.notDeepEqual(await describeBrowserDnsPolicy(raw), await describeBrowserDnsPolicy(policy()));
});

test('public discovery resolves unlisted origins and bounded DingTalk CNAME chain without granting connections', async t => {
  const chain = ['login.dingtalk.com', 'login.dingtalk.com.gds.alibabadns.com', 'v6-cname.dingtalk.com',
    'region-cname.dingtalk.com', 'region-cname.dingtalk.com.gds.alibabadns.com',
    'na-v6-cname.dingtalk.com', 'na-v6-cname.dingtalk.com.gds.alibabadns.com'];
  const edges = chain.slice(1).map((name, i) => [chain[i], name]);
  const provider = fakeProvider(q => ({ rcode: 0, records: [
    ...edges.map(([name, data]) => ({ name, data, type: 5, ttl: 30 })),
    { ...address(q, '47.246.137.200'), name: chain.at(-1) }] }));
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ discovery: 'public-only' })]) });
  const bytes = await query(resolver, chain[0]);
  assert.ok(bytes.length <= 512);
  const answer = readDnsResponse(bytes, { id: 123, name: chain[0], type: 1 }, edgeSet(edges));
  assert.equal(answer.records.length, 7);
  assert.equal(provider.calls.length, 1);
  // Verify wire interoperability independently of this module's own DNS decoder.
  const independent = new Resolver({ timeout: 1000, tries: 1 });
  independent.setServers([resolver.address]);
  assert.deepEqual(await independent.resolve4(chain[0]), ['47.246.137.200']);
  assert.equal(provider.calls.length, 2);
});

test('public discovery rejects private, metadata, loopback and mixed answers on every fresh lookup', async t => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '100.100.100.200', '192.168.0.1', '172.16.0.1']) {
    let count = 0;
    const provider = fakeProvider(q => ({ rcode: 0, records: count++ === 0
      ? [address(q)] : [address(q), address(q, ip)] }));
    const { resolver } = await startFixture(t, { provider, policy: policy([view({ discovery: 'public-only' })]) });
    assert.equal(rcode(await query(resolver, 'new.example')), 0);
    assert.equal(rcode(await query(resolver, 'new.example')), 2, ip);
  }
});

test('public discovery cannot query enterprise aliases or cross CNAME ownership boundaries', async t => {
  const enterprise = view({ id: 'corp', kind: 'enterprise', queryNames: ['app.corp'], readinessName: 'app.corp',
    cnameEdges: [['app.corp', 'alias.corp']] });
  const provider = fakeProvider(q => ({ rcode: 0, records: [
    { name: q.name, data: 'alias.corp', type: 5, ttl: 30 }, { ...address(q), name: 'alias.corp' }] }));
  const { resolver } = await startFixture(t, { provider, policy: policy([view({ discovery: 'public-only' }), enterprise]) });
  assert.equal(rcode(await query(resolver, 'alias.corp')), 5);
  assert.equal(provider.calls.length, 0);
  assert.equal(rcode(await query(resolver, 'new.example')), 2);
});

test('discovery does not relax CNAME cycle, unrelated answer or depth validation', async t => {
  for (const variant of ['cycle', 'unrelated', 'depth']) {
    const provider = fakeProvider(q => {
      const edges = variant === 'cycle' ? [[q.name, 'a.example'], ['a.example', q.name]]
        : variant === 'unrelated' ? [['other.example', 'a.example']]
        : Array.from({ length: 9 }, (_, i) => [i ? 'a' + i + '.example' : q.name, 'a' + (i + 1) + '.example']);
      return { rcode: 0, records: [...edges.map(([name, data]) => ({ name, data, type: 5, ttl: 30 })),
        { ...address(q), name: edges.at(-1)[1] }] };
    });
    const { resolver } = await startFixture(t, { provider, policy: policy([view({ discovery: 'public-only' })]) });
    assert.equal(rcode(await query(resolver, 'new.example')), 2, variant);
  }
});

test('public discovery rejects IPv6 local and mapped protected addresses', async t => {
  for (const hex of ['00000000000000000000000000000001', 'fc000000000000000000000000000001',
    'fe800000000000000000000000000001', '00000000000000000000ffffa9fea9fe']) {
    const provider = fakeProvider(q => ({ rcode: 0, records: [{ ...address(q), data: Buffer.from(hex, 'hex') }] }));
    const { resolver } = await startFixture(t, { provider, policy: policy([view({ discovery: 'public-only' })]) });
    assert.equal(rcode(await query(resolver, 'new.example', { type: 28 })), 2);
  }
});

test('DNS failure diagnostics contain only bounded enums and counters and do not change refusal', async t => {
  const rows = [];
  const f = await startFixture(t, { provider: fakeProvider(() => ({ httpStatus: 503, rcode: 0, records: [] })), onDiagnostic: row => rows.push(row) });
  for (let i = 0; i < 2; i++) assert.equal(rcode(await query(f.resolver)), 2);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stage, 'BROWSER_DNS_HTTP_INVALID');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['active', 'at', 'exchanges', 'stage', 'tokens']);
  for (const key of ['active', 'at', 'exchanges', 'tokens']) assert(Number.isSafeInteger(rows[0][key]));
  assert.equal(JSON.stringify(rows).includes('example'), false);
});

test('readiness retries one transport timeout within the separate readiness allowance', async t => {
  let calls = 0;
  const f = await startFixture(t, { provider: fakeProvider(question => ++calls === 1 ? null : { rcode: 0, records: [address(question)] }) });
  assert.equal((await f.resolver.probe()).status, 'READY');
  assert.equal(calls, 3);
});

test('readiness never retries unsafe, malformed or denied answers', async t => {
  for (const result of [{ rcode: 0, records: [{ name: 'app.example', type: 1, ttl: 1, data: Buffer.from([127, 0, 0, 1]) }] },
    { bytes: Buffer.from('invalid') }, { rcode: 5, records: [] }, { httpStatus: 503 }]) {
    const f = await startFixture(t, { provider: fakeProvider(() => result) });
    await assert.rejects(f.resolver.probe(), { code: 'BROWSER_DNS_PROBE_FAILED' });
    assert.equal(f.provider.calls.length, 1);
  }
});


test('readiness retries HTTP transport failure once but stops after the second failure', async t => {
  let calls = 0;
  const recovered = await startFixture(t, { provider: fakeProvider(question => ++calls === 1
    ? { transportFailure: true } : { rcode: 0, records: [address(question)] }) });
  assert.equal((await recovered.resolver.probe()).status, 'READY');
  assert.equal(calls, 3);
  const failed = await startFixture(t, { provider: fakeProvider(() => ({ transportFailure: true })) });
  await assert.rejects(failed.resolver.probe(), { code: 'BROWSER_DNS_PROBE_FAILED' });
  assert.equal(failed.provider.calls.length, 2);
});

test('readiness retry stays within the root deadline and shared query budget', async t => {
  const deadline = await startFixture(t, { rootDeadline: Date.now() + 150, provider: fakeProvider(() => null) });
  const start = performance.now();
  await assert.rejects(deadline.resolver.probe());
  assert(performance.now() - start < 600);
  assert.equal(deadline.provider.calls.length, 1);
  await deadline.resolver.close();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let transportFailure = false;
  const limited = await startFixture(t, { rootDeadline: now + 120000,
    provider: fakeProvider(question => transportFailure ? { transportFailure: true } : { rcode: 0, records: [address(question)] }) });
  for (let i = 0; i < browserDnsLimits.exchanges - 1; i++) {
    now += 100;
    assert.equal(rcode(await query(limited.resolver)), 0);
  }
  transportFailure = true;
  await assert.rejects(limited.resolver.probe(), { code: 'BROWSER_DNS_PROBE_FAILED' });
  assert.equal(limited.provider.calls.length, browserDnsLimits.exchanges);
});

test('owned readiness and ordinary DNS retain separate bounded allowances', async t => {
  let captureProbe;
  const captured = new Promise(resolve => { captureProbe = resolve; });
  const provider = fakeProvider(async question => {
    if (question.type === 1) await new Promise(resolve => setTimeout(resolve, 1700));
    return { rcode: 0, records: [address(question)] };
  });
  let sockets = 0;
  provider.dependencies.createSocket = (...args) => {
    const socket = createSocket(...args);
    if (++sockets === 2) {
      const send = socket.send;
      socket.send = function (packet, ...rest) { captureProbe(Buffer.from(packet)); return send.call(this, packet, ...rest); };
    }
    return socket;
  };
  const f = await startFixture(t, { provider });
  const pending = f.resolver.probe();
  pending.catch(() => {});
  const sameQuestion = await captured;
  // Copying the owner's question cannot copy its bound UDP source port.
  assert.equal(rcode(await query(f.resolver, 'app.example', { packet: sameQuestion })), 0);
  assert.equal((await pending).status, 'READY');
  assert.equal(provider.calls.length, 3);
  assert.equal(browserDnsLimits.timeoutMs, 4500);
  assert.equal(browserDnsLimits.probeTimeoutMs, 4500);
});

test('owned readiness cancellation aborts a slow request without retrying or retaining requests', async t => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const provider = fakeProvider(() => { entered(); return null; });
  const f = await startFixture(t, { provider });
  const pending = f.resolver.probe();
  pending.catch(() => {});
  await started;
  const start = performance.now();
  assert.equal((await f.resolver.close()).status, 'COMPLETE');
  await assert.rejects(pending, { code: 'BROWSER_DNS_CLOSED' });
  assert(performance.now() - start < 600);
  assert.equal(provider.calls.length, 1);
  assert.equal(provider.requests.size, 0);
});

test('owned readiness stops after two slow transport attempts within its fixed owner deadline', async t => {
  const f = await startFixture(t, { rootDeadline: Date.now() + 10000, provider: fakeProvider(() => null) });
  const started = performance.now();
  await assert.rejects(f.resolver.probe(), { code: 'BROWSER_DNS_PROBE_FAILED' });
  assert.equal(f.provider.calls.length, 2);
  assert(performance.now() - started < 10000);
  assert.equal((await f.resolver.close()).status, 'COMPLETE');
  assert.equal(f.provider.requests.size, 0);
});


test('ordinary DNS accepts slow valid A and empty AAAA without retry', async t => {
  const f = await startFixture(t, { provider: fakeProvider(async question => {
    await new Promise(resolve => setTimeout(resolve, 3800));
    return { rcode: 0, records: question.type === 1 ? [address(question)] : [] };
  }) });
  const replies = await Promise.all([1, 28].map(type => query(f.resolver, 'app.example', { type, timeout: 5500 })));
  assert(replies.every(bytes => rcode(bytes) === 0));
  assert.equal(f.provider.calls.length, 2);
  assert.equal(f.provider.requests.size, 0);
});

test('ordinary timeout remains single attempt while owner timeout alone can retry', async t => {
  let captureProbe;
  const captured = new Promise(resolve => { captureProbe = resolve; });
  const provider = fakeProvider(() => null);
  let sockets = 0;
  provider.dependencies.createSocket = (...args) => {
    const socket = createSocket(...args);
    if (++sockets === 2) {
      const send = socket.send;
      socket.send = function (packet, ...rest) { captureProbe(Buffer.from(packet)); return send.call(this, packet, ...rest); };
    }
    return socket;
  };
  const f = await startFixture(t, { provider });
  const owner = assert.rejects(f.resolver.probe(), { code: 'BROWSER_DNS_PROBE_FAILED' });
  const packet = await captured;
  const started = performance.now();
  assert.equal(rcode(await query(f.resolver, 'app.example', { packet })), 2);
  assert(performance.now() - started >= 4300);
  assert(performance.now() - started < 5500);
  await owner;
  assert.equal(provider.calls.length, 3);
  assert.equal((await f.resolver.close()).status, 'COMPLETE');
  assert.equal(provider.requests.size, 0);
});


test('readiness accepts a 3800ms valid answer on the first attempt', async t => {
  const f = await startFixture(t, { provider: fakeProvider(async question => {
    if (question.type === 1) await new Promise(resolve => setTimeout(resolve, 3800));
    return { rcode: 0, records: [address(question)] };
  }) });
  const started = performance.now();
  assert.equal((await f.resolver.probe()).status, 'READY');
  assert(performance.now() - started < 5500);
  assert.equal(f.provider.calls.length, 2);
  assert.equal((await f.resolver.close()).status, 'COMPLETE');
  assert.equal(f.provider.requests.size, 0);
});


test('readiness retry cannot extend a root deadline shorter than two attempts', async t => {
  const f = await startFixture(t, { rootDeadline: Date.now() + 5000, provider: fakeProvider(() => null) });
  const started = performance.now();
  await assert.rejects(f.resolver.probe());
  assert(performance.now() - started < 5700);
  assert.equal(f.provider.calls.length, 2);
  assert.equal((await f.resolver.close()).status, 'COMPLETE');
  assert.equal(f.provider.requests.size, 0);
});
