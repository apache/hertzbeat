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

import type { Page } from '@playwright/test';
import { liveLogRow } from './production-browser-support';

const traceId = '0123456789abcdef0123456789abcdef';
const shortTraceId = 'fedcba9876543210fedcba9876543210';
const logSpanId = '1000000000000008';
const start = 1_796_637_600_000;
const end = start + 1_800_000;
const anomaly = 'Controlled payment timeout: inventory reservation exceeded 2500 ms';
const longErrorOperation = 'checkout/payment rejection after regional inventory reservation fallback';
const logBody = 'Controlled log detail spacing evidence';
export const longMetric = 'application_ready_time_seconds';
export const longName = '订单结算服务跨区域请求响应时长与失败次数_生产集群_北京与上海_上海二级节点';
const logUid = 'controlled-log-event';
const metricsUnavailable = {
  state: 'unavailable',
  reason: 'query_strategy_unavailable',
  source: 'otlp_metrics',
  truncated: false,
  series: []
};

async function installWorkbenchLayoutFixtures(page: Page) {
  await page.route('**/api/**', async route => {
    const response = workbenchFixture(new URL(route.request().url()));
    if (response === undefined) {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: { code: 0, data: response, msg: null } });
  });
}

function workbenchFixture(url: URL) {
  const path = url.pathname;
  if (path === '/api/traces/list') {
    const selectedTraceId = url.searchParams.get('traceId') === shortTraceId ? shortTraceId : traceId;
    return tracePage(selectedTraceId, traceDetail(selectedTraceId === shortTraceId));
  }
  const selectedTraceId = [traceId, shortTraceId].find(id => path === `/api/traces/${id}`);
  if (selectedTraceId) {
    return traceInvestigation(
      selectedTraceId,
      traceDetail(selectedTraceId === shortTraceId),
      windowFromUrl(url),
      url.searchParams.get('spanId') ?? undefined
    );
  }
  if (path === '/api/logs/list') return logPage(Number(url.searchParams.get('pageSize') ?? 20));
  if (path === '/api/traces/stats/groups') {
    const window = windowFromUrl(url);
    return {
      state: 'ready',
      population: 'matched_traces',
      window: { start: window.from, end: window.to, endExclusive: url.searchParams.get('endExclusive') === 'true' },
      coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false },
      data: {
        groupBy: 'serviceName',
        orderBy: 'count-desc',
        membership: 'multiple',
        totalCount: 1,
        groups: [{ value: 'checkout', count: 1, errorCount: 1 }],
        truncated: false
      }
    };
  }
  if (path === '/api/logs/analysis') return logAnalysisFixture(url);
  if (path === '/api/logs/stats/overview') {
    return { totalCount: 1, traceCount: 1, debugCount: 0, infoCount: 1, warnCount: 0, errorCount: 0, fatalCount: 0 };
  }
  if (path === '/api/logs/stats/trend') {
    const window = windowFromUrl(url);
    return { start: window.from, end: window.to, intervalMs: 60_000, buckets: [] };
  }
  return undefined;
}

function windowFromUrl(url: URL) {
  return { from: Number(url.searchParams.get('start')), to: Number(url.searchParams.get('end')) };
}

function traceDetail(short: boolean) {
  const spans = Array.from({ length: short ? 1 : 20 }, (_, index) => traceSpan(index, short));
  const root = spans[0];
  return {
    partial: false,
    rootState: 'unique' as const,
    rootSpanCount: 1,
    missingParentCount: 0,
    observedStartTime: start,
    observedEndTime: start + (short ? 1_000 : 20_000),
    representativeSpan: {
      spanId: root.spanId,
      spanName: root.spanName,
      serviceName: root.serviceName,
      serviceNamespace: root.serviceNamespace,
      startTime: root.startTime,
      durationNanos: Number(root.durationNanos)
    },
    rootSpanId: root.spanId,
    serviceName: root.serviceName,
    serviceNamespace: root.serviceNamespace,
    deploymentEnvironment: root.deploymentEnvironment,
    entityId: root.entityId,
    entityType: root.entityType,
    rootSpanName: root.spanName,
    durationNanos: root.durationNanos,
    status: short ? 'OK' : 'ERROR',
    startTime: root.startTime,
    errorSpanCount: short ? 0 : 1,
    resourceAttributes: root.resourceAttributes,
    spans
  };
}

function traceSpan(index: number, short: boolean) {
  const failed = !short && index === 8;
  const spanStart = start + (short ? 0 : index * 750);
  const durationMs = short ? 1_000 : 20_000 - index * 1_000;
  const serviceName = 'checkout';
  const operation = index === 0 ? 'checkout/ingress' : `checkout/step-${index}`;
  const spanId = `10000000000000${index.toString(16).padStart(2, '0')}`;
  return {
    spanId,
    parentSpanId: index === 0 ? null : `10000000000000${(index - 1).toString(16).padStart(2, '0')}`,
    spanName: failed ? longErrorOperation : operation,
    serviceName,
    serviceNamespace: 'commerce',
    deploymentEnvironment: 'production',
    entityId: String(index + 1),
    entityType: 'service',
    status: failed ? 'ERROR' : 'OK',
    statusMessage: failed ? anomaly : null,
    spanKind: index === 0 ? 'SERVER' : 'INTERNAL',
    traceState: null,
    scopeName: 'controlled-checkout',
    scopeVersion: '1.0.0',
    durationNanos: String(BigInt(durationMs) * 1_000_000n),
    startTime: spanStart,
    startTimeUnixNano: String(BigInt(spanStart) * 1_000_000n),
    highlighted: index === 0,
    resourceAttributes: { 'service.name': serviceName },
    spanAttributes: failed ? { 'exception.message': anomaly } : { 'http.route': '/checkout' },
    events: [],
    links: [],
    codeNavigationHint: null
  };
}

