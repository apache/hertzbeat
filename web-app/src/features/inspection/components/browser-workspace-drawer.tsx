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
import { Alert, Drawer } from 'antd';
import type { ReactNode } from 'react';
import { RecordingCapabilityNotice } from './recording-capability-notice';
import { useTranslation } from 'react-i18next';
import type { BrowserWorkspaceView } from '../model/browser-workspace';
import type { BrowserRecordingView } from '../model/browser-recording';
import { RecordingCaptureBoundary } from './recording-capture-boundary';
import { BrowserHumanAuthentication } from './browser-human-authentication';
import { BrowserWorkspaceInput } from './browser-workspace-input';
import { BrowserWorkspaceDesktop } from './browser-workspace-desktop';
import { BrowserRecordingReview } from './browser-recording-review';
import styles from './browser-workspace-drawer.module.css';
import { Snapshot, Controls } from './browser-workspace-surface';
import { errorKey, statusKey, leaseKey } from '../model/browser-workspace-status';

export function BrowserWorkspaceDrawer({
  state,
  close,
  recording,
  approvals,
  readOnly = false
}: {
  state: BrowserWorkspaceView;
  close: () => void;
  recording?: BrowserRecordingView | undefined;
  approvals?: ReactNode;
  readOnly?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const messageKey = errorKey(state.error, state);

  return (
    <Drawer open title={t('inspection.browser.title')} width="min(900px, 100vw)" onClose={close} destroyOnHidden>
      <p>{t('inspection.browser.scopeHint')}</p>
      <RecordingCapabilityNotice />
      <Controls state={state} readOnly={readOnly} />
      <p role="status">{t(statusKey(state))}</p>
      {state.expiresAt && state.held && (
        <p>
          {t(leaseKey(state), {
            time: new Date(state.expiresAt).toLocaleTimeString(i18n.language)
          })}
        </p>
      )}
      {!state.scopes.length && <p>{t('inspection.browser.empty')}</p>}
      {state.error && <Alert type="warning" showIcon message={t(messageKey)} />}
      {!readOnly && recording && !state.authentication && (
        <BrowserRecordingReview recording={recording} held={state.held} busy={state.busy} />
      )}
      <WorkspaceViewport state={state} readOnly={readOnly} />
      {!readOnly && <WorkspaceInteraction state={state} />}
      {approvals}
    </Drawer>
  );
}

function WorkspaceViewport({ state, readOnly }: { state: BrowserWorkspaceView; readOnly: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={styles.viewport}>
      {!readOnly && state.desktop && state.held && !state.authentication ? (
        <BrowserWorkspaceDesktop state={state} />
      ) : state.frame ? (
        <Snapshot
          frame={state.frame}
          disabled={readOnly || !state.held || state.busy}
          tap={target => void state.perform('tap', target)}
        />
      ) : (
        <p>{t('inspection.browser.noFrame')}</p>
      )}
    </div>
  );
}

function WorkspaceInteraction({ state }: { state: BrowserWorkspaceView }) {
  const { t } = useTranslation();
  return (
    <>
      {!state.desktop && <BrowserWorkspaceInput key={state.frame?.id} state={state} />}
      <BrowserHumanAuthentication state={state} />
      <RecordingCaptureBoundary state={state} />
      {!state.desktop && <p>{t('inspection.browser.controlsHint')}</p>}
    </>
  );
}
