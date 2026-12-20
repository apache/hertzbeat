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

import { Button, Segmented, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OperationalSection, OperationalStatePanel } from '@/shared/operational-page';
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceResourcePage } from '@/shared/service-catalog/service-resource-api';
import { buildResourceSamplePath } from '../model/services-navigation';
import type { EndpointViewProps } from '../model/services-model';
import { latencyCell, latencyExpansion, resourceKey, type LatencyControl } from './endpoint-latency-table';
import styles from './services-view.module.css';

type Resource = ServiceResourcePage['rows'][number];
export function ObservedServiceResources({
  state,
  actions,
  EndpointLatency,
  revision = 0
}: EndpointViewProps & { revision?: number }) {
  const { t } = useTranslation();
  const read = state.resources ?? { kind: 'idle' };
  const page = state.query.resourcePage ?? 1;
  const database = state.query.resourceView === 'database';
  const [open, setOpen] = useState<string>();
  const { latency, table } = latencyExpansion(state, EndpointLatency, revision, open, setOpen);
  return (
    <OperationalSection
      title={t('services.observedResources')}
      actions={<ResourcePopulationControl query={state.query} open={actions.open} />}
    >
      {read.kind === 'ready' ? (
        <>
          <p>{t(database ? 'services.databaseSampling' : 'services.resourceSampling')}</p>
          <Table<Resource>
            size="small"
            rowKey={resourceKey}
            columns={resourceColumns(t, state, actions, latency)}
            dataSource={read.data.rows}
            pagination={false}
            {...table}
            scroll={{ x: 460 }}
            locale={{ emptyText: t(database ? 'services.noDatabaseCalls' : 'services.noObservedResources') }}
          />
          {(page > 1 || read.data.hasNext) && (
            <Space>
              <Button type="text" size="small" disabled={page === 1} onClick={() => actions.page(page - 1)}>
                {t('serviceMap.previousResources')}
              </Button>
              <Button type="text" size="small" disabled={!read.data.hasNext} onClick={() => actions.page(page + 1)}>
                {t('serviceMap.nextResources')}
              </Button>
            </Space>
          )}
        </>
      ) : (
        <ResourceTableState readKind={read.kind} />
      )}
    </OperationalSection>
  );
}

function ResourceTableState({
  readKind
}: {
  readKind: Exclude<NonNullable<EndpointViewProps['state']['resources']>['kind'], 'ready'>;
}) {
  const { t } = useTranslation();
  const kind = readKind === 'idle' || readKind === 'missing' ? 'empty' : readKind === 'invalid' ? 'error' : readKind;
  return <OperationalStatePanel presentation="quiet" kind={kind} title={t(`services.state.${readKind}`)} />;
}

function ResourcePopulationControl({ query, open }: { query: ServicesQuery; open: (path: string) => void }) {
  const { t } = useTranslation();
  return (
    <Segmented
      aria-label={t('services.observedResources')}
      value={query.resourceView ?? 'server'}
      options={[
        { value: 'server', label: t('services.endpoints') },
        { value: 'database', label: t('services.databaseCalls') }
      ]}
      onChange={value =>
        open(
          buildServicesPath({
            ...query,
            resourcePage: undefined,
            resourceView: value === 'database' ? value : undefined
          })
        )
      }
    />
  );
}

function resourceColumns(
  t: ReturnType<typeof useTranslation>['t'],
  state: EndpointViewProps['state'],
  actions: EndpointViewProps['actions'],
  latency: LatencyControl | undefined
): ColumnsType<Resource> {
  const database = state.query.resourceView === 'database';
  const openEndpoint = database ? undefined : actions.selectEndpoint;
  const databaseColumn: ColumnsType<Resource> = database
    ? [
        {
          title: t('services.databaseTarget'),
          key: 'database',
          render: (_, row) => [row.databaseSystem, row.databaseName].filter(Boolean).join(' · ')
        }
      ]
    : [];
  return [
    ...databaseColumn,
    {
      title: t(database ? 'services.databaseOperation' : 'serviceMap.resource'),
      key: 'resource',
      render: (_, row) => {
        const label = row.resource ?? row.operation ?? t('services.unnamedOperation');
        const path = buildResourceSamplePath(state.query, row);
        return path ? (
          <Button type="link" className={styles.serviceLink ?? ''} onClick={() => actions.open(path)}>
            {label}
          </Button>
        ) : (
          label
        );
      }
    },
    {
      title: t('services.requests'),
      dataIndex: 'requests',
      align: 'right',
      render: (count: number, row) => requestCountLink(t, count, row, false, openEndpoint)
    },
    {
      title: t('services.errorRequests'),
      dataIndex: 'errors',
      align: 'right',
      render: (count: number, row) => requestCountLink(t, count, row, true, openEndpoint)
    },
    {
      title: t('services.latencyP95'),
      dataIndex: 'latencyP95Ms',
      align: 'right',
      render: (value: number | null, row) => latencyCell(value, row, t, latency)
    }
  ];
}

function requestCountLink(
  t: ReturnType<typeof useTranslation>['t'],
  count: number,
  row: Resource,
  errorsOnly: boolean,
  openEndpoint: EndpointViewProps['actions']['selectEndpoint'] | undefined
) {
  if (!count || !openEndpoint) return count;
  const label = t(errorsOnly ? 'services.errorRequests' : 'services.requests');
  const endpoint = row.resource ?? row.operation ?? t('services.unnamedOperation');
  return (
    <Button
      type="link"
      className={styles.serviceLink ?? ''}
      aria-label={`${label} · ${endpoint} · ${count.toLocaleString()}`}
      onClick={() => openEndpoint({ traceId: row.traceId, spanId: row.spanId, errorsOnly, page: 0 })}
    >
      {count}
    </Button>
  );
}
