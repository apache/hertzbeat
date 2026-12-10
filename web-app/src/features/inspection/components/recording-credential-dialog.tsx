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
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CredentialEditor, credentialTargetOrigin } from '@/features/credentials';
import type {
  RecordingCredentialDialogProps,
  RecordingCredentialDialogView
} from '../model/recording-credential-dialog';
import type { RecordingCredentialInput } from '../model/recording-authentication';
import { accountPickerTip, credentialFormReady } from '../model/recording-credential-dialog';
import { hasRecordedUrlParameters } from '../model/browser-actions';
import { RecordingTip } from './recording-tip';

type CredentialFormProps = RecordingCredentialDialogProps & { state: RecordingCredentialDialogView };
export function RecordingCredentialDialog(props: CredentialFormProps) {
  const { t } = useTranslation();
  const { close, inline, state } = props;
  const { credentials } = state;
  const fields = <CredentialForm {...props} />;
  return (
    <>
      {inline ? (
        fields
      ) : (
        <Modal
          open
          title={t('inspection.recorder.authentication.linkCredential')}
          footer={null}
          onCancel={() => {
            if (!state.disabled) close();
          }}
          destroyOnHidden
        >
          {fields}
        </Modal>
      )}
      {credentials.editor !== undefined && (
        <CredentialEditor
          value={credentials.editor}
          busy={credentials.busy}
          error={credentials.error}
          save={credentials.save}
          close={() => credentials.edit(undefined)}
        />
      )}
    </>
  );
}
function CredentialForm({ inline, target, busy, error, state, close, canLink = true }: CredentialFormProps) {
  const { t } = useTranslation();
  const [popup, setPopup] = useState(false);
  const guide = Boolean(inline && canLink && !popup && !error && credentialFormReady(state));
  return (
    <>
      <p>{t(inline ? 'inspection.recorder.fill.config' : 'inspection.recorder.authentication.credentialHint')}</p>
      <p>{credentialTargetOrigin(target)}</p>
      <CredentialFailures errors={[error, state.error, state.requestError]} />
      <CredentialPicker state={state} target={target} canLink={canLink} guide={guide} setPopup={setPopup} />
      <Form<RecordingCredentialInput>
        disabled={state.disabled}
        layout="vertical"
        initialValues={{ loginMode: 'ai' }}
        onFinish={fields => canLink && void state.submit(fields)}
        onValuesChange={state.reset}
      >
        <LoginConfiguration guide={guide && !state.saveDisabled} setPopup={setPopup} />
        <Space style={inline ? { display: 'flex', justifyContent: 'flex-end' } : {}}>
          <Button disabled={state.disabled} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            type="primary"
            htmlType="submit"
            loading={state.submitting || busy}
            disabled={!canLink || state.saveDisabled}
          >
            {t('inspection.recorder.authentication.linkCredential')}
          </Button>
        </Space>
      </Form>
    </>
  );
}

function CredentialFailures({ errors }: { errors: (string | undefined)[] }) {
  const { t } = useTranslation();
  const failures = [...new Set(errors.filter((value): value is string => Boolean(value)))];
  return failures.map(failure => (
    <Alert key={failure} type="error" message={t(failure, { defaultValue: t('credentials.errors.REQUEST_FAILED') })} />
  ));
}
function CredentialPicker({
  state,
  target,
  canLink,
  guide,
  setPopup
}: {
  state: RecordingCredentialDialogView;
  target: string;
  canLink: boolean;
  guide: boolean;
  setPopup: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { credentials, targets } = state;
  const createDisabled = state.disabled || !credentials.query.data?.encryptionReady;
  const needsGrant = canLink && state.selected && !state.selected.revoked && state.binding === undefined;
  const step = guide ? accountPickerTip(state, !createDisabled, Boolean(needsGrant)) : undefined;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Select
        aria-label={t('inspection.credentialRef')}
        placeholder={t('credentials.choose')}
        style={{ width: '100%' }}
        value={state.reference || null}
        onChange={state.select}
        onOpenChange={setPopup}
        disabled={state.disabled}
        loading={credentials.query.isPending}
        options={state.options.map(item => ({
          value: item.reference,
          label: `${item.name} · ${item.accountMask} · v${item.version}`,
          disabled: item.revoked
        }))}
      />
      {step === 'account' && <RecordingTip when="login" step="account" />}
      <Button disabled={createDisabled} onClick={() => credentials.edit(null)}>
        {t('credentials.create')}
      </Button>
      {step === 'create' && <RecordingTip when="login" step="create" />}
      {needsGrant && (
        <Popconfirm
          onOpenChange={setPopup}
          title={t('credentials.authorizeTargetConfirm', { target: credentialTargetOrigin(target) })}
          onConfirm={() => {
            void targets.authorize(state.selected!.reference, target);
          }}
        >
          <Button disabled={state.disabled} loading={targets.busy}>
            {t('credentials.authorizeTarget')}
          </Button>
        </Popconfirm>
      )}
      {step === 'authorize' && <RecordingTip when="login" step="authorize" />}
    </Space>
  );
}
function LoginConfiguration({ guide, setPopup }: { guide: boolean; setPopup: (open: boolean) => void }) {
  const { t } = useTranslation();
  const mode: unknown = Form.useWatch('loginMode');
  const fields = mode === 'manual' ? ['usernameLabel', 'passwordLabel', 'submitLabel', 'readyText'] : ['readyText'];
  return (
    <>
      <Form.Item name="loginMode" label={t('credentials.login.mode')}>
        <Select
          onOpenChange={setPopup}
          options={['ai', 'manual'].map(value => ({ value, label: t(`credentials.login.${value}`) }))}
        />
      </Form.Item>
      {fields.map(field => (
        <Form.Item
          key={field}
          name={field}
          label={t(`credentials.login.${field}`)}
          preserve={false}
          rules={[
            { required: true, whitespace: true, max: 500 },
            {
              validator: (_, value: unknown) =>
                typeof value === 'string' && hasRecordedUrlParameters(value)
                  ? Promise.reject(new Error(t('inspection.recorder.authentication.noParameters')))
                  : Promise.resolve()
            }
          ]}
        >
          <Input maxLength={500} autoComplete="off" />
        </Form.Item>
      ))}
      {guide && (
        <Form.Item noStyle shouldUpdate>
          {form => {
            const ready = fields.every(field => {
              const value: unknown = form.getFieldValue(field);
              return typeof value === 'string' && value.trim() && !hasRecordedUrlParameters(value);
            });
            return <RecordingTip step={ready ? 'link' : 'configure'} when="login" />;
          }}
        </Form.Item>
      )}
    </>
  );
}
