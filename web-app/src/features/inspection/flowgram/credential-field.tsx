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
import { Button, Input, Select, Space, Alert, Popconfirm } from 'antd';
import { useContext, useEffect, useRef } from 'react';
import { useCurrentEntity } from '@flowgram.ai/free-layout-editor';
import { useTranslation } from 'react-i18next';
import {
  useCredentialCatalog,
  useCredentialRevision,
  useCredentialTargets,
  credentialBindingFor,
  credentialBindingValid,
  credentialTargetOrigin,
  type Credential
} from '@/features/credentials';
import { ResourceNavigationContext } from './resource-navigation-context';
import { loginMode } from './login-mode';
import { NodeField } from './node-field';
import { safeText, stopCanvasEvent } from './node-field-values';

type FieldProps = { data: Record<string, unknown>; update: (partial: Record<string, unknown>) => void };
export function CredentialField({ data, update }: FieldProps) {
  const { t } = useTranslation();
  const query = useCredentialCatalog();
  const navigation = useContext(ResourceNavigationContext);
  const node = useCurrentEntity();
  const reference = safeText(data.credentialRef);
  const pinned = useCredentialRevision(reference);
  const items = query.data?.items ?? [];
  const options = pinned.data && !items.some(item => item.reference === reference) ? [...items, pinned.data] : items;
  const selected = options.find(item => item.reference === reference);
  const target = safeText(data.targetUrl);
  const warning = credentialWarning(selected, target, safeText(data.credentialBindingRef), pinned.isError);
  return (
    <Space direction="vertical" className="inspection-flow__node-fields" onMouseDown={stopCanvasEvent}>
      <NodeField label={t('inspection.credentialRef')}>
        <Select
          aria-label={t('inspection.credentialRef')}
          allowClear
          showSearch
          optionFilterProp="label"
          value={reference || undefined}
          loading={query.isPending}
          style={{ width: '100%' }}
          placeholder={t('credentials.choose')}
          options={options.map(value => ({
            value: value.reference,
            label: `${value.name} · ${value.accountMask} · v${value.version}${value.revoked ? ` · ${t('credentials.revoked')}` : ''}`,
            disabled: value.revoked
          }))}
          onChange={value => {
            const chosen = options.find(item => item.reference === value);
            update({
              credentialRef: value ?? '',
              credentialBindingRef: chosen ? (credentialBindingFor(chosen, safeText(data.targetUrl)) ?? '') : ''
            });
          }}
          notFoundContent={t('credentials.empty')}
        />
      </NodeField>
      {query.isError && <Alert type="error" message={t('credentials.errors.REQUEST_FAILED')} />}
      {warning && <Alert type="warning" message={t(`credentials.errors.${warning}`)} />}
      <CredentialAuthorization
        key={`${reference}:${target}`}
        selected={selected}
        target={target}
        warning={warning}
        update={update}
      />
      {navigation && (
        <Button type="link" size="small" onClick={() => navigation.openCredentials(node.id)}>
          {t('credentials.configure')}
        </Button>
      )}
      {reference && <LoginFields data={data} update={update} />}
    </Space>
  );
}
function CredentialAuthorization({
  selected,
  target,
  warning,
  update
}: {
  selected: Credential | undefined;
  target: string;
  warning: string | undefined;
  update: FieldProps['update'];
}) {
  const { t } = useTranslation();
  const targets = useCredentialTargets();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function authorize() {
    if (!selected) return;
    const binding = await targets.authorize(selected.reference, target);
    if (binding && mounted.current) update({ credentialBindingRef: binding.reference });
  }
  return (
    <>
      {selected && !selected.revoked && warning === 'CREDENTIAL_TARGET_MISMATCH' && target && (
        <Popconfirm
          title={t('credentials.authorizeTargetConfirm', { target: credentialTargetOrigin(target) })}
          onConfirm={() => {
            void authorize();
          }}
        >
          <Button size="small" loading={targets.busy}>
            {t('credentials.authorizeTarget')}
          </Button>
        </Popconfirm>
      )}
      {targets.error && (
        <Alert
          type="error"
          message={t(`credentials.errors.${targets.error}`, { defaultValue: t('credentials.errors.REQUEST_FAILED') })}
        />
      )}
    </>
  );
}
function LoginFields({ data, update }: FieldProps) {
  const { t } = useTranslation();
  const mode = loginMode(data);
  const fields = mode === 'manual' ? ['usernameLabel', 'passwordLabel', 'submitLabel', 'readyText'] : ['readyText'];
  return (
    <>
      <NodeField label={t('credentials.login.mode')}>
        <Select
          aria-label={t('credentials.login.mode')}
          value={mode}
          style={{ width: '100%' }}
          options={['ai', 'manual'].map(value => ({ value, label: t(`credentials.login.${value}`) }))}
          onChange={value => update({ loginMode: value })}
        />
      </NodeField>
      {fields.map(field => (
        <NodeField key={field} label={t(`credentials.login.${field}`)} required>
          <Input
            aria-label={t(`credentials.login.${field}`)}
            value={safeText(data[field])}
            maxLength={500}
            onMouseDown={stopCanvasEvent}
            onClick={stopCanvasEvent}
            onChange={event => update({ [field]: event.target.value })}
          />
        </NodeField>
      ))}
    </>
  );
}
function credentialWarning(selected: Credential | undefined, target: string, binding: string, failed: boolean) {
  if (selected?.revoked) return 'CREDENTIAL_REVOKED';
  if (selected && !credentialBindingValid(selected, target, binding)) return 'CREDENTIAL_TARGET_MISMATCH';
  if (failed) return 'CREDENTIAL_NOT_FOUND';
  return undefined;
}
