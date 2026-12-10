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
import { executionState, executionTime, executionDuration, executionError } from '../model/workflow-presentation';

import { Alert, Button, Spin, Table, Tag } from 'antd';
import { WorkflowScheduleStatus } from '../components/workflow-schedule-status';
import { useWorkflowSchedule } from '../controller/use-workflow-schedule';
import { useWorkflow, useWorkflowRuns } from '../controller/use-workflow-queries';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { OperationalPage, OperationalPageHeader } from '@/shared/operational-page';
import type { WorkflowRun } from '../model/workflow-contract';
export function WorkflowDetailPage() {
  const { inspectionId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const task = useWorkflow(inspectionId);
  const runs = useWorkflowRuns(inspectionId);
  const schedule = useWorkflowSchedule(inspectionId);
  const { name, publishedVersion } = task.data ?? {};
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={name ?? t('inspection.title')}
        actions={
          <Button>
            <Link to={`/inspections/${inspectionId}/edit`}>{t('inspection.editTitle')}</Link>
          </Button>
        }
      />
      {(task.isError || runs.isError) && <Alert type="error" message={t('inspection.detailFailed')} />}
      {task.isPending ? (
        <Spin />
      ) : (
        <p>{t('inspection.workflow.publishedVersion', { version: publishedVersion ?? 0 })}</p>
      )}
      {schedule.isError && <Alert type="error" message={t('inspection.schedule.loadFailed')} />}
      {schedule.data && <WorkflowScheduleStatus schedule={schedule.data} />}
      <Table<WorkflowRun>
        rowKey="id"
        size="small"
        dataSource={runs.data ?? []}
        loading={runs.isPending}
        columns={[
          {
            title: t('inspection.startedAt'),
            render: (_, run) => (
              <Link to={`/inspections/${inspectionId}/edit?run=${run.id}`}>
                {executionTime(i18n.language, run.createdAt)}
              </Link>
            )
          },
          {
            title: t('inspection.runOutcome'),
            dataIndex: 'status',
            render: (value: string) => <Tag>{executionState(t, value)}</Tag>
          },
          {
            title: t('inspection.duration'),
            render: (_, run) =>
              run.finishedAt ? executionDuration(i18n.language, run.finishedAt - run.createdAt) : '—'
          },
          {
            title: t('inspection.failure'),
            dataIndex: 'errorCode',
            render: (code: string | null) => (code ? executionError(t, code) : '—')
          }
        ]}
      />
    </OperationalPage>
  );
}
