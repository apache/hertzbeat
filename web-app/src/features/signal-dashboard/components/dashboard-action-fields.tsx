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

import { Button, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DashboardHttpAction, DashboardActionTarget } from '../model/dashboard-http-action';
import styles from './signal-dashboard.module.css';

type Props = {
  action: DashboardHttpAction;
  targets: DashboardActionTarget[];
  disabled: boolean;
  change: (action: DashboardHttpAction) => void;
  remove: () => void;
};
const opts = (values: string[]) => values.map(value => ({ value, label: value }));
export function ActionFields({ action, targets, disabled, change, remove }: Props) {
  const { t } = useTranslation();
  const [base = '', query = ''] = action.url.split(/\?(.*)/u);
  const target = targets.find(v => v.url === base);
  const patch = (values: Partial<DashboardHttpAction>) => change({ ...action, ...values });
  return (
    <fieldset disabled={disabled} className={styles.fields}>
      <label>
        {t('signalDashboard.actionName')}
        <Input value={action.name} maxLength={128} onChange={e => patch({ name: e.target.value })} />
      </label>
      <label>
        {t('signalDashboard.actionTarget')}
        <Select
          disabled={disabled}
          aria-label={t('signalDashboard.actionTarget')}
          value={base}
          options={opts(targets.map(v => v.url))}
          onChange={url => {
            const next = targets.find(v => v.url === url)!;
            change({
              name: action.name,
              url,
              type: 'webhook',
              method: next.methods[0] as DashboardHttpAction['method'],
              batchMode: 'individual',
              contentType: 'none'
            });
          }}
        />
      </label>
      <label>
        {t('signalDashboard.httpMethod')}
        <Select
          disabled={disabled}
          aria-label={t('signalDashboard.httpMethod')}
          value={action.method}
          options={opts(target?.methods ?? [])}
          onChange={method => patch({ method })}
        />
      </label>
      <label>
        {t('signalDashboard.parameters')}
        <Input
          value={query}
          placeholder={'name=$' + '{__data.fields["name"]}'}
          onChange={e => patch({ url: base + (e.target.value ? '?' + e.target.value : '') })}
        />
      </label>
      <PayloadFields action={action} change={change} target={target} disabled={disabled} />
      <Button type="text" danger onClick={remove}>
        {t('common.delete')}
      </Button>
    </fieldset>
  );
}

function PayloadFields({
  action,
  change,
  target,
  disabled
}: Pick<Props, 'action' | 'change' | 'disabled'> & { target: DashboardActionTarget | undefined }) {
  const { t } = useTranslation();
  const patch = (values: Partial<DashboardHttpAction>) => change({ ...action, ...values });
  return (
    <>
      {target?.headers.map(name => (
        <label key={name}>
          {name}
          <Input
            value={action.headers?.[name] ?? ''}
            onChange={e => {
              const headers = { ...action.headers };
              if (e.target.value) headers[name] = e.target.value;
              else delete headers[name];
              patch({ headers });
            }}
          />
        </label>
      ))}
      {target && <CredentialField {...{ action, change, target, disabled }} />}
      <label>
        {t('signalDashboard.bodyType')}
        <Select
          disabled={disabled}
          aria-label={t('signalDashboard.bodyType')}
          value={action.contentType}
          options={opts(['none', 'json', 'text'])}
          onChange={contentType => {
            const next = { ...action, contentType };
            if (contentType === 'none') delete next.bodyTemplate;
            change(next);
          }}
        />
      </label>
      {action.contentType !== 'none' && (
        <label>
          {t('signalDashboard.requestBody')}
          <Input.TextArea
            value={action.bodyTemplate ?? ''}
            maxLength={8192}
            onChange={e => patch({ bodyTemplate: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

function CredentialField({
  action,
  change,
  target,
  disabled
}: Pick<Props, 'action' | 'change' | 'disabled'> & { target: DashboardActionTarget }) {
  const { t } = useTranslation();
  return (
    <>
      {!!target.credentialRefs.length && (
        <label>
          {t('signalDashboard.credentialRef')}
          <Select
            disabled={disabled}
            allowClear
            aria-label={t('signalDashboard.credentialRef')}
            value={action.credentialRef ?? null}
            options={opts(target.credentialRefs)}
            onChange={value => {
              const next = { ...action };
              if (value) next.credentialRef = value;
              else delete next.credentialRef;
              change(next);
            }}
          />
        </label>
      )}
    </>
  );
}
