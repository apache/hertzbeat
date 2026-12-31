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

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ExploreSubmissionDraft } from '../model/explore-submission-types';
import { useSession } from '@/core/auth/session-context';
import { useSharedTimeOptional } from '@/shared/time';
import { classifyExploreSignalError, loadMetricInventory } from '../api/explore-api';
import {
  exploreHandoffState,
  exploreUsesExactWindow,
  timeRangeMilliseconds,
  type ExploreQuery
} from '../model/explore-model';
import {
  METRIC_INVENTORY_LIMIT,
  metricCatalogScope,
  type MetricInventoryViewModel,
  type QueryActivity
} from '../model/explore-metric-inventory';
import type { InventoryNextPage } from '../model/metric-inventory-export';
import { exploreQueryKeys } from './explore-query-keys';

type InventoryOptions = {
  draft?: ExploreSubmissionDraft;
  filter?: Pick<MetricInventoryViewModel, 'search' | 'setSearch'>;
  activity?: QueryActivity | undefined;
};

export function useMetricInventory(
  committed: ExploreQuery,
  options: InventoryOptions = {}
): MetricInventoryViewModel & { nextPage: InventoryNextPage } {
  const { session } = useSession();
  const { activity } = options;
  const { query, search, setSearch, trimmed, settled } = useInventoryInput(committed, options);
  const { window, ready, refreshRevision } = useInventoryWindow(query);
  const { workspaceId, authenticated } = session ?? {};
  const identity = JSON.stringify(session ? [session.username, session.workspaceId, session.roles] : []);
  const result = useQuery({
    queryKey: exploreQueryKeys.metricInventory(
      query,
      window,
      identity,
      trimmed,
      METRIC_INVENTORY_LIMIT,
      refreshRevision,
      activity
    ),
    queryFn: ({ signal }) =>
      loadMetricInventory(
        { ...query, signal: 'metrics', start: window.from, end: window.to, windowMode: undefined },
        trimmed,
        signal,
        { workspaceId, activity }
      ),
    enabled:
      query.signal === 'metrics' &&
      Boolean(authenticated) &&
      exploreHandoffState(query) !== 'invalid' &&
      settled &&
      ready,
    retry: false,
    staleTime: 0
  });
  const pending = !settled || result.isPending || !ready;
  return {
    activity,
    search,
    setSearch,
    nextPage: (after, signal) =>
      loadMetricInventory({ ...query, signal: 'metrics' }, trimmed, signal, { after, window, workspaceId, activity }),
    state: inventoryState(pending, result.error),
    data: pending || result.error ? undefined : result.data,
    retry: () => {
      void result.refetch();
    }
  };
}

function useInventoryInput(committed: ExploreQuery, { draft, filter }: InventoryOptions) {
  const [localSearch, setLocalSearch] = useState('');
  const { search, setSearch } = filter ?? { search: localSearch, setSearch: setLocalSearch };
  const query = draft ? metricCatalogScope(committed, draft) : committed;
  const trimmed = search.trim();

  // Change the query key immediately to hide obsolete names. Only delay user input,
  // never the initial request, route navigation, or an explicit refresh.
  const scope = exploreQueryKeys.metricInventoryScope(query)[1].context;
  const editing = query !== committed && scope !== exploreQueryKeys.metricInventoryScope(committed)[1].context;
  const input = JSON.stringify([trimmed, editing ? scope : null]);
  const [settled, setSettled] = useState(input);
  useEffect(() => {
    if (settled === input) return;
    const timer = setTimeout(() => setSettled(input), 250);
    return () => clearTimeout(timer);
  }, [input, settled]);
  return { query, search, setSearch, trimmed, settled: (!editing && !trimmed) || input === settled };
}

function useInventoryWindow(query: ExploreQuery) {
  const sharedTime = useSharedTimeOptional();
  const refreshRevision = sharedTime?.refreshRevision ?? 0;
  const owner = JSON.stringify([query.timeRange, refreshRevision]);
  const [capture, setCapture] = useState(() => ({ owner, to: Date.now() }));
  useEffect(() => {
    if (capture.owner === owner) return undefined;
    const timer = setTimeout(() => setCapture({ owner, to: Date.now() }), 0);
    return () => clearTimeout(timer);
  }, [capture.owner, owner]);
  if (exploreUsesExactWindow(query))
    return { window: { from: query.start!, to: query.end! }, ready: true, refreshRevision };
  const to = sharedTime?.window?.to ?? capture.to;
  return {
    window: { from: to - timeRangeMilliseconds(query.timeRange), to },
    refreshRevision,
    ready: Boolean(sharedTime?.window) || capture.owner === owner
  };
}

function inventoryState(pending: boolean, error: Error | null): MetricInventoryViewModel['state'] {
  if (pending) return 'loading';
  if (error) return classifyExploreSignalError(error) === 'permission' ? 'permission' : 'error';
  return 'ready';
}
