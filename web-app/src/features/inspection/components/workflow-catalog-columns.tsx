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
import { Button } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { TFunction } from 'i18next';
import type { WorkflowCatalogItem } from '../model/workflow-contract';
import { CatalogName, CatalogScope, CatalogRecent, CatalogSchedule, CatalogActions } from './workflow-catalog-cells';

export function workflowCatalogColumns(
  t: TFunction,
  locale: string,
  dispatch: boolean
): ColumnsType<WorkflowCatalogItem> {
  return [
    {
      title: t('inspection.task'),
      key: 'name',
      width: 260,
      render: (_, row) => <CatalogName row={row} t={t} locale={locale} dispatch={dispatch} />
    },
    {
      title: t('inspection.catalog.scope'),
      key: 'scope',
      width: 190,
      render: (_, row) => <CatalogScope row={row} t={t} locale={locale} dispatch={dispatch} />
    },
    {
      title: t('inspection.catalog.recentRun'),
      key: 'recent',
      width: 220,
      render: (_, row) => <CatalogRecent row={row} t={t} locale={locale} dispatch={dispatch} />
    },
    {
      title: t('inspection.catalog.schedule'),
      key: 'schedule',
      width: 150,
      render: (_, row) => <CatalogSchedule row={row} t={t} locale={locale} dispatch={dispatch} />
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 120,
      render: (_, row) => <CatalogActions row={row} t={t} locale={locale} dispatch={dispatch} />
    }
  ];
}

export function maintenanceColumn(
  t: TFunction,
  manage: (id: string) => void
): ColumnsType<WorkflowCatalogItem>[number] {
  return {
    key: 'maintenance',
    title: t('inspection.maintenance.title'),
    width: 140,
    render: (_, row) => (
      <Button type="link" onClick={() => manage(row.id)}>
        {t('inspection.maintenance.title')}
      </Button>
    )
  };
}
