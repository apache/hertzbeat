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
import { loadMetricExemplars, metricExemplarsApiPath } from '../api/metric-exemplars-api';
import { classifyExploreSignalError } from '../api/explore-api';
import type { MetricExploreQuery } from '../model/explore-query';
import { exploreQueryKeys } from './explore-query-keys';

export function useMetricExemplars(query: MetricExploreQuery, window: ExactTimeWindow, revision: number) {
  const { session } = useSession();
  const path = metricExemplarsApiPath(query, window);
  const identity = JSON.stringify(session ? [session.username, session.workspaceId, session.roles] : []);
  const read = useQuery({
    queryKey: exploreQueryKeys.metricExemplars(path, identity, revision),
    enabled: session?.authenticated === true,
    queryFn: ({ signal }) => loadMetricExemplars(path, window, signal),
    retry: false,
    refetchOnWindowFocus: false
  });
  if (!session?.authenticated) return { message: 'exploreInvestigation.query.permission' } as const;
  if (read.error) {
    const error = classifyExploreSignalError(read.error);
    return {
      message:
        error === 'permission'
          ? 'exploreInvestigation.query.permission'
          : error === 'contract_error'
            ? 'explore.states.contractError'
            : 'explore.states.storageUnavailable',
      retry: read.refetch
    } as const;
  }
  if (read.isPending || read.isFetching) return { message: 'explore.states.loading' } as const;
  return { data: read.data } as const;
}
