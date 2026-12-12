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
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { restorePersistentState } from './persistent-state.mjs';
import { targetGateArtifact } from './target-gate-artifact.mjs';

const origin = 'https://storage.fixture.invalid';
const gateWorker = `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`;
const empty = () => ({ cookies: [], origins: [] });
const state = () => ({ cookies: [{ name: 'synthetic', value: 'fixture', domain: '.storage.fixture.invalid', path: '/app', expires: -1, httpOnly: true, secure: true, sameSite: 'Strict' }], origins: [{ origin, localStorage: [{ name: 'synthetic', value: 'fixture' }], indexedDB: [] }] });

function fixture(options = {}) {
  const calls = [];
  const initial = { url: () => 'about:blank', workers: () => [] };
  const page = {
    route: async (pattern, handler) => { calls.push('route'); page.handler = handler; },
    unroute: async () => { calls.push('unroute'); },
    goto: async url => { calls.push(['goto', url]); },
    evaluate: async value => { calls.push(typeof value === 'string' ? 'restore' : 'barrier'); },
    close: async () => { calls.push('page.close'); },
  };
  const rootCdp = { send: async method => {
    calls.push(method);
    if (method === 'Target.getBrowserContexts') return { browserContextIds: ['private-policy-control'] };
    throw new Error('Unexpected CDP method');
  }, detach: async () => { calls.push('root.detach'); } };
  const pageCdp = { send: async method => {
    calls.push(method);
    if (method === 'Target.getTargetInfo') return { targetInfo: { type: 'page', browserContextId: 'default' } };
    throw new Error('Unexpected CDP method');
  }, detach: async () => { calls.push('page.detach'); } };
  const browser = { contexts: () => [context], isConnected: () => true, newBrowserCDPSession: async () => rootCdp };
  const context = {
    browser: () => browser,
    pages: () => [initial],
    serviceWorkers: () => [{ url: () => gateWorker }],
    backgroundPages: () => [],
    storageState: async () => empty(),
    newCDPSession: async () => pageCdp,
    addCookies: async cookies => { calls.push(['cookies', cookies]); },
    newPage: async () => { calls.push('newPage'); return page; },
    close: async () => { calls.push('context.close'); },
  };
  Object.assign(context, options.context);
  Object.assign(page, options.page);
  Object.assign(initial, options.initial);
  Object.assign(pageCdp, options.pageCdp);
  return { context, browser, page, initial, rootCdp, pageCdp, calls };
}

const code = value => error => error.code === value && error.message === value && error.cause === undefined;

test('fresh DEFAULT accepts only the fixed extension worker and tolerates a private policy control context', async () => {
  const f = fixture();
  await restorePersistentState(f.context, undefined, [origin]);
  assert(f.calls.includes('Target.getTargetInfo'));
  assert(f.calls.includes('Target.getBrowserContexts'));
  assert(!f.calls.includes('newPage'));
  assert(!f.calls.includes('context.close'));
});

test('scoped capture preserves cookie flags and restores only fulfilled root documents', async () => {
  const f = fixture();
  const capture = state();
  await restorePersistentState(f.context, capture, [origin], { deadline: Date.now() + 1000 });
  assert.deepEqual(f.calls.find(call => Array.isArray(call) && call[0] === 'cookies')[1], capture.cookies);
  assert.deepEqual(f.calls.find(call => Array.isArray(call) && call[0] === 'goto'), ['goto', `${origin}/`]);
  assert(f.calls.indexOf('barrier') < f.calls.indexOf('page.close'));
  const outcomes = [];
  for (const [url, method, navigation, type] of [[`${origin}/`, 'GET', true, 'document'], [`${origin}/other`, 'GET', true, 'document'], ['https://foreign.fixture.invalid/', 'GET', true, 'document'], [`${origin}/`, 'POST', true, 'document'], [`${origin}/`, 'GET', false, 'script']]) {
    await f.page.handler({ request: () => ({ url: () => url, method: () => method, isNavigationRequest: () => navigation, resourceType: () => type }), fulfill: async () => outcomes.push('fulfilled'), abort: async () => outcomes.push('aborted') });
  }
  assert.deepEqual(outcomes, ['fulfilled', 'aborted', 'aborted', 'aborted', 'aborted']);
});

