/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'vite';

// Bundle only the production client and this adapter. No dev proxy, production
// credentials, backend or public file directory is available to the fixture.
const built = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  resolve: { alias: { '@': resolve('src') } },
  build: {
    write: false,
    lib: { entry: resolve('scripts/browser/session-ordering-entry.mjs'), name: 'fixture', formats: ['iife'] }
  }
});
const [bundle] = Array.isArray(built) ? built : [built];
const { code } = bundle.output.find(item => item.type === 'chunk' && item.isEntry);
const pending = new Map();
const initial = () => ({ events: [], reads: 0, refreshes: 0, logins: 0 });
let state = initial();
const data = {
  authenticated: true,
  username: 'synthetic-operator',
  workspaceId: 'fixture',
  roles: ['admin'],
  expiresAt: null
};
const cookie = 'hb_audit_session=synthetic; HttpOnly; SameSite=Strict; Path=/';
const clear = 'hb_audit_session=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/';

function stream(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Set-Cookie': clear });
  res.write(': ready\n\n');
}

createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1:4288');
  const name = searchParams.get('name');
  res.setHeader('Cache-Control', 'no-store');
  const send = value => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(value));
  };
  if (pathname === '/') {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<!doctype html><title>Session ordering fixture</title><script src="/client.js"></script>');
  }
  if (pathname === '/client.js') {
    res.setHeader('Content-Type', 'application/javascript');
    return res.end(code);
  }
  if (pathname === '/control/reset') {
    for (const response of pending.values()) response.destroy();
    pending.clear();
    state = initial();
    return send({});
  }
  if (pathname === '/control/status') return send({ ...state, pending: [...pending.keys()] });
  if (pathname === '/control/release') {
    const held = pending.get(name);
    pending.delete(name);
    if (held && !held.destroyed) {
      state.events.push('clear:' + name);
      if (held.req.url.startsWith('/api/ordinary/')) {
        held.writeHead(401, { 'Set-Cookie': clear });
        held.end();
      } else stream(held);
    }
    return send({});
  }
  if (req.method === 'DELETE' && pathname === '/api/ui/session') {
    res.statusCode = 503;
    return send({ code: 1, data: null });
  }
  if (req.method === 'POST' && ['/api/ui/session', '/api/ui/session/refresh'].includes(pathname)) {
    req.resume();
    if (pathname.endsWith('/refresh')) state.refreshes++;
    else {
      state.events.push('login');
      state.logins++;
    }
    res.setHeader('Set-Cookie', cookie);
    return send({ code: 0, data });
  }
  if (pathname === '/api/read') {
    state.reads++;
    return send({ cookiePresent: req.headers.cookie?.split('; ').includes('hb_audit_session=synthetic') ?? false });
  }
  if (pathname === '/api/stream/open') return stream(res);
  if (name && ['/api/ordinary/delay', '/api/stream/delay', '/api/events/delay'].includes(pathname)) {
    state.reads++;
    state.events.push('start:' + name);
    pending.set(name, res);
    return;
  }
  res.writeHead(404).end();
}).listen(4288, '127.0.0.1');
