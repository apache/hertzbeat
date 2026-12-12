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
import { chromium } from 'playwright';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { restorePersistentState } from './persistent-state.mjs';

const origin = 'https://persistent.fixture.invalid';
const hash = value => createHash('sha256').update(value).digest('hex');
const options = {
  headless: true, chromiumSandbox: true, proxy: { server: 'http://127.0.0.1:9' },
  ...(process.env.HERTZBEAT_PERSISTENT_STATE_EXECUTABLE ? { executablePath: process.env.HERTZBEAT_PERSISTENT_STATE_EXECUTABLE } : {}),
};

async function fixture(name, action) {
  const directory = await mkdtemp(join(process.env.HERTZBEAT_PERSISTENT_STATE_TMPDIR || tmpdir(), 'hb-persistent-state-'));
  const browsers = new Set(), contexts = new Set(), pids = new Set(), profiles = new Set();
  const receipt = { name, syntheticOnly: true, unexpectedRequests: 0, defaultContexts: 0, status: 'IN_PROGRESS' };
  const capture = async browser => {
    browsers.add(browser);
    const cdp = await browser.newBrowserCDPSession();
    try {
      const values = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter(value => value.type === 'browser');
      assert.equal(values.length, 1); pids.add(values[0].id);
      const { arguments: args } = await cdp.send('Browser.getBrowserCommandLine');
      assert(!args.includes('--no-sandbox') && !args.includes('--disable-web-security'));
      const profile = args.find(value => value.startsWith('--user-data-dir='));
      assert(profile); profiles.add(profile.slice('--user-data-dir='.length));
      receipt.browser = browser.version(); receipt.sandboxEnabled = true;
    } finally { await cdp.detach(); }
  };
  const synthetic = async context => {
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) { receipt.unexpectedRequests++; return route.abort('blockedbyclient'); }
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' });
    });
  };
  const source = async () => {
    const browser = await chromium.launch(options); await capture(browser);
    const context = await browser.newContext({ serviceWorkers: 'block' }); contexts.add(context); await synthetic(context);
    return context;
  };
  const persistent = async label => {
    const context = await chromium.launchPersistentContext(join(directory, label), { ...options, serviceWorkers: 'block' });
    contexts.add(context); await capture(context.browser()); await synthetic(context); receipt.defaultContexts++;
    return context;
  };
  const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } };
  try { await action({ source, persistent, receipt }); receipt.status = 'PASS'; }
  finally {
    const closed = await Promise.allSettled([...contexts].map(context => context.close()));
    const browserClosed = await Promise.allSettled([...browsers].map(browser => browser.close()));
    for (let count = 0; count < 30 && [...pids].some(alive); count++) await setTimeout(50);
    receipt.browserOwners = [...pids]; receipt.remainingBrowserOwners = [...pids].filter(alive);
    receipt.contextsClosed = closed.every(value => value.status === 'fulfilled'); receipt.browsersClosed = browserClosed.every(value => value.status === 'fulfilled');
    await rm(directory, { recursive: true, force: true });
    receipt.profileRemoved = await stat(directory).then(() => false, error => error.code === 'ENOENT');
    receipt.allProfilesRemoved = (await Promise.all([...profiles].map(profile => stat(profile).then(() => false, error => error.code === 'ENOENT')))).every(Boolean);
    if (process.env.HERTZBEAT_PERSISTENT_STATE_EVIDENCE) await writeFile(join(process.env.HERTZBEAT_PERSISTENT_STATE_EVIDENCE, `${name}.json`), JSON.stringify(receipt, null, 2) + '\n');
    assert.deepEqual(receipt.remainingBrowserOwners, []);
    assert.equal(receipt.profileRemoved, true); assert.equal(receipt.allProfilesRemoved, true); assert.equal(receipt.contextsClosed, true); assert.equal(receipt.browsersClosed, true); assert.equal(receipt.unexpectedRequests, 0);
  }
}

