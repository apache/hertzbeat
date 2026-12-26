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

import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';
import { useQueries } from '@tanstack/react-query';
import { classifyTopologyError } from '../api/topology-api';
import { loadDependencyTrends } from '../api/service-dependency-trends';
import {
  dependencyCalls,
  type DependencyBatch,
  type DependencyBucket,
  type DependencyTableProps
} from '../model/dependency-trend';
import { useCallViewer } from './use-call-viewer';
import { topologyQueryKeys } from './topology-query-keys';

export function useDependencyTrends(props: DependencyTableProps) {
  const viewer = useCallViewer();
  const calls = dependencyCalls(props);
  const { window, hideInternal } = props.query;
  const batches: { entries: typeof calls; request: DependencyBatch }[] = [];
  if (window && window.to - window.from <= serviceMapHistoryMs) {
    for (let i = 0; i < calls.length; i += 32) {
      const entries = calls.slice(i, i + 32);
      const request = {
        start: window.from,
        end: window.to,
        hideInternal: hideInternal !== false,
        calls: entries.map(e => e.call)
      };
      batches.push({ entries, request });
    }
  }
  const results = useQueries({
    queries: batches.map(({ request }) => ({
      queryKey: topologyQueryKeys.dependencyTrends(request, viewer),
      queryFn: ({ signal }) => loadDependencyTrends(request, signal),
      retry: false,
      staleTime: 15_000
    }))
  });
  const series = new Map<string, DependencyBucket[]>();
  results.forEach((result, i) => {
    const batch = batches[i];
    if (!batch || result.isError || !result.data) return;
    for (const entry of batch.entries) series.set(entry.id, []);
    for (const bucket of result.data) {
      const entry = batch.entries[bucket.row];
      if (entry) series.get(entry.id)?.push(bucket);
    }
  });
  const failures = results.flatMap(r => (r.error ? [classifyTopologyError(r.error).kind] : []));
  const failure = failures.includes('permission') ? 'permission' : failures[0];
  return { series, failure, pending: results.some(r => r.isPending) };
}
