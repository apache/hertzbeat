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
import { canReviewAssertion } from './recording-review-assertion';
import { recordedLoginComplete, type RecordingContent, type RecordingWorkspaceView } from './recording-workspace';

export function recordingTipStage(state: RecordingWorkspaceView, offersAccounts: boolean, approvalNotice: boolean) {
  const recording = state.draft.content.recording;
  if (!state.writable || state.error || state.recovery || state.captureNeedsReview) return;
  if (recording.phase !== 'recording') return state.busy ? undefined : reviewTip(state);
  if (approvalNotice || !activeRecording(recording) || !liveTipAvailable(state)) return;
  return capturedActionTip(state, offersAccounts);
}

function reviewTip(state: RecordingWorkspaceView) {
  const recording = state.draft.content.recording;
  if (canReviewAssertion(recording))
    return recording.reviewAssertion && recording.targetNodeId === state.target ? 'prepare' : 'review';
  if (recording.phase === 'returned' && recording.returnId) return 'returned';
}

function activeRecording({ direct, errorCode }: RecordingContent) {
  return !errorCode && direct?.state === 'started' && (direct.expiresAt === undefined || direct.expiresAt > Date.now());
}

function liveTipAvailable(state: RecordingWorkspaceView) {
  const { browser } = state;
  if (!browser.held || browser.error || browser.authentication) return false;
  if (browser.inputBlocked ?? state.busy) return false;
  return browser.page?.status === 'live' && !browser.page.selection && browser.recordingBoundary?.state !== 'pending';
}

function capturedActionTip(state: RecordingWorkspaceView, offersAccounts: boolean) {
  const { browser } = state;
  const { authentication, captureSteps } = state.draft.content.recording;
  const complete = recordedLoginComplete(state);
  if ((!authentication || complete) && captureSteps.length > (authentication?.afterStep ?? 0)) return 'stop';
  if (complete) return 'business';
  if (offersAccounts && canGuideAccount(state)) return 'login';
  if (!authentication && browser.recordingLoginState !== 'pending') return 'business';
}

function canGuideAccount(state: RecordingWorkspaceView) {
  return (
    state.browser.page?.credentialSurface &&
    state.saveCredential &&
    !state.draft.content.recording.authentication?.sessionId
  );
}
