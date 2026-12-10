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
import { Alert, Button, Checkbox, Modal, Space, Spin, Tabs } from 'antd';
import { useTranslation } from 'react-i18next';
import { useWorkflowMaintenance } from '../controller/use-workflow-maintenance';
import { MaintenanceVersions, MaintenanceHistory } from './workflow-maintenance-tables';
import { PublishedVersionPreview } from './workflow-version-preview';
export function WorkflowMaintenance({ id, close }: { id: string; close: () => void }) {
  const m = useWorkflowMaintenance(id, close);
  const { t } = useTranslation();
  if (m.reference)
    return (
      <PublishedVersionPreview
        reference={m.reference}
        query={m.version}
        canvas={m.canvas}
        close={() => m.setReference('')}
      />
    );
  return (
    <Modal
      open
      title={t('inspection.maintenance.title')}
      width={900}
      onCancel={() => {
        if (!m.busy) close();
      }}
      footer={null}
      maskClosable={false}
    >
      {m.failed && <Alert type="error" message={t('inspection.maintenance.failed')} />}
      {m.confirmation ? (
        <MaintenanceConfirmation m={m} />
      ) : (
        <>
          <Space>
            <Button danger onClick={() => m.ask('workflow')}>
              {t('inspection.maintenance.deletePlan')}
            </Button>
          </Space>
          <Tabs
            activeKey={m.activeTab}
            onChange={m.setActiveTab}
            items={[
              { key: 'versions', label: t('inspection.maintenance.versions'), children: <MaintenanceVersions m={m} /> },
              { key: 'history', label: t('inspection.execution.history'), children: <MaintenanceHistory m={m} /> }
            ]}
          />
        </>
      )}
    </Modal>
  );
}
function MaintenanceConfirmation({ m }: { m: ReturnType<typeof useWorkflowMaintenance> }) {
  const { t } = useTranslation();
  const plan = m.confirmation === 'workflow';
  const blocked = plan && m.deletionBlocked;
  return (
    <>
      {plan ? (
        <PlanDeletionNotice m={m} />
      ) : (
        <p>
          {t(
            m.confirmation === 'runs' ? 'inspection.maintenance.confirmRuns' : 'inspection.maintenance.confirmRetire',
            { count: m.selected.length }
          )}
        </p>
      )}
      <Space>
        <Button disabled={m.busy} onClick={m.cancel}>
          {t('common.cancel')}
        </Button>
        <Button danger type="primary" disabled={Boolean(blocked)} loading={m.busy} onClick={() => void m.confirm()}>
          {t('common.confirm')}
        </Button>
      </Space>
    </>
  );
}

function PlanDeletionNotice({ m }: { m: ReturnType<typeof useWorkflowMaintenance> }) {
  const { t } = useTranslation();
  if (m.confirmationInvalidated)
    return <Alert type="warning" message={t('inspection.maintenance.confirmationChanged')} />;
  if (m.preview.isError) return <Alert type="error" message={t('inspection.loadFailed')} />;
  if (m.preview.isFetching || !m.deletionSnapshot) return <Spin />;
  const { name, runs, versions, checkpoints, scheduleEnabled } = m.deletionSnapshot;
  return (
    <>
      <p>{t('inspection.maintenance.confirmPlan', { name, runs, versions, checkpoints })}</p>
      {scheduleEnabled && (
        <Checkbox checked={m.stopSchedule} onChange={event => m.setStopSchedule(event.target.checked)}>
          {t('inspection.maintenance.stopSchedule')}
        </Checkbox>
      )}
    </>
  );
}
