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
import { inspect } from 'node:util';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { NekoDesktop } from './neko-desktop.mjs';

async function fixture(t, fail) {
  const calls = [];
  let closed = 0, revoked = false, logins = 0, connected = false;
  const sessionToken = 'session-token-kept-in-private-pipe';
  const server = createServer(async (request, response) => {
    const path = request.url;
    const authorization = request.headers.authorization;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length && JSON.parse(Buffer.concat(chunks).toString());
    const options = { method: request.method };
    const send = (data, status = 200) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(data === undefined ? undefined : JSON.stringify(data));
    };
    calls.push({ path, method: options.method, authorization, body });
    if (fail?.(path, options)) { response.destroy(); return; }
    if (path === '/api/login') {
      assert.equal(body.password, 'private-password');
      return send({ id: `workspace-${++logins}`, token: sessionToken,
        profile: { is_admin: false, can_host: true } });
    }
    if (path === '/api/whoami') {
      assert.equal(authorization, `Bearer ${sessionToken}`);
      assert(revoked);
      return send(undefined, 401);
    }
    assert.equal(authorization, 'Bearer private-api-token');
    if (path.startsWith('/api/sessions/')) {
      if (options.method === 'GET') return send({ id: path.split('/').at(-1), state: { is_connected: connected } });
      revoked = true;
    }
    if (path === '/api/room/control') return send({ has_host: false });
    return send(undefined, 204);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const desktop = new NekoDesktop({ serverUrl: `http://127.0.0.1:${server.address().port}`, mediaPort: 12346,
    display: ':101', xauthority: '/private/Xauthority', apiToken: 'private-api-token', password: 'private-password',
    cleanup: async () => { closed++; } });
  return { desktop, calls, closed: () => closed, setConnected: value => { connected = value; } };
}

test('Neko is opt-in and diagnostic serialization omits every credential', async t => {
  assert.equal(await NekoDesktop.open({}), undefined);
  assert.equal(await NekoDesktop.open({ HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot' }), undefined);
  await assert.rejects(NekoDesktop.open({ HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'misspelled' }), /INVALID_NEKO_CONFIGURATION/);
  const { desktop } = await fixture(t);
  const descriptor = await desktop.take();
  assert.equal(descriptor.provider, 'neko');
  assert.equal(descriptor.sessionId, 'workspace-1');
  assert.equal(descriptor.token, 'session-token-kept-in-private-pipe');
  assert(!inspect(desktop).includes(descriptor.token));
  assert(!JSON.stringify(desktop).includes(descriptor.token));
  assert(!JSON.stringify(desktop).includes('private-api-token'));
  await desktop.close();
});

test('release locks controls, resets held input, deletes the token, and verifies revocation before retake', async t => {
  const { desktop, calls } = await fixture(t);
  const first = await desktop.take();
  assert.deepEqual(await desktop.take(), first, 'refresh keeps the same active lease');
  await desktop.release();
  assert.deepEqual(calls.slice(2).map(call => `${call.method} ${call.path}`), [
    'POST /api/room/settings', 'POST /api/room/control/take', 'POST /api/room/control/reset',
    'DELETE /api/sessions/workspace-1', 'GET /api/whoami', 'GET /api/room/control',
  ]);
  assert.deepEqual(calls[2].body, { locked_controls: true });
  assert.throws(() => desktop.view(), /WORKSPACE_REMOTE_UNAVAILABLE/);
  assert.equal((await desktop.take()).sessionId, 'workspace-2');
  await desktop.close();
});

test('failed remote revocation closes the dedicated transport and never returns upstream details', async t => {
  const { desktop, closed } = await fixture(t, path => path.startsWith('/api/sessions/'));
  await desktop.take();
  await assert.rejects(desktop.release(), /^Error: WORKSPACE_REMOTE_UNAVAILABLE$/);
  assert.equal(closed(), 1);
  assert.throws(() => desktop.view(), /WORKSPACE_REMOTE_UNAVAILABLE/);
  await assert.rejects(desktop.take(), /WORKSPACE_REMOTE_UNAVAILABLE/);
  await desktop.close();
  assert.equal(closed(), 1);
});

test('connection renewal checks the current server-side viewer rather than possession of a token', async t => {
  const { desktop, setConnected } = await fixture(t);
  assert.equal(await desktop.connected(), false);
  await desktop.take();
  assert.equal(await desktop.connected(), false);
  setConnected(true);
  assert.equal(await desktop.connected(), true);
  await desktop.release();
  assert.equal(await desktop.connected(), false);
  await desktop.close();
});


test('private API bypasses Node environment proxies while retaining the caller proxy environment', async t => {
  const { desktop, calls } = await fixture(t);
  const proxy = createServer();
  let connections = 0, captured = '';
  const sockets = new Set();
  proxy.on('connect', (request, socket, head) => {
    connections++;
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    const target = new URL(desktop.serverUrl);
    if (request.url !== target.host) { socket.destroy(); return; }
    const peer = connect(Number(target.port), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) peer.write(head);
      socket.pipe(peer); peer.pipe(socket);
    });
    socket.on('data', chunk => { captured += chunk; });
    socket.on('error', () => peer.destroy()); peer.on('error', () => socket.destroy());
    socket.on('close', () => peer.destroy());
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve));
    await desktop.close();
  });
  const moduleURL = new URL('./neko-desktop.mjs', import.meta.url).href;
  const code = `import { NekoDesktop } from ${JSON.stringify(moduleURL)};
    const desktop = new NekoDesktop({ serverUrl: ${JSON.stringify(desktop.serverUrl)},
      apiToken: 'private-api-token', password: 'private-password' });
    await desktop.take(); await desktop.close();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'ignore'],
    env: { PATH: process.env.PATH, HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`,
      HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: '', NODE_USE_ENV_PROXY: '1' } });
  t.after(() => child.kill('SIGKILL'));
  assert.equal((await once(child, 'close'))[0], 0);
  assert.equal(calls.length, 2, 'both authenticated requests reached the local API');
  assert.equal(connections, 0);
  assert(!captured.includes('private-api-token'));
  assert(!captured.includes('private-password'));
});