test('foreign origin, parent cookie, forged authority fields and malformed capture reject before mutation', async () => {
  const invalid = [
    { ...state(), origins: [{ origin: 'https://foreign.fixture.invalid', localStorage: [] }] },
    { ...state(), cookies: [{ ...state().cookies[0], domain: '.fixture.invalid' }] },
    { ...state(), owner: 'forged' },
    { ...state(), fresh: true },
    { cookies: [], origins: [{ origin, localStorage: [{ name: 'x', value: 1 }] }] },
  ];
  for (const capture of invalid) {
    const f = fixture();
    await assert.rejects(restorePersistentState(f.context, capture, [origin]), error => /BROWSER_PERSISTENT_STATE_(INVALID|SCOPE)/.test(error.code) && error.cause === undefined);
    assert(!f.calls.includes('newPage'));
    assert(!f.calls.some(call => Array.isArray(call) && call[0] === 'cookies'));
    assert(f.calls.includes('context.close'));
  }
});

test('the existing serialized capture bound is enforced without a new cookie-count cap', async () => {
  const oversized = state();
  oversized.origins[0].localStorage[0].value = 'x'.repeat(262144);
  const rejected = fixture();
  await assert.rejects(restorePersistentState(rejected.context, oversized, [origin]), code('BROWSER_PERSISTENT_STATE_INVALID'));
  assert(!rejected.calls.includes('newPage'));
  const accepted = fixture();
  const capture = empty();
  capture.cookies = Array.from({ length: 129 }, (_, index) => ({ ...state().cookies[0], name: `synthetic-${index}` }));
  await restorePersistentState(accepted.context, capture, [origin]);
  assert.equal(accepted.calls.find(call => Array.isArray(call) && call[0] === 'cookies')[1].length, 129);
});

test('business pages, dedicated workers, foreign service workers and existing state reject', async () => {
  for (const changes of [
    { initial: { url: () => `${origin}/app` } },
    { initial: { workers: () => [{}] } },
    { context: { serviceWorkers: () => [{ url: () => `${origin}/worker.js` }] } },
    { context: { serviceWorkers: () => [{ url: () => gateWorker.replace('/gate.js', '/other.js') }] } },
    { context: { storageState: async () => ({ cookies: [{ name: 'synthetic-existing' }], origins: [] }) } },
    { pageCdp: { send: async () => ({ targetInfo: { type: 'page', browserContextId: 'private-policy-control' } }) } },
  ]) {
    const f = fixture(changes);
    await assert.rejects(restorePersistentState(f.context, empty(), [origin]), code('BROWSER_PERSISTENT_STATE_NOT_FRESH'));
    assert(!f.calls.includes('newPage'));
    assert(f.calls.includes('context.close'));
  }
});

test('a context can consume initialization once even when the captured state is empty', async () => {
  const f = fixture();
  await restorePersistentState(f.context, empty(), [origin]);
  await assert.rejects(restorePersistentState(f.context, empty(), [origin]), code('BROWSER_PERSISTENT_STATE_NOT_FRESH'));
});

test('only the original blank page may remain after the temporary restore page closes', async () => {
  const f = fixture();
  f.page.close = async () => { f.context.pages = () => [f.initial, { url: () => `${origin}/unexpected` }]; };
  await assert.rejects(restorePersistentState(f.context, state(), [origin]), code('BROWSER_PERSISTENT_STATE_NOT_FRESH'));
  assert(f.calls.includes('context.close'));
});

test('cancellation interrupts a pending restore and closes its owner without exposing the cause', { timeout: 2000 }, async () => {
  const f = fixture({ page: { evaluate: async () => new Promise(() => {}) } });
  let cancelled = false;
  const timer = setTimeout(() => { cancelled = true; }, 20);
  const started = Date.now();
  try { await assert.rejects(restorePersistentState(f.context, state(), [origin], { cancelled: () => cancelled }), code('runtime_cancelled')); }
  finally { clearTimeout(timer); }
  assert(Date.now() - started < 1000);
  assert(f.calls.includes('context.close'));
});

