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
import { recordingCanvasProfile, recordingHasDraftOnlySteps } from './recording-replay-support';
import { recordingAuthenticationReady } from './recording-authentication';
import { recordingTargetOrigin, type RecordingWorkspaceView } from './recording-workspace';

export function returnReplay(state: RecordingWorkspaceView) {
  const { canvas, recording } = state.draft.content;
  const origin = recordingTargetOrigin(state.draft);
  if (!recordingHasDraftOnlySteps(state.steps, recording.originAware, origin, recordingCanvasProfile(canvas)))
    return 'ready';
  if (!origin || !state.setReplayProfile || recording.phase !== 'review') return 'draftOnly';
  const allOnSite = state.steps.every(
    step => step.sourceOrigin === origin && (!step.navigationOrigin || step.navigationOrigin === origin)
  );
  return allOnSite && !recordingHasDraftOnlySteps(state.steps, true, origin, 'authorized-site-v1')
    ? 'review'
    : 'draftOnly';
}

export function returnContentReady(state: RecordingWorkspaceView) {
  const recording = state.draft.content.recording;
  return (
    !state.captureNeedsReview &&
    Boolean(state.steps.length || recording.authentication?.credentialRef) &&
    recordingAuthenticationReady({ ...recording, steps: state.steps })
  );
}
