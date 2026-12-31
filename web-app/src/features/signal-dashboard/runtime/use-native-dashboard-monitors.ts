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

import { useState } from 'react';
import { skipToken, useInfiniteQuery, useQuery, useQueries } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { findDashboardMonitors, getDashboardMonitor, getDashboardMetricCatalog } from '../api/native-dashboard-api';
import { signalDashboardQueryKeys as keys } from '../controller/signal-dashboard-query-keys';
export type { DashboardMonitor } from '../api/native-dashboard-api';
function useDashboardMonitorScope() {
  const { session } = useSession();
  return [session?.username, session?.workspaceId, session?.expiresAt];
}

export function useMonitorOptions(app: string | undefined, ids: number[], compareTo?: number) {
  const scope = useDashboardMonitorScope();
  const [search, setSearch] = useState('');
  const pages = useInfiniteQuery({
    queryKey: keys.monitors(scope, app, search),
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => findDashboardMonitors(app, search, pageParam, signal),
    getNextPageParam: (last, _pages, page) => (last.length === 50 ? page + 1 : undefined),
    retry: false
  });
  const options = pages.data?.pages.flat() ?? [];
  const missing = ids.filter(id => !options.some(row => row.id === id));
  const selected = useQueries({
    queries: missing.map(id => ({
      queryKey: keys.monitor(scope, id),
      queryFn: ({ signal }: { signal: AbortSignal }) => getDashboardMonitor(id, signal),
      retry: false
    }))
  });
  const targets = [...options, ...selected.flatMap(q => (q.data ? [q.data] : []))].filter(
    row => row.id !== compareTo && (!app || row.app === app)
  );

  const noPeers =
    compareTo !== undefined && pages.isSuccess && !search && !pages.hasNextPage && !ids.length && !targets.length;
  return { search, setSearch, pages, selected, targets, noPeers };
}
export function useDashboardMetricCatalog(id: number | undefined) {
  const scope = useDashboardMonitorScope();
  return useQuery({
    queryKey: keys.catalog(scope, id),
    queryFn: id ? ({ signal }) => getDashboardMetricCatalog(id, signal) : skipToken,
    retry: false
  });
}
