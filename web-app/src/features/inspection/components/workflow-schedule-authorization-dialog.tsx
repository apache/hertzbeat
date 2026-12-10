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
import { Alert, Checkbox, Descriptions, Modal, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type {
  WorkflowScheduleAuthorizationInput,
  WorkflowScheduleAuthorizationView
} from '../model/workflow-schedule-authorization';
export function WorkflowScheduleAuthorizationDialog({ state }: { state: WorkflowScheduleAuthorizationView }) {
  const { t } = useTranslation();
  if (!state.input) return null;
  return (
    <Modal
      open
      title={t('inspection.schedule.authorization.title')}
      onCancel={state.cancel}
      onOk={state.confirm}
      okText={t('inspection.schedule.authorization.confirm')}
      cancelText={t('common.cancel')}
      okButtonProps={{ disabled: !state.checked }}
      destroyOnHidden
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <ScheduleSummary input={state.input} />
        <Alert type="warning" showIcon message={t('inspection.schedule.authorization.quotaHint')} />
        <Typography.Paragraph>{t('inspection.schedule.authorization.unattendedHint')}</Typography.Paragraph>
        <Checkbox checked={state.checked} onChange={event => state.select(event.target.checked)}>
          {t('inspection.schedule.authorization.accept')}
        </Checkbox>
      </Space>
    </Modal>
  );
}
function ScheduleSummary({ input }: { input: WorkflowScheduleAuthorizationInput }) {
  const { t } = useTranslation();
  return (
    <>
      <Descriptions
        column={1}
        size="small"
        items={[
          { key: 'name', label: t('inspection.schedule.authorization.name'), children: input.name },
          { key: 'workflow', label: t('inspection.schedule.authorization.workflow'), children: input.workflowRef },
          {
            key: 'interval',
            label: t('inspection.schedule.authorization.interval'),
            children: t('inspection.schedule.authorization.seconds', { value: input.intervalMs / 1000 })
          },
          {
            key: 'timeout',
            label: t('inspection.schedule.authorization.timeout'),
            children: t('inspection.schedule.authorization.seconds', { value: input.timeoutMs / 1000 })
          }
        ]}
      />
      {input.preview.profiles.map(profile => (
        <Descriptions
          key={profile.revisionId}
          column={1}
          size="small"
          items={[
            {
              key: 'profile',
              label: t('inspection.schedule.authorization.profile'),
              children: `${profile.name} · ${profile.revisionId}`
            },
            {
              key: 'connection',
              label: t('inspection.schedule.authorization.connection'),
              children: `${profile.connectionLabel} · ${profile.connectionId.slice(0, 12)}`
            },
            { key: 'model', label: t('inspection.schedule.authorization.model'), children: profile.model }
          ]}
        />
      ))}
    </>
  );
}
