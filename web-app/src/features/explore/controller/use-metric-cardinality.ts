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

import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import type { ExactTimeWindow } from '@/shared/query-context';
import { classifyExploreSignalError } from '../api/explore-api';
import { loadMetricCardinality } from '../api/metric-cardinality-api';
import type { MetricExploreQuery } from '../model/explore-query';
import { exploreQueryKeys } from './explore-query-keys';

function useCardinalityQuery(query: MetricExploreQuery, window: ExactTimeWindow) {
  const { session } = useSession();
  const workspace = session?.workspaceId;
  const enabled = Boolean(session?.authenticated && workspace && query.query);
  const identity = JSON.stringify([session?.username, workspace, session?.roles]);
  const read = useQuery({
    queryKey: exploreQueryKeys.metricCardinality(identity, query, window),
    queryFn: ({ signal }) => loadMetricCardinality(query, window, workspace!, signal),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false
  });
  return { read, enabled };
}

export function useMetricCardinality(query: MetricExploreQuery, window: ExactTimeWindow) {
  const { read, enabled } = useCardinalityQuery(query, window);
  if (!enabled) return { message: 'common.permission.roleRequiredDescription' } as const;
  if (read.isFetching || read.isPending) return { message: 'common.loading' } as const;
  if (read.isError) {
    const kind = classifyExploreSignalError(read.error);
    if (kind === 'permission') return { message: 'common.permission.roleRequiredDescription' } as const;
    if (kind === 'invalid_query' || kind === 'invalid_filter')
      return { message: 'explore.metricComposition.states.invalid_query' } as const;
    return {
      message: kind === 'contract_error' ? 'explore.states.contractError' : 'explore.states.storageUnavailable',
      retry: read.refetch
    } as const;
  }
  if (read.data.state === 'scope_too_large') return { message: 'explore.metricCardinality.tooWide' } as const;
  if (read.data.state === 'unavailable')
    return { message: 'explore.states.storageUnavailable', retry: read.refetch } as const;
  return { buckets: read.data.buckets } as const;
}
