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
import { saveRecordingCredential } from './recording-credential-save';
import type { RecordingSessionAttempt } from './recording-session-save';

const api = vi.hoisted(() => ({ save: vi.fn(), load: vi.fn() }));
vi.mock('../api/recording-workspace-api', () => ({ bindRecordingCredential: api.save, loadRecording: api.load }));
beforeEach(() => {
  api.save.mockReset();
  api.load.mockReset();
});
const input = {
  credentialRef: 'cred:11111111-1111-4111-8111-111111111111@1',
  credentialBindingRef: '',
  readyText: 'Dashboard',
  loginMode: 'ai' as const
};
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

it('associates a closed complete recording using references only and does not publish stale replies', async () => {
  const context = fixture();
  context.current().content.recording.direct = {
    state: 'closed',
    targetUrl: 'https://example.test',
    collectorIdentity: 'executor'
  };
  api.save.mockResolvedValue({ ...context.current(), revision: 4 });
  await saveRecordingCredential(context, input);
  expect(api.save).toHaveBeenCalledWith(context.current().id, {
    ...input,
    clientId: context.clientId,
    expectedRevision: 3
  });
  expect(context.publish).toHaveBeenCalledOnce();
  api.save.mockResolvedValue({ ...context.current(), revision: 2 });
  await saveRecordingCredential(context, input);
  expect(context.publish).toHaveBeenCalledOnce();
});
it('blocks active capture, readonly, local edits and already saved authentication', async () => {
  for (const mode of ['recording', 'readonly', 'blocked', 'returned', 'session', 'credential'] as const) {
    const context = fixture();
    const auth = context.current().content.recording.authentication!;
    if (mode === 'recording') context.current().content.recording.phase = 'recording';
    if (mode === 'readonly') context.writable = false;
    if (mode === 'blocked') context.blocked = () => true;
    if (mode === 'returned') context.current().content.recording.phase = 'returned';
    if (mode === 'session') auth.sessionId = 'saved';
    if (mode === 'credential') auth.credentialRef = input.credentialRef;
    await expect(saveRecordingCredential(context, input)).rejects.toThrow();
  }
  expect(api.save).not.toHaveBeenCalled();
});
it('preserves a specific API failure without claiming association succeeded', async () => {
  const context = fixture();
  api.save.mockRejectedValue(new ApiMessageError('CREDENTIAL_TARGET_MISMATCH', { status: 400 }));
  await expect(saveRecordingCredential(context, input)).rejects.toThrow('CREDENTIAL_TARGET_MISMATCH');
  expect(context.publish).not.toHaveBeenCalled();
});

it('reconciles a committed association after a lost response without writing again', async () => {
  const context = fixture();
  const saved = structuredClone(context.current());
  saved.revision++;
  saved.content.recording.authentication = {
    ...saved.content.recording.authentication!,
    ...input,
    usernameLabel: '',
    passwordLabel: '',
    submitLabel: ''
  };
  api.save.mockRejectedValue(new Error('Connection lost'));
  api.load.mockResolvedValue(saved);
  await saveRecordingCredential(context, input);
  expect(api.save).toHaveBeenCalledOnce();
  expect(api.load).toHaveBeenCalledWith(saved.id);
  expect(context.publish).toHaveBeenCalledWith(saved);
});
it('does not reconcile an explicit client rejection', async () => {
  const context = fixture();
  api.save.mockRejectedValue(new ApiMessageError('RECORDING_DRAFT_CONFLICT', { status: 409 }));
  await expect(saveRecordingCredential(context, input)).rejects.toThrow('RECORDING_DRAFT_CONFLICT');
  expect(api.load).not.toHaveBeenCalled();
});
it.each(['different-fields', 'load-failed', 'different-recording'])(
  'requires refresh when an unknown outcome cannot be verified: %s',
  async mode => {
    const context = fixture();
    const saved = structuredClone(context.current());
    saved.revision++;
    saved.content.recording.authentication = { ...saved.content.recording.authentication!, ...input };
    if (mode === 'different-fields') saved.content.recording.authentication.readyText = 'Different';
    api.save.mockRejectedValue(new ApiMessageError('Unavailable', { status: 503 }));
    api.load.mockImplementation(() => {
      if (mode === 'load-failed') return Promise.reject(new Error('Offline'));
      if (mode === 'different-recording') context.current().id = 'other-recording';
      return saved;
    });
    await expect(saveRecordingCredential(context, input)).rejects.toThrow('credentialUncertain');
    expect(context.publish).not.toHaveBeenCalled();
    expect(api.save).toHaveBeenCalledOnce();
  }
);

