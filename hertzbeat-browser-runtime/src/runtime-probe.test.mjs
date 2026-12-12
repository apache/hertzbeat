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
import { registerHooks } from 'node:module';
import { chromium } from 'playwright';
import { probeRuntime } from './worker.mjs';

test('Neko readiness cannot report a successful headless-only browser launch', async t => {
  const previous = { transport: process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT,
    binary: process.env.HERTZBEAT_BROWSER_NEKO_BINARY };
  process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT = 'neko';
  process.env.HERTZBEAT_BROWSER_NEKO_BINARY = '/nonexistent/hertzbeat-doctor-neko';
  t.after(() => {
    for (const [key, value] of Object.entries({ HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: previous.transport,
      HERTZBEAT_BROWSER_NEKO_BINARY: previous.binary })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  t.mock.method(chromium, 'launch', async () => ({ close: async () => {} }));
  await assert.rejects(probeRuntime(), error => error.code === (process.platform === 'linux'
    ? 'NEKO_BINARY_MISSING' : 'NEKO_UNSUPPORTED_PLATFORM'));
});

test('dependency checks identify every missing native executable without echoing configuration', async () => {
  const { checkNekoDependencies } = await import('./runtime-probe.mjs');
  const environment = { PATH: '/synthetic/bin', HERTZBEAT_BROWSER_NEKO_BINARY: '/synthetic/private-neko',
    MIDSCENE_MODEL_API_KEY: 'synthetic-never-output' };
  for (const [name, code] of [['private-neko', 'NEKO_BINARY_MISSING'], ['Xvfb', 'NEKO_XVFB_MISSING'],
    ['xauth', 'NEKO_XAUTH_MISSING'], ['xclip', 'NEKO_XCLIP_MISSING']]) {
    await assert.rejects(checkNekoDependencies(environment, { platform: 'linux', available: async path => !path.endsWith('/' + name) }), error => {
      assert.equal(error.code, code);
      assert.equal(error.checks.filter(check => !check.ready).length, 1);
      assert(!JSON.stringify(error.checks).includes('/synthetic'));
      assert(!JSON.stringify(error.checks).includes(environment.MIDSCENE_MODEL_API_KEY));
      return true;
    });
  }
  assert.equal((await checkNekoDependencies(environment, { platform: 'linux', available: async () => true })).length, 4);
  await assert.rejects(checkNekoDependencies(environment, { platform: 'darwin' }), { code: 'NEKO_UNSUPPORTED_PLATFORM' });
  await assert.rejects(checkNekoDependencies({ ...environment, HERTZBEAT_BROWSER_NEKO_BINARY: 'relative/neko' },
    { platform: 'linux' }), { code: 'NEKO_CONFIGURATION_INVALID' });
  await assert.rejects(checkNekoDependencies({ ...environment, HERTZBEAT_BROWSER_NEKO_HTTP_PORT: '0' },
    { platform: 'linux' }), { code: 'NEKO_CONFIGURATION_INVALID' });
});

test('the standalone probe deadline cancels its owner even when an established CDP call never settles', async () => {
  const { withProbeDeadline } = await import('./runtime-probe.mjs');
  const session = { send: () => new Promise(() => {}) };
  let closed = 0;
  const started = Date.now();
  await assert.rejects(withProbeDeadline(() => session.send('Browser.getBrowserCommandLine'),
    async () => { closed++; }, 20), error => error.code === 'RUNTIME_START_FAILED' && error.probeTimedOut === true);
  assert.equal(closed, 1);
  assert(Date.now() - started < 500);
  assert.equal(await withProbeDeadline(async () => 'READY', () => { closed++; }, 20), 'READY');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(closed, 1, 'a completed probe clears its cancellation timer');
});

let portableCall, rejection;
export async function openPortableBrowser(options) {
  portableCall = options;
  throw Object.assign(new Error(rejection), { code: rejection });
}

test('portable readiness uses its original deadline and preserves explicit launch failures', async t => {
  const url = new URL('./runtime-probe.mjs?portable', import.meta.url).href;
  const hook = registerHooks({ resolve(spec, context, next) {
    if (spec === './portable-browser.mjs' && context.parentURL === url) return { url: import.meta.url, shortCircuit: true };
    return next(spec, context);
  } });
  t.after(() => hook.deregister());
  const { runRuntimeProbe } = await import(url);
  const started = Date.now();
  let now = started;
  t.mock.method(Date, 'now', () => { const value = now; now = started + 1800; return value; });
  rejection = 'BROWSER_EGRESS_LAUNCH_FAILED';
  await assert.rejects(runRuntimeProbe({ HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' }), { code: rejection });
  assert.equal(portableCall.targetPolicy.binding.expiresAt, started + 17_000);
  for (const code of ['BROWSER_DNS_PROBE_FAILED', 'DOMAIN_UNVERIFIED']) {
    rejection = code;
    await assert.rejects(runRuntimeProbe({ HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' }), error => {
      assert.equal(error.code, 'BROWSER_EGRESS_UNVERIFIED');
      assert.deepEqual(error.checks.at(-1), { dependency: 'chromium-proxy', ready: false, errorCode: code });
      return true;
    });
  }
});
