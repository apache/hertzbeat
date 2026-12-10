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

import { Alert, Descriptions, Spin, Table, Tag, Typography } from 'antd';
import { RouteStateFrame } from '@/shared/route-state/route-state';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { buildInspectionRunPath } from '@/shared/navigation/app-paths';
import { OperationalPage, OperationalPageHeader } from '@/shared/operational-page';
import { useInspectionDetailController } from '../controller/use-inspection-detail-controller';
import type { InspectionPlanRun } from '../model/inspection-plan';

export function InspectionDetailPage() {
  const { t } = useTranslation();
  const controller = useInspectionDetailController();
  if (controller.task.isPending) return <Spin />;
  if (controller.task.isError || !controller.task.data) {
    return <RouteStateFrame kind="error" title={t('inspection.detailFailed')} />;
  }
  const plan = controller.task.data;
  return (
    <OperationalPage>
      <OperationalPageHeader title={plan.name} />
      <Descriptions column={1} bordered>
        <Descriptions.Item label={t('inspection.target')}>{plan.targetUrl}</Descriptions.Item>
        <Descriptions.Item label={t('inspection.planVersion', { defaultValue: 'Version' })}>
          v{plan.planVersion}
        </Descriptions.Item>
        <Descriptions.Item label={t('inspection.timeout')}>{plan.timeoutMs} ms</Descriptions.Item>
        <Descriptions.Item label={t('inspection.steps')}>
          <Typography.Text>{workflowSummary(plan.workflowJson)}</Typography.Text>
        </Descriptions.Item>
      </Descriptions>
      {controller.runs.isError ? <Alert type="error" showIcon message={t('inspection.loadFailed')} /> : null}
      {controller.runs.data ? <RunTable rows={controller.runs.data} planId={plan.id} /> : null}
    </OperationalPage>
  );
}

function RunTable({ rows, planId }: { rows: InspectionPlanRun[]; planId: number }) {
  const { t } = useTranslation();
  return (
    <Table<InspectionPlanRun>
      rowKey="id"
      pagination={{ pageSize: 10 }}
      dataSource={rows}
      columns={[
        { title: t('inspection.runOutcome'), dataIndex: 'status', render: (value: string) => <Tag>{value}</Tag> },
        {
          title: t('inspection.startedAt'),
          dataIndex: 'startedAt',
          render: (value: number) => new Date(value).toLocaleString()
        },
        {
          title: t('inspection.duration'),
          dataIndex: 'durationMs',
          render: (value: number | null) => (value == null ? '—' : `${value} ms`)
        },
        { title: t('inspection.failure'), dataIndex: 'failureKind', render: (value: string | null) => value ?? '—' },
        {
          title: t('inspection.actions', { defaultValue: 'Actions' }),
          render: (_: unknown, run: InspectionPlanRun) => (
            <Link to={buildInspectionRunPath(planId, run.id)}>
              {t('inspection.viewRun', { defaultValue: 'View run' })}
            </Link>
          )
        }
      ]}
    />
  );
}

function workflowSummary(value: string) {
  try {
    const workflow = JSON.parse(value) as { nodes?: Array<{ type?: string }> };
    return (workflow.nodes ?? [])
      .map(node => node.type)
      .filter(Boolean)
      .join(' → ');
  } catch {
    return '—';
  }
}