it.each(['idle', 'review', 'interrupted'] as const)(
  'associates a pending zero-action login from %s without claiming success',
  async phase => {
    const context = fixture();
    const recording = context.current().content.recording;
    recording.phase = phase;
    recording.steps = [];
    recording.authentication = { state: 'pending', afterStep: 0 };
    const saved = structuredClone(context.current());
    saved.revision++;
    saved.content.recording.phase = 'review';
    saved.content.recording.authentication = { state: 'configured', afterStep: 0, ...input };
    api.save.mockResolvedValue(saved);
    await saveRecordingCredential(context, input);
    expect(context.current().content.recording.authentication?.state).toBe('configured');
    expect(context.current().content.recording.steps).toEqual([]);
  }
);

it('binds on an admitted direct live page before any private input, preserving capture', async () => {
  const context = fixture();
  const recording = context.current().content.recording;
  recording.phase = 'recording';
  recording.direct = { state: 'started', targetUrl: 'https://example.test', collectorIdentity: 'local' };
  recording.authentication = undefined;
  recording.captureSteps = [];
  const saved = structuredClone(context.current());
  saved.revision++;
  saved.content.recording.authentication = { state: 'configured', afterStep: 0, ...input };
  api.save.mockResolvedValue(saved);
  await expect(saveRecordingCredential(context, input)).rejects.toThrow();
  await saveRecordingCredential(context, input, true);
  expect(api.save).toHaveBeenCalledExactlyOnceWith(saved.id, {
    ...input,
    clientId: context.clientId,
    expectedRevision: 3
  });
  expect(context.current()).toBe(saved);
  expect(context.current().content.recording.phase).toBe('recording');
});

it('reconciles a lost active link by the same run and binding even before a login boundary existed', async () => {
  const context = fixture();
  const recording = context.current().content.recording;
  recording.phase = 'recording';
  recording.direct = { state: 'started', targetUrl: 'https://example.test', collectorIdentity: 'local' };
  recording.authentication = undefined;
  const saved = structuredClone(context.current());
  saved.revision++;
  saved.content.recording.authentication = { state: 'configured', afterStep: 0, ...input };
  api.save.mockRejectedValue(new Error('Lost receipt'));
  api.load.mockResolvedValue(saved);
  await saveRecordingCredential(context, input, true);
  expect(api.save).toHaveBeenCalledOnce();
  expect(context.current()).toBe(saved);
});

it('requires the original capture boundary when reconciling a link made before typing', async () => {
  const context = fixture();
  const recording = context.current().content.recording;
  recording.phase = 'recording';
  recording.direct = { state: 'started', targetUrl: 'https://example.test', collectorIdentity: 'local' };
  recording.authentication = undefined;
  recording.captureSteps = [{ type: 'tap', target: 'Sign in' }];
  const saved = structuredClone(context.current());
  saved.revision++;
  saved.content.recording.authentication = { state: 'configured', afterStep: 0, ...input };
  api.save.mockRejectedValue(new Error('Lost receipt'));
  api.load.mockResolvedValue(saved);
  await expect(saveRecordingCredential(context, input, true)).rejects.toThrow('credentialUncertain');
  expect(context.publish).not.toHaveBeenCalled();
  expect(api.save).toHaveBeenCalledOnce();
});
