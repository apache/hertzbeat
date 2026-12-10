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
import { safeArtifactName, validateRequest } from './protocol.mjs';

const valid = { protocolVersion: 1, runId: 'run-01', timeoutMs: 30_000, task: {
  id: 'homepage-check', url: 'http://127.0.0.1:4200/', steps: [{ type: 'assert', expectation: 'Welcome' }],
} };

test('accepts the bounded assertion protocol', () => {
  assert.equal(validateRequest(valid).task.steps.length, 1);
});

test('normalizes typed Midscene steps and captures the immutable config revision', () => {
  const request = validateRequest({ protocolVersion: 2, runId: 'run-typed', configRevision: 'cfg-9',
    timeoutMs: 30_000, task: { id: 'task-7', url: 'https://example.test/', steps: [
      { type: 'wait', target: 'the dashboard is visible' },
      { type: 'tap', target: 'the refresh button' },
      { type: 'input', target: 'the search field', value: 'fixture query' },
      { type: 'assert', target: 'the result list shows fixture query' },
    ] } });
  assert.equal(request.configRevision, 'cfg-9');
  assert.deepEqual(request.task.steps.map((step) => step.type), ['wait', 'tap', 'input', 'assert']);
  assert.equal(request.task.steps[2].value, 'fixture query');
});

test('rejects executable or unknown steps', () => {
  assert.throws(() => validateRequest({ ...valid, task: { ...valid.task, steps: [{ type: 'script', code: 'process.exit()' }] } }), /unsupported_step/);
});

test('rejects non-http targets and embedded credentials', () => {
  for (const url of ['file:///etc/passwd', 'https://user:pass@example.test/']) {
    assert.throws(() => validateRequest({ ...valid, task: { ...valid.task, url } }), /invalid_target_url/);
  }
});

test('bounds step count and expectation length', () => {
  assert.equal(validateRequest({ ...valid, task: { ...valid.task, steps: Array(12).fill(valid.task.steps[0]) } }).task.steps.length, 12);
  assert.throws(() => validateRequest({ ...valid, task: { ...valid.task, steps: Array(13).fill(valid.task.steps[0]) } }), /invalid_steps/);
  assert.throws(() => validateRequest({ ...valid, task: { ...valid.task, steps: [{ type: 'assert', expectation: 'x'.repeat(501) }] } }), /unsupported_step/);
});

test('requires a finite bounded execution deadline', () => {
  for (const timeoutMs of [undefined, 0, 121_000, '30000']) {
    assert.throws(() => validateRequest({ ...valid, timeoutMs }), /invalid_timeout/);
  }
});

test('keeps screenshot artifact names path-safe', () => {
  assert.equal(safeArtifactName('run-01'), 'run-01.png');
  assert.throws(() => safeArtifactName('../escape'), /invalid_run_id/);
});

test('cache scope is opt-in and rejects caller-selected paths or unversioned identities', () => {
  const task = { ...valid.task, cache: { mode: 'read-only-locators', workflowRef: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@3', nodeId: 'check' } };
  assert.deepEqual(validateRequest({ ...valid, task }).task.cache, task.cache);
  for (const cache of [{ ...task.cache, mode: 'plan' }, { ...task.cache, workflowRef: 'draft' }, { ...task.cache, nodeId: '../escape' }]) {
    assert.throws(() => validateRequest({ ...valid, task: { ...task, cache } }), /invalid_locator_cache/);
  }
});

test('protocol v2 distinguishes authored browser assertions from recorded actions and model prompts', () => {
  const check = steps => validateRequest({ ...valid, protocolVersion: 2, task: { ...valid.task, steps } });
  const steps = [{ type: 'assertElement', target: '#ready' }, { type: 'assertText', target: 'Ready' },
    { type: 'assertRequest', target: '/api/results' }];
  assert.deepEqual(check(steps).task.steps, steps);
  assert.deepEqual(check([{ type: 'assertRequest', target: '/api/results', value: '204' }]).task.steps,
    [{ type: 'assertRequest', target: '/api/results', value: '204' }]);
  for (const value of ['20', '2xx', '999', 200]) {
    assert.throws(() => check([{ type: 'assertRequest', target: '/api/results', value }]), /unsupported_step/);
  }
  for (const target of ['//elsewhere.test/', '/api/path?auth=test', '/fragment#part', '/a b', '/a\\b', '/a\nb']) {
    assert.throws(() => check([{ type: 'assertRequest', target }]), /unsupported_step/);
  }
  assert.throws(() => check([{ type: 'assertText', target: 'Ready', value: 'extra' }]), /unsupported_step/);
  assert.throws(() => validateRequest({ ...valid, task: { ...valid.task, steps: [{ type: 'assertText', expectation: 'Ready' }] } }), /unsupported_step/);
});