test('private API rejects redirects and oversized or unfinished responses within its bounded deadline', async t => {
  for (const behavior of ['redirect', 'oversized', 'unfinished']) {
    const server = createServer((_request, response) => {
      if (behavior === 'redirect') { response.writeHead(302, { Location: 'http://127.0.0.1:1/' }); response.end(); }
      else if (behavior === 'oversized') { response.writeHead(200); response.end(' '.repeat(65537)); }
      else { response.writeHead(200); response.write('{'); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const desktop = new NekoDesktop({ serverUrl: `http://127.0.0.1:${server.address().port}`,
      apiToken: 'synthetic-api-token', password: 'synthetic-password' });
    t.after(async () => { await desktop.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const started = Date.now();
    await assert.rejects(desktop.take(), /^Error: WORKSPACE_REMOTE_UNAVAILABLE$/);
    assert(Date.now() - started < 1500, `${behavior} must not strand the private command reader`);
  }
});

test('startup dismissal requires the sole untouched blank page and the unique Chromium automation infobar', async () => {
  const desktop = new NekoDesktop({});
  for (const [url, pageCount, buckets, expected] of [
    ['https://example.invalid/', 1, [], []],
    ['about:blank', 2, [], []],
    ['about:blank', 1, [], ['Browser.getHistogram', 'detach']],
    ['about:blank', 1, [{ low: 74, high: 75, count: 1 }], ['Browser.getHistogram', 'detach']],
    ['about:blank', 1, [{ low: 73, high: 74, count: 1 }, { low: 74, high: 75, count: 1 }], ['Browser.getHistogram', 'detach']],
    ['about:blank', 1, [{ low: 73, high: 74, count: 3 }], ['Browser.getHistogram', 'evaluate', 'detach']],
  ]) {
    const calls = [];
    const context = { pages: () => Array(pageCount).fill(page), newCDPSession: async () => ({
      send: async (method, params) => {
        calls.push(method);
        assert.deepEqual(params, { name: 'InfoBar.Shown' });
        return { histogram: { count: buckets.reduce((n, b) => n + b.count, 0), buckets } };
      },
      detach: async () => { calls.push('detach'); },
    }) };
    const page = { url: () => url, context: () => context, evaluate: async () => { calls.push('evaluate'); return null; } };
    await desktop.dismissStartupAutomationInfoBar(page);
    assert.deepEqual(calls, expected);
  }
  await desktop.close();
});
