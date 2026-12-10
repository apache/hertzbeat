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
import { mkdtemp, readdir, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NavigationDiagnostics } from './target-policy-diagnostics.mjs';
async function fixture(action) {
  const dir = await mkdtemp(join(tmpdir(), 'hb-navigation-stage-'));
  const rows = async () => Promise.all((await readdir(dir)).map(async name => {
    assert.equal((await stat(join(dir, name))).mode & 0o777, 0o600);
    return JSON.parse(await readFile(join(dir, name), 'utf8'));
  }));
  try { await action(new NavigationDiagnostics(dir), rows); }
  finally { await rm(dir, { recursive: true, force: true }); }
}
test('navigation stages are value-free, deduplicated and bounded to three', async () => {
  await fixture(async (diagnostic, rows) => {
    for (let i = 0; i < 4; i++) {
      diagnostic.mark('GOTO_DONE'); diagnostic.mark('private-url.example');
      await diagnostic.waitForApproval({ waitForApproval: async () => {} }, false);
    }
    const result = await rows();
    assert.equal(result.length, 3);
    assert.deepEqual(result.map(row => row.stage).sort(), ['APPROVAL_WAIT_BEGIN', 'APPROVAL_WAIT_END', 'GOTO_DONE']);
    assert(result.every(row => Object.keys(row).length === 1));
  });
});
test('manual-only and absent policy do not wait or emit approval stages', async () => {
  await fixture(async (diagnostic, rows) => {
    diagnostic.mark('GOTO_DONE');
    await diagnostic.waitForApproval({ waitForApproval: () => assert.fail('manual-only waited') }, true);
    await diagnostic.waitForApproval(undefined, false);
    assert.deepEqual(await rows(), [{ stage: 'GOTO_DONE' }]);
  });
});
test('approval failure records begin only and preserves original exception', async () => {
  await fixture(async (diagnostic, rows) => {
    const original = new Error('private-content');
    await assert.rejects(diagnostic.waitForApproval({ waitForApproval: () => { throw original; } }, false), e => e === original);
    assert.deepEqual(await rows(), [{ stage: 'APPROVAL_WAIT_BEGIN' }]);
  });
});
test('diagnostic write failure cannot change approval behavior', async () => {
  const diagnostic = new NavigationDiagnostics('/nonexistent/hb-navigation');
  diagnostic.mark('GOTO_DONE');
  let calls = 0;
  await diagnostic.waitForApproval({ waitForApproval: () => { calls++; } }, false);
  assert.equal(calls, 1);
});
