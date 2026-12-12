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
import { bindRecordingCredential, loadRecording } from '../api/recording-workspace-api';
import type { RecordingDraft } from '../model/recording-workspace';
import type { RecordingCredentialInput, RecordingAuthentication } from '../model/recording-authentication';
type Options = {
  clientId: string;
  writable: boolean;
  blocked: () => boolean;
  current: () => RecordingDraft;
  publish: (draft: RecordingDraft) => void;
};
export async function saveRecordingCredential(options: Options, input: RecordingCredentialInput, live = false) {
  const draft = options.current();
  admitCredentialSave(options, draft, live);
  let saved: RecordingDraft;
  try {
    saved = await bindRecordingCredential(draft.id, {
      ...input,
      clientId: options.clientId,
      expectedRevision: draft.revision
    });
  } catch (failure) {
    if (failure instanceof ApiMessageError && failure.status && failure.status >= 400 && failure.status < 500)
      throw failure;
    saved = await reconcileCredential(options, draft, input);
  }
  const latest = options.current();
  if (
    latest.id === saved.id &&
    latest.content.recording.runId === saved.content.recording.runId &&
    latest.revision <= saved.revision
  )
    options.publish(saved);
}

async function reconcileCredential(options: Options, attempted: RecordingDraft, input: RecordingCredentialInput) {
  try {
    const saved = await loadRecording(attempted.id);
    const auth = saved.content.recording.authentication;
    if (
      options.current().id !== attempted.id ||
      saved.id !== attempted.id ||
      saved.revision <= attempted.revision ||
      !auth ||
      !['complete', 'configured'].includes(auth.state) ||
      saved.content.recording.runId !== attempted.content.recording.runId ||
      auth.afterStep !==
        (attempted.content.recording.authentication?.afterStep ?? attempted.content.recording.captureSteps.length) ||
      !matchingCredential(auth, input)
    )
      throw new Error('Unconfirmed');
    return saved;
  } catch {
    throw new Error('inspection.recorder.authentication.credentialUncertain');
  }
}
function matchingCredential(auth: RecordingAuthentication, input: RecordingCredentialInput) {
  const fields = [
    'credentialRef',
    'credentialBindingRef',
    'readyText',
    'loginMode',
    'usernameLabel',
    'passwordLabel',
    'submitLabel'
  ] as const;
  return !auth.sessionId && fields.every(key => (auth[key] ?? '') === (input[key] ?? ''));
}

function admitCredentialSave(options: Options, draft: RecordingDraft, live: boolean) {
  const recording = draft.content.recording;
  const auth = recording.authentication;
  const admitted = live
    ? recording.phase === 'recording' && recording.direct?.state === 'started'
    : auth && ['idle', 'review', 'interrupted'].includes(recording.phase);
  if (
    !options.writable ||
    options.blocked() ||
    !admitted ||
    (auth && (!['pending', 'complete'].includes(auth.state) || auth.sessionId || auth.credentialRef))
  )
    throw new Error('inspection.recorder.authentication.required');
}
