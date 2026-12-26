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

import { useTranslation } from 'react-i18next';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { InspectorSection, type NodeInspectorSelection } from '../components/topology-inspector-elements';
import { writeTopologyQuery, writeTopologySelection, type TopologyQuery } from '../model/topology-model';
import type { DependencyTableProps } from '../model/dependency-trend';
import { useDependencyTrends } from '../controller/use-dependency-trends';
import { ServiceMapDependencyTable } from '../components/service-map-dependency-table';

function ObservedDependencyTable(props: DependencyTableProps) {
  const trends = useDependencyTrends(props);
  return <ServiceMapDependencyTable {...props} {...trends} />;
}

export function ObservedCalls({ selected, query }: { selected: NodeInspectorSelection; query: TopologyQuery }) {
  const { t } = useTranslation();
  const params = writeTopologyQuery(query);
  return (['upstream', 'downstream'] as const).map(side => (
    <InspectorSection key={side} title={t('topology.detail.' + side, { count: selected[side].length })}>
      <ObservedDependencyTable
        node={selected.node}
        side={side}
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
