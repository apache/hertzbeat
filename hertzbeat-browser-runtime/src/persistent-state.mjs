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
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { targetGateArtifact } from './target-gate-artifact.mjs';

const prefix = 'BROWSER_PERSISTENT_STATE_';
const codes = new Set(['INVALID', 'SCOPE', 'NOT_FRESH', 'SDK_UNSUPPORTED', 'FAILED', 'DEADLINE'].map(value => prefix + value));
const failure = code => Object.assign(new Error(code), { code });
const initialized = new WeakSet();
const codecSha256 = '313cdcf194876f26c5185bbff293dec3b585ab5790fc87b8ce9cec3db29a9377';
const wrapperSha256 = 'e8a1133e3d51c03fd29d773693db051ce94dfd7ef83e53530bfb936bc871ef20';
const gateWorker = `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`;
let codec;

function storageScript() {
  if (codec) return codec;
  try {
    const require = createRequire(import.meta.url);
    const playwright = realpathSync(require.resolve('playwright/package.json'));
    const pinned = createRequire(playwright);
    const core = pinned.resolve('playwright-core/package.json');
    const version = file => JSON.parse(readFileSync(file, 'utf8')).version;
    if (version(playwright) !== '1.56.1' || version(core) !== '1.56.1') throw new Error();
    const script = join(dirname(core), 'lib/generated/storageScriptSource.js');
    if (createHash('sha256').update(readFileSync(script)).digest('hex') !== wrapperSha256) throw new Error();
    const source = pinned(script).source;
    if (typeof source !== 'string'
        || createHash('sha256').update(source).digest('hex') !== codecSha256) throw new Error();
    codec = source;
    return source;
  } catch { throw failure(prefix + 'SDK_UNSUPPORTED'); }
}

function capture(snapshot, allowedOrigins) {
  try {
    if (!Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.some(origin => {
      const url = new URL(origin);
      return typeof origin !== 'string' || !['http:', 'https:'].includes(url.protocol) || url.origin !== origin;
    })) throw failure(prefix + 'SCOPE');
    const allowed = new Set(allowedOrigins), hosts = new Set(allowedOrigins.map(origin => new URL(origin).hostname.toLowerCase()));
    const serialized = JSON.stringify(snapshot ?? { cookies: [], origins: [] });
    if (serialized.length > 262144) throw failure(prefix + 'INVALID');
    const state = JSON.parse(serialized);
    if (!state || Object.keys(state).sort().join(',') !== 'cookies,origins' || !Array.isArray(state.cookies) || !Array.isArray(state.origins)) throw failure(prefix + 'INVALID');
    for (const cookie of state.cookies) {
      if (!cookie || ['name', 'value', 'domain', 'path'].some(key => typeof cookie[key] !== 'string') || !cookie.path.startsWith('/')) throw failure(prefix + 'INVALID');
      if (cookie.url !== undefined || !hosts.has(cookie.domain.replace(/^\./, '').toLowerCase())) throw failure(prefix + 'SCOPE');
    }
    const visited = new Set();
    for (const origin of state.origins) {
      if (!origin || !allowed.has(origin.origin) || visited.has(origin.origin)) throw failure(prefix + 'SCOPE');
      if (Object.keys(origin).some(key => !['origin', 'localStorage', 'indexedDB'].includes(key)) || !Array.isArray(origin.localStorage)
          || origin.localStorage.some(entry => !entry || typeof entry.name !== 'string' || typeof entry.value !== 'string')
          || origin.indexedDB !== undefined && !Array.isArray(origin.indexedDB)) throw failure(prefix + 'INVALID');
      visited.add(origin.origin);
    }
    return state;
  } catch (error) { throw failure(codes.has(error?.code) ? error.code : prefix + 'INVALID'); }
}

function budget(deadline, cancelled) {
  const end = deadline ?? Date.now() + 10_000;
  let stopped, reject;
  const interruption = new Promise((_, fail) => { reject = fail; });
  interruption.catch(() => {});
  const fail = code => {
    if (!stopped) { stopped = failure(code); reject(stopped); }
  };
  const check = () => {
    let cancelledNow;
    try { cancelledNow = cancelled(); } catch { cancelledNow = true; }
    if (!stopped && (cancelledNow || Date.now() >= end)) {
      fail(cancelledNow ? 'runtime_cancelled' : prefix + 'DEADLINE');
    }
    if (stopped) throw stopped;
  };
  const poll = setInterval(() => { try { check(); } catch {} }, 20);
  const timer = setTimeout(() => { try { check(); } catch {} }, Math.min(2_147_483_647, Math.max(1, end - Date.now())));
  return {
    check,
    fail,
    remaining: () => Math.max(1, end - Date.now()),
    async step(action) {
      check();
      const result = await Promise.race([Promise.resolve().then(action), interruption]);
      check();
      return result;
    },
    dispose() { clearInterval(poll); clearTimeout(timer); },
  };
}

