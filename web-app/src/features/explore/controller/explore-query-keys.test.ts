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

import { describe, expect, it } from 'vitest';

import type { QueryContext } from '@/shared/query-context';

import type { ExploreQuery } from '../model/explore-model';
import { exploreQueryKeys } from './explore-query-keys';

const reader = { username: 'operator', workspaceId: 'default' };
const context: QueryContext = {
  collectorId: 'collector-east',
  serviceName: 'checkout',
  serviceNamespace: 'commerce',
  environment: 'prod',
  instance: 'checkout-1',
  endpoint: '/checkout'
};
const window = { from: 1_000, to: 2_000 };
const sharedQuery = {
  timeRange: 'last-30m',
  ...context,
  query: 'checkout',
  start: window.from,
  end: window.to
} as const;
const metricQuery: ExploreQuery = {
  ...sharedQuery,
  signal: 'metrics',
  query: 'rate(requests_total[5m])',
  metricFilter: 'status=500',
  groupBy: 'service.name',
  aggregation: 'sum',
  temporalAggregation: 'raw',
  step: '30s',
  operationName: 'POST /checkout'
};

describe('Explore Query Key factory', () => {
  it('reloads trace results when only the exact Span ID changes', () => {
    const query = { ...sharedQuery, signal: 'traces' } as const;
    const keys = [undefined, '0123456789abcdef', '123456789abcdef0'].map(spanId =>
      exploreQueryKeys.history({ ...query, spanId }, window, 0)
    );
    expect(new Set(keys.map(key => JSON.stringify(key))).size).toBe(3);
  });

  it('owns investigation caches by context, exact window, identity, and refresh revision', () => {
    expect(exploreQueryKeys.traceInvestigation(context, window, 'trace-1', 'span-1', 4)).toEqual([
      'explore-investigation',
      'trace',
      {
        context: '["","","","collector-east","checkout","commerce","prod","checkout-1","/checkout"]',
        window: '1000:2000',
        refreshRevision: 4
      },
      { traceId: 'trace-1', spanId: 'span-1', source: 'external' }
    ]);
    expect(exploreQueryKeys.logInvestigation(reader, context, window, 'record-1', 5)).toEqual([
      'explore-investigation',
      'log',
      {
        context: '["","","","collector-east","checkout","commerce","prod","checkout-1","/checkout"]',
        window: '1000:2000',
        refreshRevision: 5
      },
      { reader, logRecordUid: 'record-1', source: 'external' }
    ]);
  });

  it('builds one explicit metrics history identity', () => {
    expect(exploreQueryKeys.history(metricQuery, window, 3)).toEqual([
      'explore-history',
      {
        context: '["","","","collector-east","checkout","commerce","prod","checkout-1","/checkout"]',
        window: '1000:2000',
        refreshRevision: 3
      },
      'metrics',
      {
        source: 'external',
        relativeTimeRange: undefined,
        metricPlan: undefined,
        query: 'rate(requests_total[5m])',
        metricFilter: 'status=500',
        groupBy: 'service.name',
        aggregation: 'sum',
        temporalAggregation: 'raw',
        step: '30s',
        operationName: 'POST /checkout'
      }
    ]);
    expect(exploreQueryKeys.history({ ...metricQuery }, { ...window }, 3)).toEqual(
      exploreQueryKeys.history(metricQuery, window, 3)
    );
  });

  it('defaults to external and separates the same evidence across sources', () => {
    for (const signal of ['metrics', 'logs', 'traces'] as const) {
      const query = { ...sharedQuery, signal };
      const external = exploreQueryKeys.history(query, window, 3);
      expect(exploreQueryKeys.history({ ...query, source: 'external' }, window, 3)).toEqual(external);
      expect(exploreQueryKeys.history({ ...query, source: 'self' }, window, 3)).not.toEqual(external);
    }
    expect(exploreQueryKeys.traceInvestigation(context, window, 'trace-1', 'span-1', 4, 'external')).toEqual(
      exploreQueryKeys.traceInvestigation(context, window, 'trace-1', 'span-1', 4)
    );
    expect(exploreQueryKeys.traceInvestigation(context, window, 'trace-1', 'span-1', 4, 'self')).not.toEqual(
      exploreQueryKeys.traceInvestigation(context, window, 'trace-1', 'span-1', 4)
    );
    expect(exploreQueryKeys.logInvestigation(reader, context, window, 'record-1', 5, 'external')).toEqual(
      exploreQueryKeys.logInvestigation(reader, context, window, 'record-1', 5)
    );
    expect(exploreQueryKeys.logInvestigation(reader, context, window, 'record-1', 5, 'self')).not.toEqual(
      exploreQueryKeys.logInvestigation(reader, context, window, 'record-1', 5)
    );
  });

  it('excludes route-only state and keeps a relative range only without an exact window', () => {
    expect(exploreQueryKeys.history({ ...metricQuery, timeRange: 'last-1h' }, window, 3)).toEqual(
      exploreQueryKeys.history(metricQuery, window, 3)
    );

    const logs: ExploreQuery = { ...sharedQuery, signal: 'logs' };
    expect(exploreQueryKeys.history({ ...logs, live: true }, window, 3)).toEqual(
      exploreQueryKeys.history(logs, window, 3)
    );
    const relativeMetric = { ...metricQuery, start: undefined, end: undefined };
    expect(exploreQueryKeys.history({ ...relativeMetric, timeRange: 'last-1h' }, undefined, 3)).not.toEqual(
      exploreQueryKeys.history(relativeMetric, undefined, 3)
    );
  });

  it('separates scope, time window, and manual refresh inputs', () => {
    const current = exploreQueryKeys.history(metricQuery, window, 3);
    for (const [field, value] of [
      ['collectorId', 'collector-west'],
      ['serviceName', 'payments'],
      ['serviceNamespace', 'finance'],
      ['environment', 'staging'],
      ['instance', 'checkout-2'],
      ['endpoint', '/payments']
    ] as const) {
      expect(exploreQueryKeys.history({ ...metricQuery, [field]: value }, window, 3)).not.toEqual(current);
    }
    expect(exploreQueryKeys.history(metricQuery, { ...window, from: 999 }, 3)).not.toEqual(current);
    expect(exploreQueryKeys.history(metricQuery, { ...window, to: 2_001 }, 3)).not.toEqual(current);
    expect(exploreQueryKeys.history(metricQuery, window, 4)).not.toEqual(current);
  });

  it('includes every signal-specific backend query input', () => {
    const metrics = exploreQueryKeys.history(metricQuery, window, 3);
    for (const [field, value] of [
      ['query', 'sum(memory_bytes)'],
      ['metricFilter', 'region=west'],
      ['metricPlan', '{"version":1}'],
      ['groupBy', 'service.namespace'],
      ['aggregation', 'max'],
      ['temporalAggregation', 'rate'],
      ['step', '1m'],
      ['operationName', 'GET /health']
    ] as const) {
      expect(exploreQueryKeys.history({ ...metricQuery, [field]: value }, window, 3)).not.toEqual(metrics);
    }

    const logs: ExploreQuery = {
      ...sharedQuery,
      signal: 'logs',
      traceId: 'trace-1',
      spanId: 'span-1',
      severityText: 'ERROR',
      resourceFilter: 'service.version=1',
      attributeFilter: 'http.status_code=500',
      hideInternal: true,
      hideNoise: true,
      pageIndex: 2
    };
    const logKey = exploreQueryKeys.history(logs, window, 3);
    for (const [field, value] of [
      ['query', 'timeout'],
      ['traceId', 'trace-2'],
      ['spanId', 'span-2'],
      ['severityText', 'WARN'],
      ['resourceFilter', 'service.version=2'],
      ['attributeFilter', 'http.status_code=503'],
      ['hideInternal', false],
      ['hideNoise', false],
      ['logCalculatedV2', '{"version":2}'],
      ['pageIndex', 3]
    ] as const) {
      expect(exploreQueryKeys.history({ ...logs, [field]: value }, window, 3)).not.toEqual(logKey);
    }

    const traces: ExploreQuery = {
      ...sharedQuery,
      signal: 'traces',
      traceId: 'trace-1',
      errorOnly: true,
      resourceFilter: 'service.version=1',
      attributeFilter: 'http.route=/checkout',
      minDurationMs: 100,
      maxDurationMs: 2_000,
      spanScope: 'root',
      hideInternal: true,
      pageIndex: 2
    };
    const traceKey = exploreQueryKeys.history(traces, window, 3);
    for (const [field, value] of [
      ['query', 'POST /checkout'],
      ['traceId', 'trace-2'],
      ['errorOnly', false],
      ['resourceFilter', 'service.version=2'],
      ['attributeFilter', 'http.route=/payments'],
      ['minDurationMs', 200],
      ['maxDurationMs', 3_000],
      ['spanScope', 'entrypoint'],
      ['hideInternal', false],
      ['pageIndex', 3]
    ] as const) {
      expect(exploreQueryKeys.history({ ...traces, [field]: value }, window, 3)).not.toEqual(traceKey);
    }
  });
});
