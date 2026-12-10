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
import { ArrowRightOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { practiceDraftLocale } from '../model/inspection-practice';
import { returnReplay, returnContentReady } from '../model/recording-prepare';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { recordingReturnPath, recordingTargetOrigin } from '../model/recording-workspace';
import { RecordingAssertionSummary } from './recording-review-assertion';
import { ReplayProfileControl } from './replay-profile-control';
import styles from './recording-workspace-destination.module.css';
import { RecordingTip } from './recording-tip';

export function RecordingWorkspaceDestination({ state }: { state: RecordingWorkspaceView }) {
  const phase = state.draft.content.recording.phase;
  if (phase === 'recording') return null;
  return (
    <footer className={styles.destination}>
      {phase === 'returned' || phase === 'imported' ? (
        <ReturnedRecording state={state} />
      ) : (
        <ReviewDestination state={state} />
      )}
    </footer>
  );
}

function ReviewDestination({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { canvas, recording } = state.draft.content;
  const disabled = state.busy || !state.writable || state.recovery;
  const replay = returnReplay(state);
  const hasDestination = canvas.nodes.some(node => node.type === 'naturalCheck' && node.id === state.target);
  const hasSteps = state.steps.length > 0 || Boolean(recording.authentication);
  const canPrepare = !disabled && hasDestination && returnContentReady(state);
  const hint = recordingReturnHint(state, replay, canPrepare);
  const step = preparationTip(replay, canPrepare, state.dirty);
  return (
    <>
      {(hasSteps || state.dirty) && (
        <ReviewActions state={state} disabled={disabled} replay={replay} canPrepare={canPrepare} />
      )}
      {step && <RecordingTip when="prepare" step={step} />}
      {hint && <small role="status">{t(hint)}</small>}
    </>
  );
}

function preparationTip(replay: ReturnType<typeof returnReplay>, canPrepare: boolean, dirty: boolean) {
  if (!canPrepare) return;
  if (replay === 'ready') return 'prepare';
  if (replay === 'review' && !dirty) return 'replay';
}

function recordingReturnHint(
  state: RecordingWorkspaceView,
  replay: ReturnType<typeof returnReplay>,
  canPrepare: boolean
) {
  if (replay === 'draftOnly') return 'inspection.recorder.draftOnly';
  if (!canPrepare) return undefined;
  if (replay === 'review')
    return state.dirty ? 'inspection.recorder.direct.saveBeforeReview' : 'inspection.recorder.direct.reviewBeforeSend';
  const direct = state.draft.content.recording.direct;
  return direct && direct.state !== 'closed'
    ? 'inspection.recorder.direct.returnHint'
    : 'inspection.recorder.returnHint';
}

function ReviewActions({
  state,
  disabled,
  replay,
  canPrepare
}: {
  state: RecordingWorkspaceView;
  disabled: boolean;
  replay: ReturnType<typeof returnReplay>;
  canPrepare: boolean;
}) {
  const { t } = useTranslation();
  const canReturn = canPrepare && replay === 'ready';
  const canSave = !disabled && state.dirty;
  const origin = recordingTargetOrigin(state.draft);
  return (
    <div className={styles.actions}>
      <Button
        type={!canReturn && canSave ? 'primary' : 'default'}
        data-tour-anchor="saveDraft"
        disabled={!canSave}
        onClick={() => void state.save()}
      >
        {t('inspection.recorder.saveSteps')}
      </Button>
      {replay === 'review' ? (
        <ReplayProfileControl
          key={JSON.stringify([origin, state.target, state.steps])}
          reviewForReturn
          practice={Boolean(practiceDraftLocale(state.draft))}
          origin={origin}
          steps={state.steps}
          disabled={!canPrepare || state.dirty}
          change={profile => void state.setReplayProfile?.(profile)}
        />
      ) : (
        <Button
          type={canReturn ? 'primary' : 'default'}
          data-tour-anchor="prepare"
          disabled={!canReturn}
          onClick={() => void state.ready()}
          icon={<ArrowRightOutlined aria-hidden />}
        >
          {t(recordingReturnLabel(state))}
        </Button>
      )}
    </div>
  );
}

function ReturnedRecording({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { phase, direct, reviewAssertion } = state.draft.content.recording;
  return (
    <>
      <RecordingAssertionSummary draft={state.draft} target={state.draft.content.recording.targetNodeId} />
      <p role="status">
        {t(
          reviewAssertion
            ? `inspection.reviewAssertion.${phase}`
            : direct
              ? `inspection.recorder.direct.${phase}Next`
              : `inspection.recorder.phase.${phase}`
        )}
      </p>
      <Button
        type="primary"
        block
        data-tour-anchor="editor"
        {...(state.backToEditor && phase !== 'imported'
          ? { onClick: state.backToEditor }
          : { href: recordingReturnPath(state.draft) })}
        icon={<ArrowRightOutlined aria-hidden />}
      >
        {t(
          phase === 'imported' && reviewAssertion ? 'inspection.reviewAssertion.open' : 'inspection.recorder.openCanvas'
        )}
      </Button>
      {phase === 'returned' && <RecordingTip when="returned" step="editor" />}
      {phase === 'returned' && (
        <Button type="text" block disabled={state.busy || !state.writable} onClick={() => void state.reopen()}>
          {t('inspection.recorder.reopen')}
        </Button>
      )}
    </>
  );
}

function recordingReturnLabel(state: RecordingWorkspaceView) {
  const auth = state.draft.content.recording.authentication;
  if (auth?.credentialRef && auth.afterStep === state.steps.length) return 'inspection.recorder.returnLogin';
  if (auth) return 'inspection.recorder.returnAuthenticated';
  return state.draft.content.recording.direct
    ? 'inspection.recorder.direct.sendToCanvas'
    : 'inspection.recorder.return';
}
