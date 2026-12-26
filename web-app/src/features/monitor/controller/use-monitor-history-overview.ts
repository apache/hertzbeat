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

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { skipToken, useQueries } from '@tanstack/react-query';
import { loadHistoryMetric } from '../api/monitor-api';
import type { Monitor, MonitorMetricOption } from '../model/monitor-contract';
import { monitorHistoryDuration } from '../model/monitor-history-model';
import {
  monitorHistorySeries,
  monitorMetricHistoryUsesInterval,
  type MonitorHistoryAvailability,
  type MonitorHistoryChart,
  type MonitorHistoryOverview,
  type MonitorMetricHistory
} from '../model/monitor-detail-model';
import { metricEvidence } from './monitor-metric-query-evidence';
import { monitorQueryKeys } from './monitor-query-keys';

export function useMonitorHistoryOverview(
  monitor: Monitor | undefined,
  options: MonitorMetricOption[],
  availability: MonitorHistoryAvailability
): MonitorHistoryOverview {
  const scope = JSON.stringify([monitor?.id, monitor?.instance, monitor?.name, monitor?.app, monitor?.scrape]);
  const [stored, setView] = useState(() => initialOverview(scope));
  const view = stored.scope === scope ? stored : initialOverview(scope);
  if (view !== stored) setView(view);
  const activate = useOverviewActivation(scope, setView);
  const window = { from: view.end - monitorHistoryDuration[view.history], to: view.end };
  const metrics = options.filter(metric => metric.historySupported !== false);
  const enabled = !!monitor && view.open && view.end > 0 && ['available', 'degraded'].includes(availability.kind);
  const requests = enabled ? metrics.filter(metric => view.keys.has(metric.key)) : [];
  const interval = monitorMetricHistoryUsesInterval(view.history);
  const select = useCallback(
    (data: Awaited<ReturnType<typeof loadHistoryMetric>>) => monitorHistorySeries(data, interval),
    [interval]
  );
  const reads = useQueries({
    queries: requests.map(metric => ({
      queryKey: monitorQueryKeys.historyOverview(monitor, metric.key, view.history, interval, window),
      queryFn: monitor
        ? ({ signal }: { signal: AbortSignal }) =>
            loadHistoryMetric(monitor, metric, view.history, interval, signal, window)
        : skipToken,
      select,
      staleTime: Infinity,
      retry: false
    }))
  });
  const queried = new Map(requests.map((metric, i) => [metric.key, reads[i]!]));
  const charts: MonitorHistoryChart[] = metrics.map(metric => {
    const query = queried.get(metric.key);
    return {
      history: view.history,
      interval,
      metric,
      result: query ? metricEvidence(query, data => data) : { kind: 'loading', rows: [] },
      source: monitor && query?.data ? { id: monitor.id, app: monitor.app, timeWindow: window } : undefined
    };
  });
  return {
    open: view.open,
    history: view.history,
    window,
    charts,
    setOpen: open => setView({ ...view, open, end: open ? Date.now() : view.end, keys: new Set() }),
    setHistory: history => setView({ ...view, history, end: Date.now(), keys: new Set() }),
    refresh: () => setView({ ...view, end: Date.now(), keys: new Set() }),
    activate
  };
}

function initialOverview(scope: string) {
  return { scope, open: false, history: '30m' as MonitorMetricHistory, end: 0, keys: new Set<string>() };
}

function useOverviewActivation(scope: string, setView: Dispatch<SetStateAction<ReturnType<typeof initialOverview>>>) {
  return useCallback(
    (key: string, visible: boolean) => {
      setView(previous => {
        if (previous.scope !== scope || !previous.open || previous.keys.has(key) === visible) return previous;
        const keys = new Set(previous.keys);
        if (visible) keys.add(key);
        else keys.delete(key);
        return { ...previous, keys };
      });
    },
    [scope, setView]
  );
}
