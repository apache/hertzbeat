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

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { useLocation, useNavigate } from 'react-router-dom';
import { loadDependencyResources } from '../api/service-dependency-trends';
import { classifyTopologyError } from '../api/topology-api';
import { dependencyCall, type ResourceSort } from '../model/dependency-trend';
import type { ServiceTrendScope } from '../model/service-trend';
import type { TopologyNode } from '../model/topology-contract';
import { useCallViewer } from './use-call-viewer';
import { topologyQueryKeys } from './topology-query-keys';

const locationState = z.record(z.string(), z.unknown()).catch({});
const positionSchema = z.object({
  identity: z.string(),
  sort: z.enum(['requests', 'errors', 'latency', 'errorRate', 'p50', 'p99']),
  page: z.number().int().nonnegative(),
  expanded: z.boolean(),
  search: z.string().max(128),
  groupBy: z.enum(['resource', 'operation'])
});
const initial = { sort: 'errors', page: 0, expanded: false, search: '', groupBy: 'resource' } as const;

export function useDependencyResources(scope: ServiceTrendScope, target: TopologyNode) {
  const viewer = useCallViewer();
  const location = useLocation();
  const navigate = useNavigate();
  const call = dependencyCall(scope.source, target);
  const identity = JSON.stringify([viewer[0], viewer[1], call, scope.window.from, scope.window.to, scope.hideInternal]);
  const state = locationState.parse(location.state as unknown);
  const saved = positionSchema.safeParse(state.dependencyResources);
  const position = saved.success && saved.data.identity === identity ? saved.data : initial;
  const { sort, page, expanded, search, groupBy } = position;
  const request = {
    call,
    start: scope.window.from,
    end: scope.window.to,
    hideInternal: scope.hideInternal !== false,
    sort,
    page,
    groupBy,
    search
  };
  const result = useQuery({
    queryKey: topologyQueryKeys.resources(request, viewer),
    queryFn: ({ signal }) => loadDependencyResources(request, signal),
    retry: false
  });
  function change(next: Partial<Omit<z.output<typeof positionSchema>, 'identity'>>) {
    void navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      {
        replace: true,
        preventScrollReset: true,
        state: { ...state, dependencyResources: { ...position, ...next, identity } }
      }
    );
  }
  return {
    data: result.data,
    failure: result.error ? classifyTopologyError(result.error).kind : undefined,
    sort,
    page,
    expanded,
    search,
    groupBy,
    change,
    select: (sort: ResourceSort, page: number) => change({ sort, page })
  };
}
