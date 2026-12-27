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

import { Button, Select } from 'antd';
import type { PropsWithChildren } from 'react';
import { ServiceDirectoryTable } from './service-directory-table';
import { useNarrowServiceTable, type ServiceTableLayout } from './use-service-table-layout';
import { useTranslation } from 'react-i18next';
import { OperationalStatePanel } from '@/shared/operational-page';
import { serviceSortKeys, type ServicePerformancePage } from '../model/service-performance-model';
import type { ServicesViewProps } from '../model/services-model';
import { performanceColumns, performanceSortKey } from './service-performance-columns';
import styles from './services-view.module.css';
type DirectoryProps = ServicesViewProps & { layout: ServiceTableLayout };
function performanceState(state: ServicesViewProps['state']) {
  const read = state.performance;
  const page = read?.kind === 'ready' ? read.data : undefined;
  const kind = !state.validWindow ? 'invalid' : (page?.state ?? read?.kind ?? 'loading');
  return { page, kind };
}

export function ServicePerformanceDirectory({ state, actions, layout }: DirectoryProps) {
  const { t } = useTranslation();
  const narrow = useNarrowServiceTable();
  const { allColumns, setAllColumns } = layout;
  const { page, kind } = performanceState(state);
  return (
    <>
      <PerformanceToolbar state={state} actions={actions} total={kind === 'ready' ? page?.totalElements : undefined}>
        {narrow && kind === 'ready' && Boolean(page?.content.length) && (
          <Button aria-pressed={allColumns} onClick={() => setAllColumns(shown => !shown)}>
            {t(allColumns ? 'services.compactColumns' : 'services.showAllColumns')}
          </Button>
        )}
      </PerformanceToolbar>
      <div className={kind === 'loading' ? styles.pendingPerformance : undefined}>
        <PerformanceContent
          layout={layout}
          compact={narrow && !allColumns}
          state={state}
          actions={actions}
          kind={kind}
          page={page}
        />
      </div>
    </>
  );
}
function PerformanceContent({
  state,
  actions,
  kind,
  page,
  layout,
  compact
}: DirectoryProps & { compact: boolean; kind: string; page: ServicePerformancePage | undefined }) {
  if (kind !== 'ready' || !page) return <PerformanceState kind={kind} actions={actions} />;
  if (!page.content.length)
    return <ServiceDirectoryEmpty state={state} actions={actions} total={page.totalElements ?? 0} />;
  return <PerformanceResults compact={compact} layout={layout} state={state} actions={actions} page={page} />;
}
function PerformanceResults({
  state,
  actions,
  page,
  layout,
  compact
}: DirectoryProps & { page: ServicePerformancePage; compact: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <ServiceDirectoryTable
        layout={layout}
        compact={compact}
        rowKey={row => row.entity.id}
        columns={performanceColumns(t, actions, compact, state.query)}
        dataSource={page.content}
        onChange={(_, __, sorter, { action }) => {
          if (action !== 'sort' || Array.isArray(sorter)) return;
          const sort = performanceSortKey(sorter.columnKey);
          if (sort && sorter.order) actions.directoryQuery({ sort, order: sorter.order === 'ascend' ? 'asc' : 'desc' });
        }}
        pagination={{
          current: page.pageIndex + 1,
          pageSize: 10,
          total: page.totalElements ?? 0,
          showSizeChanger: false,
          onChange: index => actions.page(index - 1)
        }}
      />
    </>
  );
}
function PerformanceToolbar({
  state,
  actions,
  total,
  children
}: PropsWithChildren<ServicesViewProps & { total: number | null | undefined }>) {
  const { t } = useTranslation();
  return (
    <>
      <p className={styles.note}>{t('services.performanceScope')}</p>
      <div className={styles.performanceControls}>
        <span>{total == null ? t('services.directory') : t('services.resultCount', { count: total })}</span>
        {children}
        <label>
          {t('services.sort')}
          <Select
            aria-label={t('services.sort')}
            value={state.query.sort ?? 'errorCount'}
            options={serviceSortKeys.map(value => ({ value, label: t(`services.sortKeys.${value}`) }))}
            onChange={sort => actions.directoryQuery({ sort })}
          />
        </label>
        <Select
          aria-label={t('services.order')}
          value={state.query.order ?? 'desc'}
          options={(['desc', 'asc'] as const).map(value => ({ value, label: t(`services.${value}`) }))}
          onChange={order => actions.directoryQuery({ order })}
        />
      </div>
    </>
  );
}
function PerformanceState({ kind, actions }: { kind: string; actions: ServicesViewProps['actions'] }) {
  const { t } = useTranslation();
  if (kind === 'loading')
    return <OperationalStatePanel presentation="quiet" kind="loading" title={t('services.state.loading')} />;
  return (
    <OperationalStatePanel
      presentation="quiet"
      kind={kind === 'permission' ? 'permission' : 'error'}
      title={t(
        kind === 'scope_too_large'
          ? 'services.scopeTooLarge'
          : kind === 'unavailable'
            ? 'services.performanceUnavailable'
            : `services.state.${kind}`
      )}
      description={t(kind === 'scope_too_large' ? 'services.narrowScope' : 'services.noRanking')}
      action={
        <>
          <Button onClick={actions.refresh}>{t('common.retry')}</Button>
          <Button onClick={() => actions.directoryQuery({ view: 'registered', sort: undefined, order: undefined })}>
            {t('services.registered')}
          </Button>
        </>
      }
    />
  );
}
export function ServiceDirectoryEmpty({ state, actions, total }: ServicesViewProps & { total: number }) {
  const { t } = useTranslation();
  const outOfRange = total > 0;
  const filtered = Boolean(state.query.search || state.query.environmentFilter);
  return (
    <OperationalStatePanel
      presentation="quiet"
      kind="empty"
      title={t(outOfRange ? 'services.pageEmpty' : 'services.empty')}
      description={t('services.unresolved')}
      action={
        outOfRange ? (
          <Button onClick={() => actions.page(0)}>{t('services.firstPage')}</Button>
        ) : filtered ? (
          <Button onClick={() => actions.directoryQuery({ search: '', environmentFilter: '' })}>
            {t('services.clearFilters')}
          </Button>
        ) : undefined
      }
    />
  );
}