test('real DEFAULT restore preserves typed state and its initial blank with a separate private control context', { timeout: 20_000 }, async () => {
  await fixture('default-state', async ({ source, persistent, receipt }) => {
    const captured = await source(), page = await captured.newPage();
    await page.goto(origin + '/app', { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      localStorage.setItem('synthetic', 'fixture'); sessionStorage.setItem('not-exported', 'synthetic-session-marker');
      const request = indexedDB.open('synthetic', 2);
      request.onupgradeneeded = () => { const store = request.result.createObjectStore('records', { keyPath: 'id', autoIncrement: true }); store.createIndex('label', 'label', { unique: true }); };
      const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const tx = db.transaction('records', 'readwrite');
      const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
      tx.objectStore('records').add({ label: 'fixture', when: new Date('2026-01-02T03:04:05Z'), bytes: new Uint8Array([0, 1, 255]), zero: 0, flag: false });
      await done; db.close();
    });
    await captured.addCookies([{ name: 'synthetic', value: 'fixture', domain: new URL(origin).hostname, path: '/app', expires: -1, httpOnly: true, secure: true, sameSite: 'Strict' }]);
    const state = await captured.storageState({ indexedDB: true });
    assert(!JSON.stringify(state).includes('synthetic-session-marker'));
    const context = await persistent('restored'), browser = context.browser(), initial = context.pages()[0];
    const cdp = await browser.newBrowserCDPSession();
    const control = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
    try {
      await restorePersistentState(context, state, [origin], { deadline: Date.now() + 5000 });
      assert.deepEqual(context.pages(), [initial]); assert.equal(initial.url(), 'about:blank');
      const actual = await context.storageState({ indexedDB: true }); assert.deepEqual(actual, state);
      receipt.sourceStateSha256 = hash(JSON.stringify(state)); receipt.restoredStateSha256 = hash(JSON.stringify(actual));
      const business = await context.newPage();
      await business.route('**/first', route => route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><script>globalThis.read=(async()=>{const open=indexedDB.open('synthetic');const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});const store=db.transaction('records').objectStore('records');const req=store.index('label').get('fixture');const row=await new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});const value={local:localStorage.getItem('synthetic'),session:sessionStorage.length,keyPath:store.keyPath,autoIncrement:store.autoIncrement,id:row.id,when:row.when.toISOString(),bytes:[...row.bytes],zero:row.zero,flag:row.flag};db.close();return value})()</script>` }));
      await business.goto(origin + '/first', { waitUntil: 'domcontentloaded' });
      assert.deepEqual(await business.evaluate(() => globalThis.read), { local: 'fixture', session: 0, keyPath: 'id', autoIncrement: true, id: 1, when: '2026-01-02T03:04:05.000Z', bytes: [0, 1, 255], zero: 0, flag: false });
      await business.close(); receipt.initialBlankPreserved = true; receipt.privateControlTolerated = true;
    } finally { await cdp.send('Target.disposeBrowserContext', { browserContextId: control }).catch(() => {}); await cdp.detach().catch(() => {}); }
  });
});

test('real pending renderer cancellation closes the DEFAULT browser and owned profile', { timeout: 12_000 }, async () => {
  await fixture('cancelled-state', async ({ persistent, receipt }) => {
    const context = await persistent('cancelled'), browser = context.browser(), newPage = context.newPage.bind(context);
    let entered, cancelled = false;
    const waiting = new Promise(resolve => { entered = resolve; });
    context.newPage = async (...args) => {
      const page = await newPage(...args);
      const evaluate = page.evaluate.bind(page);
      await page.exposeFunction('__syntheticRestoreEntered', () => entered());
      page.evaluate = () => evaluate(async () => { await globalThis.__syntheticRestoreEntered(); return new Promise(() => {}); });
      return page;
    };
    const state = { cookies: [], origins: [{ origin, localStorage: [{ name: 'synthetic', value: 'fixture' }], indexedDB: [] }] };
    const restore = restorePersistentState(context, state, [origin], { cancelled: () => cancelled, deadline: Date.now() + 5000 });
    const rejected = assert.rejects(restore, error => error.code === 'runtime_cancelled' && error.cause === undefined);
    rejected.catch(() => {});
    let entryTimer;
    try {
      await Promise.race([waiting, new Promise((_, reject) => { entryTimer = globalThis.setTimeout(() => reject(new Error('Synthetic renderer did not enter')), 2000); })]);
      const started = Date.now(); cancelled = true; await rejected;
      assert.equal(browser.isConnected(), false); assert(Date.now() - started < 2000);
    } finally { globalThis.clearTimeout(entryTimer); cancelled = true; await rejected.catch(() => {}); }
    receipt.cancelledRestoreClosedBrowser = true;
  });
});
