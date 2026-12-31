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

// Secondary requests must agree with the selected source, time window and population.
// They are issued independently of the main results on the global scan.
const sources = {
  external: { enabled: true, ready: true, accessible: true },
  self: {
    enabled: false,
    ready: false,
    accessible: false,
    workspaceId: '',
    reason: 'not configured',
    metricsStatus: 'NOT_READY'
  }
};

function traceSummary(path: string, params: URLSearchParams, start: number, end: number) {
  const population = params.get('population') ?? 'matched_traces';
  const window = { start, end, endExclusive: params.get('endExclusive') === 'true' };
  const base = {
    state: 'ready',
    window,
    population,
    coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false }
  };
  const count = 1;
  const errorCount = population === 'matched_spans' ? 0 : 1;
  if (path.endsWith('histogram')) {
    return {
      ...base,
      data: { totalCount: count, errorCount, intervalMs: end - start, buckets: [{ ...window, count, errorCount }] }
    };
  }
  const field = params.get('field') ?? 'serviceName';
  return {
    ...base,
    data: {
      field,
      totalCount: count,
      missingCount: 0,
      membership: population === 'matched_spans' ? 'single' : 'multiple',
      values: [{ value: 'checkout', count, errorCount }],
      truncated: false
    }
  };
}

function logSummary(path: string, params: URLSearchParams, start: number, end: number, total: number) {
  const window = { start, end };
  switch (path) {
    case '/api/logs/stats/group-by':
      return { groupBy: params.get('groupBy'), groups: [] };
    case '/api/logs/stats/overview':
      return {
        totalCount: total,
        traceCount: 0,
        debugCount: 0,
        infoCount: total,
        warnCount: 0,
        errorCount: 0,
        fatalCount: 0
      };
    case '/api/logs/stats/trend':
      return { ...window, intervalMs: 60000, buckets: [{ start, count: total }] };
    case '/api/logs/repeated-errors':
      return {
        state: 'ready',
        scope: { workspaceId: 'default', ...window, serviceName: '', environment: '' },
        coverage: 'window',
        matchingEvents: 0,
        groups: []
      };
    case '/api/logs/facets/catalog':
      return { workspaceId: 'default', editable: true, revision: 0, definitions: [] };
    case '/api/logs/facets/fields':
      return {
        state: 'ready',
        window,
        coverage: { mode: 'bounded_rows', rowLimit: 1000, scannedRows: Math.min(total, 1000), hasMore: total > 1000 },
        fields: [
          { id: 'resource:host.name', source: 'resource', key: 'host.name' },
          { id: 'builtin:serviceName', source: 'builtin', key: 'serviceName' },
          { id: 'builtin:severityCategory', source: 'builtin', key: 'severityCategory' }
        ],
        truncated: false
      };
    case '/api/logs/facets/values': {
      const id = params.get('field') ?? 'builtin:severityCategory';
      const [source, key] = id.split(':');
      return {
        state: 'ready',
        window,
        field: { id, source, key },
        coverage: { mode: 'full_window' },
        matchedCount: total,
        missingOrNullCount: 0,
        values: [{ value: key === 'severityCategory' ? 'INFO' : 'checkout', count: total }],
        truncated: false
      };
    }
  }
}

function alertInvestigation(start: number, end: number) {
  const empty = { state: 'empty', reason: 'no_data', truncated: false };
  const anchor = Math.floor((start + end) / 2);
  return {
    alertId: 7,
    window: { start, end, anchor },
    alert: {
      name: 'Checkout latency',
      status: 'firing',
      severity: 'critical',
      summary: 'Latency exceeded',
      content: 'Checkout p95 is high.',
      labels: {},
      annotations: {}
    },
    identity: {
      state: 'ready',
      reason: 'observed',
      source: 'persisted_alert',
      identity: {
        serviceName: 'checkout',
        serviceNamespace: 'commerce',
        deploymentEnvironment: 'prod',
        entityId: 7,
        entityType: 'service',
        monitorId: 7,
        metricName: 'http.server.duration',
        metricQuery: null
      }
    },
    metrics: {
      state: 'ready',
      reason: 'observed',
      truncated: false,
      source: 'otlp_metrics',
      series: [{ name: 'http.server.duration', labels: {}, points: [{ timestamp: anchor, value: 12 }] }]
    },
    logs: { ...empty, source: 'greptime_logs', records: [] },
    traces: { ...empty, source: 'greptime_traces', traces: [] },
    topology: { ...empty, source: 'greptime_semantic_graph', edges: [] },
    collection: { state: 'empty', reason: 'no_data', source: 'greptime_collection_events', event: null }
  };
}

function logCount(id: string) {
  if (id === 'explore-patterns') return 51;
  if (['explore-timeseries', 'explore-table', 'explore-toplist'].includes(id)) return 65415;
  return 1;
}
function entitySignal(start: number, end: number) {
  const summary = {
    requestCount: 120,
    errorCount: 3,
    requestRatePerSecond: 2,
    errorRate: 0.025,
    latencyAverageMs: 84,
    latencyP95Ms: 170
  };
  return {
    state: 'ready',
    source: 'greptime_flow',
    resolutionSeconds: 60,
    window: { start, end },
    identity: {
      workspaceId: 'default',
      entityId: '7',
      entityType: 'service',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      deploymentEnvironment: 'prod'
    },
    summary,
    series: [{ timestamp: start, ...summary }]
  };
}
export function signalBody(path: string, params: URLSearchParams, id: string) {
  const start = Number(params.get('start'));
  const end = Number(params.get('end'));
  if (path === '/api/entities/7/signals/red') return entitySignal(start, end);
  const pageSize = Number(params.get('pageSize') ?? 20);
  if (['entity-detail', 'dashboard', 'lock'].includes(id) && path === '/api/traces/list') {
    return { content: [], totalElements: 0, totalPages: 0, number: 0, size: pageSize };
  }
  if (id === 'entity-detail' && path === '/api/logs/list')
    return { content: [], totalElements: 0, pageIndex: 0, pageSize };
  if (path === '/api/telemetry/sources') return sources;
  if (path === '/api/alerts/7/investigation') return alertInvestigation(start, end);
  if (['/api/traces/stats/histogram', '/api/traces/facets/values'].includes(path))
    return traceSummary(path, params, start, end);
  if (path.startsWith('/api/logs/')) return logSummary(path, params, start, end, logCount(id));
}
