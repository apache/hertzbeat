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

import { skipToken, useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate, type SetURLSearchParams } from 'react-router-dom';
import { useOwnedSearchParams } from '@/shared/navigation/use-owned-search-params';
import { hasFixedServiceMapWindow } from '@/shared/navigation/service-map-history';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import { directoryFromMap } from '../navigation/service-directory-navigation';

import { useSession } from '@/core/auth/session-context';
import { applicationRoutePaths, entityRoutePaths } from '@/shared/navigation/app-paths';

import { classifyTopologyError, loadTopologyGraph } from '../api/topology-api';
import {
  changeTopologyPage,
  changeTopologyScope,
  hasTopologyScopeRestrictions,
  parseTopologyQuery,
  writeTopologyQuery,
  writeTopologySelection,
  type TopologyFailure,
  type TopologyQuery,
  type TopologyScopePatch
} from '../model/topology-model';
import type { TopologyPageController, TopologyPageEvidence, TopologyPageState } from '../model/topology-page-contract';
import { type TopologyInteraction, type TopologyPresentation } from '../model/topology-view-model';
import { buildTopologyEntityPath, buildTopologySignalPath } from '../model/topology-navigation-model';
import { useSettledTopologyGraph, useTopologyRequest, type ControllerOptions } from './use-topology-request';
import { useRouteSelection } from './use-topology-route-selection';
import { useTopologyInteraction } from './use-topology-interaction';

const invalidQueryKey = ['topology', 'invalid'] as const;

function useTopologyRoute() {
  const location = useCatalogLocation();
  const [params, writeParams] = useOwnedSearchParams();
  const setParams = useCallback<SetURLSearchParams>(
    (next, options) => {
      writeParams(next, { ...options, state: location.state });
    },
    [writeParams, location.state]
  );
  return { location, params, setParams };
}

export function useTopologyPageController(options: ControllerOptions = {}): TopologyPageController {
  const navigate = useNavigate();
  const { viewer, canSaveDashboard } = useTopologyViewer();
  const { location, params, setParams } = useTopologyRoute();
  const request = useTopologyRequest(params, options, viewer);
  const semanticScope = request?.semanticScope ?? 'invalid';
  const result = useQuery({
    queryKey: request?.key ?? invalidQueryKey,
    queryFn: request ? ({ signal }) => loadTopologyGraph(request.query, signal) : skipToken,
    retry: false,
    staleTime: 0
  });
  const failure = result.error ? classifyTopologyError(result.error) : undefined;
  const presentation = useSettledTopologyGraph(request, result.data, result.isFetching, failure?.kind);
  const { routeSelection, updateSelection } = useRouteSelection(params, setParams);
  const interaction = useTopologyInteraction(semanticScope, presentation, routeSelection.selection, updateSelection);
  return {
    state: {
      ...topologyPageState(request?.query, presentation, interaction.interaction, result.isFetching, failure),
      fixedMapWindow: hasFixedServiceMapWindow(params),
      directory:
        request && directoryFromMap(request.query, interaction.interaction.selected, location.state?.serviceListSearch),
      canSaveDashboard
    },
    actions: {
      ...interaction.actions,
      configureTelemetry: () => void navigate(applicationRoutePaths.instrumentation),
      discoverResources: () => void navigate(entityRoutePaths.discovery),
      openEntity: entityId =>
        void navigate(buildTopologyEntityPath(entityId, `${location.pathname}${location.search}`)),
      querySignals: (node, window, signal) => {
        const path = buildTopologySignalPath(node, window, request?.query.timeZone, signal);
        if (path) void navigate(path);
      },
      changeScope: (patch: TopologyScopePatch) => {
        const focus = withSelectedCenter(patch, interaction.interaction, presentation);
        const selection = focus.centerNodeId
          ? { kind: 'node' as const, nodeId: focus.centerNodeId }
          : focus.window
            ? routeSelection.selection
            : undefined;
        updateRouteQuery(params, setParams, query => changeTopologyScope(query, focus), selection);
      },
      changePage: (pageIndex: number, pageSize: number) => {
        updateRouteQuery(
          params,
          setParams,
          query => changeTopologyPage(query, pageIndex, pageSize),
          routeSelection.selection
        );
      },
      refresh: () => {
        if (request) void result.refetch();
      }
    }
  };
}

function updateRouteQuery(
  params: URLSearchParams,
  setParams: ReturnType<typeof useOwnedSearchParams>[1],
  update: (query: TopologyQuery) => TopologyQuery,
  selection?: TopologyInteraction['selected']
) {
  try {
    const queryParams = writeTopologyQuery(update(parseTopologyQuery(params)));
    const next = selection ? writeTopologySelection(queryParams, selection) : queryParams;
    setParams(next);
  } catch {
    // Invalid URL evidence stays visible until the operator corrects the address.
  }
}

function withSelectedCenter(
  patch: TopologyScopePatch,
  interaction: TopologyInteraction,
  presentation?: TopologyPresentation
) {
  const selected = interaction.selected;
  if (selected.kind !== 'node' || !patch.centerService || patch.centerNodeId) return patch;
  const node = presentation?.graph.nodes.find(candidate => candidate.id === selected.nodeId);
  if (!node || node.entityType !== 'service' || (node.observation?.name ?? node.entityName) !== patch.centerService)
    return patch;
  if (patch.centerNamespace !== undefined && patch.centerNamespace !== node.namespace) return patch;
  return { ...patch, centerNodeId: node.id, centerNamespace: node.namespace };
}

function topologyPageState(
  query: TopologyQuery | undefined,
  presentation: TopologyPresentation | undefined,
  interaction: TopologyInteraction,
  fetching: boolean,
  failure: TopologyFailure | undefined
): TopologyPageState {
  return {
    ...(query ? { query } : {}),
    evidence: resolveTopologyEvidence(query, failure, presentation),
    interaction,
    refreshing: fetching && presentation !== undefined,
    ...(failure && presentation ? { refreshFailure: failure } : {})
  };
}

function resolveTopologyEvidence(
  query: TopologyQuery | undefined,
  failure: TopologyFailure | undefined,
  presentation: TopologyPresentation | undefined
): TopologyPageEvidence {
  if (!query) return { kind: 'contract' };
  if (presentation) {
    const empty = presentation.graph.nodes.length === 0 && presentation.graph.edges.length === 0;
    if (empty && !presentation.summary.partial) {
      return { kind: 'empty', scope: hasTopologyScopeRestrictions(query) ? 'filtered' : 'global', presentation };
    }
    return { kind: 'ready', presentation };
  }
  if (failure) return { kind: failure.kind };
  return { kind: 'loading' };
}

function useTopologyViewer() {
  const { session } = useSession();
  const canSaveDashboard = Boolean(
    session?.authenticated && session.roles.some(role => role === 'ADMIN' || role === 'USER')
  );
  const viewer = JSON.stringify([session?.workspaceId, session?.username, session?.roles]);
  return { viewer, canSaveDashboard };
}
