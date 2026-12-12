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
import { Alert, App, Button, Form, Input, Modal, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { confirmUnsavedNavigation } from '@/shared/navigation/confirm-unsaved-navigation';
import type { Credential, CredentialWrite } from '../model/credential-contract';

type EditorProps = {
  value: Credential | null;
  busy: boolean;
  error: string | undefined;
  save: (write: CredentialWrite) => Promise<boolean>;
  close: () => void;
};

export function CredentialEditor({ value, busy, error, save, close }: EditorProps) {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const [form] = Form.useForm<CredentialWrite>();
  const cancel = () => {
    if (busy) return;
    if (form.isFieldsTouched()) confirmUnsavedNavigation(modal, t, close);
    else close();
  };
  const submit = async (fields: CredentialWrite) => {
    const saved = await save({
      ...fields,
      expectedVersion: value?.version ?? 0,
      username: fields.username || undefined,
      password: fields.password || undefined
    });
    if (saved) form.resetFields();
  };
  return (
    <Modal
      open
      title={t(value ? 'credentials.edit' : 'credentials.create')}
      onCancel={cancel}
      footer={null}
      destroyOnHidden
    >
      {error && (
        <Alert
          type="error"
          message={t(`credentials.errors.${error}`, { defaultValue: t('credentials.errors.REQUEST_FAILED') })}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ name: value?.name ?? '', kind: 'WEB_LOGIN' }}
        onFinish={fields => void submit(fields)}
      >
        <CredentialFields editing={!!value} />
        <Space>
          <Button onClick={cancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="primary" htmlType="submit" loading={busy}>
            {t('common.save')}
          </Button>
        </Space>
      </Form>
    </Modal>
  );
}

function CredentialFields({ editing }: { editing: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item name="name" label={t('credentials.name')} rules={[{ required: true, max: 100 }]}>
        <Input autoComplete="off" />
      </Form.Item>
      <Form.Item name="username" label={t('credentials.username')} rules={[{ required: !editing, max: 500 }]}>
        <Input autoComplete="off" placeholder={editing ? t('credentials.keepExisting') : ''} />
      </Form.Item>
      <Form.Item name="password" label={t('credentials.password')} rules={[{ required: !editing, max: 500 }]}>
        <Input.Password
          autoComplete="new-password"
          visibilityToggle={false}
          placeholder={editing ? t('credentials.keepExisting') : ''}
        />
      </Form.Item>
      <Form.Item name="kind" hidden>
        <Input />
      </Form.Item>
    </>
  );
}
