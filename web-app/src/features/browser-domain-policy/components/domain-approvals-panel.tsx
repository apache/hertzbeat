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
import { Alert, Button, Flex, Space, Spin, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { domainFailureKey } from '../model/domain-policy';
import type { DomainApprovalsView, DomainPending, DomainApprovalChoice } from '../model/domain-policy';
import styles from './domain-policy.module.css';
import { DomainTargetEvidence } from './domain-target-evidence';

export function DomainApprovalsPanel({ state }: { state: DomainApprovalsView }) {
  const { t } = useTranslation();
  if (state.kind === 'inactive') return null;
  if (state.kind === 'loading')
    return (
      <Space role="status">
        <Spin size="small" />
        {t('browserDomain.loading')}
      </Space>
    );
  if (state.kind !== 'ready' || state.capability !== 'VERIFIED') return <DomainApprovalNotice state={state} />;
  return (
    <section aria-label={t('browserDomain.approvals.title')}>
      <Flex vertical gap="small">
        <Typography.Text strong>{t('browserDomain.approvals.title')}</Typography.Text>
        {state.error && <Alert type="warning" message={t(domainFailureKey(state.error))} />}
        {state.retryNavigation && <Alert type="info" message={t('browserDomain.approvals.retryNavigation')} />}
        <div className={styles.pending}>
          {state.pending.map(item => (
            <DomainPendingRow key={item.requestId} item={item} state={state} />
          ))}
        </div>
      </Flex>
    </section>
  );
}

const choices: readonly [DomainApprovalChoice, string][] = [
  ['SESSION_ALLOW', 'allow'],
  ['ALWAYS_ALLOW', 'alwaysAllow'],
  ['DENY_RUN', 'deny'],
  ['DENY_ALWAYS', 'denyAlways']
];
function DomainPendingRow({ item, state }: { item: DomainPending; state: DomainApprovalsView }) {
  const { t } = useTranslation();
  return (
    <Flex justify="space-between" align="center" gap="small" wrap className={styles.pendingRow}>
      <DomainTargetEvidence target={item} />
      <Space wrap>
        {choices
          .filter(([choice]) => item.canPersist || !['ALWAYS_ALLOW', 'DENY_ALWAYS'].includes(choice))
          .map(([choice, key]) => (
            <Button
              key={choice}
              size="small"
              disabled={
                Boolean(state.busyRequestId) ||
                (item.eligibility !== 'APPROVABLE' && choice !== 'DENY_RUN' && choice !== 'DENY_ALWAYS')
              }
              onClick={() => void state.decide(item.requestId, choice)}
            >
              {t(`browserDomain.approvals.${key}`)}
            </Button>
          ))}
      </Space>
    </Flex>
  );
}

function DomainApprovalNotice({ state }: { state: DomainApprovalsView }) {
  const { t } = useTranslation();
  if (state.kind === 'waiting' && !state.error && !state.retryNavigation) return null;
  const message = approvalNoticeKey(state);
  return (
    <div role="status">
      <Alert
        type={state.kind === 'error' ? 'error' : 'info'}
        message={t(message)}
        action={
          (state.kind === 'error' ||
            (state.kind === 'waiting' && ['expired', 'conflict'].includes(state.error?.kind ?? ''))) && (
            <Button size="small" onClick={state.refresh}>
              {t('common.refresh')}
            </Button>
          )
        }
      />
    </div>
  );
}

function approvalNoticeKey(state: DomainApprovalsView) {
  let message = `browserDomain.approvals.${state.kind === 'ready' ? 'unsupported' : state.kind}`;
  if (['ready', 'unsupported'].includes(state.kind) && state.capability === 'HARD_DENY')
    message = 'browserDomain.approvals.networkDenied';
  else if (state.kind === 'waiting' && state.error) message = domainFailureKey(state.error);
  else if (state.kind === 'waiting' && state.retryNavigation) message = 'browserDomain.approvals.retryNavigation';
  return message;
}
