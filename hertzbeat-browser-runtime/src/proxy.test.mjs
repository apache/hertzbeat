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
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

test('pinned Node uses an existing HTTP proxy for model fetch without target DNS preflight', async () => {
  const urls = [];
  const proxy = createServer((request, response) => {
    urls.push(request.url);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"synthetic":true}');
  });
  proxy.on('connect', (request, socket) => {
    assert.equal(request.url, 'synthetic-model.invalid:80');
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', data => {
      assert.match(data.toString(), /^POST \/v2\/chat\/completions HTTP\/1.1/);
      urls.push('http://synthetic-model.invalid/v2/chat/completions');
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}');
    });
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const child = spawn(process.execPath, ['-e',
    "const r = await fetch('http://synthetic-model.invalid/v2/chat/completions', {method:'POST'}); await r.text(); process.exitCode = r.ok ? 0 : 1;"], {
    env: { PATH: '/usr/bin:/bin', NODE_USE_ENV_PROXY: '1', HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: '' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    const code = await new Promise(resolve => child.once('exit', resolve));
    assert.equal(code, 0);
    assert.deepEqual(urls, ['http://synthetic-model.invalid/v2/chat/completions']);
  } finally {
    clearTimeout(timer);
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
});
