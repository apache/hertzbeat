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
import { createHash, randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns';
import { readFile } from 'node:fs/promises';
import { openSync, writeSync, closeSync, constants } from 'node:fs';
import { join } from 'node:path';
import { Agent, request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { inspect } from 'node:util';
import { canonicalDnsName, dnsWireLimits, makeDnsQuery, makeDnsReply, readDnsQuery, readDnsResponse } from './browser-egress-dns-wire.mjs';

const protocol = 'owner-doh-udp-v1';
export const browserDnsLimits = Object.freeze({
  ...dnsWireLimits, policyBytes: 65536, endpointBytes: 2048, bindingBytes: 4096, bootstrapAddresses: 16,
  views: 8, names: 256, edges: 512, rootDurationMs: 3600000, probeGraceMs: 100,
  timeoutMs: 4500, probeTimeoutMs: 4500, inFlight: 8, exchanges: 512, rate: 16, burst: 16, ttlSeconds: 60, closeMs: 200,
});
const failure = code => Object.assign(new Error(code), { code });
const invalid = () => { throw failure('BROWSER_DNS_POLICY_INVALID'); };
const closed = () => failure('BROWSER_DNS_CLOSED');
const compare = (left, right) => {
  if (left === right) return 0;
  return left < right ? -1 : 1;
};
const exactKeys = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const bootstrapPolicy = freeze({
  version: 'vm-system-exact-endpoint-tls-v1', hostname: 'exact-operator-endpoint-only',
  tls: 'standard-ca-and-endpoint-hostname', redirects: false, targetFallback: false,
  fakeIpInfrastructure: '198.18.0.0/15', enterprisePrivateInfrastructure: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
});
const budgets = new WeakMap();

/** Internal owner token, shared across grant revisions of one captured browser session. */
export function createBrowserDnsBudget() {
  const token = Object.freeze({});
  budgets.set(token, { active: 0, exchanges: 0, tokens: browserDnsLimits.burst, lastRefill: Date.now() });
  return token;
}

function bindBudget(token, binding, rootDeadline, policy) {
  const budget = budgets.get(token);
  if (!budget) invalid();
  const identity = JSON.stringify([
    Object.entries(binding).filter(([key]) => !['revision', 'expiresAt'].includes(key)).sort(([left], [right]) => compare(left, right)),
    policy
  ]);
  if (budget.identity !== undefined && (budget.identity !== identity || rootDeadline > budget.rootDeadline)) invalid();
  budget.identity ??= identity;
  budget.rootDeadline = Math.min(budget.rootDeadline ?? rootDeadline, rootDeadline);
  return budget;
}

function operatorName(value) {
  let name;
  try { name = canonicalDnsName(value); } catch { invalid(); }
  if (isIP(name) || /^[0-9.]+$/.test(name)) invalid();
  return name;
}

function endpointUrl(value) {
  if (typeof value !== 'string' || value.length > browserDnsLimits.endpointBytes || !/^https:\/\//i.test(value) || /[\s\0?#\\]/.test(value)) invalid();
  let url;
  try { url = new URL(value); } catch { invalid(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname || isIP(url.hostname)) invalid();
  url.hostname = operatorName(url.hostname);
  return url.href;
}

/** Operator data only. Public discovery is explicit and never grants a network connection. */
export function normalizeBrowserDnsPolicy(raw) {
  if (!exactKeys(raw, ['version', 'views']) || raw.version !== protocol || !Array.isArray(raw.views) || raw.views.length > browserDnsLimits.views) invalid();
  let bytes;
  try { bytes = Buffer.byteLength(JSON.stringify(raw)); } catch { invalid(); }
  if (bytes > browserDnsLimits.policyBytes) invalid();
  const ids = new Set(), ownership = new Map();
  let names = 0, edges = 0, publicViews = 0;
  const views = raw.views.map(view => {
    if (!exactKeys(view, ['id', 'kind', 'endpoint', 'queryNames', 'cnameEdges', 'readinessName', ...(Object.hasOwn(view ?? {}, 'discovery') ? ['discovery'] : [])])
      || typeof view.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(view.id) || ids.has(view.id)
      || !['public', 'enterprise'].includes(view.kind) || !Array.isArray(view.queryNames)
      || !view.queryNames.length || !Array.isArray(view.cnameEdges)) invalid();
    if (Object.hasOwn(view, 'discovery') && (view.discovery !== 'public-only' || view.kind !== 'public')) invalid();
    ids.add(view.id);
    if (view.kind === 'public' && ++publicViews > 1) invalid();
    names += view.queryNames.length;
    edges += view.cnameEdges.length;
    if (names > browserDnsLimits.names || edges > browserDnsLimits.edges) invalid();
    const queryNames = view.queryNames.map(operatorName).sort();
    if (new Set(queryNames).size !== queryNames.length) invalid();
    const readinessName = operatorName(view.readinessName);
    if (!queryNames.includes(readinessName)) invalid();
    const cnameEdges = view.cnameEdges.map(edge => {
      if (!Array.isArray(edge) || edge.length !== 2) invalid();
      return edge.map(operatorName);
    }).sort((a, b) => compare(a.join('\0'), b.join('\0')));
    const edgeKeys = new Set(cnameEdges.map(edge => edge.join('\0')));
    if (edgeKeys.size !== cnameEdges.length) invalid();
    const allNames = new Set([...queryNames, ...cnameEdges.flat()]);
    for (const name of allNames) {
      if (ownership.has(name)) invalid();
      ownership.set(name, view.id);
    }
    const reached = new Set(), visiting = new Set(), depths = new Map();
    const visit = name => {
      if (visiting.has(name)) invalid();
      if (depths.has(name)) return depths.get(name);
      reached.add(name);
      visiting.add(name);
      let depth = 0;
      for (const [from, to] of cnameEdges) if (from === name) depth = Math.max(depth, 1 + visit(to));
      if (depth > dnsWireLimits.cnameDepth) invalid();
      visiting.delete(name);
      depths.set(name, depth);
      return depth;
    };
    queryNames.forEach(visit);
    if ([...allNames].some(name => !reached.has(name))) invalid();
    return { id: view.id, kind: view.kind, endpoint: endpointUrl(view.endpoint), queryNames, cnameEdges, readinessName, ...(view.discovery ? { discovery: view.discovery } : {}) };
  }).sort((a, b) => compare(a.id, b.id));
  return freeze({ version: protocol, views });
}

export async function describeBrowserDnsPolicy(policy) {
  const normalized = normalizeBrowserDnsPolicy(policy);
  const digest = createHash('sha256');
  for (const name of ['browser-egress-dns.mjs', 'browser-egress-dns-wire.mjs']) {
    digest.update(name).update('\0').update(await readFile(new URL(name, import.meta.url))).update('\0');
  }
  return freeze({ protocol, policy: normalized, limits: browserDnsLimits, bootstrapPolicy, budgetScope: 'captured-browser-session-v1', helperSha256: digest.digest('hex') });
}

const deniedV4 = new BlockList(), deniedV6 = new BlockList(), globalV6 = new BlockList(), fakeProviderV4 = new BlockList(), enterpriseProvider = new BlockList();
fakeProviderV4.addSubnet('198.18.0.0', 15, 'ipv4');
for (const range of bootstrapPolicy.enterprisePrivateInfrastructure) {
  const [address, prefix] = range.split('/');
  enterpriseProvider.addSubnet(address, Number(prefix), isIP(address) === 4 ? 'ipv4' : 'ipv6');
}
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [address, prefix] = range.split('/');
  deniedV4.addSubnet(address, Number(prefix), 'ipv4');
}
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const range of ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [address, prefix] = range.split('/');
  deniedV6.addSubnet(address, Number(prefix), 'ipv6');
}
const publicAddress = address => isIP(address) === 4 ? !deniedV4.check(address, 'ipv4')
  : isIP(address) === 6 && globalV6.check(address, 'ipv6') && !deniedV6.check(address, 'ipv6');
const providerAddress = (address, kind) => publicAddress(address)
  || isIP(address) === 4 && fakeProviderV4.check(address, 'ipv4')
  || kind === 'enterprise' && enterpriseProvider.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6');
const recordAddress = record => record.type === 1 ? [...record.data].join('.')
  : [...Array(8)].map((_, at) => record.data.readUInt16BE(at * 2).toString(16)).join(':');

class BrowserDnsResolver {
  #policy;
  #binding;
  #deadline;
  #onFailure;
  #io;
  #socket;
  #address;
  #port;
  #start;
  #close;
  #stopping = false;
  #failed = false;
  #rootTimer;
  #contexts = new Set();
  #probes = new Set();
  #probeQuestions = new Map();
  #views = new Map();
  #agents = new Set();
  #httpsSockets = new Set();
  #requests = new Set();
  #bootstraps = new Map();
  #budget;
  #onDiagnostic;
  #diagnose(stage) {
    const allowed = ['BUDGET_TOTAL', 'BUDGET_CONCURRENCY', 'BUDGET_RATE', 'TIMEOUT',
      'BROWSER_DNS_HTTP_FAILED', 'BROWSER_DNS_HTTP_INVALID', 'BROWSER_DNS_UNSAFE_ANSWER',
      'BROWSER_DNS_BOOTSTRAP_FAILED', 'BROWSER_DNS_CLOSED', 'RESPONSE_INVALID', 'UPSTREAM_RCODE', 'EMPTY_ANSWER'];
    if (!allowed.includes(stage)) stage = 'RESPONSE_INVALID';
    const seen = this.#budget.diagnosticStages ??= new Set();
    if (seen.has(stage)) return;
    seen.add(stage);
    const row = { stage, at: Date.now(), exchanges: this.#budget.exchanges,
      active: this.#budget.active, tokens: Math.floor(this.#budget.tokens) };
    try { this.#onDiagnostic(row); } catch { /* Diagnostics never change DNS authority or availability. */ }
  }
  constructor({ policy, binding, rootDeadline, onFailure, onDiagnostic, budget = createBrowserDnsBudget() }, io) {
    this.#policy = normalizeBrowserDnsPolicy(policy);
    let text;
    try { text = JSON.stringify(binding); } catch { invalid(); }
    if (!binding || Object.getPrototypeOf(binding) !== Object.prototype || !text || text === '{}' || Buffer.byteLength(text) > browserDnsLimits.bindingBytes || !Number.isSafeInteger(rootDeadline)
      || rootDeadline <= Date.now() || rootDeadline - Date.now() > browserDnsLimits.rootDurationMs || typeof onFailure !== 'function') invalid();
    this.#binding = text;
    this.#budget = bindBudget(budget, binding, rootDeadline, this.#policy);
    this.#deadline = rootDeadline;
    this.#onFailure = onFailure;
    this.#io = io;
    this.#onDiagnostic = onDiagnostic ?? (row => {
      const directory = process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR;
      if (!directory) return;
      let fd;
      try {
        fd = openSync(join(directory, `dns-diagnostics-${process.pid}-${randomBytes(8).toString('hex')}.jsonl`),
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        writeSync(fd, `${JSON.stringify(row)}\n`);
      } finally { if (fd !== undefined) closeSync(fd); }
    });
    for (const view of this.#policy.views) for (const name of view.queryNames) this.#views.set(name, view);
  }
  [inspect.custom]() { return 'BrowserDnsResolver [private configuration redacted]'; }
  toJSON() {
    let status = 'UNVERIFIED';
    if (this.#stopping) status = 'CLOSED';
    else if (this.address) status = 'BOUND';
    return { protocol, status };
  }
  get address() { return this.#stopping || Date.now() >= this.#deadline ? undefined : this.#address; }
  #live() {
    if (this.#stopping || Date.now() >= this.#deadline) throw closed();
  }
  #fatal(code) {
    if (this.#failed || this.#stopping) return;
    this.#failed = true;
    void this.close();
    try { this.#onFailure(code); } catch { /* The owner still loses its DNS transport. */ }
  }
  start() {
    if (this.#stopping || Date.now() >= this.#deadline) return Promise.reject(closed());
    if (this.#start) return this.#start;
    this.#start = this.#startSocket();
    this.#start.catch(() => {});
    return this.#start;
  }
  async #startSocket() {
    this.#live();
    this.#rootTimer = setTimeout(() => this.#fatal('BROWSER_DNS_EXPIRED'), this.#deadline - Date.now());
    try {
      const socket = this.#io.createSocket('udp4');
      this.#socket = socket;
      socket.on('error', () => this.#fatal('BROWSER_DNS_SOCKET_FAILED'));
      socket.on('close', () => { if (!this.#stopping) this.#fatal('BROWSER_DNS_SOCKET_FAILED'); });
      socket.on('message', (bytes, remote) => { void this.#receive(bytes, remote); });
      await new Promise((resolve, reject) => {
        const done = callback => value => {
          socket.off('listening', listening); socket.off('error', error); socket.off('close', stopped);
          callback(value);
        };
        const listening = done(resolve), error = done(() => reject(failure('BROWSER_DNS_SOCKET_FAILED'))), stopped = done(() => reject(closed()));
        socket.once('listening', listening); socket.once('error', error); socket.once('close', stopped);
        socket.bind({ address: '127.0.0.1', port: 0, exclusive: true });
      });
      this.#live();
      this.#port = socket.address().port;
      this.#address = `127.0.0.1:${this.#port}`;
      return this.#address;
    } catch (error) {
      this.#fatal('BROWSER_DNS_START_FAILED');
      await this.close();
      throw error?.code === 'BROWSER_DNS_CLOSED' ? error : failure('BROWSER_DNS_START_FAILED');
    }
  }
  #viewFor(name) {
    const exact = this.#views.get(name);
    if (exact) return exact;
    // Enterprise aliases must never leak into the public discovery resolver.
    if (this.#policy.views.some(view => view.kind === 'enterprise'
        && view.cnameEdges.some(edge => edge.includes(name)))) return undefined;
    return this.#policy.views.find(view => view.discovery === 'public-only');
  }
  #readResponse(bytes, question, view) {
    const reserved = new Set(this.#policy.views.filter(item => item.kind === 'enterprise')
      .flatMap(item => [...item.queryNames, ...item.cnameEdges.flat()]));
    return readDnsResponse(bytes, question, new Set(view.cnameEdges.map(edge => edge.join('\0'))),
      view.discovery === 'public-only' ? reserved : undefined);
  }
  #ownsProbe(question, remote) {
    const probe = this.#probeQuestions.get(`${question.id}:${question.name}:${question.type}`);
    if (!probe || !this.#probes.has(probe) || this.#stopping) return false;
    try { return probe.address().port === remote.port; }
    catch { return false; }
  }
  async #receive(bytes, remote) {
    if (this.#stopping || remote.address !== '127.0.0.1') return;
    let question;
    try { this.#live(); question = readDnsQuery(bytes); } catch { return; }
    let result = { rcode: 5, records: [] };
    const view = this.#viewFor(question.name);
    if (view) {
      try { result = await this.#resolve(question, view, this.#ownsProbe(question, remote)); }
      catch (error) {
        this.#diagnose(error?.diagnostic ?? error?.code);
        // Only the owner's exact readiness UDP socket may retry. Browser queries never do.
        const retry = this.#ownsProbe(question, remote)
          && (error?.diagnostic === 'TIMEOUT' || error?.code === 'BROWSER_DNS_HTTP_FAILED');
        if (retry) {
          try { result = await this.#resolve(question, view, true); }
          catch (second) { this.#diagnose(second?.diagnostic ?? second?.code); result = { rcode: 2, records: [] }; }
        } else result = { rcode: 2, records: [] };
      }
    }
    if (this.#stopping || Date.now() >= this.#deadline) return;
    const ttl = Math.min(browserDnsLimits.ttlSeconds, Math.floor((this.#deadline - Date.now()) / 1000));
    const reply = makeDnsReply(question, result, ttl);
    try { this.#socket.send(reply, remote.port, remote.address, error => { if (error) this.#fatal('BROWSER_DNS_SOCKET_FAILED'); }); }
    catch { this.#fatal('BROWSER_DNS_SOCKET_FAILED'); }
  }
  #takeBudget() {
    const now = Date.now();
    const budget = this.#budget;
    budget.tokens = Math.min(browserDnsLimits.burst, budget.tokens + (now - budget.lastRefill) * browserDnsLimits.rate / 1000);
    budget.lastRefill = now;
    if (budget.active >= browserDnsLimits.inFlight || budget.exchanges >= browserDnsLimits.exchanges || budget.tokens < 1) {
      throw Object.assign(failure('BROWSER_DNS_LIMIT'), { diagnostic: budget.exchanges >= browserDnsLimits.exchanges
        ? 'BUDGET_TOTAL' : budget.active >= browserDnsLimits.inFlight ? 'BUDGET_CONCURRENCY' : 'BUDGET_RATE' });
    }
    budget.tokens--; budget.exchanges++; budget.active++;
  }
  #bootstrap(view) {
    if (!this.#bootstraps.has(view.id)) {
      const promise = new Promise((resolve, reject) => {
        const hostname = new URL(view.endpoint).hostname;
        this.#io.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
          if (this.#stopping) return reject(closed());
          if (error || !Array.isArray(addresses) || !addresses.length || addresses.length > browserDnsLimits.bootstrapAddresses
            || addresses.some(item => !item || isIP(item.address) !== item.family || !providerAddress(item.address, view.kind))) return reject(failure('BROWSER_DNS_BOOTSTRAP_FAILED'));
          resolve(addresses.map(item => ({ address: item.address, family: item.family })));
        });
      });
      promise.catch(() => {});
      this.#bootstraps.set(view.id, promise);
    }
    return this.#bootstraps.get(view.id);
  }
  async #resolve(question, view, readiness = false) {
    this.#live();
    this.#takeBudget();
    const controller = new AbortController();
    const context = { controller, binding: this.#binding, question };
    this.#contexts.add(context);
    let timedOut = false;
    const timeoutMs = readiness ? browserDnsLimits.probeTimeoutMs : browserDnsLimits.timeoutMs;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.min(timeoutMs, this.#deadline - Date.now()));
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(closed()), { once: true }));
    try {
      const addresses = await Promise.race([this.#bootstrap(view), aborted]);
      this.#live();
      if (controller.signal.aborted) throw closed();
      const upstream = { ...question, id: randomBytes(2).readUInt16BE() };
      const body = makeDnsQuery(upstream);
      // One exact question only; a recursive provider's internal alias lookups remain its responsibility.
      const response = await Promise.race([this.#exchange(view, addresses, body, controller.signal), aborted]);
      this.#live();
      if (controller.signal.aborted || !this.#contexts.has(context) || context.binding !== this.#binding) throw closed();
      const result = this.#readResponse(response, upstream, view);
      if (view.kind === 'public' && result.records.some(record => record.type !== 5 && !publicAddress(recordAddress(record)))) throw failure('BROWSER_DNS_UNSAFE_ANSWER');
      if (result.rcode !== 0) this.#diagnose('UPSTREAM_RCODE');
      else if (!result.records.length) this.#diagnose('EMPTY_ANSWER');
      return result;
    } catch (error) {
      if (timedOut) error.diagnostic = 'TIMEOUT';
      throw error;
    } finally {
      clearTimeout(timer);
      controller.abort();
      this.#contexts.delete(context);
      this.#budget.active--;
    }
  }
  #exchange(view, addresses, body, signal) {
    let agent = this.#agentsByView?.get(view.id);
    if (!agent) {
      agent = new Agent({
        keepAlive: true, maxFreeSockets: 1, timeout: browserDnsLimits.timeoutMs,
        maxSockets: browserDnsLimits.inFlight, maxTotalSockets: browserDnsLimits.inFlight,
      });
      this.#agents.add(agent);
      this.#agentsByView ??= new Map();
      this.#agentsByView.set(view.id, agent);
    }
    const endpoint = new URL(view.endpoint);
    return new Promise((resolve, reject) => {
      const req = this.#io.request(endpoint, {
        // The abort signal owns the exchange deadline. Apply the agent timeout only to idle sockets.
        method: 'POST', agent, signal, timeout: 0, rejectUnauthorized: true, servername: endpoint.hostname,
        lookup: (hostname, options, callback) => {
          if (hostname !== endpoint.hostname || this.#stopping || signal.aborted) return callback(closed());
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        },
        headers: { 'Content-Type': 'application/dns-message', Accept: 'application/dns-message', 'Content-Length': String(body.length), 'Accept-Encoding': 'identity' },
      }, response => {
        const contentType = response.headers['content-type'];
        const size = response.headers['content-length'];
        if (response.statusCode !== 200 || typeof contentType !== 'string' || contentType.toLowerCase() !== 'application/dns-message'
          || response.headers['content-encoding'] || (size !== undefined && (typeof size !== 'string' || !/^\d+$/.test(size) || Number(size) > browserDnsLimits.responseBytes))) {
          response.destroy(); req.destroy(); reject(failure('BROWSER_DNS_HTTP_INVALID')); return;
        }
        const chunks = [];
        let length = 0;
        response.on('data', chunk => {
          length += chunk.length;
          if (length > browserDnsLimits.responseBytes) { response.destroy(); req.destroy(); reject(failure('BROWSER_DNS_HTTP_INVALID')); }
          else chunks.push(chunk);
        });
        response.once('error', () => reject(failure('BROWSER_DNS_HTTP_FAILED')));
        response.once('aborted', () => reject(failure('BROWSER_DNS_HTTP_FAILED')));
        response.once('end', () => {
          if (signal.aborted || this.#stopping || (size !== undefined && Number(size) !== length)) reject(closed());
          else resolve(Buffer.concat(chunks, length));
        });
      });
      req.once('error', () => reject(failure('BROWSER_DNS_HTTP_FAILED')));
      this.#requests.add(req);
      req.once('close', () => this.#requests.delete(req));
      req.once('socket', socket => {
        if (!this.#httpsSockets.has(socket)) {
          this.#httpsSockets.add(socket);
          socket.once('close', () => this.#httpsSockets.delete(socket));
        }
        if (this.#stopping || signal.aborted) socket.destroy();
      });
      req.end(body);
    });
  }
  #agentsByView;
  async #probeQuestion(question) {
    this.#live();
    const socket = this.#io.createSocket('udp4');
    this.#probes.add(socket);
    const probeKey = `${question.id}:${question.name}:${question.type}`;
    this.#probeQuestions.set(probeKey, socket);
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(failure('BROWSER_DNS_PROBE_FAILED')), Math.min(2 * browserDnsLimits.probeTimeoutMs + browserDnsLimits.probeGraceMs, this.#deadline - Date.now()));
        const complete = (error, result) => { clearTimeout(timer); error ? reject(error) : resolve(result); };
        socket.once('error', () => complete(failure('BROWSER_DNS_PROBE_FAILED')));
        socket.once('close', () => complete(closed()));
        socket.on('message', (bytes, remote) => {
          if (remote.address !== '127.0.0.1' || remote.port !== this.#port) return;
          try {
            const view = this.#viewFor(question.name);
            complete(null, this.#readResponse(bytes, question, view));
          } catch { complete(failure('BROWSER_DNS_PROBE_FAILED')); }
        });
        socket.send(makeDnsQuery(question), this.#port, '127.0.0.1', error => { if (error) complete(failure('BROWSER_DNS_PROBE_FAILED')); });
      });
    } finally {
      this.#probeQuestions.delete(probeKey);
      this.#probes.delete(socket);
      try { socket.close(); } catch { /* A concurrent owner close already closed the probe. */ }
    }
  }
  async probe() {
    try {
      await this.start();
      await Promise.all(this.#policy.views.map(async view => {
        let addresses = 0;
        for (const type of [1, 28]) {
          const response = await this.#probeQuestion({ name: view.readinessName, type, id: randomBytes(2).readUInt16BE() });
          if (response.rcode !== 0) throw failure('BROWSER_DNS_PROBE_FAILED');
          addresses += response.records.filter(record => record.type !== 5).length;
        }
        if (!addresses) throw failure('BROWSER_DNS_PROBE_FAILED');
      }));
      this.#live();
      return freeze({ status: 'READY', views: this.#policy.views.length, queries: this.#policy.views.length * 2 });
    } catch (error) {
      this.#fatal('BROWSER_DNS_PROBE_FAILED');
      throw error?.code === 'BROWSER_DNS_CLOSED' ? error : failure('BROWSER_DNS_PROBE_FAILED');
    }
  }
  close() {
    if (this.#close) return this.#close;
    this.#stopping = true;
    this.#address = undefined;
    clearTimeout(this.#rootTimer);
    const streams = [...this.#requests, ...this.#httpsSockets];
    const httpsClosed = streams.map(stream => new Promise(resolve => {
      if (stream.closed) resolve(true);
      else stream.once('close', () => resolve(true));
    }));
    for (const { controller } of this.#contexts) controller.abort();
    for (const stream of streams) stream.destroy();
    for (const agent of this.#agents) agent.destroy();
    const sockets = [...this.#probes, ...(this.#socket ? [this.#socket] : [])];
    const settled = Promise.all([...httpsClosed, ...sockets.map(socket => new Promise(resolve => {
      socket.once('close', () => resolve(true));
      try { socket.close(); } catch (error) { resolve(error.code === 'ERR_SOCKET_DGRAM_NOT_RUNNING'); }
    }))]);
    this.#close = (async () => {
      let timer;
      try {
        const complete = await Promise.race([settled.then(values => values.every(Boolean)), new Promise(resolve => { timer = setTimeout(() => resolve(false), browserDnsLimits.closeMs); })]);
        return freeze({ status: complete ? 'COMPLETE' : 'PARTIAL' });
      } finally { clearTimeout(timer); }
    })();
    return this.#close;
  }
}

/** Construct synchronously and register with the egress owner before awaiting start(). */
export function createBrowserDnsResolver(options, dependencies = {}) {
  return new BrowserDnsResolver(options, { createSocket, lookup, request, ...dependencies });
}
