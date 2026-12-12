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
import { executionState, executionAction, executionDuration } from '../model/workflow-presentation';

import { Alert, Button, Space, Table, Tag } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { OperationalPage, OperationalPageHeader } from '@/shared/operational-page';
import { receiptFiles as files, type ActionReceipt } from '../model/workflow-contract';
import { useWorkflowRun } from '../controller/use-workflow-queries';
import { RunSummary, NodeEvidence, ArtifactDownload } from './workflow-run-evidence';
export function WorkflowRunPage() {
  const { inspectionId = '', runId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { run, receipts, active, failed, cancel } = useWorkflowRun(runId);
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('inspection.workflow.history')}
        description={runId}
        actions={
          <Space>
            <Button>
              <Link to={`/inspections/${inspectionId}/edit?run=${runId}`}>{t('inspection.backToTask')}</Link>
            </Button>
            {active && (
              <Button danger onClick={() => void cancel()}>
                {t('inspection.workflow.cancel')}
              </Button>
            )}
          </Space>
        }
      />
      {(run.isError || receipts.isError || failed) && <Alert type="error" message={t('inspection.runDetailFailed')} />}
      <RunSummary run={run.data} active={active} />
      <Table<ActionReceipt>
        size="small"
        rowKey="nodeRunId"
        dataSource={receipts.data ?? []}
        loading={receipts.isPending}
        pagination={false}
        expandable={{ expandedRowRender: receipt => <NodeEvidence runId={runId} receipt={receipt} /> }}
        columns={[
          { title: t('inspection.workflow.actions'), dataIndex: 'nodeId' },
          { title: t('inspection.stage'), dataIndex: 'action', render: (action: string) => executionAction(t, action) },
          {
            title: t('inspection.runOutcome'),
            dataIndex: 'state',
            render: (value: string) => <Tag>{executionState(t, value)}</Tag>
          },
          {
            title: t('inspection.duration'),
            render: (_, row) =>
              row.finishedAt ? executionDuration(i18n.language, row.finishedAt - row.createdAt) : '—'
          },
          {
            title: t('inspection.workflow.artifacts'),
            render: (_, row) => (
              <Space>
                {files(row).map(file => (
                  <ArtifactDownload key={file} runId={runId} file={file} />
                ))}
              </Space>
            )
          }
        ]}
      />
    </OperationalPage>
  );
}
