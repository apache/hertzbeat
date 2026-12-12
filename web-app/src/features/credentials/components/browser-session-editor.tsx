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
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { confirmUnsavedNavigation } from '@/shared/navigation/confirm-unsaved-navigation';
import { credentialBindingFor } from '../model/credential-binding';
import type { Credential } from '../model/credential-contract';
import type { BrowserSessionWrite } from '../model/browser-session-contract';
export function BrowserSessionEditor({
  busy,
  save,
  close,
  error,
  credentials
}: {
  credentials: Credential[];
  error: string | undefined;
  busy: boolean;
  save: (value: BrowserSessionWrite) => Promise<void>;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const [form] = Form.useForm<BrowserSessionWrite>();
  const cancel = () => {
    if (busy) return;
    if (form.isFieldsTouched()) confirmUnsavedNavigation(modal, t, close);
    else close();
  };
  return (
    <Modal open title={t('sessions.create')} footer={null} onCancel={cancel} destroyOnHidden>
      {error && (
        <Alert
          type="error"
          message={t(`sessions.errors.${error}`, { defaultValue: t('sessions.errors.REQUEST_FAILED') })}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ credentialRef: '', authOrigins: [], retentionMinutes: 480 }}
        onFinish={value => {
          const credential = credentials.find(item => item.reference === value.credentialRef);
          void save({
            ...value,
            credentialBindingRef: credential ? (credentialBindingFor(credential, value.loginUrl) ?? '') : ''
          });
        }}
      >
        <SessionFields credentials={credentials} />
        <Space>
          <Button disabled={busy} onClick={cancel}>
            {t('common.cancel')}
          </Button>
          <Button type="primary" loading={busy} htmlType="submit">
            {t('common.save')}
          </Button>
        </Space>
      </Form>
    </Modal>
  );
}

function SessionFields({ credentials }: { credentials: Credential[] }) {
  const { t } = useTranslation();
  const form = Form.useFormInstance<BrowserSessionWrite>();
  const target = Form.useWatch('loginUrl', form) ?? '';
  return (
    <>
      <Form.Item name="name" label={t('credentials.name')} rules={[{ required: true, max: 100 }]}>
        <Input autoComplete="off" />
      </Form.Item>
      <Form.Item name="loginUrl" label={t('sessions.url')} rules={[{ required: true, type: 'url' }]}>
        <Input placeholder="https://…" />
      </Form.Item>
      <Form.Item
        name="readyText"
        label={t('sessions.readyText')}
        rules={[{ required: true, max: 500 }]}
        extra={t('sessions.readyHint')}
      >
        <Input />
      </Form.Item>
      <Form.Item name="credentialRef" label={t('sessions.credential')} extra={t('sessions.autoHint')}>
        <Select
          allowClear
          onClear={() => form.setFieldValue('credentialRef', '')}
          options={credentials
            .filter(v => !v.revoked)
            .map(v => ({
              value: v.reference,
              label: `${v.name} · v${v.version}`,
              disabled: credentialBindingFor(v, target) === undefined
            }))}
        />
      </Form.Item>
      <Form.Item name="authOrigins" label={t('sessions.authOrigins')} extra={t('sessions.authHint')}>
        <Select mode="tags" tokenSeparators={[',']} />
      </Form.Item>
      <Form.Item
        name="retentionMinutes"
        label={t('sessions.retention')}
        rules={[{ required: true }]}
        extra={t('sessions.retentionHint')}
      >
        <InputNumber min={1} max={1440} />
      </Form.Item>
    </>
  );
}
