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
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runRuntimeProbe } from './runtime-probe.mjs';

const native = process.platform === 'linux' && !!process.env.HERTZBEAT_BROWSER_NEKO_BINARY;
async function reaped(pid) {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return; throw error; }
    await delay(20);
  }
  const state = await readFile(`/proc/${pid}/stat`, 'utf8').then(value => value.slice(value.lastIndexOf(')') + 1).trim().split(/\s+/)[0], () => 'exited');
  assert.fail(`owned startup child was not reaped: ${state}`);
}
const environment = () => {
  const result = { ...process.env, HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'neko' };
  delete result.HERTZBEAT_BROWSER_NEKO_HTTP_PORT; delete result.HERTZBEAT_BROWSER_NEKO_MEDIA_PORT;
  return result;
};

test('Neko doctor proves headed sandbox launch and API revocation, then removes its own desktop', { skip: !native }, async t => {
  const reserved = createServer();
  reserved.listen(0, '127.0.0.1'); await once(reserved, 'listening');
  t.after(() => new Promise(resolve => reserved.close(resolve)));
  let desktop, browser;
  const result = await runRuntimeProbe({ ...environment(), HERTZBEAT_BROWSER_NEKO_HTTP_PORT: String(reserved.address().port) },
    { desktop: value => { desktop = value; }, browser: value => { browser = value; } });
  assert.equal(result.status, 'READY');
  assert.equal(result.workspaceTransport, 'neko');
  assert.equal(result.desktopReady, true); assert.equal(result.desktopStopped, true);
  assert.equal(result.chromiumSandbox, true); assert.equal(result.cleanupStatus, 'COMPLETE');
  assert.equal(browser.isConnected(), false);
  assert.equal(reserved.listening, true, 'probe ports must not bind or stop configured Flow ports');
  assert.notEqual(new URL(desktop.serverUrl).port, String(reserved.address().port));
  await assert.rejects(access(dirname(desktop.xauthority)), { code: 'ENOENT' });
  const serialized = JSON.stringify(result);
  for (const privateField of ['token', 'serverUrl', 'password', 'Xauthority', desktop.serverUrl]) assert(!serialized.includes(privateField));
});

test('a Chromium launch failure still disposes the Neko desktop allocated by the doctor', { skip: !native }, async () => {
  let desktop;
  await assert.rejects(runRuntimeProbe({ ...environment(), HERTZBEAT_BROWSER_EXECUTABLE_PATH: '/nonexistent/doctor-chromium' },
    { desktop: value => { desktop = value; } }), { code: 'CHROMIUM_UNAVAILABLE' });
  await assert.rejects(access(dirname(desktop.xauthority)), { code: 'ENOENT' });
});

for (const signal of ['SIGTERM', 'SIGINT']) test(`${signal} during doctor desktop startup reaps only its owned resources`, {
  skip: !native, timeout: 10000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-doctor-startup-'));
  const marker = join(directory, 'started.json'), binary = join(directory, 'delayed-neko');
  await writeFile(binary, `#!${process.execPath}\nconst {writeFileSync}=require('node:fs');\nwriteFileSync(${JSON.stringify(marker)},JSON.stringify({pid:process.pid,configuration:process.argv.at(-1)}));\nsetInterval(()=>{},1000);\n`, { mode: 0o700 });
  const child = spawn(process.execPath, [new URL('./worker.mjs', import.meta.url).pathname, '--probe'], {
    env: { ...environment(), HERTZBEAT_BROWSER_NEKO_BINARY: binary }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  let allocated;
  try {
    const deadline = Date.now() + 5000;
    while (!allocated) {
      allocated = await readFile(marker, 'utf8').then(JSON.parse, () => undefined);
      assert(Date.now() < deadline);
      if (!allocated) await delay(20);
    }
    child.kill(signal); await closed;
    assert.equal(child.exitCode, 124);
    await reaped(allocated.pid);
    await assert.rejects(access(dirname(allocated.configuration)), { code: 'ENOENT' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed;
    if (allocated) { try { process.kill(allocated.pid, 'SIGKILL'); } catch { /* Already reaped. */ } }
    await rm(directory, { recursive: true, force: true });
  }
});

test('interrupting an unfinished Chromium launch also removes its private desktop and pending browser', {
  skip: !native, timeout: 10000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-doctor-browser-startup-'));
  const marker = join(directory, 'started.json'), binary = join(directory, 'delayed-chromium');
  await writeFile(binary, `#!${process.execPath}\nconst {writeFileSync}=require('node:fs');\nwriteFileSync(${JSON.stringify(marker)},JSON.stringify({pid:process.pid,authority:process.env.XAUTHORITY}));\nsetInterval(()=>{},1000);\n`, { mode: 0o700 });
  const child = spawn(process.execPath, [new URL('./worker.mjs', import.meta.url).pathname, '--probe'], {
    env: { ...environment(), HERTZBEAT_BROWSER_EXECUTABLE_PATH: binary }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  let allocated;
  try {
    const deadline = Date.now() + 5000;
    while (!allocated) {
      allocated = await readFile(marker, 'utf8').then(JSON.parse, () => undefined);
      assert(Date.now() < deadline);
      if (!allocated) await delay(20);
    }
    child.kill('SIGINT'); await closed;
    assert.equal(child.exitCode, 124);
    await reaped(allocated.pid);
    await assert.rejects(access(dirname(allocated.authority)), { code: 'ENOENT' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed;
    if (allocated) { try { process.kill(allocated.pid, 'SIGKILL'); } catch { /* Already reaped. */ } }
    await rm(directory, { recursive: true, force: true });
  }
});
