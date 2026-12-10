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
import { mkdtemp, readdir, rm, readFile } from 'node:fs/promises';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoginTrace } from './login-trace.mjs';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
async function fixture(t, { prefill = async () => false, screenshot = async () => Buffer.from('synthetic'), deadline = 1100 } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const dir = await mkdtemp(join(tmpdir(), 'hb-login-deadline-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const records = [];
  let screenshots = 0;
  const page = { frames: () => [{ locator: () => ({ evaluateAll: prefill }) }],
    screenshot: async options => { screenshots++; return screenshot(options); } };
  const trace = createLoginTrace(page, join(dir, 'run.png'), record => records.push(record));
  trace.setDeadline(deadline);
  return { trace, records, dir, page, files: () => readdir(dir), screenshots: () => screenshots };
}

test('expired prefill evaluation cannot start screenshot or publish an artifact', async t => {
  const f = await fixture(t, { prefill: async () => { t.mock.timers.setTime(1101); return false; } });
  await assert.rejects(f.trace.phase('login-navigation', async () => {}, {}, true), /login_timeout/);
  assert.equal(f.screenshots(), 0);
  assert.deepEqual(await f.files(), []);
});

test('screenshot resolving after deadline cannot publish late bytes', async t => {
  const f = await fixture(t, { screenshot: async () => { t.mock.timers.setTime(1101); return Buffer.from('synthetic'); } });
  await assert.rejects(f.trace.phase('login-navigation', async () => {}, {}, true), /login_timeout/);
  assert.deepEqual(await f.files(), []);
  assert.notEqual(f.records[0].evidence.screenshotStatus, 'COMPLETE');
});

test('secret phase entered during capture suppresses the pending artifact', async t => {
  let f;
  f = await fixture(t, { screenshot: async () => { f.trace.secret(); return Buffer.from('synthetic'); } });
  await f.trace.phase('login-navigation', async () => {}, {}, true);
  assert.deepEqual(await f.files(), []);
});

test('stalled prefill inspection is bounded by the original deadline', async t => {
  let release;
  const f = await fixture(t, { prefill: () => new Promise(resolve => { release = resolve; }) });
  let settled = false;
  const pending = f.trace.phase('login-navigation', async () => {}, {}, true).then(() => { settled = true; }, () => { settled = true; });
  await flush();
  t.mock.timers.tick(120);
  await flush();
  const bounded = settled;
  release(false);
  await pending;
  assert.equal(bounded, true, 'capture must settle without waiting for a stalled browser evaluation');
  assert.deepEqual(await f.files(), []);
});

test('a stalled privacy inspection exhausts only the optional capture budget', async t => {
  let release;
  const f = await fixture(t, { deadline: 31_000, prefill: () => new Promise(resolve => { release = resolve; }) });
  let settled = false;
  const pending = f.trace.phase('login-navigation', async () => {
    t.mock.timers.setTime(1050);
  }, {}, true).then(() => { settled = true; });
  await flush();
  t.mock.timers.tick(2020);
  await flush();
  const bounded = settled;
  release(false);
  await pending;
  assert.equal(bounded, true, 'a slow privacy scan must not delay the next login phase');
  assert.equal(f.records[0].status, 'PASSED');
  assert.equal(f.records[0].evidence.screenshotStatus, 'CAPTURE_FAILED');
  assert.equal(f.records[0].evidence.captureDurationMs, 2020);
  assert.equal(f.records[0].durationMs, 2070);
  assert.equal(f.screenshots(), 0);
  assert.deepEqual(await f.files(), []);
  await f.trace.phase('login-discovery', async () => {});
  assert.equal(f.records[1].status, 'PASSED');
  assert.equal(f.records[1].evidence.captureDurationMs, undefined);
});

test('worker binds its original absolute login deadline before navigation', async () => {
  // Static wiring guard complements fake-page behavior without launching a browser.
  const source = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
  const create = source.indexOf('const loginTrace =');
  const navigate = source.indexOf("loginTrace.phase('login-navigation'", create);
  assert.match(source.slice(create, navigate), /loginTrace\??\.setDeadline\(\s*started\s*\+\s*timeoutMs/);
});


test('capture timeout preserves the primary action failure', async t => {
  const f = await fixture(t, { screenshot: async () => { t.mock.timers.setTime(1101); return Buffer.from('synthetic'); } });
  await assert.rejects(f.trace.phase('login-submit', async () => { throw new Error('credential_release_denied'); }), /credential_release_denied/);
  assert.equal(f.records[0].failureKind, 'CREDENTIAL_RELEASE_DENIED');
  assert.deepEqual(await f.files(), []);
});

test('cancellation during screenshot discards bytes and marks cancellation', async t => {
  let cancelled = false;
  const f = await fixture(t, { screenshot: async () => { cancelled = true; return Buffer.from('synthetic'); } });
  f.trace.setDeadline(2000, () => cancelled);
  await assert.rejects(f.trace.phase('login-navigation', async () => {}, {}, true), /runtime_cancelled/);
  assert.equal(f.records[0].status, 'CANCELLED');
  assert.deepEqual(await f.files(), []);
});

test('later deadline cannot extend original trace budget', async t => {
  const f = await fixture(t);
  f.trace.setDeadline(2000);
  t.mock.timers.setTime(1101);
  let acted = false;
  await assert.rejects(f.trace.phase('login-password-fill', async () => { acted = true; }), /login_timeout/);
  assert.equal(acted, false);
  assert.deepEqual(await f.files(), []);
});

test('valid capture publishes only the masked image with remaining screenshot timeout', async t => {
  const f = await fixture(t, { screenshot: async options => {
    assert.equal(options.timeout, 100);
    assert.equal(options.maskColor, '#111827');
    assert.equal(options.mask.length, 1);
    return Buffer.from('synthetic');
  } });
  await f.trace.phase('login-navigation', async () => {}, {}, true);
  assert.deepEqual(await f.files(), ['run-login-0.png']);
  assert.equal(f.records[0].evidence.screenshotStatus, 'COMPLETE');
});

test('a second trace cannot replace an existing published capture', async t => {
  const f = await fixture(t);
  await f.trace.phase('first', async () => {}, {}, true);
  const other = createLoginTrace(f.page, join(f.dir, 'run.png'));
  other.setDeadline(1100);
  const before = await readFile(join(f.dir, 'run-login-0.png'));
  f.page.screenshot = async () => Buffer.from('replacement');
  await other.phase('second', async () => {}, {}, true);
  assert.deepEqual(await readFile(join(f.dir, 'run-login-0.png')), before);
});

test('capture entry expiration cannot mark the phase successful', async t => {
  const f = await fixture(t);
  const original = Date.now;
  let calls = 0;
  t.mock.method(Date, 'now', () => ++calls >= 5 ? 1101 : original());
  await assert.rejects(f.trace.phase('navigation', async () => {}, {}, true), /login_timeout/);
  assert.notEqual(f.records[0].status, 'PASSED');
});

test('cleanup that stalls after publication cannot hold the phase past deadline', async t => {
  const f = await fixture(t);
  const originalRename = fs.link;
  t.mock.method(fs, 'link', async (...args) => {
    await originalRename(...args);
    t.mock.timers.setTime(1101);
  });
  t.mock.method(fs, 'rm', () => new Promise(() => {}));
  syncBuiltinESMExports();
  let settled = false;
  const pending = f.trace.phase('navigation', async () => {}, {}, true).then(() => { settled = true; }, () => { settled = true; });
  // Flush actual filesystem promises without advancing the mocked deadline until publication.
  for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(120);
  await flush();
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal(settled, true);
  await pending;
});

test('late successful link after timeout is cleaned without returning a reference', { timeout: 5000 }, async t => {
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const f = await fixture(t);
  const originalLink = fs.link;
  const originalRm = fs.rm;
  let cleaned;
  const publicationRemoved = new Promise(resolve => { cleaned = resolve; });
  t.mock.method(fs, 'rm', async (...args) => {
    await originalRm(...args);
    if (args[0] === join(f.dir, 'run-login-0.png')) cleaned();
  });
  let release;
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  t.mock.method(fs, 'link', async (...args) => {
    entered();
    await new Promise(resolve => { release = resolve; });
    await originalLink(...args);
  });
  syncBuiltinESMExports();
  const pending = f.trace.phase('navigation', async () => {}, {}, true);
  const rejected = assert.rejects(pending, /login_timeout/);
  await ready;
  t.mock.timers.tick(120);
  await rejected;
  assert.equal(f.records[0].evidence.screenshotRef, undefined);
  release();
  // Observe completed owned-publication removal, not an arbitrary count of event-loop turns.
  await publicationRemoved;
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(await f.files(), []);
});

for (const operation of ['writeFile', 'link']) {
  test(`${operation} failure publishes no reference or remaining private temporary`, async t => {
    const f = await fixture(t);
    t.mock.method(fs, operation, async () => { throw new Error('synthetic I/O failure'); });
    syncBuiltinESMExports();
    await f.trace.phase('navigation', async () => {}, {}, true);
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.equal(f.records[0].evidence.screenshotStatus, 'CAPTURE_FAILED');
    assert.equal(f.records[0].evidence.screenshotRef, undefined);
    assert.deepEqual(await f.files(), []);
  });
}

test('cleanup unlinks its publication once and cannot delete a later trace publication', async t => {
  const f = await fixture(t);
  const originalLink = fs.link;
  const originalRm = fs.rm;
  let release;
  let cleanupStarted;
  const ready = new Promise(resolve => { cleanupStarted = resolve; });
  let finalRemovals = 0;
  t.mock.method(fs, 'link', async (...args) => {
    await originalLink(...args);
    t.mock.timers.setTime(1101);
  });
  t.mock.method(fs, 'rm', async (...args) => {
    if (args[0] === join(f.dir, 'run-login-0.png')) {
      finalRemovals++;
      await originalRm(...args);
      cleanupStarted();
      await new Promise(resolve => { release = resolve; });
    } else await originalRm(...args);
  });
  syncBuiltinESMExports();
  const pending = f.trace.phase('first', async () => {}, {}, true);
  const rejected = assert.rejects(pending, /login_timeout/);
  await ready;
  t.mock.timers.tick(120);
  await rejected;
  t.mock.restoreAll();
  syncBuiltinESMExports();
  const second = createLoginTrace(f.page, join(f.dir, 'run.png'));
  second.setDeadline(2000);
  f.page.screenshot = async () => Buffer.from('second');
  await second.phase('second', async () => {}, {}, true);
  release();
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(finalRemovals, 1);
  assert.equal(await readFile(join(f.dir, 'run-login-0.png'), 'utf8'), 'second');
});

test('secret phase during temporary cleanup cannot return a completed reference', async t => {
  const f = await fixture(t);
  const originalRm = fs.rm;
  t.mock.method(fs, 'rm', async (...args) => {
    if (String(args[0]).endsWith('.tmp')) f.trace.secret();
    return originalRm(...args);
  });
  syncBuiltinESMExports();
  await f.trace.phase('navigation', async () => {}, {}, true);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal(f.records[0].evidence.screenshotStatus, 'SECRET_PHASE');
  assert.equal(f.records[0].evidence.screenshotRef, undefined);
  assert.deepEqual(await f.files(), []);
});


for (const reason of ['deadline', 'cancel']) {
  test(`capture ${reason} closes the failed page once without replacing primary failure`, async t => {
    let cancelled = false;
    let stopped = 0;
    const f = await fixture(t, { screenshot: async () => {
      if (reason === 'deadline') t.mock.timers.setTime(1101);
      else cancelled = true;
      return Buffer.from('synthetic');
    } });
    f.trace.setDeadline(1100, () => cancelled, () => stopped++);
    await assert.rejects(f.trace.phase('login-selection', async () => {
      throw new Error('credential_release_denied');
    }), /credential_release_denied/);
    assert.equal(stopped, 1);
    await assert.rejects(f.trace.phase('login-selection', async () => {}), /login_timeout|runtime_cancelled/);
    assert.equal(stopped, 1);
    assert.equal(f.records[0].failureKind, 'CREDENTIAL_RELEASE_DENIED');
    assert.deepEqual(await f.files(), []);
  });
}

for (const reason of ['deadline', 'cancel']) {
  test(`secret evidence stays sticky when capture enters after ${reason}`, async t => {
    const f = await fixture(t);
    let stopped = 0;
    let cancelled = false;
    f.trace.setDeadline(1100, () => cancelled, () => stopped++);
    f.trace.secret();
    if (reason === 'deadline') t.mock.timers.setTime(1101);
    else cancelled = true;
    await assert.rejects(f.trace.phase('login-success-check', async () => {}, {}, true),
      reason === 'deadline' ? /login_timeout/ : /runtime_cancelled/);
    assert.equal(f.records[0].evidence.screenshotStatus, 'SECRET_PHASE');
    assert.equal(f.records[0].evidence.screenshotRef, undefined);
    assert.equal(f.records[0].failureKind, reason === 'deadline' ? 'LOGIN_TIMEOUT' : 'RUNTIME_CANCELLED');
    assert.equal(stopped, 1);
    assert.deepEqual(await f.files(), []);
  });
}

for (const reason of ['deadline', 'cancel']) {
  test(`secret evidence stays sticky when capture becomes ${reason} in flight`, async t => {
    let cancelled = false;
    let stopped = 0;
    let f;
    f = await fixture(t, { screenshot: async () => {
      f.trace.secret();
      if (reason === 'deadline') t.mock.timers.setTime(1101);
      else cancelled = true;
      return Buffer.from('synthetic');
    } });
    f.trace.setDeadline(1100, () => cancelled, () => stopped++);
    await assert.rejects(f.trace.phase('login-selection', async () => {
      throw new Error('credential_release_denied');
    }), /credential_release_denied/);
    assert.equal(f.records[0].evidence.screenshotStatus, 'SECRET_PHASE');
    assert.equal(f.records[0].failureKind, 'CREDENTIAL_RELEASE_DENIED');
    assert.equal(f.records[0].evidence.screenshotRef, undefined);
    assert.equal(stopped, 1);
    assert.deepEqual(await f.files(), []);
  });
}
