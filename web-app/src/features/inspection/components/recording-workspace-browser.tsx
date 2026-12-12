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
import { DesktopOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Select, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { closedRecordingAuthentication, recordingTargetOrigin } from '../model/recording-workspace';
import { errorKey, leaseKey, recordingEmptyKey, statusKey } from '../model/browser-workspace-status';
import { RecordingCaptureBoundary } from './recording-capture-boundary';
import { BrowserHumanAuthentication } from './browser-human-authentication';
import { BrowserWorkspaceInput } from './browser-workspace-input';
import { Snapshot } from './browser-workspace-surface';
import { BrowserWorkspaceDesktop } from './browser-workspace-desktop';
import { RecordingPageSurface } from './recording-page-surface';
import { RecordingTip, RecordingTipAnchor, RecordingTipApprovalRegion } from './recording-tip';
import { pageAllowsDomainApproval } from '../model/recording-page-protocol';
import { BrowserDomainApprovals } from '@/features/browser-domain-policy';
import styles from './recording-workspace-browser.module.css';

export function RecordingWorkspaceBrowser({ id, state }: { id: string; state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const browser = state.browser;
  const page = browser.page?.status === 'unsupported' ? undefined : browser.page;
  return (
    <section id={id} className={styles.remote} aria-label={t('inspection.browser.title')}>
      <RecordingBrowserToolbar state={state} />
      <RecordingBrowserViewport state={state} />
      {!browser.desktop && !page && <BrowserWorkspaceInput key={browser.frame?.id} state={browser} compact />}
      <BrowserHumanAuthentication state={browser} />
      <RecordingCaptureBoundary state={browser} />
      <RecordingBrowserApprovals state={state} />
      <RecordingBrowserStatus state={state} />
    </section>
  );
}

function RecordingBrowserApprovals({ state }: { state: RecordingWorkspaceView }) {
  const { browser, domainApprovalClientId } = state;
  return domainApprovalClientId && (browser.desktop || pageAllowsDomainApproval(browser.page)) ? (
    <RecordingTipApprovalRegion>
      <BrowserDomainApprovals
        recordingId={state.draft.id}
        clientId={domainApprovalClientId}
        sessionKey={JSON.stringify([state.draft.content.recording.runId, browser.scope, browser.continuity])}
        active={state.writable && browser.held}
      />
    </RecordingTipApprovalRegion>
  ) : null;
}

function RecordingBrowserStatus({ state }: { state: RecordingWorkspaceView }) {
  const { t, i18n } = useTranslation();
  const { browser } = state;
  return (
    <div className={styles.status}>
      <span role="status">{t(statusKey(browser))}</span>
      {browser.expiresAt && browser.held && (
        <span>{t(leaseKey(browser), { time: new Date(browser.expiresAt).toLocaleTimeString(i18n.language) })}</span>
      )}
      {state.draft.content.recording.direct?.expiresAt && (
        <time dateTime={new Date(state.draft.content.recording.direct.expiresAt).toISOString()}>
          {t('inspection.recorder.sessionDeadline', {
            time: new Date(state.draft.content.recording.direct.expiresAt).toLocaleTimeString(i18n.language)
          })}
        </time>
      )}
    </div>
  );
}

function RecordingBrowserViewport({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const browser = state.browser;
  let content;
  let emptyKey: string | undefined;
  if (browser.desktop && browser.held && !browser.authentication) content = <BrowserWorkspaceDesktop state={browser} />;
  else if (browser.page && browser.page.status !== 'unsupported') content = <RecordingPageViewport state={state} />;
  else if (browser.frame)
    content = (
      <Snapshot
        frame={browser.frame}
        fit
        disabled={!browser.held || browser.busy}
        tap={target => void browser.perform('tap', target)}
      />
    );
  else {
    emptyKey = recordingEmptyKey(state);
    content = (
      <div className={styles.empty}>
        <DesktopOutlined />
        <strong role="status">{t(emptyKey)}</strong>
      </div>
    );
  }
  const warning = recordingWarningKey(state, emptyKey);
  return (
    <>
      {warning && <Alert className={styles.notice ?? ''} type="warning" showIcon message={t(warning)} />}
      <div className={styles.viewport}>{content}</div>
    </>
  );
}

function RecordingPageViewport({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { page, held, inputBlocked, busy } = state.browser;
  if (page?.status === 'live')
    return (
      <RecordingPageSurface
        frame={page.frame}
        send={page.send}
        selection={page.selection}
        disabled={!held || (inputBlocked ?? busy)}
      />
    );
  let message = 'inspection.recorder.preparingTab';
  if (page?.status === 'error')
    message = page.error === state.browser.error ? 'inspection.browser.noFrame' : errorKey(page.error, undefined, true);
  return (
    <div className={styles.empty} role="status">
      {t(message)}
    </div>
  );
}

function recordingWarningKey(state: RecordingWorkspaceView, emptyKey?: string) {
  const { error, page } = state.browser;
  if (!error || (page?.status === 'live' && error === 'WORKSPACE_STALE_FRAME')) return undefined;
  const key =
    error === 'WORKSPACE_CLOSED' && closedRecordingAuthentication(state.draft)
      ? 'inspection.recorder.authentication.restartRequired'
      : errorKey(error, state.browser, Boolean(state.draft.content.recording.direct));
  return key === emptyKey ? undefined : key;
}

function RecordingBrowserToolbar({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const browser = state.browser;
  const origin = recordingTargetOrigin(state.draft);
  const capturing = state.draft.content.recording.phase === 'recording';
  return (
    <div className={styles.toolbar} data-capturing={capturing || undefined}>
      <Tooltip title={t('inspection.recorder.targetHint')}>
        <span className={styles.address}>
          <DesktopOutlined />
          <span>{origin ? `${t('inspection.recorder.targetLabel')} · ${origin}` : t('inspection.browser.title')}</span>
        </span>
      </Tooltip>
      {capturing && (
        <RecordingTipAnchor>
          <RecordingTip when="business" step="business" />
        </RecordingTipAnchor>
      )}
      <Select
        className={styles.scope ?? ''}
        aria-label={t('inspection.browser.scope')}
        placeholder={t('inspection.browser.scope')}
        value={browser.scope || null}
        options={browser.scopes.map(value => ({ value, label: value }))}
        onChange={browser.select}
        disabled={browser.held || browser.busy || Boolean(browser.scopeLocked)}
      />
      {(!browser.desktop || browser.authentication) && (
        <Tooltip title={t('inspection.browser.refresh')}>
          <Button
            data-hb-action="toolbar"
            icon={<ReloadOutlined />}
            data-tour-anchor="refresh"
            aria-label={t('inspection.browser.refresh')}
            disabled={!browser.held || browser.busy}
            onClick={() => {
              if (browser.page && browser.page.status !== 'unsupported') browser.page.refresh();
              else void browser.perform('frame');
            }}
          />
        </Tooltip>
      )}
      <RecordingBrowserControl state={state} />
    </div>
  );
}

function RecordingBrowserControl({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const browser = state.browser;
  if (state.canRestart)
    return (
      <Tooltip title={t('inspection.recorder.reopenBrowserHint')}>
        <Button
          disabled={state.busy || state.dirty || state.recovery || !state.writable}
          loading={state.busy}
          data-tour-anchor="restart"
          onClick={() => void state.restart?.()}
        >
          {t('inspection.recorder.reopenBrowser')}
        </Button>
      </Tooltip>
    );
  return (
    <Button
      disabled={browser.busy || (!browser.held && !browser.scopes.includes(browser.scope))}
      data-tour-anchor={browser.held ? undefined : 'take'}
      onClick={() => void browser.perform(browser.held ? 'release' : 'take')}
    >
      {t(browser.held ? 'inspection.browser.release' : 'inspection.browser.take')}
    </Button>
  );
}
