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

import { Button, Checkbox, Table } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  sameIntegration,
  type IntegrationName,
  type IntegrationPage,
  type IntegrationPolicy
} from '../model/otlp-normalization';
import styles from './normalization-rules.module.css';

export type OverrideControls = {
  policy: IntegrationPolicy;
  disabled: boolean;
  change: (policy: IntegrationPolicy) => void;
};

function toggleName(policy: IntegrationPolicy, name: IntegrationName, checked: boolean) {
  const selected = policy.selected.filter(current => !sameIntegration(current, name));
  if (checked) selected.push({ baseService: name.baseService, overrideService: name.overrideService });
  return { ...policy, selected };
}

export function OverrideChoices({ policy, disabled, change }: OverrideControls) {
  const { t } = useTranslation();
  return (
    <>
      <Checkbox
        checked={policy.all}
        disabled={disabled}
        onChange={event => change({ ...policy, all: event.target.checked })}
      >
        {t('otlpNormalization.integrations.all')}
      </Checkbox>
      <p>{t('otlpNormalization.integrations.intake')}</p>
      {policy.selected.length > 0 && !policy.all && (
        <details>
          <summary>{t('otlpNormalization.integrations.selected', { count: policy.selected.length })}</summary>
          <ul>
            {policy.selected.map(name => (
              <li key={JSON.stringify([name.baseService, name.overrideService])}>
                {name.overrideService} → {name.baseService}{' '}
                <Button
                  type="link"
                  size="small"
                  disabled={disabled}
                  onClick={() => change(toggleName(policy, name, false))}
                  aria-label={t('otlpNormalization.integrations.undoName', {
                    alias: name.overrideService,
                    base: name.baseService
                  })}
                >
                  {t('otlpNormalization.remove')}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

type ListProps = OverrideControls & { result: IntegrationPage; review: (name: IntegrationName) => void };

export function OverrideList({ policy, change, disabled, result, review }: ListProps) {
  const { t } = useTranslation();
  return (
    <Table
      size="small"
      className={styles.previewResult ?? ''}
      pagination={false}
      dataSource={result.rows}
      rowKey={row => JSON.stringify([row.baseService, row.overrideService])}
      locale={{ emptyText: t('otlpNormalization.integrations.empty') }}
      columns={[
        { title: t('otlpNormalization.integrations.alias'), dataIndex: 'overrideService' },
        { title: t('otlpNormalization.integrations.base'), dataIndex: 'baseService' },
        {
          title: t('otlpNormalization.integrations.counts'),
          render: (_, row) => row.migratedSpans + ' / ' + row.spans
        },
        {
          title: t('otlpNormalization.integrations.migrate'),
          render: (_, row) => {
            const selected = policy.selected.some(name => sameIntegration(name, row));
            return (
              <Checkbox
                aria-label={t('otlpNormalization.integrations.toggleName', {
                  alias: row.overrideService,
                  base: row.baseService
                })}
                disabled={disabled || policy.all || (!selected && policy.selected.length >= 1000)}
                checked={policy.all || selected}
                onChange={event => change(toggleName(policy, row, event.target.checked))}
              />
            );
          }
        },
        {
          title: t('common.actions'),
          render: (_, row) => (
            <Button type="link" size="small" onClick={() => review(row)}>
              {t('otlpNormalization.integrations.review')}
            </Button>
          )
        }
      ]}
    />
  );
}
