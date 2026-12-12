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
import {
  ArrowLeftOutlined,
  CheckOutlined,
  MoreOutlined,
  QuestionCircleOutlined,
  StopOutlined,
  VideoCameraOutlined
} from '@ant-design/icons';
import { Button, Dropdown, Popover, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { recordingReturnPath, recordingCurrentFlowPath } from '../model/recording-workspace';
import styles from './recording-workspace-header.module.css';
import { RecordingTip } from './recording-tip';

export function RecordingWorkspaceHeader({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const recording = state.draft.content.recording;
  return (
    <header className={styles.header}>
      <Tooltip title={t('inspection.recorder.openCanvas')}>
        <Button
          type="text"
          {...(state.backToEditor ? { onClick: state.backToEditor } : { href: recordingReturnPath(state.draft) })}
          icon={<ArrowLeftOutlined />}
          aria-label={t('inspection.recorder.openCanvas')}
        />
      </Tooltip>
      <div className={styles.title}>
        <h1 title={state.draft.content.name}>{state.draft.content.name}</h1>
        <span>{t('inspection.recorder.title')}</span>
      </div>
      <RecordingStatus state={state} />
      <RecordingHelp />
      {!recordingTransportDisabled(state) && <RecordingTip when="stop" step="stop" />}
      <RecordingTransport state={state} />
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            {
              key: 'cancel',
              label: t(recording.direct ? 'inspection.recorder.direct.endSession' : 'inspection.workflow.cancel'),
              disabled: state.busy || !state.writable,
              onClick: () => void state.cancel()
            },
            ...(state.draft.workflowId
              ? [
                  {
                    key: 'flow',
                    label: <a href={recordingCurrentFlowPath(state.draft)}>{t('inspection.recorder.currentFlow')}</a>
                  }
                ]
              : [])
          ]
        }}
      >
        <Button data-hb-action="toolbar" icon={<MoreOutlined />} aria-label={t('inspection.recorder.more')} />
      </Dropdown>
    </header>
  );
}

function RecordingStatus({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { phase, authentication } = state.draft.content.recording;
  const unsaved = state.dirty || (state.recovery && !state.recoveryUncertain);
  const saved =
    !state.recoveryUncertain && phase !== 'recording' && (state.steps.length > 0 || Boolean(authentication));
  return (
    <div className={styles.status} role="status" data-active={phase === 'recording' || undefined}>
      <span>{t(`inspection.recorder.stage.${phase}`)}</span>
      {(unsaved || saved) && (
        <small>
          {!unsaved && <CheckOutlined aria-hidden />}
          {t(unsaved ? 'inspection.recorder.unsaved' : 'inspection.recorder.saved')}
        </small>
      )}
    </div>
  );
}

function RecordingHelp() {
  const { t } = useTranslation();
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title={t('inspection.recorder.help')}
      content={
        <div className={styles.help}>
          <p>{t('inspection.recorder.stepsHint')}</p>
          <p>{t('inspection.recorder.capability.details')}</p>
          <p>{t('inspection.replayProfile.risk')}</p>
          <p>{t('inspection.recorder.lifecycle')}</p>
          <p>{t('inspection.browser.controlsHint')}</p>
        </div>
      }
    >
      <Button type="text" icon={<QuestionCircleOutlined />} aria-label={t('inspection.recorder.help')} />
    </Popover>
  );
}

function RecordingTransport({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { phase } = state.draft.content.recording;
  if (!state.writable) return <RecordingClaim state={state} />;
  if (phase === 'returned' || phase === 'imported') return null;
  const active = phase === 'recording';
  const disabled = recordingTransportDisabled(state);
  return (
    <Button
      type={active || (!disabled && !state.steps.length) ? 'primary' : 'default'}
      data-tour-anchor={active ? 'stop' : 'record'}
      danger={active}
      disabled={disabled}
      icon={active ? <StopOutlined aria-hidden /> : <VideoCameraOutlined aria-hidden />}
      onClick={() => void state.browser.perform(active ? 'stop' : 'record')}
    >
      {t(recordingLabel(active, state.steps.length > 0))}
    </Button>
  );
}

function recordingTransportDisabled(state: RecordingWorkspaceView) {
  return (
    (state.busy && (state.draft.content.recording.phase !== 'recording' || state.browser.inputBlocked !== false)) ||
    state.dirty ||
    state.recovery ||
    state.captureNeedsReview ||
    !state.browser.held ||
    Boolean(state.browser.authentication) ||
    (state.draft.content.recording.phase !== 'recording' && Boolean(state.draft.content.recording.authentication))
  );
}

function RecordingClaim({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { phase } = state.draft.content.recording;
  if (phase === 'imported' && !state.browser.scopes.length) return null;
  const completed = phase === 'returned' || phase === 'imported';
  return (
    <Button
      data-tour-anchor="claim"
      type={completed ? 'default' : 'primary'}
      disabled={state.busy}
      onClick={() => void state.claim()}
    >
      {t(
        state.draft.content.recording.direct?.state === 'started' &&
          phase === 'idle' &&
          !state.steps.length &&
          !state.draft.content.recording.captureSteps.length &&
          !state.recovery
          ? 'inspection.recorder.direct.claimAndRecord'
          : 'inspection.recorder.claim'
      )}
    </Button>
  );
}

function recordingLabel(active: boolean, hasSteps: boolean) {
  if (active) return 'inspection.browser.recording.stop';
  return hasSteps ? 'inspection.recorder.recordMore' : 'inspection.browser.recording.start';
}