function traceInvestigation(
  selectedTraceId: string,
  detail: ReturnType<typeof traceDetail>,
  window: { from: number; to: number },
  selectedSpanId: string | undefined
) {
  return {
    traceId: selectedTraceId,
    selectedSpanId,
    window: { start: window.from, end: window.to },
    gantt: { state: 'ready', reason: 'observed', source: 'greptime_traces', detail },
    sameTraceLogs: { state: 'empty', reason: 'no_data', source: 'greptime_logs', truncated: false, logs: [] },
    red: {
      state: 'unavailable',
      reason: 'identity_unavailable',
      source: 'greptime_flow',
      resolutionSeconds: 60,
      identity: null,
      summary: null,
      series: []
    },
    metrics: metricsUnavailable,
    dependencies: { state: 'empty', reason: 'no_data', source: 'greptime_traces', truncated: false, edges: [] }
  };
}

function tracePage(selectedTraceId: string, detail: ReturnType<typeof traceDetail>) {
  return {
    content: [
      {
        ...detail,
        traceId: selectedTraceId,
        durationNanos: Number(detail.durationNanos),
        spanCount: detail.spans.length,
        serviceStats: { checkout: { spanCount: detail.spans.length, errorCount: detail.errorSpanCount } },
        unattributedServiceStats: null
      }
    ],
    totalElements: 1,
    totalPages: 1,
    number: 0,
    size: 20
  };
}

function logPage(pageSize: number) {
  return {
    content: [logRow()],
    totalElements: 1,
    pageIndex: 0,
    pageSize
  };
}

function logRow() {
  const time = start + 6_100;
  return {
    ...liveLogRow(logBody),
    logRecordUid: logUid,
    timeUnixNano: String(BigInt(time) * 1_000_000n),
    observedTimeUnixNano: String(BigInt(time + 1) * 1_000_000n),
    resource: { 'service.name': 'checkout' },
    traceId,
    spanId: logSpanId
  };
}

function logAnalysisFixture(url: URL) {
  const view = url.searchParams.get('view');
  const window = windowFromUrl(url);
  const timeseries = view === 'timeseries';
  const buckets = timeseries
    ? [
        { start: window.from, count: 32000 },
        { start: window.from + 60000, count: 33415 }
      ]
    : [];
  return {
    window: { start: window.from, end: window.to },
    field: null,
    view,
    limit: 20,
    order: 'count-desc',
    minCount: 1,
    matchingTotal: 65415,
    truncated: false,
    intervalMs: timeseries ? 60000 : null,
    groups: [{ kind: 'all', value: null, count: 65415, buckets }]
  };
}

// The search field only appears when more than one page of distinct patterns exists.
export async function installPatternResults(page: Page) {
  await page.route('**/api/logs/list?*', route => {
    const size = Number(new URL(route.request().url()).searchParams.get('pageSize'));
    const totalElements = 51;
    const content = Array.from({ length: Math.min(size, totalElements) }, (_, index) => ({
      ...logRow(),
      body: 'checkout' + String(index) + ' payment completed',
      logRecordUid: 'controlled-pattern-' + String(index),
      timeUnixNano: String(BigInt(start + 61_000 - index) * 1_000_000n)
    }));
    return route.fulfill({
      json: { code: 0, data: { content, totalElements, pageIndex: 0, pageSize: size }, msg: null }
    });
  });
}

export async function installExploreResults(page: Page) {
  await installWorkbenchLayoutFixtures(page);
  await page.route('**/api/ingestion/otlp/metrics/inventory?*', route =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          context: null,
          source: 'greptime-inventory',
          limit: 100,
          truncated: false,
          items: [
            { metricName: longMetric, family: null },
            { metricName: longName, family: null }
          ]
        }
      }
    })
  );
  await page.route('**/api/traces/spans?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const row = {
      traceId: traceId,
      spanId: logSpanId,
      parentSpanId: null,
      serviceName: 'checkout',
      serviceNamespace: null,
      environment: null,
      operationName: 'GET /checkout',
      spanKind: 'SERVER',
      status: 'OK',
      startTimeUnixNano: String(BigInt(start) * 1000000n),
      durationNanos: '23000'
    };
    const data = {
      state: 'ready',
      window: { start, end, endExclusive: params.get('endExclusive') === 'true' },
      population: 'matched_spans',
      coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false },
      data: { content: [row], totalElements: 1, pageIndex: 0, pageSize: Number(params.get('pageSize')), sort: 'newest' }
    };
    return route.fulfill({ json: { code: 0, data } });
  });
}
