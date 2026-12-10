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
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { execute, probeRuntime } from './worker.mjs';
import { OperatorSession } from './operator-session.mjs';

test('browser environment retains OS and proxy inputs but excludes model/platform secrets and Node injection', () => {
  const retained = { PATH: '/usr/bin', HOME: '/synthetic', TMPDIR: '/tmp', LANG: 'en_US.UTF-8',
    HTTP_PROXY: 'http://proxy.invalid:1234', HTTPS_PROXY: 'http://proxy.invalid:1234', NO_PROXY: 'localhost',
    https_proxy: 'http://proxy.invalid:1234', SystemRoot: 'C:\\Windows', DISPLAY: ':0' };
  const options = browserLaunchOptions({ ...retained, MIDSCENE_MODEL_API_KEY: 'synthetic-key', OPENAI_API_KEY: 'synthetic-key',
    AWS_SECRET_ACCESS_KEY: 'synthetic-key', HERTZBEAT_SECRET: 'synthetic-key', NODE_OPTIONS: '--require=untrusted',
    LD_PRELOAD: '/untrusted', DYLD_INSERT_LIBRARIES: '/untrusted' });
  assert.deepEqual(options, { headless: true, chromiumSandbox: true, env: retained, channel: 'chromium' });
});

test('real worker, renewal and readiness launch Chromium with the same sandbox and filtered environment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-browser-launch-'));
  const names = ['HERTZBEAT_BROWSER_ADAPTER', 'MIDSCENE_MODEL_API_KEY', 'HERTZBEAT_SECRET'];
  const previous = Object.fromEntries(names.map(key => [key, process.env[key]]));
  Object.assign(process.env, { HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', MIDSCENE_MODEL_API_KEY: 'synthetic-key', HERTZBEAT_SECRET: 'synthetic-key' });
  const launch = chromium.launch;
  let launches = 0;
  chromium.launch = async function(options) {
    launches++;
    assert.equal(options.chromiumSandbox, true);
    assert.equal(options.env.MIDSCENE_MODEL_API_KEY, undefined);
    assert.equal(options.env.HERTZBEAT_SECRET, undefined);
    const browser = await launch.call(this, options);
    const context = await browser.newBrowserCDPSession();
    const { arguments: args } = await context.send('Browser.getBrowserCommandLine');
    assert(!args.includes('--no-sandbox'));
    await context.detach();
    const createContext = browser.newContext.bind(browser);
    browser.newContext = async options => {
      const context = await createContext(options);
      // Exact local fixture fulfillment avoids contacting any external site.
      context.on('page', page => { void page.route('http://127.0.0.1/', route => route.fulfill({ contentType: 'text/html', body: '<h1>Workspace</h1>' })); });
      return context;
    };
    return browser;
  };
  const operator = new OperatorSession();
  try {
    assert.equal((await probeRuntime()).status, 'READY');
    await operator.open({ loginUrl: 'http://127.0.0.1/', readyText: 'Workspace' });
    const result = await execute({ protocolVersion: 2, runId: 'launch-proof', timeoutMs: 5000,
      task: { id: 'launch-proof', url: 'http://127.0.0.1/', steps: [{ type: 'assert', target: 'Workspace' }] } }, { artifactDir: directory });
    assert.equal(result.status, 'PASSED', JSON.stringify({failureKind:result.failureKind,stage:result.stage,steps:result.steps}));
    assert.equal(launches, 3);
  } finally {
    await operator.close();
    chromium.launch = launch;
    for (const key of names) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    await rm(directory, { recursive: true, force: true });
  }
});


test('default headless uses full bundled Chromium; explicit and headed selection retain precedence', () => {
  assert.deepEqual(browserLaunchOptions({}), { headless: true, chromiumSandbox: true, env: {}, channel: 'chromium' });
  assert.deepEqual(browserLaunchOptions({ HERTZBEAT_BROWSER_EXECUTABLE_PATH: '/synthetic/chromium' }),
    { headless: true, chromiumSandbox: true, env: {}, executablePath: '/synthetic/chromium' });
  assert.deepEqual(browserLaunchOptions({}, { display: ':17', xauthority: '/synthetic/auth' }), {
    headless: false, chromiumSandbox: true, env: { DISPLAY: ':17', XAUTHORITY: '/synthetic/auth' },
    args: ['--kiosk', '--window-position=0,0', '--window-size=1280,720', '--mute-audio'],
  });
  assert.throws(() => browserLaunchOptions({ HERTZBEAT_BROWSER_EXECUTABLE_PATH: 'relative' }), /INVALID_BROWSER_EXECUTABLE/);
});

test('namespace selection cannot fall back to bundled or explicit unrestricted Chromium', () => {
  for (const extra of [{}, { HERTZBEAT_BROWSER_EXECUTABLE_PATH: '/synthetic/chromium' }]) {
    assert.throws(() => browserLaunchOptions({ HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace', ...extra }), /BROWSER_EGRESS_REQUIRED/);
    assert.throws(() => browserLaunchOptions({ HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace', ...extra }, undefined,
      { launchOptions: { executablePath: '/forged/wrapper' } }), /BROWSER_EGRESS_REQUIRED/);
  }
});
