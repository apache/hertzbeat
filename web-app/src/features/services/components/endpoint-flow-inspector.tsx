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

import { Button, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { FlowBounds, FlowFocus, FlowNode, FlowResource } from '../model/endpoint-flow';
import { EndpointSampleLink } from './endpoint-evidence-controls';
import styles from './endpoint-flow.module.css';

type Props = {
  node: FlowNode;
  resource: string | null | undefined;
  setResource: (resource: string | null | undefined) => void;
  query: ServicesQuery;
  openTrace: (path: string) => void;
  focus: (side: keyof FlowBounds, value: FlowFocus) => void;
};

export function EndpointFlowInspector({ node, query, openTrace, focus, resource, setResource }: Props) {
  const { t } = useTranslation();
  const options = [...node.resources.values()];
  const picked = resource === undefined ? undefined : node.resources.get(resource);
  const choices = picked ? [picked] : options;
  const selection = { node: node.id, service: node.at.service, ...(picked ? { resource: picked.name } : {}) };
  return (
    <section aria-label={node.at.service}>
      <h4>{[node.at.service, node.at.namespace, node.at.environment].filter(Boolean).join(' · ')}</h4>
      <Space wrap>
        {choices.some(r => r.upstream) && (
          <Button size="small" onClick={() => focus('start', selection)}>
            {t('services.endpointFlow.setStart')}
          </Button>
        )}
        {choices.some(r => r.downstream) && (
          <Button size="small" onClick={() => focus('end', selection)}>
            {t('services.endpointFlow.setEnd')}
          </Button>
        )}
      </Space>
      <FlowResourceTable
        options={options}
        picked={picked}
        setResource={setResource}
        query={query}
        openTrace={openTrace}
      />
    </section>
  );
}

function FlowResourceTable({
  options,
  picked,
  setResource,
  query,
  openTrace
}: Pick<Props, 'query' | 'openTrace'> & {
  options: FlowResource[];
  picked: FlowResource | undefined;
  setResource: (value: string | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const columns: ColumnsType<FlowResource> = [
    {
      title: t('serviceMap.resource'),
      key: 'name',
      render: (_, row) => (
        <Button
          type="link"
          className={styles.resource ?? ''}
          aria-pressed={picked === row}
          onClick={() => setResource(picked === row ? undefined : row.name)}
        >
          {row.name ?? t('services.unnamedOperation')}
        </Button>
      )
    },
    {
      title: t('services.endpointRequests.evidence'),
      dataIndex: 'evidence',
      render: (value: string) =>
        value === 'parent-span' ? t('services.endpointRequests.parentSpans') : t('serviceMap.inferred') + ' · ' + value
    },
    {
      title: t('serviceMap.sampleSpan'),
      key: 'sample',
      render: (_, row) => <EndpointSampleLink sample={row.sample} query={query} open={openTrace} related />
    }
  ];
  return (
    <Table
      size="small"
      columns={columns}
      dataSource={options}
      rowKey={row => JSON.stringify(row.name)}
      pagination={options.length > 5 ? { pageSize: 5, showSizeChanger: false } : false}
    />
  );
}
