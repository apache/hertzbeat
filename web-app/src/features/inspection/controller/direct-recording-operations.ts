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
import { buildInspectionRecordingPath } from '@/shared/navigation/app-paths';
import { loadRecording, startDirectRecording } from '../api/recording-workspace-api';
import { prepareDirectRecording, directRecordingTarget } from '../model/direct-recording';
import { interruptedRecordingErrorKey } from '../model/browser-workspace-status';
import { workflowDraftSignature } from '../model/workflow-draft-signature';
import type { AuthoringDraft } from '../model/authoring';
import type { EditorViewport } from '../model/editor-checkpoint';
import type { RecordingCreator, RecordingDraft } from '../model/recording-workspace';
import {
  clearDirectAttempt,
  invalidDirectAttempt,
  readDirectAttempt,
  storeDirectAttempt,
  type DirectRecordingAttempt
} from './direct-recording-attempt';

export type DirectRecordingOptions = {
  enabled: boolean;
  freshCanvas?: AuthoringDraft['canvas'] | undefined;
  showWorkspace: (path: string, writer?: RecordingCreator) => void;
  snapshot: () => AuthoringDraft;
  viewport: () => EditorViewport | undefined;
  replace: (value: AuthoringDraft) => void;
  adopt: (value: RecordingDraft) => void;
  blocked: () => boolean;
};
type Context = {
  owner: string;
  options: DirectRecordingOptions;
  target: string;
  collector: string;
  fallbackName: string;
  latest: () => { owner: string; options: DirectRecordingOptions };
  created: (path: string) => void;
};
function prepareAttempt(context: Context): { attempt: DirectRecordingAttempt; clientId?: string } {
  if (invalidDirectAttempt(context.owner)) throw new Error('inspection.recorder.direct.recoveryInvalid');
  const retained = readDirectAttempt(context.owner);
  if (retained) return { attempt: retained };
  const before = context.options.snapshot();
  const signature = workflowDraftSignature(before.name, before.canvas);
  const template = context.options.freshCanvas;
  const fresh = !!template && workflowDraftSignature(before.name, template) === signature;
  const prepared = prepareDirectRecording(before, context.target, context.fallbackName, fresh);
  const viewport = context.options.viewport();
  const attempt = {
    owner: context.owner,
    before: signature,
    input: {
      requestId: crypto.randomUUID(),
      targetUrl: directRecordingTarget(prepared.after),
      collectorIdentity: context.collector,
      editorJson: JSON.stringify({ ...prepared.after, nodeId: '', ...(viewport ? { viewport } : {}) })
    }
  };
  storeDirectAttempt(attempt);
  return { attempt, clientId: crypto.randomUUID() };
}
function acceptRecording(context: Context, attempt: DirectRecordingAttempt, created: RecordingDraft) {
  const latest = context.latest();
  if (latest.owner !== context.owner) return undefined;
  const path = buildInspectionRecordingPath(created.id);
  context.created(path);
  const state = created.content.recording.direct?.state;
  const opened = state === 'started' || state === 'closed';
  const after = JSON.parse(attempt.input.editorJson) as AuthoringDraft;
  const current = latest.options.snapshot();
  const signature = workflowDraftSignature(current.name, current.canvas);
  // A retained interrupted recording reopens against the same submitted source checkpoint.
  if ((opened || state === 'interrupted') && signature === attempt.before)
    latest.options.replace({ name: after.name, canvas: after.canvas });
  latest.options.adopt(created);
  clearDirectAttempt(context.owner);
  if (!opened) {
    return {
      path,
      accepted: false,
      error: interruptedRecordingErrorKey(created.content.recording) ?? 'inspection.recorder.direct.startFailed'
    };
  }
  const unchanged = signature === attempt.before || signature === workflowDraftSignature(after.name, after.canvas);
  return { path, accepted: unchanged, error: unchanged ? '' : 'inspection.authoring.conflict' };
}
export async function openDirectRecording(context: Context) {
  const { attempt, clientId } = prepareAttempt(context);
  const created = attempt.createdId
    ? await loadRecording(attempt.createdId)
    : await startDirectRecording(clientId ? { ...attempt.input, clientId } : attempt.input);
  attempt.createdId = created.id;
  storeDirectAttempt(attempt);
  const outcome = acceptRecording(context, attempt, created);
  if (!outcome) return;
  const writer =
    outcome.accepted && clientId
      ? { owner: context.owner, id: created.id, revision: created.revision, clientId }
      : undefined;
  return { ...outcome, writer };
}
