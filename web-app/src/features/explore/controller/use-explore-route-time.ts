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

import { useEffect, useMemo, useRef, useState } from 'react';

import type { SharedTimeValue } from '@/shared/time';

import { exploreUsesExactWindow, type ExploreQuery, type ExploreQueryPatch } from '../model/explore-model';

export function useExploreRouteTime(
  query: ExploreQuery,
  sharedTime: SharedTimeValue | null,
  updateQuery: (patch: ExploreQueryPatch) => void
) {
  const previousUrlInterval = useRef(query.autoRefreshMs);
  useEffect(() => {
    if (!sharedTime) return;
    const previous = previousUrlInterval.current;
    previousUrlInterval.current = query.autoRefreshMs;
    if (query.autoRefreshMs != null && sharedTime.autoRefreshMs !== query.autoRefreshMs) {
      sharedTime.setAutoRefresh(query.autoRefreshMs);
    } else if (previous != null && query.autoRefreshMs == null && sharedTime.autoRefreshMs !== 0) {
      sharedTime.setAutoRefresh(0);
    }
  }, [query.autoRefreshMs, sharedTime]);

  return useMemo(
    () =>
      sharedTime
        ? {
            ...sharedTime,
            setAutoRefresh: (intervalMs: number) =>
              updateQuery({ autoRefreshMs: intervalMs > 0 ? intervalMs : undefined })
          }
        : null,
    [sharedTime, updateQuery]
  );
}

function logClockMode(query: ExploreQuery, canonical: boolean) {
  if (query.signal !== 'logs') return 'other';
  if (query.live) return 'live';
  if (exploreUsesExactWindow(query)) return 'fixed';
  return canonical ? 'preset' : 'normalizing';
}

export function usePendingLogHistoryClock(query: ExploreQuery, sharedTime: SharedTimeValue | null, canonical: boolean) {
  const mode = logClockMode(query, canonical);
  const live = mode === 'live';
  const revision = sharedTime?.refreshRevision;
  const [transition, setTransition] = useState<{ live: boolean; waitingAt?: number | undefined }>({ live });
  // URL repair can switch from a route-local clock to the shared preset clock.
  const normalizing = transition.live && mode === 'normalizing';

  if (transition.live !== live && !normalizing) {
    setTransition({ live, waitingAt: mode === 'preset' ? revision : undefined });
  } else if (transition.waitingAt !== undefined && transition.waitingAt !== revision) {
    setTransition({ live });
  }

  // Keep history disabled until the shared clock commits the relative window for this return.
  const waiting = transition.waitingAt !== undefined && transition.waitingAt === revision;
  const refresh = sharedTime?.requestRefresh;
  useEffect(() => {
    if (waiting) refresh?.();
  }, [waiting, refresh]);
  return normalizing || waiting;
}
