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
import { useSession } from '@/core/auth/session-context';
import { classifyExploreSignalError, loadMetricInventory, loadMetricSignal } from '../api/explore-api';
import { createExploreMetricPersesResult } from '../model/explore-perses-result-model';
import { metricResultState } from '../model/explore-signal-model';
import type { RuntimeMetricScope } from '../model/service-runtime-metric-query';
import { exploreQueryKeys } from './explore-query-keys';

export function useRuntimeMetricInventory(query: RuntimeMetricScope, revision: number) {
  const owner = useRuntimeMetricOwner();
  return useQuery({
    queryKey: exploreQueryKeys.serviceRuntime('inventory', owner, query, revision),
    queryFn: ({ signal }) => loadMetricInventory(query, '', signal, { runtimeOnly: true }),
    retry: false
  });
}

export function useRuntimeMetricSeries(query: RuntimeMetricScope, revision: number) {
  const owner = useRuntimeMetricOwner();
  return useQuery({
    queryKey: exploreQueryKeys.serviceRuntime('series', owner, query, revision),
    queryFn: async ({ signal }) => {
      const data = await loadMetricSignal(query, signal);
      if ('kind' in data) throw new Error('Runtime metric is not selected');
      const state = metricResultState(data);
      if (state.kind === 'empty') return null;
      if (state.kind !== 'ready') throw new Error('Runtime series is unavailable');
      return { data, series: state.series };
    },
    select: result =>
      result &&
      createExploreMetricPersesResult(
        query,
        result.data,
        { from: query.start, to: query.end },
        revision,
        result.series
      ),
    retry: false
  });
}

function useRuntimeMetricOwner() {
  const { session } = useSession();
  return JSON.stringify(session ? [session.username, session.workspaceId, session.roles] : []);
}

export function runtimeMetricPermissionDenied(error: unknown) {
  return classifyExploreSignalError(error) === 'permission';
}
