/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { ServiceMapPanelScope } from '@/shared/navigation/service-map-panel';
import type { ExactTimeWindow } from '@/shared/query-context';
import { loadTopologyGraph, classifyTopologyError } from '../api/topology-api';
import { buildTopologyPresentation } from '../model/topology-view-model';
import { combinedTopologyPages, nextMapPage, type RelationPage } from '../model/service-relation-pages';
import { topologyQueryKeys } from './topology-query-keys';

const firstPage: RelationPage = { index: 0 };

export function useEmbeddedServiceMap(scope: ServiceMapPanelScope, window: ExactTimeWindow, revision: number) {
  const query = { ...scope, window, depth: scope.depth ?? 1, pageIndex: 0, pageSize: scope.pageSize ?? 25 } as const;
  const result = useInfiniteQuery({
    queryKey: topologyQueryKeys.panelGraph(query, revision),
    initialPageParam: firstPage,
    queryFn: ({ signal, pageParam }) =>
      loadTopologyGraph(
        { ...query, pageIndex: pageParam.index, ...(pageParam.after && { after: pageParam.after }) },
        signal,
        'map'
      ),
    getNextPageParam: (last, _pages, _cursor, cursors) => nextMapPage(last, cursors),
    retry: false
  });
  const pages = result.data?.pages;
  const graph = useMemo(
    () => (pages?.length ? buildTopologyPresentation(combinedTopologyPages(pages)) : undefined),
    [pages]
  );
  return {
    graph,
    loading: result.isFetching,
    refresh: result.refetch,
    failure: result.error ? classifyTopologyError(result.error).kind : undefined,
    moreRelations: result.hasNextPage
      ? () => {
          if (!result.isFetching) void result.fetchNextPage({ cancelRefetch: false });
        }
      : undefined
  };
}
