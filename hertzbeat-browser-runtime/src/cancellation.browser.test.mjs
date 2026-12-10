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
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

async function fixture(mode, action) {
  let arrived;
  let arrivalTimer;
  const waiting = new Promise(resolve => { arrived = resolve; });
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/waiting') {
      response.end('ok');
      if (mode === 'hung') arrivalTimer = setTimeout(arrived, 100); else arrived();
      return;
    }
    response.end(`<h1>Ready</h1><p>Raw business evidence</p><button onclick="fetch('/waiting')${mode === 'hung' ? '.then(()=>{while(true){}})' : ''}">Begin wait</button>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const directory = await mkdtemp(join(tmpdir(), 'hb-cancel-'));
  try { await action({ directory, waiting, url: `http://127.0.0.1:${server.address().port}/` }); }
  finally {
    clearTimeout(arrivalTimer);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

function worker(kind, directory) {
  const child = spawn(process.execPath, [new URL(`./${kind === 'flow' ? 'flow-worker' : 'worker'}.mjs`, import.meta.url).pathname], {
    env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR: directory },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const watchdog = setTimeout(() => child.kill('SIGKILL'), 9000);
  return { child, closed, lines, output: () => ({ stdout, stderr }), async close() {
    clearTimeout(watchdog); if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed;
  } };
}

const awaitWaiting = (process, waiting) => Promise.race([
  waiting,
  process.closed.then(() => { throw new Error('Local fixture exited before entering its pending action'); })
]);

async function start(kind, process, url, lifetime = 20000) {
  const deadline = Date.now() + lifetime;
  const send = (phase, steps) => {
    const id = randomUUID();
    const request = { protocolVersion: 2, runId: id, configRevision: 'cancel-proof', timeoutMs: 60000,
      task: { id: '1', url, ...(phase ? { phase, readyText: 'Ready' } : {}), steps } };
    process.child.stdin.write(JSON.stringify(kind === 'flow' ? { id, type: 'execute', deadline, request } : request) + '\n');
    return id;
  };
  if (kind === 'flow') for (const phase of ['open', 'ready']) {
    send(phase, []); const response = JSON.parse((await process.lines.next()).value);
    assert.equal(response.result.status, 'PASSED');
  }
  return send(kind === 'flow' ? 'check' : undefined, [{ type: 'tap', target: 'Begin wait' }, { type: 'wait', target: 'Never present' }]);
}

for (const kind of ['standalone', 'flow']) test(`real ${kind} cancellation captures before Chromium closes`, { timeout: 12000 }, async () => {
  await fixture('normal', async ({ directory, waiting, url }) => {
    const process = worker(kind, directory);
    try {
      const id = await start(kind, process, url);
      await awaitWaiting(process, waiting); const started = Date.now(); process.child.kill('SIGTERM');
      await process.closed;
      const frames = process.output().stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      assert.equal(frames.filter(frame => frame.kind === 'error').length, 0);
      const result = frames.map(frame => frame.result ?? frame).find(result => result.runId === id);
      assert.equal(result?.failureKind, 'RUNTIME_CANCELLED');
      assert.equal(result.artifactStatus, 'PARTIAL');
      assert.equal(result.modelRequestsUsed, 0);
      const bytes = await readFile(join(directory, `1-${id.replaceAll('-', '')}.png`));
      assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
      assert(Date.now() - started < 3000, 'cancellation must fit within the Collector cleanup grace');
      assert.equal((await readdir(directory)).filter(file => file.endsWith('.png')).length, 1);
    } finally { await process.close(); }
  });
});

for (const kind of ['standalone', 'flow']) test(`real ${kind} cancellation stays bounded with a hung renderer`, { timeout: 12000 }, async () => {
  await fixture('hung', async ({ directory, waiting, url }) => {
    const process = worker(kind, directory);
    try {
      const id = await start(kind, process, url); await awaitWaiting(process, waiting);
      const started = Date.now(); process.child.kill('SIGTERM'); await process.closed;
      const frames = process.output().stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const result = frames.map(frame => frame.result ?? frame).find(result => result.runId === id);
      assert.equal(result?.failureKind, 'RUNTIME_CANCELLED');
      assert.equal(result.artifactStatus, 'MISSING');
      assert.equal(result.screenshot, null);
      assert.equal(process.child.exitCode, 124);
      assert(Date.now() - started < 3000);
      assert(!(await readdir(directory)).includes(`1-${id.replaceAll('-', '')}.png`));
    } finally { await process.close(); }
  });
});

test('repeated SIGTERM produces one cancellation result and one image', { timeout: 12000 }, async () => {
  await fixture('normal', async ({ directory, waiting, url }) => {
    const process = worker('flow', directory); let again;
    try {
      const id = await start('flow', process, url); await awaitWaiting(process, waiting);
      process.child.kill('SIGTERM'); again = setTimeout(() => process.child.kill('SIGTERM'), 10);
      await process.closed;
      const frames = process.output().stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const results = frames.map(frame => frame.result ?? frame).filter(result => result.runId === id);
      assert.equal(results.length, 1); assert.equal(results[0].artifactStatus, 'PARTIAL');
      assert.equal(process.child.exitCode, 124);
    } finally { clearTimeout(again); await process.close(); }
  });
});

test('the original Flow root deadline interrupts a hung renderer and finishes cleanup', { timeout: 12000 }, async () => {
  await fixture('hung', async ({ directory, waiting, url }) => {
    const process = worker('flow', directory);
    try {
      const id = await start('flow', process, url, 5000); await awaitWaiting(process, waiting);
      await process.closed;
      const frames = process.output().stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      const result = frames.map(frame => frame.result ?? frame).find(result => result.runId === id);
      assert.equal(result?.failureKind, 'RUNTIME_TIMEOUT'); assert.equal(result.stage, 'TIMEOUT');
      assert.equal(result.artifactStatus, 'MISSING'); assert.equal(process.child.exitCode, 124);
    } finally { await process.close(); }
  });
});

test('a genuinely closed Chromium page reports missing cancellation evidence without blocking', { timeout: 12000 }, async () => {
  await fixture('normal', async ({ directory, url }) => {
    const file = join(directory, 'closed-page.mjs');
    await writeFile(file, `
      import {chromium} from ${JSON.stringify(new URL('../node_modules/playwright/index.mjs', import.meta.url).href)};
      import {browserLaunchOptions} from ${JSON.stringify(new URL('./browser-launch.mjs', import.meta.url).href)};
      import {runRequest} from ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};
      delete process.env.HERTZBEAT_BROWSER_ADAPTER;
      Object.assign(process.env,{MIDSCENE_MODEL_BASE_URL:'http://127.0.0.1:48119/v1',MIDSCENE_MODEL_NAME:'fixture',MIDSCENE_MODEL_FAMILY:'qwen3.6'});
      const browser=await chromium.launch({...browserLaunchOptions(),handleSIGTERM:false});
      const context=await browser.newContext();const page=await context.newPage();await page.goto(${JSON.stringify(url)});
      void runRequest({protocolVersion:2,runId:'closed-page',timeoutMs:60000,task:{id:'1',url:${JSON.stringify(url)},phase:'check',steps:[{type:'assert',target:'Ready'}]}},
        {artifactDir:${JSON.stringify(directory)},flow:{browser,context,page,url:${JSON.stringify(url)},ready:true},agentFactory:async()=>({destroy:async()=>{},aiAssert:async()=>{
          await page.close();process.stdout.write('ready\\n');return new Promise(()=>{});
        }})});
    `);
    const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(child, 'close'); const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 9000);
    try {
      assert.equal((await lines.next()).value, 'ready'); const started = Date.now(); child.kill('SIGTERM');
      const result = JSON.parse((await lines.next()).value); await closed;
      assert.equal(result.failureKind, 'RUNTIME_CANCELLED'); assert.equal(result.artifactStatus, 'MISSING');
      assert.equal(result.cleanupStatus, 'COMPLETE'); assert.equal(result.modelRequestsUsed, 0);
      assert(Date.now() - started < 3000);
    } finally { clearTimeout(watchdog); if (child.exitCode === null) child.kill('SIGKILL'); await closed; }
  });
});

test('cancelling during report finalization reuses completed raw evidence and destroys the Agent once', { timeout: 12000 }, async () => {
  await fixture('normal', async ({ directory, url }) => {
    const file = join(directory, 'flush-cancel.mjs');
    await writeFile(file, `
      import {writeFile} from 'node:fs/promises';
      import {chromium} from ${JSON.stringify(new URL('../node_modules/playwright/index.mjs', import.meta.url).href)};
      import {browserLaunchOptions} from ${JSON.stringify(new URL('./browser-launch.mjs', import.meta.url).href)};
      import {runRequest} from ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};
      delete process.env.HERTZBEAT_BROWSER_ADAPTER;
      Object.assign(process.env,{MIDSCENE_MODEL_BASE_URL:'http://127.0.0.1:48119/v1',MIDSCENE_MODEL_NAME:'fixture',MIDSCENE_MODEL_FAMILY:'qwen3.6'});
      const browser=await chromium.launch({...browserLaunchOptions(),handleSIGTERM:false});
      const context=await browser.newContext();const page=await context.newPage();await page.goto(${JSON.stringify(url)});
      const native=page.screenshot.bind(page);let captures=0,destroys=0;
      const counts=()=>writeFile(${JSON.stringify(join(directory, 'counts.json'))},JSON.stringify({captures,destroys}));
      page.screenshot=async options=>{
        captures++;await counts();if(captures>1)await new Promise(resolve=>setTimeout(resolve,300));
        const bytes=await native(options);await writeFile(${JSON.stringify(join(directory, 'native-reference.png'))},bytes);return bytes;
      };
      void runRequest({protocolVersion:2,runId:'flush-cancel',timeoutMs:60000,task:{id:'1',url:${JSON.stringify(url)},phase:'check',steps:[{type:'assert',target:'Ready'}]}},
        {artifactDir:${JSON.stringify(directory)},flow:{browser,context,page,url:${JSON.stringify(url)},ready:true},agentFactory:async()=>({aiAssert:async()=>({pass:true}),destroy:async()=>{
          destroys++;await counts();if(destroys===1)process.stdout.write('ready\\n');await new Promise(resolve=>setTimeout(resolve,100));
        }})});
    `);
    const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(child, 'close'); const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 9000);
    try {
      assert.equal((await lines.next()).value, 'ready'); child.kill('SIGTERM');
      const result = JSON.parse((await lines.next()).value); await closed;
      assert.equal(result.failureKind, 'RUNTIME_CANCELLED'); assert.equal(result.artifactStatus, 'PARTIAL');
      assert.deepEqual(JSON.parse(await readFile(join(directory, 'counts.json'), 'utf8')), { captures: 1, destroys: 1 });
      assert.deepEqual(await readFile(join(directory, '1-flushcancel.png')), await readFile(join(directory, 'native-reference.png')));
    } finally { clearTimeout(watchdog); if (child.exitCode === null) child.kill('SIGKILL'); await closed; }
  });
});
