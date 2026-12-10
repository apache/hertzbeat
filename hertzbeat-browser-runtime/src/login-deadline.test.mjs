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
import { createLoginTrace } from './login-trace.mjs';

test('one deadline bounds stalled login stages and retains only safe timing evidence', async () => {
  for (const type of ['login-selection', 'login-account-fill', 'login-password-fill', 'login-submit', 'login-success-check']) {
    const steps = [];
    const trace = createLoginTrace({}, undefined, step => steps.push(step));
    let stopped = 0;
    trace.setDeadline(Date.now() + 80, () => false, () => stopped++);
    await assert.rejects(trace.phase(type, () => new Promise(() => {})), /login_timeout/);
    assert.equal(steps[0].failureKind, 'LOGIN_TIMEOUT');
    assert.equal(steps[0].evidence.remainingMs, 0);
    assert(steps[0].evidence.startedRemainingMs > 0);
    assert.equal(steps[0].evidence.finishedAt - steps[0].evidence.startedAt, steps[0].durationMs);
    assert.equal(stopped, 1);
    assert.equal(steps[0].evidence.screenshotStatus, 'DEADLINE_EXPIRED');
  }
});
test('cancellation interrupts a stalled login operation without restarting the deadline', async () => {
  const steps = [];
  const trace = createLoginTrace({}, undefined, step => steps.push(step));
  let cancelled = false;
  trace.setDeadline(Date.now() + 1000, () => cancelled, () => {});
  const pending = trace.phase('login-selection', () => new Promise(() => {}));
  cancelled = true;
  await assert.rejects(pending, /runtime_cancelled/);
  assert.equal(steps[0].status, 'CANCELLED');
  assert(steps[0].evidence.remainingMs > 0);
});