function blankPage(context) {
  const pages = context.pages();
  if (pages.length !== 1
      || pages[0].url() !== 'about:blank' || pages[0].workers().length || context.backgroundPages().length
      || context.serviceWorkers().some(worker => worker.url() !== gateWorker)) throw failure(prefix + 'NOT_FRESH');
  return pages[0];
}

async function fresh(context, limit) {
  const browser = context.browser(), initial = blankPage(context);
  if (!browser?.isConnected() || browser.contexts().length !== 1 || browser.contexts()[0] !== context) throw failure(prefix + 'NOT_FRESH');
  const state = await limit.step(() => context.storageState({ indexedDB: true }));
  if (state.cookies.length || state.origins.length) throw failure(prefix + 'NOT_FRESH');
  const root = await limit.step(() => browser.newBrowserCDPSession());
  const page = await limit.step(() => context.newCDPSession(initial));
  const ids = await limit.step(() => root.send('Target.getBrowserContexts'));
  const info = await limit.step(() => page.send('Target.getTargetInfo'));
  if (info.targetInfo?.type !== 'page' || ids.browserContextIds.includes(info.targetInfo.browserContextId)) throw failure(prefix + 'NOT_FRESH');
  await limit.step(() => page.detach());
  await limit.step(() => root.detach());
  return initial;
}

async function close(context, error) {
  let timer;
  try {
    await Promise.race([Promise.resolve().then(() => context.close()), new Promise((_, reject) => {
      timer = setTimeout(() => reject(failure(prefix + 'FAILED')), 1000);
    })]);
  } catch { error.cleanupStatus = 'PARTIAL'; }
  finally { clearTimeout(timer); }
}

/** The owned factory supplies a new tmpfs DEFAULT context, before business scripts or target authority. */
export async function restorePersistentState(context, snapshot, allowedOrigins, options = {}) {
  let limit;
  try {
    if (!context || typeof context.close !== 'function' || initialized.has(context)) throw failure(prefix + 'NOT_FRESH');
    initialized.add(context);
    if (!options || typeof options !== 'object' || Object.keys(options).some(key => !['deadline', 'cancelled'].includes(key))
        || options.deadline !== undefined && !Number.isSafeInteger(options.deadline)
        || options.cancelled !== undefined && typeof options.cancelled !== 'function') throw failure(prefix + 'INVALID');
    limit = budget(options.deadline, options.cancelled ?? (() => false));
    limit.check();
    const state = capture(snapshot, allowedOrigins), source = storageScript();
    const initial = await fresh(context, limit);
    if (state.cookies.length) await limit.step(() => context.addCookies(state.cookies));
    if (!state.origins.length) {
      if (blankPage(context) !== initial) throw failure(prefix + 'NOT_FRESH');
      return;
    }
    const page = await limit.step(() => context.newPage());
    let expected;
    await limit.step(() => page.route('**/*', async route => {
      try {
        const request = route.request();
        if (request.url() === expected && request.method() === 'GET' && request.isNavigationRequest() && request.resourceType() === 'document') {
          await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>', headers: { 'cache-control': 'no-store' } });
        } else await route.abort('blockedbyclient');
      } catch { limit.fail(prefix + 'FAILED'); }
    }));
    for (const origin of state.origins) {
      expected = `${origin.origin}/`;
      await limit.step(() => page.goto(expected, { waitUntil: 'domcontentloaded', timeout: limit.remaining() }));
      // Keep the pinned SDK expression and encoded data contract, including its existing capture limitations.
      await limit.step(() => page.evaluate(`(() => { const module = {}; ${source}\nconst script = new (module.exports.StorageScript())(false); return script.restore(${JSON.stringify(origin)}); })()`));
      await limit.step(() => page.evaluate(async () => {
        for (const info of await indexedDB.databases()) {
          const open = indexedDB.open(info.name);
          const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
          if (db.objectStoreNames.length) {
            const tx = db.transaction([...db.objectStoreNames], 'readonly');
            const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
            for (const name of db.objectStoreNames) tx.objectStore(name).count();
            await done;
          }
          db.close();
        }
      }));
    }
    await limit.step(() => page.close());
    if (blankPage(context) !== initial) throw failure(prefix + 'NOT_FRESH');
  } catch (caught) {
    const code = codes.has(caught?.code) || caught?.code === 'runtime_cancelled' ? caught.code : prefix + 'FAILED';
    const error = failure(code);
    await close(context, error);
    throw error;
  } finally { limit?.dispose(); }
}
