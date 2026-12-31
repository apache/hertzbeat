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
import { ServiceHealthCell } from './service-health-cell';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceColumn } from './service-directory-table';
import type { TFunction } from 'i18next';
import { serviceSortKeys, type ServicePerformanceRow } from '../model/service-performance-model';
import { registeredEnvironment, type ServicesActions } from '../model/services-model';
import styles from './services-view.module.css';

const sortColumns = {
  name: 'service',
  errorCount: 'errors',
  errorRate: 'rate',
  requestCount: 'requests',
  latencyP95Ms: 'latency'
} satisfies Record<(typeof serviceSortKeys)[number], string>;

export function performanceSortKey(columnKey: unknown) {
  return serviceSortKeys.find(sort => sortColumns[sort] === columnKey);
}

export function performanceColumns(
  t: TFunction,
  actions: ServicesActions,
  compact: boolean,
  query: ServicesQuery
): ServiceColumn<ServicePerformanceRow>[] {
  const columns: ServiceColumn<ServicePerformanceRow>[] = [
    {
      title: t('services.service'),
      key: 'service',
      ...(compact ? { width: '62%' } : { fixed: 'left' as const }),
      render: (_, row) => performanceIdentity(row, t, actions, compact)
    },
    {
      title: t('services.environment'),
      key: 'env',
      width: 126,
      render: (_, row) => registeredEnvironment(t, row.identity, row.entity.environment)
    },
    ...metricColumns(t),
    {
      title: t('serviceMap.health'),
      key: 'health',
      width: 144,
      render: (_, row) => <ServiceHealthCell row={row} query={query} open={actions.open} />
    },
    {
      title: t('services.dataState'),
      key: 'state',
      width: 166,
      render: (_, row) => t(`services.observation.${row.state}`)
    }
  ];
  const sort = query.sort ?? 'errorCount';
  for (const column of columns) {
    const key = performanceSortKey(column.key);
    if (!key) continue;
    column.sorter = true;
    column.sortDirections = ['descend', 'ascend', 'descend'];
    column.sortOrder = sort === key ? (query.order === 'asc' ? 'ascend' : 'descend') : null;
  }
  return compact ? compactRanking(columns, sort) : columns;
}

function metricColumns(t: TFunction): ServiceColumn<ServicePerformanceRow>[] {
  return [
    {
      title: t('services.requests'),
      key: 'requests',
      width: 168,
      align: 'right',
      render: (_, row) => performanceValue(row.summary?.requestCount, t)
    },
    {
      title: t('services.errorRequests'),
      key: 'errors',
      width: 128,
      align: 'right',
      render: (_, row) => performanceValue(row.summary?.errorCount, t)
    },
    {
      title: t('services.errorRate'),
      key: 'rate',
      width: 108,
      align: 'right',
      render: (_, row) => performanceValue(row.summary ? row.summary.errorRate * 100 : null, t, '%')
    },
    {
      title: t('services.latencyP95'),
      key: 'latency',
      width: 112,
      align: 'right',
      render: (_, row) => performanceValue(row.summary?.latencyP95Ms, t, ' ms')
    }
  ];
}

function compactRanking(
  columns: ServiceColumn<ServicePerformanceRow>[],
  sort: string
): ServiceColumn<ServicePerformanceRow>[] {
  const metric = serviceSortKeys.find(key => key === sort && key !== 'name');
  const selected = sortColumns[metric ?? 'errorCount'];
  return columns
    .filter(column => column.key === 'service' || column.key === selected)
    .map(column => (column.key === 'service' ? column : { ...column, width: '38%' }));
}

export const performanceValue = (number: number | null | undefined, t: TFunction, suffix = '') =>
  number == null ? (
    <span role="img" aria-label={t('services.unknown')} title={t('services.unknown')}>
      —
    </span>
  ) : (
    `${number.toLocaleString(undefined, { maximumFractionDigits: 2 })}${suffix}`
  );

function performanceIdentity(row: ServicePerformanceRow, t: TFunction, actions: ServicesActions, compact: boolean) {
  const name = row.identity?.serviceName ?? row.entity.name;
  const alias = row.entity.displayName ?? row.entity.name;
  return (
    <>
      <Button
        type="link"
        className={styles.serviceLink ?? ''}
        data-service-id={row.entity.id}
        onClick={() => actions.select(row.entity.id, row.identity ?? undefined)}
      >
        {name}
      </Button>
      {alias !== name && <span className={styles.serviceAlias}>{alias}</span>}
      {row.identity?.serviceNamespace && (
        <span className={styles.serviceAlias} title={t('services.namespace')}>
          {row.identity.serviceNamespace}
        </span>
      )}
      {compact && (
        <>
          <span className={styles.serviceAlias}>{registeredEnvironment(t, row.identity, row.entity.environment)}</span>
          <span className={styles.serviceAlias}>{t(`services.observation.${row.state}`)}</span>
        </>
      )}
    </>
  );
}
