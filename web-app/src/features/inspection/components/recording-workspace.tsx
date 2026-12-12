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
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ReplayProfileControl } from './replay-profile-control';
import { recordingCanvasProfile } from '../model/recording-replay-support';
import { recordingTargetOrigin } from '../model/recording-workspace';
import { RecordingCapabilityNotice } from './recording-capability-notice';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingWorkspaceSteps } from './recording-workspace-steps';
import { RecordingWorkspaceHeader } from './recording-workspace-header';
import { RecordingWorkspaceBrowser } from './recording-workspace-browser';
import { practiceDraftLocale, type RenderPracticeAccount } from '../model/inspection-practice';
import { RecordingNotices } from './recording-workspace-notices';
import { RecordingWorkspaceTips } from './recording-tip';
import styles from './recording-workspace.module.css';

export function RecordingWorkspace({
  state,
  authentication,
  renderPracticeAccount
}: {
  state: RecordingWorkspaceView;
  authentication?: ReactNode;
  renderPracticeAccount?: RenderPracticeAccount | undefined;
}) {
  const recording = state.draft.content.recording;
  const [pane, setPane] = useState<'steps' | 'browser'>(() => initialRecordingPane(state));
  const previousPhase = useRef(recording.phase);
  useEffect(() => {
    if (recording.phase === previousPhase.current) return;
    previousPhase.current = recording.phase;
    setPane(recording.phase === 'recording' ? 'browser' : 'steps');
  }, [recording.phase]);
  const id = useId();
  const steps = recording.phase === 'recording' ? recording.captureSteps : state.steps;
  return (
    <RecordingWorkspaceTips state={state} offersAccounts={Boolean(authentication)}>
      <section className={styles.workbench} data-recording-workspace="true" data-pane={pane}>
        <RecordingWorkspaceHeader state={state} />
        <WorkspaceSettings state={state} />
        <RecordingNotices state={state} />
        <RecordingPaneTabs
          id={id}
          pane={pane}
          change={setPane}
          count={steps.length + (recording.authentication ? 1 : 0)}
        />
        <div className={styles.panes}>
          <RecordingWorkspaceSteps
            id={`${id}-steps`}
            state={state}
            authentication={authentication}
            renderPracticeAccount={renderPracticeAccount}
          />
          <RecordingWorkspaceBrowser id={`${id}-browser`} state={state} />
        </div>
      </section>
    </RecordingWorkspaceTips>
  );
}

function WorkspaceSettings({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const recording = state.draft.content.recording;
  const profile = recordingCanvasProfile(state.draft.content.canvas);
  const steps = recording.phase === 'recording' ? recording.captureSteps : state.steps;
  const controls = (
    <>
      <RecordingCapabilityNotice profile={profile} />
      <ReplayProfileControl
        profile={profile}
        origin={recordingTargetOrigin(state.draft)}
        steps={steps}
        disabled={
          state.busy ||
          !state.writable ||
          state.dirty ||
          state.recovery ||
          !state.setReplayProfile ||
          recording.phase === 'imported'
        }
        disabledReason={state.recovery ? 'resolveRecovery' : state.dirty ? 'saveDraft' : undefined}
        change={profile => void state.setReplayProfile?.(profile)}
      />
    </>
  );
  return practiceDraftLocale(state.draft) ? (
    <details className={styles.practiceSettings}>
      <summary>{t('inspection.practice.settings')}</summary>
      <div className={styles.settings}>{controls}</div>
    </details>
  ) : (
    <div className={styles.settings}>{controls}</div>
  );
}

function initialRecordingPane(state: RecordingWorkspaceView) {
  const { direct, phase, authentication } = state.draft.content.recording;
  if (state.recovery || state.captureNeedsReview) return 'steps';
  if (phase === 'recording') return 'browser';
  const fresh = phase === 'idle' && !state.steps.length && !authentication && direct?.initialClaim;
  return fresh && direct.state === 'started' ? 'browser' : 'steps';
}

function RecordingPaneTabs({
  id,
  pane,
  change,
  count
}: {
  id: string;
  pane: 'steps' | 'browser';
  change: (value: 'steps' | 'browser') => void;
  count: number;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={styles.paneTabs}
      role="tablist"
      aria-label={t('inspection.recorder.workspacePanes')}
      data-hb-line-tabs=""
    >
      {(['steps', 'browser'] as const).map(value => (
        <button
          type="button"
          role="tab"
          key={value}
          id={`${id}-${value}-tab`}
          aria-controls={`${id}-${value}`}
          aria-label={t(value === 'steps' ? 'inspection.browser.recording.title' : 'inspection.browser.title')}
          aria-selected={pane === value}
          tabIndex={pane === value ? 0 : -1}
          onClick={() => change(value)}
          onKeyDown={event => {
            const next = paneForKey(event.key, value);
            if (!next) return;
            event.preventDefault();
            change(next);
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-pane-tab="${next}"]`)?.focus();
          }}
          data-pane-tab={value}
        >
          {t(value === 'steps' ? 'inspection.browser.recording.title' : 'inspection.browser.title')}
          {value === 'steps' && <span>{count}</span>}
        </button>
      ))}
    </div>
  );
}

function paneForKey(key: string, current: 'steps' | 'browser') {
  if (key === 'Home') return 'steps';
  if (key === 'End') return 'browser';
  if (key === 'ArrowLeft' || key === 'ArrowRight') return current === 'steps' ? 'browser' : 'steps';
  return undefined;
}
