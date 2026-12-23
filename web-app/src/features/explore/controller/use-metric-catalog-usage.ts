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
import { useSession } from '@/core/auth/session-context';
import { classifyExploreSignalError } from '../api/explore-api';
import { loadMetricUsage } from '../api/metric-catalog-usage-api';
import { exploreQueryKeys } from './explore-query-keys';
import type { MetricUsageKind } from '../model/metric-catalog-usage';

function useMetricUsagePages(metric: string, kind: MetricUsageKind) {
  const { session } = useSession();
  const workspace = session?.workspaceId;
  const identity = JSON.stringify([session?.username, workspace, session?.roles]);
  return useInfiniteQuery({
    queryKey: exploreQueryKeys.metricUsage(metric, kind, identity),
    queryFn: ({ pageParam, signal }) => loadMetricUsage(metric, kind, pageParam, workspace!, signal),
    initialPageParam: 0,
    getNextPageParam: result => result.nextAfter,
    enabled: Boolean(session?.authenticated && workspace),
    gcTime: 0,
    staleTime: 0,
    retry: false
  });
}

export function useMetricCatalogUsage(metric: string, kind: MetricUsageKind) {
  const page = useMetricUsagePages(metric, kind);
  const denied = page.error && classifyExploreSignalError(page.error) === 'permission';
  const current = !page.isRefetching && (!page.isError || page.isFetchNextPageError);
  const pages = current ? (page.data?.pages ?? []) : [];
  const items = pages.flatMap(batch => batch.items);
  const incomplete = pages.some(batch => batch.incomplete);
  const empty = page.isSuccess && !page.isFetching && !page.hasNextPage && !items.length && !incomplete;
  const retry = () => void (page.isFetchNextPageError ? page.fetchNextPage() : page.refetch());
  return { page, denied, items, incomplete, empty, retry };
}
