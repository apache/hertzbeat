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

import { servicesQueryRoot as root } from '@/shared/service-catalog/service-profile';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { scopedQueryKey } from '@/shared/query-context';
export const servicesQueryKeys = {
  resources: (workspace: string, query: ServicesQuery, revision: number) =>
    scopedQueryKey(
      [...root, 'resources', workspace, query.resourceView, query.resourcePage ?? 1],
      query,
      servicesExactWindow(query),
      revision
    ),
  costConfiguration: (workspaceId: string) => [...root, 'cost-configuration', workspaceId] as const,
  insightSource: (source: string, scope: string | undefined, workspaceId: string) =>
    [...root, 'insights', source, scope, workspaceId] as const,
  costs: (scope: string | undefined, workspaceId: string) => [...root, 'costs', scope, workspaceId] as const,
  frontendActivity: (scope: string, workspaceId: string) => [...root, 'frontend-activity', scope, workspaceId] as const,
  profileInventory: (scope: string | undefined, workspaceId: string) =>
    [...root, 'profiling', 'inventory', scope, workspaceId] as const,
  profileStacks: (scope: string | undefined, workspaceId: string, type: string | undefined) =>
    [...root, 'profiling', 'stacks', scope, workspaceId, type] as const,
  retainedProfileSeries: (scope: string | undefined, workspaceId: string, type: string | undefined) =>
    [...root, 'profiling', 'retained-series', scope, workspaceId, type] as const,
  requestTime: (scope: string | undefined, revision: number) => [...root, 'request-time', scope, revision] as const,
  endpointLatency: (scope: string | undefined, revision: number) =>
    [...root, 'endpoint-latency', scope, revision] as const,
  endpointRequests: (scope: string | undefined, revision: number) =>
    [...root, 'endpoint-requests', scope, revision] as const,
  endpointDependencies: (scope: string | undefined, revision: number) =>
    [...root, 'endpoint-dependencies', scope, revision] as const,
  endpointFlow: (scope: string, revision: number) => [...root, 'endpoint-flow', scope, revision] as const,
  all: root,
  assignment: (owner: string) => [...root, 'assignment', owner] as const,
  normalization: (instance: string, generation: number) => ['services', 'normalization', instance, generation] as const,
  integrationNames: (instance: string, scope: string | undefined, page: number) =>
    [...root, 'integration-names', instance, scope, page] as const,
  integrationAssets: (instance: string, base: string, alias: string) =>
    [...root, 'integration-assets', instance, base, alias] as const,
  observation: (workspaceId: string, scope: ServicesQuery) =>
    [
      ...root,
      'observation',
      workspaceId,
      scope.serviceName,
      scope.serviceNamespace,
      scope.environment,
      servicesExactWindow(scope)
    ] as const,
  list: (query: ServicesQuery) =>
    [...root, 'list', query.search, query.environmentFilter, query.pageIndex ?? 0] as const,
  detail: (id: number) => [...root, 'detail', id] as const,
  evidence: (kind: 'red' | 'operations' | 'freshness' | 'performance', query: ServicesQuery, revision: number) =>
    scopedQueryKey(
      [...root, kind, query.search, query.environmentFilter, query.sort, query.order, query.pageIndex],
      query,
      servicesExactWindow(query),
      revision
    )
};
