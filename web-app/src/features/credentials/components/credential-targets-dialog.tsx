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
import { useState } from 'react';
import { Alert, Button, Form, Input, List, Modal, Popconfirm, Space, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import { credentialTargetOrigin } from '../model/credential-binding';
import type { Credential, CredentialTargetBinding } from '../model/credential-contract';
type Props = {
  value: Credential;
  busy: boolean;
  error: string | undefined;
  authorize: (reference: string, target: string) => Promise<CredentialTargetBinding | undefined>;
  revoke: (reference: string, binding: string) => Promise<unknown>;
  close: () => void;
};
export function CredentialTargetsDialog({ value, close, ...state }: Props) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      title={`${t('credentials.targets')} · ${value.name} · v${value.version}`}
      onCancel={close}
      footer={null}
    >
      {state.error && (
        <Alert
          type="error"
          message={t(`credentials.errors.${state.error}`, { defaultValue: t('credentials.errors.REQUEST_FAILED') })}
        />
      )}
      {value.targetOrigin && (
        <p>
          {t('credentials.legacyTarget')}: {value.targetOrigin}
        </p>
      )}
      <TargetList value={value} busy={state.busy} revoke={state.revoke} />
      <TargetForm value={value} busy={state.busy} authorize={state.authorize} close={close} />
    </Modal>
  );
}

function TargetList({ value, busy, revoke }: Pick<Props, 'value' | 'busy' | 'revoke'>) {
  const { t } = useTranslation();
  return (
    <List
      dataSource={value.bindings ?? []}
      locale={{ emptyText: t('credentials.noTargets') }}
      renderItem={item => (
        <List.Item
          actions={
            item.revoked
              ? []
              : [
                  <Popconfirm
                    key="revoke"
                    title={t('credentials.revokeTargetConfirm')}
                    onConfirm={() => {
                      void revoke(value.reference, item.reference);
                    }}
                  >
                    <Button type="link" danger disabled={busy}>
                      {t('credentials.revoke')}
                    </Button>
                  </Popconfirm>
                ]
          }
        >
          <span>
            {item.targetOrigin} {item.revoked && <Tag>{t('credentials.revoked')}</Tag>}
          </span>
        </List.Item>
      )}
    />
  );
}

function TargetForm({ value, busy, authorize, close }: Pick<Props, 'value' | 'busy' | 'authorize' | 'close'>) {
  const { t } = useTranslation();
  const [target, setTarget] = useState('');
  async function submit() {
    const result = await authorize(value.reference, target);
    if (result) setTarget('');
  }
  return (
    <Form layout="vertical">
      <Form.Item label={t('credentials.target')}>
        <Input
          aria-label={t('credentials.target')}
          value={target}
          onChange={e => setTarget(e.target.value)}
          placeholder="https://…"
        />
      </Form.Item>
      <Space>
        <Button onClick={close}>{t('common.cancel')}</Button>
        <Popconfirm
          title={t('credentials.authorizeTargetConfirm', { target: credentialTargetOrigin(target) })}
          onConfirm={() => {
            void submit();
          }}
        >
          <Button type="primary" disabled={!target || value.revoked} loading={busy}>
            {t('credentials.authorizeTarget')}
          </Button>
        </Popconfirm>
      </Space>
    </Form>
  );
}
