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
import { Alert, Button, Form, Input, InputNumber, Modal, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import {
  closedRecordingAuthentication,
  recordedLoginComplete,
  recordingTargetOrigin
} from '../model/recording-workspace';
import type { RecordingCredentialDialogProps } from '../model/recording-credential-dialog';
import { recordingAuthenticationBound } from '../model/recording-authentication';
import type { RecordingAuthentication as SavedLogin, RecordingSessionInput } from '../model/recording-authentication';
import { RecordingLiveLogin } from './recording-live-login';
import { RecordingCredentialEntry } from './recording-credential-entry';
import { hasRecordedUrlParameters } from '../model/browser-actions';

type AuthenticationProps = {
  state: RecordingWorkspaceView;
  renderCredentialDialog?: (props: RecordingCredentialDialogProps) => ReactNode;
};
export function RecordingAuthentication(props: AuthenticationProps) {
  const { state, renderCredentialDialog } = props;
  const { phase, runId, authentication: auth } = state.draft.content.recording;
  const surface = state.browser.page?.credentialSurface;
  if (phase === 'recording' && !auth?.sessionId && surface) {
    const target = recordingTargetOrigin(state.draft);
    const document = auth?.credentialRef ? surface.id : undefined;
    return (
      <RecordingLiveLogin
        key={JSON.stringify([state.draft.id, runId, target, surface.leaseId, document])}
        state={state}
        disabled={credentialSaveDisabled(state)}
        renderCredentialDialog={renderCredentialDialog}
      />
    );
  }
  return auth ? <SavedAuthentication {...props} auth={auth} /> : null;
}

function SavedAuthentication({ state, auth, renderCredentialDialog }: AuthenticationProps & { auth: SavedLogin }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);
  return (
    <>
      <Alert
        type={auth.sessionId ? 'success' : 'info'}
        message={t(authenticationNotice(state, auth))}
        description={auth.sessionId ? auth.sessionName : undefined}
        action={
          !recordingAuthenticationBound(auth) && (
            <Space wrap>
              {auth.state === 'complete' && (
                <Button size="small" disabled={sessionSaveDisabled(state)} onClick={() => setOpen(true)}>
                  {t('inspection.recorder.authentication.save')}
                </Button>
              )}
              {renderCredentialDialog && (
                <RecordingCredentialEntry
                  key={`${state.draft.id}:${state.draft.content.recording.runId}`}
                  state={state}
                  disabled={credentialSaveDisabled(state)}
                  open={() => setCredentialOpen(true)}
                />
              )}
            </Space>
          )
        }
      />
      {credentialOpen &&
        !recordingAuthenticationBound(auth) &&
        renderCredentialDialog?.({
          open: true,
          close: () => setCredentialOpen(false),
          target: recordingTargetOrigin(state.draft),
          busy: state.busy,
          error: state.error,
          save: input => state.saveCredential!(input)
        })}
      <RecordingSessionDialog open={open} close={() => setOpen(false)} state={state} />
    </>
  );
}

function sessionSaveDisabled(state: RecordingWorkspaceView) {
  return (
    closedRecordingAuthentication(state.draft) ||
    !state.saveSession ||
    state.busy ||
    !state.writable ||
    state.dirty ||
    state.recovery ||
    state.captureNeedsReview ||
    state.draft.content.recording.phase !== 'review' ||
    (state.draft.content.recording.authentication?.afterStep ?? 0) >= state.steps.length
  );
}
function credentialSaveDisabled(state: RecordingWorkspaceView) {
  return (
    !state.saveCredential ||
    (state.draft.content.recording.phase === 'recording'
      ? !state.browser.held || (state.browser.inputBlocked ?? state.busy)
      : state.busy) ||
    !state.writable ||
    state.dirty ||
    Boolean(state.recovery) ||
    state.captureNeedsReview ||
    !['recording', 'idle', 'review', 'interrupted'].includes(state.draft.content.recording.phase)
  );
}

function authenticationNotice(state: RecordingWorkspaceView, auth: SavedLogin) {
  const recording = state.draft.content.recording;
  if (recording.phase === 'recording' && !state.writable) return 'inspection.recorder.claimRecordingHint';
  if (auth.credentialRef) return linkedNotice(state);
  if (!recordingAuthenticationBound(auth) && state.saveCredential)
    return 'inspection.recorder.authentication.credentialAvailable';
  if (closedRecordingAuthentication(state.draft)) return 'inspection.recorder.authentication.restartRequired';
  if (auth.sessionId) return 'inspection.recorder.authentication.saved';
  if (auth.state === 'pending') return 'inspection.recorder.authentication.pending';
  if (recording.phase === 'recording' && auth.afterStep >= recording.captureSteps.length)
    return 'inspection.recorder.authentication.noActions';
  return 'inspection.recorder.authentication.complete';
}

function linkedNotice(state: RecordingWorkspaceView) {
  if (state.draft.content.recording.phase === 'recording') {
    if (recordedLoginComplete(state)) return 'inspection.recorder.fill.business';
    if (state.browser.page?.status === 'live') return 'inspection.recorder.fill.manual';
  }
  return 'inspection.recorder.authentication.credentialConfigured';
}

function RecordingSessionDialog({
  open,
  close,
  state
}: {
  open: boolean;
  close: () => void;
  state: RecordingWorkspaceView;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm<RecordingSessionInput>();
  const submit = async () => {
    let input: RecordingSessionInput;
    try {
      input = await form.validateFields();
    } catch {
      return;
    }
    await state.saveSession?.(input);
  };
  return (
    <Modal
      open={open && !state.draft.content.recording.authentication?.sessionId}
      title={t('inspection.recorder.authentication.save')}
      okText={t('inspection.recorder.authentication.save')}
      onOk={() => void submit()}
      onCancel={close}
      confirmLoading={state.busy}
      cancelButtonProps={{ disabled: state.busy }}
      destroyOnHidden
    >
      {state.error && <Alert type="error" message={t(state.error)} />}
      <Form form={form} layout="vertical" initialValues={{ name: state.draft.content.name, retentionMinutes: 60 }}>
        <RecordingSessionFields />
      </Form>
    </Modal>
  );
}

function RecordingSessionFields() {
  const { t } = useTranslation();
  const ordinaryText = {
    validator: (_: unknown, value: unknown) =>
      typeof value !== 'string' || !hasRecordedUrlParameters(value)
        ? Promise.resolve()
        : Promise.reject(new Error(t('inspection.recorder.authentication.noParameters')))
  };
  return (
    <>
      <Form.Item
        name="name"
        label={t('inspection.recorder.authentication.name')}
        rules={[{ required: true, whitespace: true, max: 100 }, ordinaryText]}
      >
        <Input maxLength={100} autoComplete="off" />
      </Form.Item>
      <Form.Item
        name="readyText"
        label={t('inspection.recorder.authentication.readyText')}
        rules={[{ required: true, whitespace: true, max: 500 }, ordinaryText]}
      >
        <Input maxLength={500} autoComplete="off" />
      </Form.Item>
      <Form.Item
        name="retentionMinutes"
        label={t('inspection.recorder.authentication.retention')}
        rules={[{ required: true, type: 'integer', min: 1, max: 1440 }]}
      >
        <InputNumber min={1} max={1440} precision={0} />
      </Form.Item>
    </>
  );
}