test('the original deadline interrupts a pending operation and never resumes restoration', { timeout: 2000 }, async () => {
  const f = fixture({ context: { newPage: async () => new Promise(() => {}) } });
  await assert.rejects(restorePersistentState(f.context, state(), [origin], { deadline: Date.now() + 30 }), code('BROWSER_PERSISTENT_STATE_DEADLINE'));
  assert(f.calls.includes('context.close'));
  assert(!f.calls.includes('restore'));
});

test('a supplied root deadline is preserved without a shorter implicit timeout', async t => {
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const f = fixture({ page: { evaluate: async value => { if (typeof value === 'string') clock += 11_000; } } });
  await restorePersistentState(f.context, state(), [origin], { deadline: clock + 30_000 });
  assert(f.calls.includes('page.close'));
  assert(!f.calls.includes('context.close'));
});

test('an asynchronous synthetic route failure interrupts startup without leaking callback errors', { timeout: 2000 }, async () => {
  const f = fixture();
  let callbackError;
  f.page.goto = async () => {
    void f.page.handler({ request: () => ({ url: () => `${origin}/`, method: () => 'GET', isNavigationRequest: () => true, resourceType: () => 'document' }), fulfill: async () => { throw new Error('synthetic-private-route-detail'); } }).catch(error => { callbackError = error; });
    return new Promise(() => {});
  };
  await assert.rejects(restorePersistentState(f.context, state(), [origin], { deadline: Date.now() + 100 }), code('BROWSER_PERSISTENT_STATE_FAILED'));
  assert.equal(callbackError, undefined);
  assert(f.calls.includes('context.close'));
});

test('failed restore-page close rejects startup and cleanup failure stays honestly PARTIAL', { timeout: 2500 }, async () => {
  const f = fixture({ page: { close: async () => { throw new Error('synthetic-private-close-detail'); } }, context: { close: async () => new Promise(() => {}) } });
  await assert.rejects(restorePersistentState(f.context, state(), [origin]), error => code('BROWSER_PERSISTENT_STATE_FAILED')(error) && error.cleanupStatus === 'PARTIAL' && !JSON.stringify(error).includes('synthetic-private'));
});

test('an unsupported SDK version or modified codec fails with a fixed private error', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-persistent-sdk-'));
  try {
    await mkdir(join(directory, 'src'));
    const moduleSource = await readFile(new URL('./persistent-state.mjs', import.meta.url));
    await writeFile(join(directory, 'src/persistent-state.mjs'), moduleSource);
    await writeFile(join(directory, 'src/target-gate-artifact.mjs'), `export const targetGateArtifact=${JSON.stringify(targetGateArtifact)};`);
    for (const pkg of ['playwright', 'playwright-core']) await mkdir(join(directory, 'node_modules', pkg), { recursive: true });
    await mkdir(join(directory, 'node_modules/playwright-core/lib/generated'), { recursive: true });
    await writeFile(join(directory, 'node_modules/playwright-core/package.json'), JSON.stringify({ name: 'playwright-core', version: '1.56.1' }));
    const marker = join(directory, 'wrapper-ran');
    await writeFile(join(directory, 'node_modules/playwright-core/lib/generated/storageScriptSource.js'), `require('node:fs').writeFileSync(${JSON.stringify(marker)},'synthetic');module.exports={source:"modified-fixture-codec"};`);
    for (const version of ['1.56.0', '1.56.1']) {
      await rm(marker, { force: true });
      await writeFile(join(directory, 'node_modules/playwright/package.json'), JSON.stringify({ name: 'playwright', version }));
      const script = `import {restorePersistentState} from ${JSON.stringify(pathToFileURL(join(directory, 'src/persistent-state.mjs')).href)};let closed=false;try{await restorePersistentState({close:async()=>{closed=true}},null,[${JSON.stringify(origin)}]);process.exitCode=2}catch(error){process.stdout.write(JSON.stringify({code:error.code,message:error.message,hasCause:error.cause!==undefined,closed}))}`;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 3000 });
      assert.equal(child.status, 0, child.stderr);
      assert.deepEqual(JSON.parse(child.stdout), { code: 'BROWSER_PERSISTENT_STATE_SDK_UNSUPPORTED', message: 'BROWSER_PERSISTENT_STATE_SDK_UNSUPPORTED', hasCause: false, closed: true });
      assert.equal(await access(marker).then(() => true, () => false), false, 'unsupported SDK wrappers must not execute before integrity verification');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
