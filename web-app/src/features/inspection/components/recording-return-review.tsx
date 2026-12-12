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
import { practiceDraftLocale } from '../model/inspection-practice';
import { RecordingCapabilityNotice } from './recording-capability-notice';
import { useState } from 'react';
import { Alert, Button, Modal } from 'antd';
import { recordingCanvasProfile, recordingHasDraftOnlySteps } from '../model/recording-replay-support';
import { useTranslation } from 'react-i18next';
import type { RecordingTabView } from '../model/recording-tab';
import type { RecordedStep } from '../model/browser-actions';
import { recordingAuthenticationReady, recordingImportSteps } from '../model/recording-authentication';
import { recordingReturnPath, recordingTargetOrigin, type RecordingDraft } from '../model/recording-workspace';
import { RecordingAssertionSummary } from './recording-review-assertion';
import { RecordedStepList } from './recording-step-editor';
import { RecordingRetainedSources } from './recording-retained-sources';
import { RecordingTip, RecordingTipAction } from './recording-tip';
import { PracticeTour } from './practice-tour';

type ReviewProps = {
  state: RecordingTabView;
  onReopen: (path: string) => void;
  guide?: boolean;
};

export function RecordingReturnReview({ state, onReopen, guide }: ReviewProps) {
  const { t } = useTranslation();
  const candidate = state.candidate;
  const recording = candidate?.content.recording;
  return (
    <>
      <RecordingRetainedSources state={state} onReopen={onReopen} />
      {candidate && recording?.phase === 'returned' && recording.returnId && (
        <ImportReview
          key={recording.returnId}
          candidate={candidate}
          state={state}
          onReopen={onReopen}
          guide={guide !== false}
        />
      )}
      {state.url && <Button onClick={() => onReopen(state.url)}>{t('inspection.recorder.reopenTab')}</Button>}
    </>
  );
}

function ImportReview({ candidate, state, onReopen, guide }: ReviewProps & { candidate: RecordingDraft }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { canvas, recording } = candidate.content;
  const profile = recordingCanvasProfile(canvas);
  const steps = recordingAuthenticationReady(recording) ? recordingImportSteps(recording) : undefined;
  const blocked = importWarning(candidate, steps, profile);
  const practice = Boolean(practiceDraftLocale(candidate));
  const canGuide = guide && !blocked && !state.error && !state.pending;
  const guideReview = canGuide && !open;
  const title = t(practice ? 'inspection.practice.review' : 'inspection.recorder.reviewReturn');
  return (
    <>
      <RecordingTipAction step="review" show={Boolean(guideReview)} practice={practice}>
        <Button
          type="primary"
          aria-haspopup="dialog"
          data-practice-action={practice ? 'review' : undefined}
          disabled={state.pending}
          onClick={() => setOpen(true)}
        >
          {title}
        </Button>
      </RecordingTipAction>
      <Modal
        open={open}
        title={title}
        onCancel={() => setOpen(false)}
        okText={t('inspection.browser.recording.insert')}
        cancelText={t('common.cancel')}
        confirmLoading={state.pending}
        okButtonProps={{ disabled: Boolean(blocked), ...(practice && { 'data-practice-action': 'import' }) }}
        onOk={() => void state.import()}
        footer={buttons => (
          <>
            {canGuide && open && <ImportHint practice={practice} />}
            {buttons}
          </>
        )}
      >
        {profile && <RecordingCapabilityNotice profile={profile} />}
        <ImportWarnings
          candidate={candidate}
          blocked={blocked}
          error={state.error}
          reopen={() => {
            setOpen(false);
            onReopen(buildInspectionRecordingPath(candidate.id));
          }}
        />
        {steps && <ImportContents candidate={candidate} steps={steps} />}
      </Modal>
    </>
  );
}

function ImportHint({ practice }: { practice: boolean }) {
  const { t } = useTranslation();
  return practice ? (
    <PracticeTour phase={3} step="import" description={t('inspection.recorder.tips.import')} />
  ) : (
    <RecordingTip step="import" />
  );
}
function ImportWarnings({
  candidate,
  blocked,
  error,
  reopen
}: {
  candidate: RecordingDraft;
  blocked: string;
  error: string;
  reopen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {blocked && (
        <Alert
          type="warning"
          message={t(blocked)}
          action={<Button onClick={reopen}>{t('inspection.recorder.reopenTab')}</Button>}
        />
      )}
      {error && (
        <Alert
          type="warning"
          message={t(error)}
          action={
            error === 'inspection.authoring.conflict' && (
              <Button href={recordingReturnPath(candidate)}>{t('inspection.recorder.openCanvas')}</Button>
            )
          }
        />
      )}
    </>
  );
}

function importWarning(candidate: RecordingDraft, steps: RecordedStep[] | undefined, profile: string | undefined) {
  const recording = candidate.content.recording;
  if (recordingHasDraftOnlySteps(recording.steps, recording.originAware, recordingTargetOrigin(candidate), profile))
    return 'inspection.recorder.draftOnly';
  if (!steps) return 'inspection.recorder.authentication.required';
  if (!steps.length && !recording.authentication) return 'inspection.browser.recording.empty';
  return '';
}

function ImportContents({ candidate, steps }: { candidate: RecordingDraft; steps: RecordedStep[] }) {
  const { t } = useTranslation();
  const { authentication: auth, targetNodeId } = candidate.content.recording;
  return (
    <>
      {auth && (
        <>
          <h4>{t('inspection.node.signIn')}</h4>
          <p>
            <span>
              {t(
                auth.credentialRef
                  ? 'inspection.recorder.authentication.credentialConfigured'
                  : 'inspection.recorder.authentication.saved'
              )}
            </span>{' '}
            {auth.credentialRef ? t(`credentials.login.${auth.loginMode ?? 'ai'}`) : auth.sessionName}
          </p>
          <p>
            {t('credentials.login.readyText')} · {auth.readyText}
          </p>
          {steps.length ? (
            <h4>{t('inspection.recorder.authentication.businessActions')}</h4>
          ) : (
            <p>{t('inspection.recorder.authentication.noBusinessSteps')}</p>
          )}
        </>
      )}
      {!!steps.length && <RecordedStepList steps={steps} />}
      <RecordingAssertionSummary draft={candidate} target={targetNodeId} />
      <p>{t('inspection.recorder.reviewHint')}</p>
    </>
  );
}
