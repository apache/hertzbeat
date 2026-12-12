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
import { Tag } from 'antd';
import type { TFunction } from 'i18next';
import { Link } from 'react-router-dom';
import { buildInspectionWorkflowEditPath } from '@/shared/navigation/app-paths';
import type { WorkflowCatalogItem } from '../model/workflow-contract';
import { executionState, executionTime } from '../model/workflow-presentation';

function scheduleKey(row: WorkflowCatalogItem, dispatch: boolean) {
  if (!row.schedule?.enabled) return 'inspection.catalog.scheduleOff';
  return dispatch ? 'inspection.catalog.interval' : 'inspection.catalog.dispatchOff';
}

type CellProps = { row: WorkflowCatalogItem; t: TFunction; locale: string; dispatch: boolean };
export function CatalogName({ row, t }: CellProps) {
  return (
    <>
      <Link to={buildInspectionWorkflowEditPath(row.id)}>{row.name}</Link>
      <div className="inspection-catalog__metadata">
        {t('inspection.workflow.draftVersion', { version: row.draftVersion })}
        {row.publishedVersion > 0 && (
          <> · {t('inspection.catalog.publishedVersion', { version: row.publishedVersion })}</>
        )}
      </div>
    </>
  );
}
export function CatalogScope({ row, t }: CellProps) {
  return (
    <>
      {row.scope.origins.map(origin => (
        <div key={origin} className="inspection-catalog__origin">
          {origin}
        </div>
      ))}
      {row.scope.references > 0 && <div>{t('inspection.catalog.references', { count: row.scope.references })}</div>}
      {!row.scope.origins.length && !row.scope.references && (
        <span className="inspection-catalog__metadata">{t('inspection.catalog.flowScope')}</span>
      )}
    </>
  );
}
export function CatalogRecent({ row, t, locale }: CellProps) {
  return row.recentRun ? (
    <>
      <Tag>{executionState(t, row.recentRun.status)}</Tag>
      <div className="inspection-catalog__outcome" data-outcome={row.recentRun.checkOutcome}>
        {t(`inspection.catalog.checks.${row.recentRun.checkOutcome}`)}
      </div>
      <time className="inspection-catalog__metadata">{executionTime(locale, row.recentRun.createdAt)}</time>
    </>
  ) : (
    <span className="inspection-catalog__metadata">{t('inspection.catalog.neverRun')}</span>
  );
}
export function CatalogSchedule({ row, t, locale, dispatch }: CellProps) {
  return (
    <>
      {t(scheduleKey(row, dispatch), { seconds: (row.schedule?.intervalMs ?? 0) / 1000 })}
      {row.schedule?.enabled && dispatch && row.schedule.nextFireAt != null && (
        <div className="inspection-catalog__metadata">{executionTime(locale, row.schedule.nextFireAt)}</div>
      )}
    </>
  );
}
export function CatalogActions({ row, t }: CellProps) {
  return (
    <div className="inspection-catalog__actions">
      <Link to={buildInspectionWorkflowEditPath(row.id)}>{t('common.edit')}</Link>
      {row.recentRun && (
        <Link to={`${buildInspectionWorkflowEditPath(row.id)}?run=${encodeURIComponent(row.recentRun.id)}`}>
          {t('inspection.catalog.viewResult')}
        </Link>
      )}
    </div>
  );
}
