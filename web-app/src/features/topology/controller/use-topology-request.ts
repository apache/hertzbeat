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

import { useEffect, useMemo, useState } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';
import {
  serviceCallSource,
  parseTopologyQuery,
  withTopologyPageDefaults,
  writeTopologyQuery,
  type TopologyFailure,
  type TopologyQuery
} from '../model/topology-model';
import { buildTopologyPresentation, type TopologyPresentation } from '../model/topology-view-model';
import type { TopologyGraph } from '../model/topology-contract';
import { focusedServicePreview, visibleServiceCalls } from '../model/service-map-projection';
import { topologyQueryKeys } from './topology-query-keys';

export type ControllerOptions = { effectiveWindow?: ExactTimeWindow; refreshRevision?: number };
type SettledGraph = {
  semanticScope: string;
  presentation: TopologyPresentation;
  overview?: { key: string; graph: TopologyGraph };
};

export function useSettledTopologyGraph(
  request: ReturnType<typeof useTopologyRequest>,
  graph: TopologyGraph | undefined,
  fetching: boolean,
  failure: TopologyFailure['kind'] | undefined
) {
  const [settled, setSettled] = useState<SettledGraph>();
  useEffect(() => {
    if (failure !== 'permission' && (!graph || fetching || failure)) return;
    const next =
      request && graph && !failure
        ? {
            semanticScope: request.semanticScope,
            presentation: buildTopologyPresentation(visibleServiceCalls(graph, request.query)),
            ...(request.overviewKey && !request.query.centerService && !graph.partial
              ? { overview: { key: request.overviewKey, graph } }
              : {})
          }
        : undefined;
    // Retain only authorized evidence while refreshing the same scope.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettled(next);
  }, [graph, request, fetching, failure]);
  return useMemo(() => {
    if (!request || !settled || failure === 'permission') return;
    if (settled.semanticScope === request.semanticScope) return settled.presentation;
    if (failure || !settled.overview || request.overviewKey !== settled.overview.key) return;
    const preview = focusedServicePreview(settled.overview.graph, request.query);
    return preview && buildTopologyPresentation(preview);
  }, [failure, request, settled]);
}

export function useTopologyRequest(params: URLSearchParams, options: ControllerOptions, viewer: string) {
  const from = options.effectiveWindow?.from,
    to = options.effectiveWindow?.to;
  return useMemo(
    () =>
      resolveTopologyRequest(
        params,
        from !== undefined && to !== undefined ? { from, to } : undefined,
        options.refreshRevision ?? 0,
        viewer
      ),
    [params, from, to, options.refreshRevision, viewer]
  );
}

function resolveTopologyRequest(
  params: URLSearchParams,
  effectiveWindow: ExactTimeWindow | undefined,
  refreshRevision: number,
  viewer: string
) {
  try {
    const routeQuery = withTopologyPageDefaults(parseTopologyQuery(params));
    const query: TopologyQuery =
      routeQuery.window || !effectiveWindow ? routeQuery : { ...routeQuery, window: effectiveWindow };
    return {
      query,
      key: topologyQueryKeys.pageGraph(query, refreshRevision, viewer),
      overviewKey: overviewScope(query, refreshRevision, viewer),
      semanticScope: JSON.stringify([viewer, topologySemanticScope(routeQuery, effectiveWindow)])
    };
  } catch {
    return undefined;
  }
}

function overviewScope(query: TopologyQuery, revision: number, viewer: string) {
  if (!query.window || query.sourceKind !== serviceCallSource || query.focusEntityId || query.after || query.pageIndex)
    return;
  const params = writeTopologyQuery(query);
  for (const field of ['centerService', 'centerNodeId', 'centerNamespace', 'direction']) params.delete(field);
  return JSON.stringify([viewer, revision, params.toString()]);
}

function topologySemanticScope(routeQuery: TopologyQuery, effectiveWindow: ExactTimeWindow | undefined) {
  const routeScopeParams = writeTopologyQuery(routeQuery);
  // Edge pages replace one render window inside the same operator graph scope.
  routeScopeParams.delete('pageIndex');
  routeScopeParams.delete('pageSize');
  const routeScope = routeScopeParams.toString();
  const inheritedDuration =
    routeQuery.window || !effectiveWindow ? 'none' : String(effectiveWindow.to - effectiveWindow.from);
  return `${routeScope}|inheritedDuration=${inheritedDuration}`;
}
