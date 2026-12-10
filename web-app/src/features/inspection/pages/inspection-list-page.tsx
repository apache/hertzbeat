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

import { Button, Collapse, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { OperationalPage, OperationalPageHeader } from '@/shared/operational-page';
import { buildInspectionDetailPath, inspectionRoutePaths } from '@/shared/navigation/app-paths';
import '../flowgram/inspection-workspace.css';
import { WorkflowCatalog } from './workflow-catalog';
import { INSPECTION_CATALOG_PAGE_SIZE } from '../model/workflow-contract';
import { useInspectionListController } from '../controller/use-inspection-list-controller';

export function InspectionListPage() {
  const { t } = useTranslation();
  const query = useInspectionListController();
  const navigate = useNavigate();
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('inspection.title')}
        actions={
          <>
            <Button type="primary" onClick={() => void navigate(`${inspectionRoutePaths.create}?mode=record`)}>
              {t('inspection.recorder.direct.fromUrl')}
            </Button>
            <Link data-inspection-practice-entry to={`${inspectionRoutePaths.create}?mode=practice`}>
              {t('inspection.practice.entry')}
            </Link>
            <Link to={`${inspectionRoutePaths.create}?mode=canvas`}>
              {t('inspection.recorder.direct.advancedCanvas')}
            </Link>
          </>
        }
      />
      <WorkflowCatalog />
      {query.isPending ? <Typography.Text>{t('inspection.loading')}</Typography.Text> : null}
      {query.isError ? <Typography.Text type="danger">{t('inspection.loadFailed')}</Typography.Text> : null}
      {query.isSuccess && query.data.length > 0 ? (
        <Collapse
          ghost
          items={[
            {
              key: 'previous',
              label: t('inspection.workflow.previousPlans'),
              children: <InspectionTaskTable rows={query.data} />
            }
          ]}
        />
      ) : null}
    </OperationalPage>
  );
}

function InspectionTaskTable({
  rows
}: {
  rows: Array<{ id: number; name: string; targetUrl: string; planVersion: number; updatedAt: number }>;
}) {
  const { t } = useTranslation();
  return (
    <Table
      rowKey="id"
      size="small"
      scroll={{ x: 600 }}
      pagination={{ pageSize: INSPECTION_CATALOG_PAGE_SIZE, showSizeChanger: false, hideOnSinglePage: true }}
      dataSource={rows}
      columns={[
        {
          title: t('inspection.task'),
          dataIndex: 'name',
          render: (name: string, row) => <Link to={buildInspectionDetailPath(row.id)}>{name}</Link>
        },
        { title: t('inspection.target'), dataIndex: 'targetUrl' },
        {
          title: t('inspection.planVersion', { defaultValue: 'Version' }),
          dataIndex: 'planVersion',
          render: (version: number) => <Tag>v{version}</Tag>
        },
        { title: t('inspection.updated'), dataIndex: 'updatedAt', render: formatUpdated }
      ]}
    />
  );
}

function formatUpdated(value: number | string | null) {
  return value == null ? '—' : new Date(value).toLocaleString();
}
