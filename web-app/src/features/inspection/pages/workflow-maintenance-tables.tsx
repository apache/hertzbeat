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
import { Alert, Button, Space, Table, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import type { useWorkflowMaintenance } from '../controller/use-workflow-maintenance';
import { canDeleteRun, HISTORY_PAGE_SIZE } from '../model/workflow-maintenance';
import { executionState, executionTime } from '../model/workflow-presentation';
type Props = { m: ReturnType<typeof useWorkflowMaintenance> };
export function MaintenanceVersions({ m }: Props) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {m.versions.isError && <Alert type="error" message={t('inspection.loadFailed')} />}
      <Table
        rowKey="reference"
        size="small"
        dataSource={m.versions.data ?? []}
        loading={m.versions.isFetching}
        columns={[
          { title: t('inspection.maintenance.version'), dataIndex: 'version' },
          {
            title: t('inspection.updated'),
            render: (_, row) => executionTime(i18n.language, row.createdAt)
          },
          {
            title: t('inspection.runOutcome'),
            render: (_, row) => (
              <Tag>{t(row.retired ? 'inspection.maintenance.retired' : 'inspection.maintenance.available')}</Tag>
            )
          },
          {
            title: t('common.actions'),
            render: (_, row) => (
              <Space>
                <Button type="link" onClick={() => m.setReference(row.reference)}>
                  {t('inspection.maintenance.viewVersion')}
                </Button>
                <Button type="link" danger disabled={row.retired} onClick={() => m.ask(row.reference)}>
                  {t('inspection.maintenance.retire')}
                </Button>
              </Space>
            )
          }
        ]}
      />
    </>
  );
}
export function MaintenanceHistory({ m }: Props) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {m.history.isError && <Alert type="error" message={t('inspection.loadFailed')} />}
      <Button danger disabled={!m.selected.length} onClick={() => m.ask('runs')}>
        {t('inspection.maintenance.deleteSelected', { count: m.selected.length })}
      </Button>
      <Table
        rowKey="id"
        size="small"
        dataSource={m.history.data?.items ?? []}
        loading={m.history.isFetching}
        pagination={{
          current: m.page,
          pageSize: HISTORY_PAGE_SIZE,
          total: m.history.data?.total ?? 0,
          onChange: m.changePage,
          showSizeChanger: false
        }}
        rowSelection={{
          selectedRowKeys: m.selected,
          onChange: keys => m.setSelected(keys.map(String)),
          getCheckboxProps: row => ({ disabled: !canDeleteRun(row) })
        }}
        columns={[
          {
            title: t('inspection.startedAt'),
            render: (_, row) => executionTime(i18n.language, row.createdAt)
          },
          { title: t('inspection.runOutcome'), render: (_, row) => executionState(t, row.status) },
          {
            title: t('common.actions'),
            render: (_, row) => (
              <Button
                type="link"
                danger
                disabled={!canDeleteRun(row)}
                onClick={() => {
                  m.setSelected([row.id]);
                  m.ask('runs');
                }}
              >
                {t('common.delete')}
              </Button>
            )
          }
        ]}
      />
    </>
  );
}
