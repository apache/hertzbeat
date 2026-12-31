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

import { Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import type { EndpointDependency, EndpointDependencyPage } from '../model/endpoint-requests';
import type { EndpointRequestsProps, ServiceRead } from '../model/services-model';
import { EndpointSampleLink } from './endpoint-evidence-controls';
import styles from './services-view.module.css';

type Props = Pick<EndpointRequestsProps, 'state' | 'actions' | 'selection'> & {
  result: ServiceRead<EndpointDependencyPage>;
};

export function EndpointDependencyTable({ result, state, actions, selection }: Props) {
  const { t } = useTranslation();
  if (result.kind !== 'ready') return <p role="status">{t(`services.state.${result.kind}`)}</p>;
  const columns: ColumnsType<EndpointDependency> = [
    {
      title: t('services.service'),
      key: 'service',
      render: (_, row) => <DependencyService row={row} />
    },
    {
      title: t('services.operation'),
      key: 'operation',
      render: (_, row) => (
        <>
          <div>{row.resource ?? row.operation ?? t('services.unnamedOperation')}</div>
          {row.operation && row.resource && row.operation !== row.resource && (
            <small className={styles.note}>{row.operation}</small>
          )}
        </>
      )
    },
    { title: t('serviceMap.resourceMeasures.requests'), dataIndex: 'calls', align: 'right' },
    {
      title: t('services.endpointRequests.evidence'),
      dataIndex: 'evidence',
      render: (evidence: string) =>
        evidence === 'parent-span'
          ? t('services.endpointRequests.parentSpans')
          : t('serviceMap.inferred') + ' · ' + evidence
    },
    {
      title: t('serviceMap.sampleSpan'),
      key: 'sample',
      render: (_, row) => <EndpointSampleLink query={state.query} sample={row} open={actions.open} related />
    }
  ];
  return (
    <Table<EndpointDependency>
      size="small"
      pagination={false}
      scroll={{ x: 540 }}
      rowKey={row =>
        JSON.stringify([row.service, row.namespace, row.environment, row.operation, row.resource, row.evidence])
      }
      dataSource={result.data.rows}
      columns={columns}
      locale={{
        emptyText: t(
          selection.direction === 'upstream'
            ? 'services.endpointRequests.noCallers'
            : 'services.endpointRequests.noDownstream'
        )
      }}
    />
  );
}

function DependencyService({ row }: { row: EndpointDependency }) {
  const { t } = useTranslation();
  const identity = [
    row.namespace && t('explore.serviceNamespaceContext', { value: row.namespace }),
    row.environment && t('explore.environmentContext', { value: row.environment })
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <div>{row.service}</div>
      {identity && <small className={styles.note}>{identity}</small>}
    </>
  );
}
