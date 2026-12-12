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
import { WorkflowMaintenance } from './workflow-maintenance';
import { InspectionDeletionJobs } from './inspection-deletion-jobs';
import { useState } from 'react';
import { Alert, Input, Table } from 'antd';
import { useTranslation } from 'react-i18next';
import { OperationalCommandBar } from '@/shared/operational-page';
import { INSPECTION_CATALOG_PAGE_SIZE } from '../model/workflow-contract';
import { useWorkflowCatalog } from '../controller/use-workflow-catalog';
import { workflowCatalogColumns, maintenanceColumn } from '../components/workflow-catalog-columns';
import type { WorkflowCatalogItem } from '../model/workflow-contract';

export function WorkflowCatalog() {
  const { t, i18n } = useTranslation();
  const [manageId, setManageId] = useState('');
  const [search, setSearch] = useState('');
  const [input, setInput] = useState('');
  const [page, setPage] = useState(1);
  const query = useWorkflowCatalog(page, search);
  const searchFor = (value: string) => {
    setPage(1);
    setSearch(value.trim());
  };
  return (
    <>
      <InspectionDeletionJobs />
      {manageId && <WorkflowMaintenance key={manageId} id={manageId} close={() => setManageId('')} />}
      <OperationalCommandBar
        primary={
          <Input.Search
            aria-label={t('inspection.workspace.search')}
            placeholder={t('inspection.workspace.search')}
            value={input}
            maxLength={100}
            allowClear
            onSearch={searchFor}
            onChange={event => {
              setInput(event.target.value);
              if (!event.target.value) searchFor('');
            }}
          />
        }
      />
      {query.isError && <Alert type="error" message={t('inspection.loadFailed')} />}
      <Table<WorkflowCatalogItem>
        rowKey="id"
        size="middle"
        loading={query.isFetching}
        dataSource={query.isError ? [] : (query.data?.catalog.items ?? [])}
        className="inspection-catalog"
        scroll={{ x: 900 }}
        pagination={{
          current: page,
          onChange: setPage,
          total: query.data?.catalog.total ?? 0,
          pageSize: INSPECTION_CATALOG_PAGE_SIZE,
          showSizeChanger: false,
          hideOnSinglePage: true
        }}
        columns={[
          ...workflowCatalogColumns(t, i18n.language, query.data?.dispatchEnabled ?? false),
          maintenanceColumn(t, setManageId)
        ]}
        locale={{
          emptyText: t(catalogEmptyKey(query.isError, search))
        }}
      />
    </>
  );
}

function catalogEmptyKey(failed: boolean, search: string) {
  if (failed) return 'inspection.loadFailed';
  return search ? 'inspection.workspace.noMatches' : 'inspection.empty';
}
