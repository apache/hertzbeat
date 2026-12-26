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

import { apiMessageDelete, apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import { monitorTypes, type Monitor, type MonitorMetricOption } from '../model/monitor-contract';
import { monitorHistoryDuration } from '../model/monitor-history-model';
import { monitorMetricHistoryUsesInterval, type MonitorMetricHistory } from '../model/monitor-detail-model';
import {
  parseFavoriteMetrics,
  parseHistoryMetric,
  parseMonitorMetricCatalog,
  parseRealtimeMetric
} from './monitor-metric-schema';

export function buildRealtimeMetricPath(monitorId: number, metricKey: string) {
  return `/api/monitor/${monitorId}/metrics/${encodeURIComponent(metricKey)}`;
}

export function buildMetricCatalogPath(monitor: Monitor) {
  const app = monitor.scrape && monitor.scrape !== 'static' ? monitor.scrape : monitor.app;
  if (monitor.type === monitorTypes.pushAutoCreate || app === 'push') {
    return `/api/apps/${monitor.id}/pushdefine`;
  }
  if (app === 'prometheus') return `/api/apps/${monitor.id}/define/dynamic`;
  return `/api/apps/${app}/define`;
}

export function buildFavoriteMetricPath(monitorId: number, metricKey?: string) {
  return metricKey == null
    ? `/api/metrics/favorite/${monitorId}`
    : `/api/metrics/favorite/${monitorId}/${encodeURIComponent(metricKey)}`;
}

export function buildHistoryMetricPath(
  monitor: Monitor,
  metric: MonitorMetricOption,
  history: MonitorMetricHistory,
  interval = monitorMetricHistoryUsesInterval(history)
) {
  const sourceApp = monitor.scrape && monitor.scrape !== 'static' ? monitor.scrape : monitor.app;
  const app = sourceApp === 'prometheus' ? `_prometheus_${monitor.name}` : sourceApp;
  const params = new URLSearchParams({
    app,
    metrics: metric.group,
    metric: metric.field,
    history,
    interval: String(interval),
    monitorId: String(monitor.id)
  });
  return `/api/monitor/${encodeURIComponent(monitor.instance)}/metric?${params.toString()}`;
}

export async function loadFavoriteMetrics(monitorId: number, signal?: AbortSignal) {
  const value = await apiMessageGet(buildFavoriteMetricPath(monitorId), signal ? { signal } : undefined);
  return parseFavoriteMetrics(value);
}

export async function loadMonitorMetricCatalog(monitor: Monitor, signal?: AbortSignal) {
  const value = await apiMessageGet(buildMetricCatalogPath(monitor), signal ? { signal } : undefined);
  return parseMonitorMetricCatalog(value);
}

export function updateFavoriteMetric(monitorId: number, metricKey: string, favorite: boolean) {
  const path = buildFavoriteMetricPath(monitorId, metricKey);
  return favorite ? apiMessagePost(path, null) : apiMessageDelete(path);
}

export async function loadRealtimeMetric(monitorId: number, metric: MonitorMetricOption, signal?: AbortSignal) {
  const value = await apiMessageGet(buildRealtimeMetricPath(monitorId, metric.group), signal ? { signal } : undefined);
  return parseRealtimeMetric(value, monitorId, metric.group);
}

export async function loadHistoryMetric(
  monitor: Monitor,
  metric: MonitorMetricOption,
  history: MonitorMetricHistory,
  interval: boolean,
  signal?: AbortSignal,
  window?: { from: number; to: number }
) {
  const to = window?.to ?? Date.now();
  const timeWindow = window ?? { from: to - monitorHistoryDuration[history], to };
  const path = buildHistoryMetricPath(monitor, metric, history, interval);
  const value = await apiMessageGet(path + '&start=' + timeWindow.from + '&end=' + to, signal ? { signal } : undefined);
  return { ...parseHistoryMetric(value, monitor.instance, metric.group, metric.field), timeWindow };
}
