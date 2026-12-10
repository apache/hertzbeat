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
import type { ReactNode } from 'react';
import { Alert } from 'antd';
import { useTranslation } from 'react-i18next';
import { practiceDraftLocale, type RenderPracticeAccount } from '../model/inspection-practice';
import { PracticeRecordingGuide } from './practice-recording-guide';
import { MAX_RECORDED_ACTIONS } from '../model/browser-step-budget';
import { errorKey, interruptedRecordingErrorKey } from '../model/browser-workspace-status';
import { closedRecordingAuthentication, type RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingAuthentication } from './recording-authentication';
import { RecordingAuthenticationActions } from './recording-authentication-actions';
import { RecordingStepTimeline } from './recording-step-timeline';
import { RecordingReviewAssertion } from './recording-review-assertion';
import { RecordingWorkspaceDestination } from './recording-workspace-destination';
import styles from './recording-workspace.module.css';

export function RecordingWorkspaceSteps({
  id,
  state,
  authentication,
  renderPracticeAccount
}: {
  id: string;
  state: RecordingWorkspaceView;
  authentication?: ReactNode;
  renderPracticeAccount?: RenderPracticeAccount | undefined;
}) {
  const { t } = useTranslation();
  const recording = state.draft.content.recording;
  const steps = recording.phase === 'recording' ? recording.captureSteps : state.steps;
  const locale = practiceDraftLocale(state.draft);
  const completed = recording.phase === 'returned' || recording.phase === 'imported';
  const frozen = recording.phase === 'recording' || completed;
  return (
    <section id={id} className={styles.review} aria-label={t('inspection.browser.recording.title')}>
      {locale && <PracticeRecordingGuide state={state} locale={locale} renderAccount={renderPracticeAccount} />}
      <StepHeading count={steps.length} signedIn={Boolean(recording.authentication)} />
      {completed ? <RecordingWorkspaceDestination state={state} /> : <RecordingReviewAssertion state={state} />}
      <RecordingError state={state} />
      {!locale && <AuthenticationSection state={state}>{authentication}</AuthenticationSection>}
      {(!locale || steps.length > 0) && <BusinessSteps state={state} steps={steps} frozen={frozen} />}
      {!completed && <RecordingWorkspaceDestination state={state} />}
    </section>
  );
}

function StepHeading({ count, signedIn }: { count: number; signedIn: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={styles.sectionHeading}>
      <h2>{t('inspection.browser.recording.title')}</h2>
      <span>
        {signedIn && <small>{t('common.actions')} </small>}
        {count}
        <small> / {MAX_RECORDED_ACTIONS}</small>
      </span>
    </div>
  );
}
function AuthenticationSection({ state, children }: { state: RecordingWorkspaceView; children: ReactNode }) {
  const { t } = useTranslation();
  const { authentication } = state.draft.content.recording;
  if (!authentication && !state.browser.page?.credentialSurface) return null;
  return (
    <div className={styles.authentication}>
      <h3>{t('inspection.node.signIn')}</h3>
      {children ?? <RecordingAuthentication state={state} />}
      {authentication && <RecordingAuthenticationActions authentication={authentication} />}
    </div>
  );
}

function BusinessSteps({
  state,
  steps,
  frozen
}: {
  state: RecordingWorkspaceView;
  steps: RecordingWorkspaceView['steps'];
  frozen: boolean;
}) {
  const auth = state.draft.content.recording.authentication;
  if (auth && !steps.length) return <div className={styles.emptyBusiness} />;
  return (
    <RecordingStepTimeline
      steps={steps}
      emptyMessage={emptyRecordingMessage(state)}
      disabled={state.busy || !state.writable || frozen || state.recovery}
      lockedPrefix={auth?.afterStep ?? 0}
      change={value => state.change(value, state.target)}
    />
  );
}

function RecordingError({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const recording = state.draft.content.recording;
  if (!recording.errorCode) return null;
  return (
    <Alert
      type="warning"
      showIcon
      message={t(
        recording.errorCode === 'WORKSPACE_CLOSED' && closedRecordingAuthentication(state.draft)
          ? 'inspection.recorder.authentication.restartRequired'
          : (interruptedRecordingErrorKey(recording) ??
              errorKey(recording.errorCode, state.browser, Boolean(recording.direct)))
      )}
    />
  );
}

function emptyRecordingMessage(state: RecordingWorkspaceView) {
  const recording = state.draft.content.recording;
  if (
    (state.confirmedCapture && state.captureNeedsReview) ||
    (state.recoveryUncertain && recording.captureSteps.length > 0)
  )
    return 'inspection.recorder.reviewCaptureFirst';
  if (recording.direct && state.browser.held && !state.recovery && !state.browser.authentication) {
    if (recording.phase === 'recording') return 'inspection.recorder.direct.firstStep';
    if (recording.phase === 'idle' && !state.dirty) return 'inspection.recorder.direct.emptySteps';
  }
  return 'inspection.browser.recording.empty';
}
