/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { Alert, App, Button, Form, Input, Modal, Select, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirmUnsavedNavigation } from '@/shared/navigation/confirm-unsaved-navigation';
import { literalJson, type PublicValueType, type SharedVariable, type VariableWrite } from '../model/shared-variable';
type Values = { name: string; type: PublicValueType; text: string };
type Props = {
  value: SharedVariable | null;
  busy: boolean;
  error: string | undefined;
  save: (write: VariableWrite) => Promise<void>;
  close: () => void;
  reload: (() => Promise<void>) | undefined;
};
export function SharedVariableEditor({ value, busy, error, save, close, reload }: Props) {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const [form] = Form.useForm<Values>();
  const [invalid, setInvalid] = useState(false);
  const leave = (next: () => void | Promise<void>) => {
    if (busy) return;
    if (form.isFieldsTouched()) confirmUnsavedNavigation(modal, t, next);
    else void next();
  };
  const submit = async (fields: Values) => {
    setInvalid(false);
    try {
      await save({
        name: fields.name,
        type: fields.type,
        valueJson: literalJson(fields.type, fields.text),
        expectedVersion: value?.version ?? 0
      });
    } catch {
      setInvalid(true);
    }
  };
  return (
    <Modal
      open
      title={t(value ? 'sharedVariables.edit' : 'sharedVariables.create')}
      closable={{ 'aria-label': t('common.cancel') }}
      onCancel={() => leave(close)}
      footer={null}
    >
      {(error || invalid) && (
        <Alert
          type="error"
          action={
            reload && (
              <Button size="small" loading={busy} onClick={() => leave(reload)}>
                {t('sharedVariables.loadLatest')}
              </Button>
            )
          }
          message={t(`sharedVariables.errors.${invalid ? 'INVALID_SHARED_VARIABLE' : error}`, {
            defaultValue: t('sharedVariables.errors.REQUEST_FAILED')
          })}
        />
      )}
      <Form form={form} layout="vertical" initialValues={initialValues(value)} onFinish={fields => void submit(fields)}>
        <VariableFields />
        <Space>
          <Button disabled={busy} onClick={() => leave(close)}>
            {t('common.cancel')}
          </Button>
          <Button htmlType="submit" type="primary" loading={busy} disabled={Boolean(reload)}>
            {t('common.save')}
          </Button>
        </Space>
      </Form>
    </Modal>
  );
}
function VariableFields() {
  const { t } = useTranslation();
  const type: unknown = Form.useWatch('type');
  return (
    <>
      <Form.Item
        name="name"
        label={t('sharedVariables.name')}
        rules={[{ required: true, pattern: /^[A-Za-z][A-Za-z0-9_]{0,31}$/ }]}
      >
        <Input autoComplete="off" />
      </Form.Item>
      <Form.Item name="type" label={t('sharedVariables.type')} rules={[{ required: true }]}>
        <Select
          options={(['TEXT', 'NUMBER', 'BOOLEAN'] as const).map(value => ({
            value,
            label: t(`sharedVariables.types.${value}`)
          }))}
        />
      </Form.Item>
      <Form.Item name="text" label={t('sharedVariables.value')} rules={[{ required: true, max: 500 }]}>
        {type === 'BOOLEAN' ? (
          <Select
            options={[
              { value: 'true', label: t('sharedVariables.true') },
              { value: 'false', label: t('sharedVariables.false') }
            ]}
          />
        ) : (
          <Input autoComplete="off" />
        )}
      </Form.Item>
    </>
  );
}

function initialValues(value: SharedVariable | null): Values {
  return {
    name: value?.name ?? '',
    type: value?.type ?? 'TEXT',
    text: value ? String(JSON.parse(value.valueJson)) : ''
  };
}
