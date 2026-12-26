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

import { scopedQueryKey } from '@/shared/query-context';

import type { DependencyBatch, ResourceRequest } from '../model/dependency-trend';
import { usesRelationBatch } from '../model/service-relation-pages';
import { parseTopologyQuery, writeTopologyQuery, type TopologyQuery } from '../model/topology-model';

const topologyRootKey = ['topology'] as const;

const contexts = [...topologyRootKey, 'service-context'] as const;

export const topologyQueryKeys = {
  all: topologyRootKey,
  context: (scope: string, viewer: readonly unknown[]) => [...contexts, viewer, scope] as const,
  objectiveMonitors: (scope: string, search: string, viewer: readonly unknown[]) =>
    [...contexts, viewer, scope, 'objective-monitors', search] as const,
  versionComparison: (
    scope: string,
    viewer: readonly unknown[],
    pair?: import('../model/service-version-comparison').VersionPair
  ) => [...contexts, viewer, scope, 'version-comparison', pair] as const,
  components: (viewer: readonly unknown[]) => [...topologyRootKey, 'public-components', viewer] as const,
  trend: (scope: string, viewer: readonly unknown[]) => [...topologyRootKey, 'service-trend', viewer, scope] as const,
  resources: (request: ResourceRequest, viewer: readonly unknown[]) =>
    [...topologyRootKey, 'dependency-resources', viewer, request] as const,
  dependencyTrends: (batch: DependencyBatch | undefined, viewer: readonly unknown[]) =>
    [...topologyRootKey, 'dependency-trends', viewer, batch] as const,
  pageGraph: (query: TopologyQuery, revision: number, viewer: string) => {
    const request = { ...query };
    if (usesRelationBatch(query)) {
      delete request.pageIndex;
      delete request.pageSize;
    }
    return [...topologyQueryKeys.graph(request, revision), 'page', viewer] as const;
  },
  panelGraph: (query: TopologyQuery, revision: number) =>
    [...topologyQueryKeys.graph(query, revision), 'panel'] as const,
  graph: (query: TopologyQuery, refreshRevision = 0) => {
    const canonical = parseTopologyQuery(writeTopologyQuery(query));
    return [
      ...scopedQueryKey(topologyRootKey, { environment: canonical.environment }, canonical.window, refreshRevision),
      {
        focusEntityId: canonical.focusEntityId,
        centerService: canonical.centerService,
        centerNamespace: canonical.centerNamespace,
        direction: canonical.direction,
        after: canonical.after,
        depth: canonical.depth,
        sourceKind: canonical.sourceKind,
        relationType: canonical.relationType,
        hideInternal: canonical.hideInternal,
        pageIndex: canonical.pageIndex,
        pageSize: canonical.pageSize
      }
    ] as const;
  }
};
