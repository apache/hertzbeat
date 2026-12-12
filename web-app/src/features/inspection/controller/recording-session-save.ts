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
import { ApiMessageError } from '@/core/http/api-message';
import { saveRecordingSession, type RecordingSessionRequest } from '../api/recording-workspace-api';
import type { RecordingDraft } from '../model/recording-workspace';
import type { RecordingSessionInput } from '../model/recording-authentication';

export type RecordingSessionAttempt = { recordingId: string; request: RecordingSessionRequest };
type SessionSaveOptions = {
  clientId: string;
  writable: boolean;
  blocked: () => boolean;
  current: () => RecordingDraft;
  publish: (draft: RecordingDraft) => void;
  sessionAttempt: {
    get: () => RecordingSessionAttempt | undefined;
    set: (value: RecordingSessionAttempt | undefined) => void;
  };
};

export async function saveRecordingAuthentication(options: SessionSaveOptions, input: RecordingSessionInput) {
  const draft = options.current();
  admitSessionSave(options, draft);
  const attempt = sessionSaveAttempt(options, draft, input);
  options.sessionAttempt.set(attempt);
  try {
    const saved = await saveRecordingSession(draft.id, attempt.request);
    options.sessionAttempt.set(undefined);
    if (options.current().id === saved.id && options.current().revision <= saved.revision) options.publish(saved);
  } catch (failure) {
    if (failure instanceof ApiMessageError && failure.status && failure.status < 500) {
      options.sessionAttempt.set(undefined);
      throw failure;
    }
    throw new Error('inspection.recorder.authentication.saveUncertain');
  }
}

function admitSessionSave(options: SessionSaveOptions, draft: RecordingDraft) {
  const auth = draft.content.recording.authentication;
  if (
    !options.writable ||
    options.blocked() ||
    draft.content.recording.phase !== 'review' ||
    auth?.state !== 'complete' ||
    auth.sessionId ||
    auth.credentialRef ||
    auth.afterStep >= draft.content.recording.steps.length
  )
    throw new Error('inspection.recorder.authentication.required');
}

function sessionSaveAttempt(options: SessionSaveOptions, draft: RecordingDraft, input: RecordingSessionInput) {
  const prior = options.sessionAttempt.get();
  if (
    prior &&
    (prior.recordingId !== draft.id ||
      ['name', 'readyText', 'retentionMinutes'].some(
        key => prior.request[key as keyof RecordingSessionInput] !== input[key as keyof RecordingSessionInput]
      ))
  )
    throw new Error('inspection.recorder.authentication.saveUncertain');
  return (
    prior ?? {
      recordingId: draft.id,
      request: {
        ...input,
        clientId: options.clientId,
        expectedRevision: draft.revision,
        requestId: crypto.randomUUID()
      }
    }
  );
}
