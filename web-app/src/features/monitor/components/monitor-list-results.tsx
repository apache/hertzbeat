/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Tag, Table, type TableProps } from 'antd';
import type { SortOrder, TableRowSelection } from 'antd/es/table/interface';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { OperationalStatePanel } from '@/shared/operational-page';
import { pageSelectionLabels, pageSelectionTitleCheckboxProps } from '@/shared/table-selection';

import { isMonitorSortField, monitorStatusCodes } from '../model/monitor-contract';
import type { MonitorListViewActions, MonitorListViewState } from '../model/monitor-list-model';
import {
  monitorStatusColor,
  monitorStatusKey,
  monitorPageSizes,
  parseMonitorTimestamp,
  type MonitorQuery
} from '../model/monitor-model';
import { isMonitorRowDisappeared, type MonitorListRow } from '../model/monitor-list-snapshot';
import { hasMonitorFilters } from '../model/monitor-query';

import { MonitorRowActions } from './monitor-list-actions';
import { monitorIdentityColumns } from './monitor-list-identity-columns';
import styles from './monitor-list-table.module.css';
import { type MonitorColumn, selectionWidth, useMonitorColumns } from './use-monitor-columns';

const disappearedRowClassName = styles.disappearedRow ?? '';
const stateTitles = {
  loading: 'monitor.loading',
  empty: 'dashboard.empty',
  'no-match': 'monitor.empty',
  unavailable: 'common.unavailable',
  error: 'common.routeError.description'
} as const;

type MonitorResultActions = Pick<
  MonitorListViewActions,
  'changePage' | 'changeSort' | 'selectIds' | 'changeApp' | 'copyInstance' | 'open' | 'run'
>;

export function MonitorListResults({
  state,
  actions
}: {
  state: Pick<MonitorListViewState, 'monitors' | 'query' | 'selectedIds' | 'operating' | 'capabilities'>;
  actions: MonitorResultActions;
}) {
  const { monitors: evidence, query, selectedIds, operating, capabilities } = state;
  const { canWrite, canDelete, canSelect } = capabilities;
  const { t } = useTranslation();
  const { setElement, columns: tableColumns } = useMonitorColumns(
    columns(t, query, actions, operating, canWrite, canDelete),
    canSelect
  );
  if (evidence.kind !== 'ready') {
    const kind = evidence.kind === 'empty' && hasMonitorFilters(query) ? 'no-match' : evidence.kind;
    const description = canWrite
      ? t('monitor.firstMonitorHint', { action: t('monitor.editor.newTitle') })
      : t('monitor.editor.permissionDescription');
    return (
      <OperationalStatePanel
        kind={kind}
        description={kind === 'empty' ? description : undefined}
        title={t(stateTitles[kind])}
        presentation={kind === 'error' || kind === 'unavailable' ? 'accent' : 'quiet'}
      />
    );
  }
  const rowSelection = monitorRowSelection(t, evidence.records, selectedIds, operating, actions.selectIds);
  const selectionProps = canSelect ? { rowSelection } : {};
  return (
    <div ref={setElement} className={styles.table}>
      <Table<MonitorListRow>
        {...selectionProps}
        rowKey="id"
        showSorterTooltip={{ target: 'sorter-icon' }}
        tableLayout="fixed"
        size="small"
        dataSource={evidence.records}
        columns={tableColumns}
        rowClassName={row => (isMonitorRowDisappeared(row) ? disappearedRowClassName : '')}
        onChange={monitorTableChange(actions.changeSort)}
        pagination={{
          responsive: true,
          current: query.pageIndex + 1,
          pageSize: query.pageSize,
          pageSizeOptions: [...monitorPageSizes],
          showSizeChanger: true,
          total: evidence.total,
          onChange: actions.changePage
        }}
      />
    </div>
  );
}

function monitorRowSelection(
  t: TFunction,
  records: readonly MonitorListRow[],
  selectedIds: number[],
  operating: boolean,
  selectIds: MonitorResultActions['selectIds']
): TableRowSelection<MonitorListRow> {
  return {
    columnWidth: selectionWidth,
    selectedRowKeys: selectedIds,
    getTitleCheckboxProps: () =>
      pageSelectionTitleCheckboxProps(
        selectedIds,
        records.filter(row => !isMonitorRowDisappeared(row)).map(record => record.id),
        pageSelectionLabels(t)
      ),
    getCheckboxProps: row => ({
      'aria-label': t('monitorActions.selectOne', { name: row.name }),
      disabled: operating || isMonitorRowDisappeared(row)
    }),
    onChange: keys => selectIds(keys.flatMap(key => (typeof key === 'number' ? [key] : [])))
  };
}

function monitorTableChange(
  changeSort: (sort: MonitorQuery['sort'], order: MonitorQuery['order']) => void
): NonNullable<TableProps<MonitorListRow>['onChange']> {
  return (_pagination, _filters, sorter, extra) => {
    if (extra.action !== 'sort') return;
    const active = Array.isArray(sorter) ? sorter.find(candidate => candidate.order) : sorter;
    const sort = isMonitorSortField(active?.field) ? active.field : null;
    const order = monitorQueryOrder(active?.order);
    if (sort && order) changeSort(sort, order);
    else changeSort(null, null);
  };
}

function columns(
  t: TFunction,
  query: MonitorQuery,
  actions: MonitorResultActions,
  operating: boolean,
  canWrite: boolean,
  canDelete: boolean
): MonitorColumn[] {
  return [
    ...monitorIdentityColumns(t, monitorTableSortOrder(query, 'name'), actions, operating),
    {
      title: t('monitor.status.label'),
      className: styles.statusCell ?? '',
      minWidth: 88,
      share: 8,
      dataIndex: 'status',
      sorter: true,
      sortOrder: monitorTableSortOrder(query, 'status'),
      render: (value: number, row) => {
        const status = isMonitorRowDisappeared(row) ? monitorStatusCodes.unavailable : value;
        return <Tag color={monitorStatusColor(status)}>{t(monitorStatusKey(status))}</Tag>;
      }
    },
    {
      title: t('monitor.updated'),
      minWidth: 145,
      share: 12,
      className: styles.updatedCell ?? '',
      dataIndex: 'gmtUpdate',
      sorter: true,
      sortOrder: monitorTableSortOrder(query, 'gmtUpdate'),
      render: (value: number | string | null | undefined, row) => formatMonitorTime(value ?? row.gmtCreate)
    },
    {
      title: t('common.actions'),
      minWidth: canWrite || canDelete ? 153 : 72,
      share: 10,
      align: 'right',
      className: styles.actionCell ?? '',
      render: (_value: unknown, row) => (
        <MonitorRowActions
          monitor={row}
          open={actions.open}
          run={actions.run}
          disabled={operating || isMonitorRowDisappeared(row)}
          canWrite={canWrite}
          canDelete={canDelete}
        />
      )
    }
  ];
}

function monitorTableSortOrder(query: MonitorQuery, field: NonNullable<MonitorQuery['sort']>): SortOrder {
  if (query.sort !== field) return null;
  if (query.order === 'asc') return 'ascend';
  if (query.order === 'desc') return 'descend';
  return null;
}

function monitorQueryOrder(order: SortOrder | undefined): MonitorQuery['order'] {
  if (order === 'ascend') return 'asc';
  if (order === 'descend') return 'desc';
  return null;
}

function formatMonitorTime(value?: number | string | null) {
  const timestamp = parseMonitorTimestamp(value);
  return timestamp === undefined
    ? '—'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'medium' }).format(timestamp);
}
