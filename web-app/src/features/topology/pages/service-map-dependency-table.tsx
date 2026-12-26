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

import { Pagination } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { authoritativePageIndexCorrection } from '@/shared/pagination';
import { InspectorSection, type NodeInspectorSelection } from '../components/topology-inspector-elements';
import { writeTopologyQuery, writeTopologySelection, type TopologyQuery } from '../model/topology-model';
import { dependencyPageSize, type DependencyTableProps } from '../model/dependency-trend';
import { useDependencyTrends } from '../controller/use-dependency-trends';
import { ServiceMapDependencyTable } from '../components/service-map-dependency-table';

function ObservedDependencyTable(props: DependencyTableProps) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const total = props.rows.length;
  const current = authoritativePageIndexCorrection(page, Math.ceil(total / dependencyPageSize)) ?? page;
  if (current !== page) setPage(current);
  const start = current * dependencyPageSize;
  const visible = { ...props, rows: props.rows.slice(start, start + dependencyPageSize) };
  const trends = useDependencyTrends(visible);
  return (
    <>
      <ServiceMapDependencyTable {...visible} {...trends} />
      {total > dependencyPageSize && (
        <nav aria-label={t('topology.detail.' + props.side, { count: total })}>
          <Pagination
            size="small"
            showLessItems
            showSizeChanger={false}
            current={current + 1}
            total={total}
            pageSize={dependencyPageSize}
            onChange={next => setPage(next - 1)}
          />
        </nav>
      )}
    </>
  );
}

export function ObservedCalls({ selected, query }: { selected: NodeInspectorSelection; query: TopologyQuery }) {
  const { t } = useTranslation();
  const params = writeTopologyQuery(query);
  const scope = new URLSearchParams(params);
  scope.delete('pageIndex');
  scope.delete('pageSize');
  return (['upstream', 'downstream'] as const).map(side => (
    <InspectorSection
      key={JSON.stringify([selected.node.id, side, scope.toString()])}
      title={t('topology.detail.' + side, { count: selected[side].length })}
    >
      <ObservedDependencyTable
        node={selected.node}
        side={side}
        partial={selected.partial}
        rows={selected[side]}
        query={query}
        link={edge =>
          applicationRoutePaths.topology +
          '?' +
          writeTopologySelection(params, { kind: 'edge', edgeId: edge.id }).toString()
        }
      />
    </InspectorSection>
  ));
}
