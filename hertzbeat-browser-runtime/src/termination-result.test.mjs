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

test('interrupted result keeps identity and observed attempts without task payload', () => {
  const result = terminationResult({ runId: 'test-run', configRevision: 'profile@2',
    task: { id: '7', url: 'https://synthetic.invalid', login: { password: 'synthetic-hidden' } } },
  { started: Date.now(), modelRequestsUsed: 3 }, 'FLUSH_TIMEOUT', null);
  assert.equal(result.configRevision, 'profile@2');
  assert.equal(result.modelRequestsUsed, 3);
  assert.equal(result.failureKind, 'RUNTIME_CANCELLED');
  assert.equal(result.cleanupStatus, 'PARTIAL');
  assert.equal(result.reportStatus, 'FLUSH_TIMEOUT');
  assert.equal(JSON.stringify(result).includes('synthetic-hidden'), false);
  assert.equal(JSON.stringify(result).includes('synthetic.invalid'), false);
});


test('interrupted result retains completed diagnostics and marks the observed active phase cancelled', () => {
  const completed = { index: -100, type: 'login-navigation', status: 'PASSED', durationMs: 1 };
  const active = { index: -101, type: 'login-submit', status: 'RUNNING', evidence: { startedAt: Date.now() - 10 } };
  const result = terminationResult({ runId: 'run', configRevision: 'profile@1', task: { id: '1' } },
    { started: Date.now(), modelRequestsUsed: 0, steps: [completed, active] }, 'NOT_STARTED', null);
  assert.deepEqual(result.steps[0], completed);
  assert.equal(result.steps[1].status, 'CANCELLED');
  assert.equal(result.steps[1].failureKind, 'RUNTIME_CANCELLED');
  assert.equal(active.status, 'RUNNING');
});

test('authorization timeout retains an actionable fixed failure and honest pending cleanup receipt', () => {
  const result = terminationResult({ runId: 'run', task: { id: '1' } },
    { started: Date.now(), modelRequestsUsed: 0, steps: [] }, 'NOT_STARTED', null, 'BROWSER_TARGET_AUTHORIZATION_REQUIRED');
  assert.equal(result.failureKind, 'BROWSER_TARGET_AUTHORIZATION_REQUIRED');
  assert.equal(result.stage, 'STEP'); assert.equal(result.cleanupStatus, 'PARTIAL');
  assert.equal(result.status, 'FAILED');
});

test('a timeout during cleanup keeps the authorization failure observed in the final action', () => {
  const run = { runId: 'run', task: { id: '1' } };
  const progress = { started: Date.now(), modelRequestsUsed: 0, steps: [
    { index: 0, type: 'open', status: 'FAILED', failureKind: 'BROWSER_TARGET_AUTHORIZATION_REQUIRED' },
  ] };
  const result = terminationResult(run, progress, 'NOT_STARTED', null, 'RUNTIME_TIMEOUT');
  assert.equal(result.failureKind, progress.steps[0].failureKind);
  assert.equal(result.stage, 'STEP');
  assert.equal(terminationResult(run, progress, 'NOT_STARTED', null).failureKind, 'RUNTIME_CANCELLED');
});
