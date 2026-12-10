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
import { withRecordingProfile, recordingCanvasProfile, recordingHasDraftOnlySteps } from './recording-replay-support';
import type { AuthoringDraft } from './authoring';
import { insertRecording } from './browser-recording';
import { recordingTargetOrigin, type RecordingDraft } from './recording-workspace';
import { recordingImportSteps } from './recording-authentication';

/** A returned candidate is immutable; the source tab still owns the final version/signature check and undo. */
export function prepareRecordingReturn(candidate: RecordingDraft, current: AuthoringDraft, version: number) {
  const value = candidate.content.recording;
  if (
    recordingHasDraftOnlySteps(
      value.steps,
      value.originAware,
      recordingTargetOrigin(candidate),
      recordingCanvasProfile(candidate.content.canvas)
    )
  )
    throw new Error('inspection.recorder.draftOnly');
  if (version !== candidate.baseDraftVersion || value.phase !== 'returned' || !value.returnId)
    throw new Error('inspection.authoring.conflict');
  return insertRecording(
    current,
    {
      ...candidate.content,
      canvas: value.sourceReplayProfile
        ? withRecordingProfile(candidate.content.canvas, value.sourceReplayProfile)
        : candidate.content.canvas
    },
    recordingImportSteps(value),
    value.targetNodeId,
    `recording-${value.returnId}`,
    value.authentication,
    recordingCanvasProfile(candidate.content.canvas) ?? (value.sourceReplayProfile ? 'strict' : undefined),
    value.reviewAssertion
  );
}
