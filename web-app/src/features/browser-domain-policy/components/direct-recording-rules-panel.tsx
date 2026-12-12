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
import { Alert, Button, Flex, List, Space, Spin, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DirectRecordingRulesView } from '../model/direct-recording-rules';
import { domainFailureKey } from '../model/domain-policy';

export function DirectRecordingRulesPanel({ state }: { state: DirectRecordingRulesView }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('browserDomain.directRules.title')}>
      <Button disabled={!state.origin || state.busy} onClick={state.open}>
        {t('browserDomain.directRules.title')}
      </Button>
      {state.opened && (
        <Flex vertical gap="small">
          <Typography.Text type="secondary">{t('browserDomain.directRules.scope')}</Typography.Text>
          <Typography.Text code>{state.origin}</Typography.Text>
          {state.error && (
            <Alert
              type="warning"
              message={t(
                state.error.code === 'BROWSER_TARGET_POLICY_SYNC_UNCONFIRMED'
                  ? 'browserDomain.directRules.syncUnconfirmed'
                  : domainFailureKey(state.error)
              )}
            />
          )}
          {state.kind === 'loading' && <Spin aria-label={t('browserDomain.loading')} />}
          {state.kind === 'permission' && <Alert type="warning" message={t('browserDomain.directRules.permission')} />}
          {state.kind === 'error' && <Alert type="error" message={t('browserDomain.directRules.failed')} />}
          <Button onClick={state.refresh} disabled={state.busy || state.kind === 'loading'}>
            {t('common.refresh')}
          </Button>
          {state.kind === 'ready' && <RememberedRules state={state} />}
        </Flex>
      )}
    </section>
  );
}

function RememberedRules({ state }: { state: DirectRecordingRulesView }) {
  const { t } = useTranslation();
  const environments = [...new Set(state.entries.map(entry => entry.environmentId))];
  return (
    <List
      dataSource={state.entries}
      locale={{ emptyText: t('browserDomain.directRules.empty') }}
      renderItem={entry => (
        <List.Item
          actions={[
            <Button key="revoke" danger disabled={state.busy} onClick={() => void state.revoke(entry)}>
              {t('browserDomain.directRules.revoke')}
            </Button>
          ]}
        >
          <Space direction="vertical" size="small">
            <Space>
              <Typography.Text code>{entry.origin}</Typography.Text>
              <Tag>{t(`browserDomain.directRules.${entry.decision.toLowerCase()}`)}</Tag>
            </Space>
            <Typography.Text type="secondary">
              {t('browserDomain.directRules.environment', {
                zone: entry.executorZone,
                environment: environments.indexOf(entry.environmentId) + 1
              })}
            </Typography.Text>
            <Typography.Text code>{entry.addresses.join(', ')}</Typography.Text>
          </Space>
        </List.Item>
      )}
    />
  );
}
