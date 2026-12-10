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
import { rejectedResult, runRequest } from './worker.mjs';

const request = {
  protocolVersion: 2,
  runId: '12345678-1234-1234-1234-123456789012',
  configRevision: 'cfg-42',
  timeoutMs: 30_000,
  task: { id: '699854179667200', steps: [] },
};

test('precheck rejection preserves only bounded run identity and safe error classification', () => {
  const result = rejectedResult(request, new Error('invalid_target_url'));
  assert.deepEqual({ protocolVersion: result.protocolVersion, status: result.status,
    runId: result.runId, taskId: result.taskId, configRevision: result.configRevision,
    failureKind: result.failureKind, stage: result.stage, modelRequestsUsed: result.modelRequestsUsed }, {
    protocolVersion: 2, status: 'REJECTED', runId: request.runId, taskId: request.task.id,
    configRevision: request.configRevision, failureKind: 'INVALID_TARGET_URL', stage: 'PRECHECK',
    modelRequestsUsed: 0,
  });
  assert.equal(JSON.stringify(result).includes('invalid_target_url'), false);
});

test('model-family rejection is reported at model configuration stage without echoing error text', () => {
  const result = rejectedResult(request, new Error('model_family_unsupported'));
  assert.equal(result.failureKind, 'MODEL_FAMILY_UNSUPPORTED');
  assert.equal(result.stage, 'MODEL_CONFIG');
  assert.equal(JSON.stringify(result).includes('error'), false);
});

test('invalid identities are omitted rather than reflected into a worker result', () => {
  const result = rejectedResult({ ...request, runId: 'invalid run id', configRevision: 'x'.repeat(500),
    task: { id: '../../private', steps: [] } }, new Error('invalid_request'));
  assert.equal(Object.hasOwn(result, 'runId'), false);
  assert.equal(Object.hasOwn(result, 'taskId'), false);
  assert.equal(Object.hasOwn(result, 'configRevision'), false);
  assert.equal(result.failureKind, 'INVALID_INSPECTION_STEPS');
});

test('unsupported protocol version and malformed steps return correlated safe rejections', async () => {
  const unsupportedVersion = await runRequest({ ...request, protocolVersion: 99 });
  assert.equal(unsupportedVersion.status, 'REJECTED');
  assert.equal(unsupportedVersion.runId, request.runId);
  assert.equal(unsupportedVersion.taskId, request.task.id);
  assert.equal(unsupportedVersion.configRevision, request.configRevision);
  assert.equal(unsupportedVersion.failureKind, 'INVALID_INSPECTION_STEPS');

  const unsupportedStep = await runRequest({ ...request,
    task: { ...request.task, url: 'https://example.test/', steps: [{ type: 'script', code: 'ignored' }] } });
  assert.equal(unsupportedStep.status, 'REJECTED');
  assert.equal(unsupportedStep.failureKind, 'INVALID_INSPECTION_STEPS');
  assert.equal(unsupportedStep.stage, 'PRECHECK');
});


test('keeps an immutable shared profile revision on a precheck rejection', () => {
  const revision = '12345678-1234-1234-1234-123456789012@2';
  const result = rejectedResult({ ...request, configRevision: revision }, new Error('invalid_target_url'));
  assert.equal(result.configRevision, revision);
});

test('navigation diagnostics preserve the Chromium error code without reflecting URLs or payloads', () => {
  const result = rejectedResult(request, new Error('page.goto: net::ERR_CONNECTION_REFUSED at https://private.invalid/?token=hidden'));
  assert.equal(result.failureKind, 'NAVIGATION_ERR_CONNECTION_REFUSED');
  assert.equal(JSON.stringify(result).includes('private.invalid'), false);
  assert.equal(JSON.stringify(result).includes('hidden'), false);
});
