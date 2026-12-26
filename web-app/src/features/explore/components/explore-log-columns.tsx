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

import { ArrowLeftOutlined, ArrowRightOutlined, CloseOutlined } from '@ant-design/icons';
import { Button, Input, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_LOG_COLUMNS,
  logColumnId,
  logColumnLabel,
  type LogColumn,
  type LogColumnControls
} from '../model/explore-log-columns';
import { MIN_LOG_COLUMN_WIDTH, MAX_LOG_COLUMN_WIDTH } from '@/platform/perses';
import { visibleColumnOrder } from './explore-log-column-order';
import { columnReorderHandlers } from './explore-log-column-mutations';
import { ExploreLogOrderHeader } from './explore-log-order';
import type { LogDisplaySelection } from './explore-log-display-selection';
import { appliedLogColumnSort, type LogSortControls } from '../model/explore-log-order';
import type { LogExploreQuery } from '../model/explore-query';
import styles from './explore-log-columns.module.css';

type Props = {
  query?: LogExploreQuery | undefined;
  logOrder?: LogSortControls | undefined;
  display?: LogDisplaySelection | undefined;
  controls: LogColumnControls;
  availableColumns?: LogColumn[] | undefined;
};

export function ExploreLogColumns({ controls, query, logOrder, display, availableColumns = [] }: Props) {
  const { t } = useTranslation();
  const { columns, onColumnsChange } = controls;
  const visible = visibleColumnOrder(columns, display);

  const selectedIds = new Set(columns.map(logColumnId));
  const available = new Map([...availableColumns, ...columns].map(column => [logColumnId(column), column]));
  const optionColumns = [...available.values()].filter(
    column => column.kind !== 'message' && column.kind !== 'time' && !selectedIds.has(logColumnId(column))
  );
  const options = optionColumns.map(column => ({ value: logColumnId(column), label: logColumnLabel(column, t) }));
  const addColumn = (id: string) => {
    const column = available.get(id);
    if (column && columns.length < MAX_LOG_COLUMNS) onColumnsChange([...columns, column]);
  };

  return (
    <div className={styles.options} role="group" aria-label={t('explore.logColumns.title')}>
      <h4>{t('explore.logColumns.title')}</h4>
      <Select
        className={styles.addColumn ?? ''}
        aria-label={t('explore.logColumns.addColumn')}
        placeholder={t('explore.logColumns.addColumn')}
        showSearch
        optionFilterProp="label"
        options={options}
        value={null}
        disabled={columns.length >= MAX_LOG_COLUMNS || !options.length}
        notFoundContent={t('explore.logColumns.noMatches')}
        onChange={addColumn}
      />
      <div className={styles.list}>
        {visible.map((column, index) => (
          <ColumnRow
            key={logColumnId(column)}
            {...{ column, index, controls, logOrder, display, query }}
            last={index === visible.length - 1}
          />
        ))}
      </div>
    </div>
  );
}

function ColumnRow({
  column,
  index,
  last,
  controls,
  logOrder,
  display,
  query
}: Omit<Props, 'availableColumns'> & { column: LogColumn; index: number; last: boolean }) {
  const { t } = useTranslation();
  const { columns, onColumnsChange } = controls;
  const moves = columnReorderHandlers(controls, display);
  const id = logColumnId(column);
  const label = logColumnLabel(column, t, display?.standardizeHeaders);
  return (
    <div className={styles.row}>
      <span className={styles.columnLabel}>
        {query && logOrder ? (
          <ExploreLogOrderHeader
            column={column}
            controls={logOrder}
            t={t}
            live={query.live ?? false}
            labelOverride={label}
            direction={appliedLogColumnSort(column, query)}
          />
        ) : (
          label
        )}
      </span>
      <ColumnWidth column={column} label={label} controls={controls} />
      <Button
        type="text"
        size="small"
        icon={<ArrowLeftOutlined />}
        disabled={index === 0}
        aria-label={t('explore.logColumns.moveLeft', { field: label })}
        onClick={() => moves.onColumnMove?.(id, 'left')}
      />
      <Button
        type="text"
        size="small"
        icon={<ArrowRightOutlined />}
        disabled={last}
        aria-label={t('explore.logColumns.moveRight', { field: label })}
        onClick={() => moves.onColumnMove?.(id, 'right')}
      />
      {column.kind !== 'time' && column.kind !== 'message' && (
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          aria-label={t('explore.logColumns.remove', { field: label })}
          onClick={() => onColumnsChange(columns.filter(c => logColumnId(c) !== id))}
        />
      )}
    </div>
  );
}

function ColumnWidth({
  column,
  label,
  controls: { columns, onColumnsChange }
}: {
  column: LogColumn;
  label: string;
  controls: LogColumnControls;
}) {
  const { t } = useTranslation();
  const id = logColumnId(column);
  const [draft, setDraft] = useState<string>();
  function commit(input: HTMLInputElement) {
    if (input.validity.valid) {
      const width = input.value === '' ? undefined : input.valueAsNumber;
      if (width !== column.width) onColumnsChange(columns.map(c => (logColumnId(c) === id ? { ...c, width } : c)));
    }
    setDraft(undefined);
  }
  return (
    <Input
      size="small"
      className={styles.width}
      type="number"
      inputMode="numeric"
      min={MIN_LOG_COLUMN_WIDTH}
      max={MAX_LOG_COLUMN_WIDTH}
      value={draft ?? column.width ?? ''}
      placeholder={t('explore.metricChart.auto')}
      aria-label={t('explore.logColumns.width', { field: label })}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => commit(event.currentTarget)}
      onKeyDown={event => {
        if (event.key === 'Escape' && draft !== undefined) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(undefined);
          return;
        }
        if (event.key !== 'Enter') return;
        event.preventDefault();
        commit(event.currentTarget);
      }}
    />
  );
}
