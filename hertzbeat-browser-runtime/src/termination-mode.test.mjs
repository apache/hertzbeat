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
import { terminationResult } from './termination-result.mjs';
const run = { runId: '11111111-1111-4111-8111-111111111111', task: { id: '1' }, configRevision: 'none' };
for (const executionMode of ['REAL_BROWSER', 'REAL_MODEL', 'DETERMINISTIC_TEST']) {
  test(`termination preserves observed ${executionMode} mode and counters`, () => {
    const progress = { started: Date.now(), executionMode, modelRequestsUsed: executionMode === 'REAL_MODEL' ? 2 : 0, steps: [] };
    const result = terminationResult(run, progress, 'NOT_STARTED', '/private/fixture.png');
    assert.equal(result.executionMode, executionMode);
    assert.equal(result.modelRequestsUsed, progress.modelRequestsUsed);
    assert.equal(result.artifactStatus, 'PARTIAL');
  });
}
test('termination does not invent missing mode or observed model usage', () => {
  const result = terminationResult(run, { started: Date.now(), steps: [] }, 'NOT_STARTED', null);
  assert.equal(result.executionMode, undefined);
  assert.equal(result.modelRequestsUsed, undefined);
  const serialized = JSON.parse(JSON.stringify(result));
  assert.equal(Object.hasOwn(serialized, 'executionMode'), false);
  assert.equal(Object.hasOwn(serialized, 'modelRequestsUsed'), false);
});
