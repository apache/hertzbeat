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
import { Alert, Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { canDiscardLocalRecordingRecovery, closedRecordingAuthentication } from '../model/recording-workspace';
import styles from './recording-workspace.module.css';

export function RecordingNotices({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  return (
    <>
      {state.error && (
        <Alert
          className={styles.notice ?? ''}
          type="warning"
          showIcon
          message={t(
            state.error === 'inspection.recorder.browserClosed' && closedRecordingAuthentication(state.draft)
              ? 'inspection.recorder.authentication.restartRequired'
              : state.error
          )}
        />
      )}
      {state.recovery && <RecordingRecoveryNotice state={state} />}
      {state.confirmedCapture && !state.recovery && <ConfirmedCaptureActions state={state} />}
    </>
  );
}

function ConfirmedCaptureActions({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  return (
    <div className={styles.captureActions}>
      <Button
        type={state.captureNeedsReview && state.writable ? 'primary' : 'default'}
        disabled={state.busy || !state.writable || state.dirty}
        onClick={() => void state.reviewCapture?.()}
      >
        {t('inspection.recorder.reviewConfirmed')}
      </Button>
      {state.captureNeedsReview && (
        <Button disabled={state.busy || !state.writable} onClick={state.discardRecovery}>
          {t('inspection.recorder.keepSaved')}
        </Button>
      )}
    </div>
  );
}

function RecordingRecoveryNotice({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const capture = state.recoveryUncertain || state.browser.recordingFailureLive;
  const recording = state.draft.content.recording;
  const canRestore = state.writable && !['returned', 'imported'].includes(recording.phase);
  const canDiscard =
    state.writable ||
    (state.error !== 'inspection.recorder.storageFailed' && canDiscardLocalRecordingRecovery(recording));
  return (
    <Alert
      className={styles.notice ?? ''}
      type="warning"
      showIcon
      message={t(recoveryMessage(state))}
      action={
        <div className={styles.actions}>
          <Button
            type={canRestore ? 'primary' : 'default'}
            disabled={state.busy || !canRestore}
            onClick={state.recover}
          >
            {t(capture ? 'inspection.recorder.reviewConfirmed' : 'inspection.recorder.restore')}
          </Button>
          <Button disabled={state.busy || !canDiscard} onClick={state.discardRecovery}>
            {t(capture ? 'inspection.recorder.keepSaved' : 'inspection.recorder.discardRecovery')}
          </Button>
        </div>
      }
    />
  );
}

function recoveryMessage({ recoveryUncertain, browser }: RecordingWorkspaceView) {
  if (recoveryUncertain) return 'inspection.recorder.connectionInterrupted';
  return browser.recordingFailureLive ? 'inspection.recorder.recordingInterrupted' : 'inspection.recorder.recovery';
}
