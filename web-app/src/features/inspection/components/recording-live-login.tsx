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
import { useState, type ReactNode } from 'react';
import { Button } from 'antd';
import styles from './recording-authentication-actions.module.css';
import { useTranslation } from 'react-i18next';
import {
  recordedLoginComplete,
  recordingTargetOrigin,
  type RecordingWorkspaceView
} from '../model/recording-workspace';
import type { RecordingCredentialDialogProps } from '../model/recording-credential-dialog';
import { RecordingTip } from './recording-tip';
import { useRecordingFill } from './use-recording-fill';

type LiveLoginProps = {
  state: RecordingWorkspaceView;
  disabled: boolean;
  renderCredentialDialog: ((props: RecordingCredentialDialogProps) => ReactNode) | undefined;
};
const copy = 'inspection.recorder.fill.';
export function RecordingLiveLogin({ state, disabled, renderCredentialDialog }: LiveLoginProps) {
  const bound = Boolean(state.draft.content.recording.authentication?.credentialRef);
  return (
    <div className={styles.guide}>
      {bound ? (
        <LinkedAccount state={state} disabled={disabled} />
      ) : (
        <>
          <LoginStatus step={choosePrompt(state)} error={undefined} />
          <LiveAccountChooser state={state} disabled={disabled} renderCredentialDialog={renderCredentialDialog} />
          <LoginGuide />
        </>
      )}
    </div>
  );
}

function choosePrompt(state: RecordingWorkspaceView) {
  if (recordedLoginComplete(state)) return 'business';
  if (!state.fillCredential) return 'waiting';
}

function LinkedAccount({ state, disabled }: Pick<LiveLoginProps, 'state' | 'disabled'>) {
  const { t } = useTranslation();
  const fill = state.fillCredential;
  const result = useRecordingFill(fill);
  const step = linkedPrompt(state, result.filled);
  const blocked = disabled || result.busy === true;
  const fillButton = (
    <Button
      size="small"
      aria-label={t(copy + 'action')}
      disabled={!fill || blocked}
      loading={result.busy === true}
      onClick={() => void result.submit()}
    >
      {t(copy + 'action')}
    </Button>
  );
  const guide = !blocked && !result.error;
  return (
    <>
      <LoginStatus step={step} error={result.error} />
      {(step === 'linked' || step === 'waiting') && fillButton}
      {step === 'linked' && guide && <RecordingTip when="login" step="fill" />}
      {step === 'submit' && guide && <RecordingTip when="login" step="submit" atAnchor />}
      <LoginGuide manual={step === 'manual'}>{step === 'submit' && fill && fillButton}</LoginGuide>
    </>
  );
}

function linkedPrompt(state: RecordingWorkspaceView, filled = false) {
  if (recordedLoginComplete(state)) return 'business';
  if (state.browser.page?.status !== 'live') return 'waiting';
  if (filled) return 'submit';
  return state.fillCredential ? 'linked' : 'manual';
}

function LoginGuide({ manual, children }: { manual?: boolean; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <details>
      <summary>{t(copy + 'guide')}</summary>
      <p>{t(manual ? 'inspection.recorder.authentication.credentialConfigured' : copy + 'instructions')}</p>
      {children}
    </details>
  );
}

function LoginStatus({ step, error }: { step: string | undefined; error: string | undefined }) {
  const { t } = useTranslation();
  return (
    <>
      {step && <p role="status">{t(copy + step)}</p>}
      {step !== 'business' && error && <p role="alert">{t(error, { defaultValue: t(copy + 'UNCONFIRMED') })}</p>}
    </>
  );
}

function LiveAccountChooser({ state, disabled, renderCredentialDialog }: LiveLoginProps) {
  const { t } = useTranslation();
  const [choosing, choose] = useState(false);
  if (!state.saveCredential || !renderCredentialDialog) return null;
  if (choosing)
    return renderCredentialDialog({
      inline: true,
      canLink: Boolean(state.fillCredential),
      open: true,
      target: recordingTargetOrigin(state.draft),
      busy: disabled,
      close: () => choose(false),
      save: state.saveCredential
    });
  return (
    <>
      <Button size="small" disabled={disabled} onClick={() => choose(true)}>
        {t(copy + 'choose')}
      </Button>
      {!disabled && state.fillCredential && <RecordingTip when="login" step="choose" />}
    </>
  );
}
