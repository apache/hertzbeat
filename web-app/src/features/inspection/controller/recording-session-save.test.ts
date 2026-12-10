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
import { ApiMessageError } from '@/core/http/api-message';
import type { RecordingDraft } from '../model/recording-workspace';
import { saveRecordingAuthentication, type RecordingSessionAttempt } from './recording-session-save';

const api = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../api/recording-workspace-api', () => ({ saveRecordingSession: api.save }));
beforeEach(() => {
  api.save.mockReset();
});
const input = { name: 'Target session', readyText: 'Authenticated workspace', retentionMinutes: 10 };
function fixture() {
  let draft: RecordingDraft = {
    id: '11111111-1111-4111-8111-111111111111',
    revision: 3,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    content: {
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: {
        sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
        sourceRevision: 1,
        runId: '33333333-3333-4333-8333-333333333333',
        phase: 'review',
        scope: 'direct-recording',
        steps: [
          { type: 'tap', target: 'Sign in' },
          { type: 'tap', target: 'Inspect' }
        ],
        captureSteps: [],
        targetNodeId: 'check',
        authentication: { state: 'complete', afterStep: 1 }
      }
    }
  };
  const publish = vi.fn((value: RecordingDraft) => {
    draft = value;
  });
  let attempt: RecordingSessionAttempt | undefined;
  return {
    clientId: '44444444-4444-4444-8444-444444444444',
    writable: true,
    blocked: () => false,
    current: () => draft,
    publish,
    sessionAttempt: {
      get: () => attempt,
      set: (value: RecordingSessionAttempt | undefined) => {
        attempt = value;
      }
    }
  };
}

it('reconciles an unknown save with the exact same request identity and original revision', async () => {
  const context = fixture();
  api.save.mockRejectedValueOnce(new Error('Connection lost'));
  await expect(saveRecordingAuthentication(context, input)).rejects.toThrow('saveUncertain');
  const original = structuredClone(api.save.mock.calls[0]);
  context.current().revision++;
  const saved = { ...context.current(), revision: 5 };
  api.save.mockResolvedValue(saved);
  await saveRecordingAuthentication(context, input);
  expect(api.save.mock.calls[1]).toEqual(original);
  expect(context.publish).toHaveBeenCalledWith(saved);
  expect(context.sessionAttempt.get()).toBeUndefined();
});

it('refuses changed save values after an unknown outcome and keeps recovery metadata only', async () => {
  const context = fixture();
  api.save.mockRejectedValue(new ApiMessageError('Unavailable', { status: 503 }));
  await expect(saveRecordingAuthentication(context, input)).rejects.toThrow();
  await expect(saveRecordingAuthentication(context, { ...input, readyText: 'Different' })).rejects.toThrow();
  expect(api.save).toHaveBeenCalledOnce();
  expect(Object.keys(context.sessionAttempt.get()!.request).sort()).toEqual(
    ['clientId', 'expectedRevision', 'name', 'readyText', 'requestId', 'retentionMinutes'].sort()
  );
});

it('stops before the API for pending authentication, local edits or an unwritable document', async () => {
  for (const mode of ['pending', 'blocked', 'readonly'] as const) {
    const context = fixture();
    if (mode === 'pending') context.current().content.recording.authentication!.state = 'pending';
    if (mode === 'blocked') context.blocked = () => true;
    if (mode === 'readonly') context.writable = false;
    await expect(saveRecordingAuthentication(context, input)).rejects.toThrow();
  }
  expect(api.save).not.toHaveBeenCalled();
});

it('does not publish an older save reply over a newer checkpoint and clears controlled rejection attempts', async () => {
  const context = fixture();
  api.save.mockResolvedValue({ ...context.current(), revision: 2 });
  await saveRecordingAuthentication(context, input);
  expect(context.publish).not.toHaveBeenCalled();
  api.save.mockRejectedValueOnce(new ApiMessageError('RECORDING_DOCUMENT_CONFLICT', { status: 409 }));
  await expect(saveRecordingAuthentication(context, input)).rejects.toThrow('RECORDING_DOCUMENT_CONFLICT');
  expect(context.sessionAttempt.get()).toBeUndefined();
});
