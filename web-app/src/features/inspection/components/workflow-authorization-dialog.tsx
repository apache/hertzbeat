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
import { Button, Flex, Modal, Radio, Space, Spin, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { DomainTargetEvidence } from '@/features/browser-domain-policy';
import type { FutureAuthorizationEntry, WorkflowAuthorizationView } from '../model/workflow-authorization';
import { canRevokeFutureEntry } from '../model/workflow-authorization';
import styles from './workflow-authorization.module.css';

export function WorkflowAuthorizationDialog({ state }: { state: WorkflowAuthorizationView }) {
  const { t } = useTranslation();
  if (state.kind === 'closed') return null;
  const future = state.kind === 'future';
  const message = state.error ?? (state.expired ? 'inspection.authorization.expired' : undefined);
  return (
    <Modal
      open
      width={880}
      title={t(future ? 'inspection.authorization.futureTitle' : 'inspection.authorization.startTitle')}
      onCancel={state.cancel}
      closable={!state.busy}
      maskClosable={!state.busy}
      footer={
        <Space wrap>
          <Button disabled={state.busy} onClick={state.cancel}>
            {t(future ? 'inspection.authorization.keepDraft' : 'common.cancel')}
          </Button>
          {(state.error || state.expired) && (
            <Button disabled={state.busy || state.loading} onClick={() => void state.refresh()}>
              {t('common.refresh')}
            </Button>
          )}
          <Button type="primary" disabled={!state.canSubmit} loading={state.busy} onClick={() => void state.submit()}>
            {t(future ? 'inspection.authorization.saveChoices' : 'inspection.authorization.startRun')}
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size="small" className={styles.content ?? ''}>
        {message && (
          <Typography.Text type="warning" role="alert">
            {t(message)}
          </Typography.Text>
        )}
        <ReviewContent state={state} />
      </Space>
    </Modal>
  );
}
function ReviewContent({ state }: { state: WorkflowAuthorizationView }) {
  if (state.loading) return <Spin />;
  if (state.kind === 'future') return <FutureReview state={state} />;
  return <StartSummary state={state} />;
}
function FutureReview({ state }: { state: WorkflowAuthorizationView }) {
  const { t } = useTranslation();
  if (!state.future) return null;
  return (
    <>
      <Flex gap="small" wrap>
        <Typography.Text>
          {t('inspection.workflow.draftVersion', { version: state.future.draftVersion })}
        </Typography.Text>
        <Typography.Text type="secondary">{t('inspection.authorization.futureHint')}</Typography.Text>
      </Flex>
      <div className={styles.targets}>
        {state.future.entries.map(entry => (
          <FutureTarget key={entry.requestId} entry={entry} state={state} />
        ))}
      </div>
    </>
  );
}
function FutureTarget({ entry, state }: { entry: FutureAuthorizationEntry; state: WorkflowAuthorizationView }) {
  const { t } = useTranslation();
  const selectable = entry.kind !== 'PUBLIC_RESOURCE' && entry.canPersist && entry.eligibility === 'APPROVABLE';
  return (
    <Flex align="center" justify="space-between" gap="small" wrap className={styles.target}>
      <DomainTargetEvidence target={entry} />
      <Space direction="vertical" size="small">
        {entry.authorization !== 'REVIEW_REQUIRED' && (
          <Typography.Text type="secondary">
            {t(`inspection.authorization.state.${entry.authorization}`)}
          </Typography.Text>
        )}
        {selectable && (
          <Radio.Group
            value={state.choices[entry.requestId]}
            disabled={state.busy || state.locked || state.expired}
            onChange={event => {
              const choice: unknown = event.target.value;
              if (choice === 'ALWAYS_ALLOW' || choice === 'DENY_ALWAYS') state.select(entry.requestId, choice);
            }}
            size="small"
          >
            <Radio.Button value="ALWAYS_ALLOW">{t('browserDomain.approvals.alwaysAllow')}</Radio.Button>
            <Radio.Button value="DENY_ALWAYS">{t('browserDomain.approvals.denyAlways')}</Radio.Button>
          </Radio.Group>
        )}
        {canRevokeFutureEntry(entry) && (
          <Button
            size="small"
            danger
            disabled={state.busy || state.loading || state.locked || state.expired}
            onClick={() => void state.revoke(entry.requestId)}
          >
            {t('inspection.authorization.revokeDecision')}
          </Button>
        )}
      </Space>
    </Flex>
  );
}
function StartSummary({ state }: { state: WorkflowAuthorizationView }) {
  const { t } = useTranslation();
  if (!state.start) return null;
  return (
    <div className={styles.targets}>
      {state.start.roots.map(root => (
        <div className={styles.target} key={root.targetId}>
          <Typography.Text code>{root.origin}</Typography.Text>
          <Typography.Text type="secondary">
            {t('inspection.authorization.startTarget', { target: root.targetId, zone: root.executorZone })}
          </Typography.Text>
        </div>
      ))}
    </div>
  );
}
