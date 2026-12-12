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
import { editRecording, saveRecordingAssertion } from '../api/recording-workspace-api';
import { recordingReviewCheck, canReviewAssertion } from '../model/recording-review-assertion';
import type { ReviewAssertion } from '../model/browser-assertion';
import type { RecordingDraft, RecordingRecovery, RecordingCaptureReview } from '../model/recording-workspace';
import type { useRecordingRecovery } from './use-recording-recovery';

type ReviewDocument = {
  draft: RecordingDraft;
  current: () => RecordingDraft;
  local: ReturnType<typeof useRecordingRecovery>;
  editing: RecordingRecovery | undefined;
  mayWrite: () => boolean;
  publish: (draft: RecordingDraft) => void;
  captureReview: RecordingCaptureReview;
  clientId: string;
  setEditing: (value: RecordingRecovery | undefined) => void;
};

export function reviewFields({ editing, local, draft }: Pick<ReviewDocument, 'editing' | 'local' | 'draft'>) {
  const restored = local.value?.outcomeUnknown ? undefined : local.value;
  const document = editing ?? restored ?? draft.content.recording;
  return {
    steps: document.steps,
    target: recordingReviewCheck(draft.content.canvas, document.targetNodeId)?.id ?? ''
  };
}

function assertReviewWritable(context: ReviewDocument, target: string, draft: RecordingDraft) {
  const retained = context.local.current.current;
  if (!context.mayWrite() || context.local.error || retained?.outcomeUnknown)
    throw new Error('inspection.recorder.conflict');
  if (!context.editing && (retained || context.captureReview.unresolved(draft)))
    throw new Error('inspection.recorder.conflict');
  if (
    !target ||
    draft.revision !== context.draft.revision ||
    !canReviewAssertion(draft.content.recording) ||
    reviewFields({ ...context, draft }).target !== target
  )
    throw new Error('inspection.recorder.conflict');
}

export async function storeAssertion(
  context: ReviewDocument & { run: (task: () => Promise<void>) => Promise<void> },
  target: string,
  assertion: ReviewAssertion
) {
  const { current, local, mayWrite, editing } = context;
  let saved = false;
  await context.run(async () => {
    const before = current();
    assertReviewWritable(context, target, before);
    const draft = editing ? await saveEditedSteps(context) : before;
    if (
      !mayWrite() ||
      local.current.current ||
      current().revision !== draft.revision ||
      !canReviewAssertion(draft.content.recording)
    )
      throw new Error('inspection.recorder.conflict');
    const result = await saveRecordingAssertion(draft.id, context.clientId, draft.revision, target, assertion);
    if (!mayWrite() || current().revision > result.revision) throw new Error('inspection.recorder.conflict');
    context.publish(result);
    saved = true;
  });
  return saved;
}

export async function saveEditedSteps({
  local,
  editing,
  mayWrite,
  current,
  publish,
  captureReview,
  setEditing,
  draft,
  clientId
}: ReviewDocument) {
  const retained = local.current.current;
  if (!editing || !mayWrite() || editing.outcomeUnknown || retained?.outcomeUnknown)
    throw new Error('RECORDING_RECOVERY_REQUIRED');
  const saved = await editRecording(draft.id, clientId, editing);
  if (current().revision > saved.revision) throw new Error('inspection.recorder.conflict');
  publish(saved);
  if (retained !== local.current.current) throw new Error('RECORDING_RECOVERY_REQUIRED');
  captureReview.acknowledge(saved);
  local.clear();
  setEditing(undefined);
  return saved;
}

export async function saveUniqueDestination(
  source: RecordingDraft,
  clientId: string,
  publish: (draft: RecordingDraft) => void
) {
  const recording = source.content.recording;
  const check = recordingReviewCheck(source.content.canvas, recording.targetNodeId);
  if (check && !recording.targetNodeId) {
    publish(
      await editRecording(source.id, clientId, {
        revision: source.revision,
        steps: recording.steps,
        scope: recording.scope,
        targetNodeId: check.id
      })
    );
  }
}
