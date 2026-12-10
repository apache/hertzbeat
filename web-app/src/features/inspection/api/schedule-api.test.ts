/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { applySchedule, previewScheduleAuthorization } from './schedule-api';
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/core/http/api-message', () => ({ apiMessageGet: http.get, apiMessagePostWithErrorEnvelope: http.post }));
const input = { expectedVersion: 2, workflowRef: 'workflow@4', intervalMs: 120000, inputsJson: '{}', timeoutMs: 30000 };
const preview = {
  required: true,
  fingerprint: 'fingerprint',
  workflowRef: input.workflowRef,
  configVersion: 3,
  profiles: [
    {
      revisionId: 'profile@1',
      name: 'Vision',
      model: 'vision',
      connectionId: 'connection',
      connectionLabel: 'synthetic@example.test'
    }
  ]
};
beforeEach(() => vi.resetAllMocks());
it('previews the exact frozen configuration with only safe connection metadata', async () => {
  http.post.mockResolvedValue(preview);
  expect(await previewScheduleAuthorization('workflow', input)).toEqual(preview);
  expect(http.post).toHaveBeenCalledWith(
    '/api/inspection-workflows/workflow/schedule/chatgpt-authorization-preview',
    input
  );
});
it.each([
  { ...preview, required: false },
  { ...preview, fingerprint: '' },
  { ...preview, configVersion: 0 },
  { ...preview, profiles: [{ ...preview.profiles[0], accessToken: 'synthetic-reject' }] }
])('rejects malformed or unexpected preview metadata', async value => {
  http.post.mockResolvedValue(value);
  await expect(previewScheduleAuthorization('workflow', input)).rejects.toThrow();
});
it('applies the frozen version and fingerprint without a late GET', async () => {
  const write = {
    ...input,
    enabled: true,
    chatgptAuthorizationConfirmed: true,
    chatgptAuthorizationFingerprint: preview.fingerprint
  };
  http.post.mockResolvedValue({
    configuration: { ...input, workflowId: 'workflow', version: 3, enabled: true, nextFireAt: 1 },
    dispatchEnabled: false,
    occurrences: []
  });
  await applySchedule('workflow', write);
  expect(http.get).not.toHaveBeenCalled();
  expect(http.post).toHaveBeenCalledWith('/api/inspection-workflows/workflow/schedule', write);
});
