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
import { applyWorkflowSchedule } from './workflow-schedule-write';
const api = vi.hoisted(() => ({ preview: vi.fn(), load: vi.fn(), apply: vi.fn() }));
vi.mock('../api/schedule-api', () => ({
  previewScheduleAuthorization: api.preview,
  loadSchedule: api.load,
  applySchedule: api.apply
}));
const preview = {
  required: true,
  fingerprint: 'connection-epoch-fingerprint',
  workflowRef: 'workflow@2',
  configVersion: 4,
  profiles: [
    {
      revisionId: 'profile@1',
      name: 'Vision',
      model: 'vision-model',
      connectionId: 'connection-1',
      connectionLabel: 'synthetic@example.test'
    }
  ]
};
const input = { workflowRef: 'workflow@2', enabled: true, intervalMs: 120000, inputsJson: '{}', timeoutMs: 30000 };
beforeEach(() => {
  vi.resetAllMocks();
  api.preview.mockResolvedValue(preview);
  api.load.mockResolvedValue({ configuration: { version: 3 } });
  api.apply.mockResolvedValue({ dispatchEnabled: false });
});
it('freezes preview configVersion and posts only after explicit confirmation', async () => {
  const confirm = vi.fn(() => Promise.resolve(true));
  await applyWorkflowSchedule('workflow', 'My workflow', input, () => true, confirm);
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'My workflow', workflowRef: 'workflow@2', intervalMs: 120000, preview })
  );
  expect(api.load).toHaveBeenCalledOnce();
  expect(api.apply).toHaveBeenCalledWith('workflow', {
    ...input,
    expectedVersion: 3,
    chatgptAuthorizationConfirmed: true,
    chatgptAuthorizationFingerprint: preview.fingerprint
  });
});
it('cancelling does not apply any schedule', async () => {
  expect(
    await applyWorkflowSchedule(
      'workflow',
      'Flow',
      input,
      () => true,
      () => Promise.resolve(false)
    )
  ).toBeUndefined();
  expect(api.apply).not.toHaveBeenCalled();
});
it('nonpersonal and pause do not prompt for subscription consent', async () => {
  const confirm = vi.fn();
  api.preview.mockResolvedValue({ ...preview, required: false, profiles: [] });
  await applyWorkflowSchedule('workflow', 'Flow', input, () => true, confirm);
  expect(confirm).not.toHaveBeenCalled();
  expect(api.apply).toHaveBeenLastCalledWith('workflow', { ...input, expectedVersion: 3 });
  api.preview.mockClear();
  await applyWorkflowSchedule('workflow', 'Flow', { ...input, enabled: false }, () => true, confirm);
  expect(api.preview).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});
it('rejects changed editor identity or settings after the dialog instead of reloading a newer schedule version', async () => {
  let current = true;
  await expect(
    applyWorkflowSchedule(
      'workflow',
      'Flow',
      input,
      () => current,
      () => {
        current = false;
        return Promise.resolve(true);
      }
    )
  ).rejects.toThrow('CHATGPT_SCHEDULE_AUTHORIZATION_STALE');
  expect(api.load).toHaveBeenCalledOnce();
  expect(api.apply).not.toHaveBeenCalled();
});
it('does not apply after a failed or wrong-version preview', async () => {
  api.preview.mockRejectedValueOnce(new Error('Preview failed'));
  await expect(applyWorkflowSchedule('workflow', 'Flow', input, () => true, vi.fn())).rejects.toThrow('Preview failed');
  api.preview.mockResolvedValueOnce({ ...preview, workflowRef: 'other@1' });
  await expect(applyWorkflowSchedule('workflow', 'Flow', input, () => true, vi.fn())).rejects.toThrow(
    'CHATGPT_SCHEDULE_AUTHORIZATION_STALE'
  );
  expect(api.apply).not.toHaveBeenCalled();
});
it('retains server fingerprint conflict and never automatically retries a changed connection', async () => {
  api.apply.mockRejectedValue(new Error('CHATGPT_SCHEDULE_AUTHORIZATION_STALE'));
  await expect(
    applyWorkflowSchedule(
      'workflow',
      'Flow',
      input,
      () => true,
      () => Promise.resolve(true)
    )
  ).rejects.toThrow('CHATGPT_SCHEDULE_AUTHORIZATION_STALE');
  expect(api.preview).toHaveBeenCalledOnce();
  expect(api.apply).toHaveBeenCalledOnce();
});
