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
import type { SupportedLocale } from '@/core/i18n/locale';
import { practiceOrigin } from './inspection-practice';
import { recordingHttpOrigin } from './recording-replay-support';
import { returnContentReady, returnReplay } from './recording-prepare';
import { canReviewAssertion } from './recording-review-assertion';
import { recordedLoginComplete, recordingTargetOrigin, type RecordingWorkspaceView } from './recording-workspace';

export function practiceRecordingStage(
  state: RecordingWorkspaceView,
  locale: SupportedLocale,
  approval: boolean,
  filled: boolean
) {
  const { phase } = state.draft.content.recording;
  if (state.recovery || state.captureNeedsReview || state.error) return 'paused';
  if (phase === 'returned' || phase === 'imported') return 'editor';
  if (!state.writable) return state.busy ? 'opening' : 'claim';
  if (canReviewAssertion(state.draft.content.recording)) return practiceReviewStage(state);
  return sessionInterruption(state) ?? browserStage(state, approval) ?? loginStage(state, locale, filled);
}

function sessionInterruption(state: RecordingWorkspaceView) {
  const { phase, direct, errorCode } = state.draft.content.recording;
  if (state.canRestart && !state.busy && !state.dirty) return 'restart';
  if (!direct || errorCode || phase === 'interrupted' || direct.state === 'interrupted' || direct.state === 'closed')
    return 'paused';
  if (direct.expiresAt !== undefined && direct.expiresAt <= Date.now()) return 'paused';
  if (direct.state !== 'started') return 'opening';
}

function browserStage(state: RecordingWorkspaceView, approval: boolean) {
  const { browser } = state;
  if (approval || browser.authentication || state.dirty) return 'paused';
  if (outsidePracticeBoundary(state)) return 'paused';
  const interruption = pageInterruption(browser);
  if (interruption) return interruption;
  if (!browser.scopes.includes(browser.scope)) return 'opening';
  if (!browser.held) return browser.busy ? 'opening' : 'take';
  return frameStage(state);
}

function pageInterruption({ page, error, held, busy }: RecordingWorkspaceView['browser']) {
  const staleSnapshot = error === 'WORKSPACE_STALE_FRAME';
  if (error && !staleSnapshot) return 'paused';
  if (page?.status === 'error') {
    return page.error === 'WORKSPACE_STALE_FRAME' && held && !busy ? 'refresh' : 'paused';
  }
  if (staleSnapshot && page?.status !== 'live') return 'paused';
}

function outsidePracticeBoundary(state: RecordingWorkspaceView) {
  const boundary = state.browser.recordingBoundary;
  return (
    recordingTargetOrigin(state.draft) !== practiceOrigin ||
    (boundary && (boundary.state === 'pending' || recordingHttpOrigin(boundary.origin) !== practiceOrigin))
  );
}
function frameStage(state: RecordingWorkspaceView) {
  const { page, inputBlocked } = state.browser;
  if (!page || page.status === 'connecting') return 'opening';
  if (page.status !== 'live' || page.selection || (inputBlocked ?? state.busy)) return 'paused';
  if (state.draft.content.recording.phase === 'idle') return 'record';
}
function loginStage(state: RecordingWorkspaceView, locale: SupportedLocale, filled: boolean) {
  const credential = state.draft.content.recording.authentication?.credentialRef;
  if (recordedLoginComplete(state)) {
    if (!credential) return 'paused';
    return capturedMonitorList(state, locale) ? 'stop' : 'monitors';
  }
  if (credential && filled) return 'submit';
  if (!canFillPracticeForm(state)) return 'unavailable';
  if (!credential) return state.saveCredential ? 'account' : 'unavailable';
  return 'fill';
}

function canFillPracticeForm({ browser, fillCredential }: RecordingWorkspaceView) {
  const page = browser.page;
  return fillCredential && page?.status === 'live' && page.frame.credentialFillSupported;
}

function capturedMonitorList(state: RecordingWorkspaceView, locale: SupportedLocale) {
  const { authentication, captureSteps } = state.draft.content.recording;
  const path = '/' + locale.toLowerCase() + '/monitors';
  return captureSteps.slice(authentication?.afterStep ?? 0).some(step => {
    if (
      recordingHttpOrigin(step.sourceOrigin) !== practiceOrigin ||
      (step.navigationOrigin && recordingHttpOrigin(step.navigationOrigin) !== practiceOrigin)
    )
      return false;
    if (step.type === 'navigate') return step.target === path;
    if (step.type !== 'tap' && step.type !== 'key') return false;
    if (step.navigation) return step.navigation === path;
    return (
      step.locator?.kind === 'role' && step.locator.role === 'link' && step.locator.name === authentication?.readyText
    );
  });
}

function practiceReviewStage(state: RecordingWorkspaceView) {
  if (state.busy) return 'paused';
  const recording = state.draft.content.recording;
  if (!state.target) return 'destination';
  if (
    recording.targetNodeId !== state.target ||
    recording.reviewAssertion?.type !== 'assertText' ||
    recording.reviewAssertion.target !== 'edge-gateway'
  )
    return 'assertion';
  if (!returnContentReady(state)) return 'paused';
  const replay = returnReplay(state);
  if (replay === 'review') return state.dirty ? 'saveDraft' : 'replay';
  return replay === 'ready' ? 'prepare' : 'paused';
}
