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

import { peerBasis, type TopologyEdge, type TopologyNode } from './topology-contract';
import type { ServiceResourcePage } from '@/shared/service-catalog/service-resource-api';
import type { TopologyInspectorRelation } from './topology-inspector-model';
import type { TopologyQuery } from './topology-model';

// One visible direction page fits one GreptimeDependencyTrends.MAX_CALLS request.
export const dependencyPageSize = 32;

export type DependencyTableProps = {
  side: 'upstream' | 'downstream';
  node: TopologyNode;
  query: TopologyQuery;
  partial?: boolean;
  rows: TopologyInspectorRelation[];
  link: (edge: TopologyEdge) => string;
};
export type DependencyBucket = { start: number; requests: number; errors: number };

function endpoint(node: TopologyNode) {
  return {
    name: node.observation?.name ?? node.entityName,
    namespace: node.namespace || '',
    environment: node.environment || ''
  };
}

export function dependencyCalls({ node, side, rows }: DependencyTableProps) {
  return rows.flatMap(({ edge, counterpart }) => {
    if (!counterpart || edge.relationSource !== 'otlp-trace-call') return [];
    const [source, target] = side === 'downstream' ? [node, counterpart] : [counterpart, node];
    return [{ id: edge.id, call: dependencyCall(source, target) }];
  });
}
export function dependencyCall(source: TopologyNode, target: TopologyNode) {
  const basis = peerBasis(target);
  return {
    source: endpoint(source),
    target: endpoint(target),
    ...(basis && { peerTechnology: target.entityType, peerBasis: basis })
  };
}

export type ResourceSort = 'errors' | 'requests' | 'latency' | 'errorRate' | 'p50' | 'p99';
export type ResourceView = {
  data: ServiceResourcePage | undefined;
  sort: ResourceSort;
  page: number;
  groupBy: 'operation' | 'resource';
  failure: string | undefined;
  select: (sort: ResourceSort, page: number) => void;
};
export type ResourceRequest = {
  call: ReturnType<typeof dependencyCall>;
  start: number;
  end: number;
  hideInternal: boolean;
  page: number;
  sort: ResourceSort;
  groupBy: 'operation' | 'resource';
  search: string;
};

export type DependencyBatch = {
  start: number;
  end: number;
  hideInternal: boolean;
  calls: ReturnType<typeof dependencyCalls>[number]['call'][];
};
