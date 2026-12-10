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

test('secret-phase shutdown neither captures nor reuses retained evidence', async () => {
  const module = new URL('./runtime-shutdown.mjs', import.meta.url).href;
  const source = `
    import { createRuntimeShutdown } from ${JSON.stringify(module)};
    const owner = createRuntimeShutdown(() => ({
      sensitive: true, path: '/unused-sensitive-shutdown.png',
      capture: Promise.resolve('COMPLETE'),
      page: { isClosed: () => false, screenshot: () => { throw new Error('unexpected capture'); } },
      run: { runId: 'secret-fixture', task: { id: 'fixture' }, configRevision: 'fixture' },
      progress: { started: Date.now(), steps: [], modelRequestsUsed: 0 }
    }));
    await owner.cancel();
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('shutdown deadline exceeded')); }, 3000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(result, 124, stderr);
  const receipt = JSON.parse(stdout);
  assert.equal(receipt.screenshot, null);
  assert.equal(receipt.artifactStatus, 'MISSING');
  assert.equal(receipt.failureKind, 'RUNTIME_CANCELLED');
});
