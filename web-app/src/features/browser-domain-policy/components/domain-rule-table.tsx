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
import { Button, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { OperationalStatePanel, OperationalTableEmptyState } from '@/shared/operational-page';
import type { DomainRule, DomainRulesView } from '../model/domain-policy';
import styles from './domain-policy.module.css';

export function DomainRuleTable({ state }: { state: DomainRulesView }) {
  const { t } = useTranslation();
  if (state.kind === 'permission' || state.kind === 'error')
    return (
      <OperationalStatePanel
        kind={state.kind}
        title={t(`browserDomain.errors.${state.kind === 'permission' ? 'permission' : 'unavailable'}`)}
      />
    );
  return (
    <Table<DomainRule>
      rowKey="origin"
      size="small"
      dataSource={state.rows}
      loading={state.kind === 'loading'}
      pagination={false}
      locale={{ emptyText: <OperationalTableEmptyState title={t('browserDomain.rules.empty')} /> }}
      columns={[
        {
          title: t('browserDomain.origin'),
          dataIndex: 'origin',
          render: value => (
            <Typography.Text code className={styles.origin ?? ''}>
              {value}
            </Typography.Text>
          )
        },
        {
          title: t('browserDomain.decision'),
          dataIndex: 'decision',
          width: 140,
          render: value => <Tag>{t(value === 'ALLOW' ? 'browserDomain.allow' : 'browserDomain.deny')}</Tag>
        },
        {
          title: t('common.actions'),
          key: 'actions',
          width: 180,
          render: (_, rule) => (
            <Space>
              <Button size="small" disabled={state.busy} onClick={() => state.open(rule)}>
                {t('common.edit')}
              </Button>
              <Popconfirm
                title={t('browserDomain.rules.deleteConfirm')}
                disabled={state.busy}
                onConfirm={() => void state.remove(rule.origin)}
              >
                <Button size="small" danger disabled={state.busy}>
                  {t('common.delete')}
                </Button>
              </Popconfirm>
            </Space>
          )
        }
      ]}
    />
  );
}
