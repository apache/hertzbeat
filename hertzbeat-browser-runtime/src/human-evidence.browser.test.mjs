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
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { browserLaunchOptions } from './browser-launch.mjs';
import { HumanLogin } from './human-login.mjs';
import { runRequest } from './worker.mjs';

const privateValue = 'fixture-delayed-private-value';
const origin = 'http://127.0.0.1:48271';
async function saveProof(name, evidence) {
  const directory = process.env.HERTZBEAT_BROWSER_IMAGE_PROOF_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, name), JSON.stringify(evidence, null, 2) + '\n');
}
async function authenticatedFixture() {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/*', route =>
      route.fulfill({
        contentType: 'text/html',
        body: '<form method="post"><input autocomplete="one-time-code"><button type="submit">Submit</button></form>'
      })
    );
    await page.goto(origin + '/login');
    const auth = await HumanLogin.open(page, { origin, readyText: 'Ready', timeoutMs: 5000 });
    const view = await auth.command({ action: 'take' });
    await auth.command({ action: 'authInput', target: view.authentication.fields[0].id, value: privateValue });
    await page.evaluate(() => {
      document.querySelector('form').hidden = true;
      const h = document.createElement('h1');
      h.textContent = 'Ready';
      document.body.append(h);
    });
    await auth.command({ action: 'resume' });
    return { browser, context, page, auth };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
const modelEnvironment = {
  MIDSCENE_MODEL_BASE_URL: origin + '/model/v1',
  MIDSCENE_MODEL_NAME: 'local-fixture',
  MIDSCENE_MODEL_FAMILY: 'qwen3.6',
  MIDSCENE_MODEL_API_KEY: 'synthetic'
};
const request = () => ({
  protocolVersion: 2,
  runId: randomUUID(),
  configRevision: 'local-fixture',
  timeoutMs: 5000,
  task: { id: '1', url: origin + '/login', phase: 'check', steps: [{ type: 'assert', target: 'Ready' }] }
});

test('an exception preserves the rendered page without copying input into result metadata', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-human-exception-'));
  const previous = { ...process.env };
  const { browser, context, page, auth } = await authenticatedFixture();
  try {
    delete process.env.HERTZBEAT_BROWSER_ADAPTER;
    Object.assign(process.env, modelEnvironment);
    let screenshotCalls = 0;
    let secretVisibleAtCapture = false;
    let delayedEchoConfirmed = false;
    const originalScreenshot = page.screenshot.bind(page);
    page.screenshot = async options => {
      screenshotCalls++;
      secretVisibleAtCapture = await page.evaluate(value => document.body.innerText.includes(value), privateValue);
      return originalScreenshot(options);
    };
    const flow = {
      browser,
      context,
      page,
      url: origin + '/login',
      ready: true,
      cacheIneligible: true,
      manualPrivacy: auth.privacy
    };
    const result = await runRequest(request(), {
      flow,
      artifactDir: directory,
      agentFactory: async () => {
        await page.evaluate(
          value =>
            setTimeout(() => {
              document.querySelector('h1').textContent = value;
            }, 20),
          privateValue
        );
        await page.waitForFunction(value => document.body.innerText.includes(value), privateValue);
        delayedEchoConfirmed = true;
        throw new Error('synthetic post-login failure');
      }
    });
    const pngCount = (await readdir(directory)).filter(name => name.endsWith('.png')).length;
    const evidence = {
      status: result.status,
      artifactStatus: result.artifactStatus,
      screenshotCalls,
      secretVisibleAtCapture,
      delayedEchoConfirmed,
      pngCount,
      modelRequestsUsed: result.modelRequestsUsed,
      publicResultContainsValue: JSON.stringify(result).includes(privateValue)
    };
    await saveProof('exception-result.json', evidence);
    assert.equal(delayedEchoConfirmed, true);
    assert.equal(screenshotCalls, 1);
    assert.equal(secretVisibleAtCapture, true);
    assert.equal(pngCount, 1);
    assert.equal(result.artifactStatus, 'COMPLETE');
    if (process.env.HERTZBEAT_BROWSER_IMAGE_PROOF_DIR) await writeFile(join(process.env.HERTZBEAT_BROWSER_IMAGE_PROOF_DIR, 'exception-page.png'), await readFile(result.screenshot), {mode:0o600});
    assert.equal(result.modelRequestsUsed, 0);
    assert(!JSON.stringify(result).includes(privateValue));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

for (const signalMode of ['worker-owned', 'default-driver'])
  test(
    `real SIGTERM (${signalMode}) preserves available page evidence after human login`,
    { timeout: 15000 },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'hb-human-signal-'));
      const moduleUrl = new URL('./worker.mjs', import.meta.url).href;
      const dependencyUrl = new URL('../node_modules/playwright/index.mjs', import.meta.url).href;
      const authUrl = new URL('./human-login.mjs', import.meta.url).href;
      const launchUrl = new URL('./browser-launch.mjs', import.meta.url).href;
      const childFile = join(directory, 'signal-fixture.mjs');
      await writeFile(
        childFile,
        `
    import {writeFile} from 'node:fs/promises';
    const {chromium}=await import(${JSON.stringify(dependencyUrl)});
    const {HumanLogin}=await import(${JSON.stringify(authUrl)});
    const {browserLaunchOptions}=await import(${JSON.stringify(launchUrl)});
    const {runRequest}=await import(${JSON.stringify(moduleUrl)});
    Object.assign(process.env,${JSON.stringify(modelEnvironment)});delete process.env.HERTZBEAT_BROWSER_ADAPTER;
    const value='fixture-delayed-private-value';const origin=${JSON.stringify(origin)};
    const browser=await chromium.launch({...browserLaunchOptions(),...${JSON.stringify(signalMode === 'worker-owned' ? { handleSIGTERM: false, handleSIGINT: false, handleSIGHUP: false } : {})}});const context=await browser.newContext({serviceWorkers:'block'});
    const page=await context.newPage();await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<form method="post"><input autocomplete="one-time-code"><button type="submit">Submit</button></form>'}));
    await page.goto(origin+'/login');const auth=await HumanLogin.open(page,{origin,readyText:'Ready',timeoutMs:5000});
    const view=await auth.command({action:'take'});await auth.command({action:'authInput',target:view.authentication.fields[0].id,value});
    await page.evaluate(()=>{document.querySelector('form').hidden=true;const h=document.createElement('h1');h.textContent='Ready';document.body.append(h);});
    await auth.command({action:'resume'});
    const originalScreenshot=page.screenshot.bind(page);
    page.screenshot=async options=>{
      await writeFile(${JSON.stringify(join(directory, 'capture-attempt.json'))},JSON.stringify({attempted:true,echoVisible:await page.evaluate(value=>document.body.innerText.includes(value),value)}));
      return originalScreenshot(options);
    };
    const flow={browser,context,page,url:origin+'/login',ready:true,cacheIneligible:true,manualPrivacy:auth.privacy};
    void runRequest(${JSON.stringify(request())},{flow,artifactDir:${JSON.stringify(directory)},agentFactory:async()=>({destroy:async()=>{},aiAssert:async()=>{
      await page.evaluate(value=>setTimeout(()=>{document.querySelector('h1').textContent=value;},20),value);
      await page.waitForFunction(value=>document.body.innerText.includes(value),value);
      process.stdout.write(JSON.stringify({kind:'ready',echoVisible:true})+'\\n');return new Promise(()=>{});
    }})}).then(()=>{});
  `
      );
      const child = spawn(process.execPath, [childFile], { stdio: ['ignore', 'pipe', 'pipe'] });
      const watchdog = setTimeout(() => child.kill('SIGKILL'), 12000);
      watchdog.unref();
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => {
        stdout += chunk;
      });
      child.stderr.on('data', chunk => {
        stderr += chunk;
      });
      const closed = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        const first = await lines.next();
        assert(!first.done, 'Native signal fixture did not become ready');
        assert.equal(JSON.parse(first.value).echoVisible, true);
        child.kill('SIGTERM');
        const exit = await closed;
        const responses = stdout
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line));
        const result = responses.find(item => item.failureKind === 'RUNTIME_CANCELLED');
        const files = await readdir(directory);
        const attempted = files.includes('capture-attempt.json');
        const pngCount = files.filter(name => name.endsWith('.png')).length;
        const evidence = {
          exit,
          delayedEchoConfirmed: true,
          screenshotAttempted: attempted,
          pngCount,
          artifactStatus: result?.artifactStatus,
          publicOutputContainsValue: (stdout + stderr).includes(privateValue),
          modelRequestsUsed: result?.modelRequestsUsed
        };
        await saveProof(`signal-${signalMode}-result.json`, evidence);
        if (signalMode === 'worker-owned') {
          assert.equal(attempted, true);
          assert.equal(pngCount, 1);
          assert.equal(result?.artifactStatus, 'PARTIAL');
        } else assert(['PARTIAL','MISSING'].includes(result?.artifactStatus));
        assert.equal(result?.modelRequestsUsed, 0);
        assert(!(stdout + stderr).includes(privateValue));
      } finally {
        clearTimeout(watchdog);
        if (child.exitCode === null) child.kill('SIGKILL');
        await closed;
        await rm(directory, { recursive: true, force: true });
      }
    }
  );

test('successful checks after human login retain normal screenshots in the same context', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-human-success-'));
  const previous = { ...process.env };
  const { browser, context, page, auth } = await authenticatedFixture();
  try {
    delete process.env.HERTZBEAT_BROWSER_ADAPTER;
    Object.assign(process.env, modelEnvironment);
    let screenshotCalls = 0;
    const originalScreenshot = page.screenshot.bind(page);
    page.screenshot = async options => { screenshotCalls++; return originalScreenshot(options); };
    const flow = {
      browser,
      context,
      page,
      url: origin + '/login',
      ready: true,
      cacheIneligible: true,
      manualPrivacy: auth.privacy
    };
    for (let index = 0; index < 2; index++) {
      const result = await runRequest(request(), {
        flow,
        artifactDir: directory,
        agentFactory: async () => ({ aiAssert: async () => ({ pass: true }), destroy: async () => {} })
      });
      assert.equal(result.status, 'PASSED');
      assert.equal(result.artifactStatus, 'COMPLETE');
      assert.equal(typeof result.screenshot, 'string');
      assert.equal(result.cleanupStatus, 'RETAINED');
      assert.equal(result.modelRequestsUsed, 0);
    }
    assert.equal(screenshotCalls, 2);
    assert.equal((await readdir(directory)).filter(name => name.endsWith('.png')).length, 2);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a separate non-human scope retains ordinary native screenshot evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-ordinary-evidence-'));
  const previous = { ...process.env };
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Ready</h1>' }));
    await page.goto(origin + '/login');
    const flow = { browser, context, page, url: origin + '/login', ready: true };
    const result = await runRequest(request(), { flow, artifactDir: directory });
    assert.equal(result.status, 'PASSED');
    assert.equal(result.artifactStatus, 'COMPLETE');
    assert.equal((await readdir(directory)).filter(name => name.endsWith('.png')).length, 1);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});
