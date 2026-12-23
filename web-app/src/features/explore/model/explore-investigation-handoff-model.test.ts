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

import { describe, expect, it } from 'vitest';

import { parseTopologyQuery } from '@/features/topology/model/topology-model';

import type { LogInvestigationSnapshot, TraceInvestigationSnapshot } from './explore-investigation-contract';
import {
  buildLogInvestigationMetricsPath,
  buildLogInvestigationTopologyPath,
  buildTraceInvestigationMetricsPath,
  buildTraceInvestigationSpanLogsPath,
  buildTraceInvestigationTopologyPath
} from './explore-investigation-handoff-model';
import { buildExplorePath, parseExploreQuery } from './explore-url-model';
import { buildExploreSharePath } from './explore-share-link';
import { savedQueryConditions } from './explore-saved-query-model';
import { buildCrossSignalPath, exploreHandoffState, exploreUsesExactWindow } from './explore-model';
import { validatedTraceReturn } from './explore-trace-log-return';
import { buildSignalApiPath } from '../api/explore-api';

describe('focused investigation handoffs', () => {
  it('returns from edited metrics to the selected trace span without sharing the navigation chain', () => {
    const trace = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&spanId=0123456789abcdef&start=1000&end=2000&timeZone=UTC&serviceName=checkout'
    );
    const selectedSpanId = '9876543210abcdef';
    const snapshot = { ...traceSnapshot(identity('45', 'checkout', 'store', 'prod')), selectedSpanId };
    const path = buildTraceInvestigationMetricsPath(trace, snapshot)!;
    const metrics = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    if (metrics.signal !== 'metrics') throw new Error('Expected metrics');
    const updated = { ...metrics, query: 'checkout_duration', step: '1' };
    const back = validatedTraceReturn(updated);
    expect(back).toBe(buildExplorePath({ ...trace, spanId: selectedSpanId }));
    expect(savedQueryConditions(updated)).not.toHaveProperty('traceReturnTo');
    const link = buildExploreSharePath(updated, 'exact', { from: 1000, to: 2000 }, 'UTC');
    expect(link).toBeDefined();
    expect(link).not.toContain('traceReturnTo');
    expect(link).not.toContain(trace.traceId);
    for (const change of [
      { timeZone: 'Asia/Seoul' },
      { start: 1001 },
      { end: 2001 },
      { traceReturnTo: 'https://other.invalid/' },
      { traceReturnTo: back + '&traceReturnTo=bad' },
      { traceReturnTo: back + '&spanId=' + selectedSpanId },
      { traceReturnTo: buildExplorePath({ ...trace, traceId: '0'.repeat(32) }) }
    ])
      expect(validatedTraceReturn({ ...updated, ...change })).toBeUndefined();
  });

  it('returns from Metrics to the selected span and original trace list after a direct-entry round trip', () => {
    const list = traceQuery('signal=traces&query=checkout&page=3&sort=duration_desc&start=1000&end=2000&timeZone=UTC');
    const query = {
      ...list,
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      returnTo: buildExplorePath(list)
    };
    const snapshot = {
      ...traceSnapshot(identity('7', 'checkout', 'commerce', 'prod')),
      selectedSpanId: 'c'.repeat(16)
    };
    const path = buildTraceInvestigationMetricsPath(query, snapshot)!;
    const metrics = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    const returnPath = validatedTraceReturn(metrics);
    expect(returnPath).toBeDefined();
    const returned = parseExploreQuery(new URL(returnPath!, 'https://hertzbeat.local').searchParams);
    expect(returned).toMatchObject({ ...query, spanId: snapshot.selectedSpanId });
    expect(savedQueryConditions(metrics)).not.toHaveProperty('traceReturnTo');
    const shared = buildExploreSharePath(metrics, 'exact', { from: 1000, to: 2000 }, 'UTC');
    expect(shared).toBeDefined();
    expect(new URL(shared!, 'https://hertzbeat.local').searchParams.has('traceReturnTo')).toBe(false);
    for (const patch of [{ end: 2001 }, { timeZone: 'Asia/Shanghai' }, { source: 'self' }]) {
      expect(validatedTraceReturn({ ...metrics, ...patch })).toBeUndefined();
    }
  });

  it('keeps unresolved-service Metrics and same-trace Logs handoffs requestable with the exact intake scope', () => {
    const trace = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&spanId=0123456789abcdef&start=1000&end=2000&timeZone=Asia%2FShanghai&intakeProfileId=server-direct&serviceName=checkout&serviceNamespace=commerce&environment=prod&instance=checkout-1'
    );
    const log = logQuery(
      'signal=logs&logRecordUid=event-7&start=1000&end=2000&timeZone=Asia%2FShanghai&intakeProfileId=server-direct&serviceName=checkout&serviceNamespace=commerce&environment=prod&instance=checkout-1'
    );
    const service = identity('', 'checkout', 'commerce', 'prod');
    const paths = [
      buildTraceInvestigationMetricsPath(trace, traceSnapshot(service))!,
      buildLogInvestigationMetricsPath(log, logSnapshot(service))!,
      buildCrossSignalPath(trace, 'logs', { traceId: trace.traceId, spanId: trace.spanId })
    ];
    for (const path of paths) {
      const query = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
      expect(query).toMatchObject({
        timeZone: 'Asia/Shanghai',
        intakeProfileId: 'server-direct',
        instance: 'checkout-1',
        start: 1000,
        end: 2000
      });
      expect(exploreHandoffState(query)).toBe('scoped');
      expect(exploreUsesExactWindow(query)).toBe(true);
      expect(buildSignalApiPath(query)).toContain('start=1000&end=2000');
    }
  });

  it.each([
    'signal=metrics&entityId=7',
    'signal=logs&monitorId=8',
    'signal=metrics&intakeProfileId=server-direct&serviceName=checkout&start=1000&end=2000&timeZone=UTC',
    'signal=logs&collectorId=east&environment=prod'
  ])('still refuses genuinely incomplete handoff scope: %s', scope => {
    const query = parseExploreQuery(new URLSearchParams(scope));
    expect(exploreHandoffState(query)).toBe('invalid');
    expect(() => buildSignalApiPath(query)).toThrow();
  });

  it('preserves applicable intake and instance scope when selected identity is unchanged', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC&entityId=7&serviceName=checkout&serviceNamespace=commerce&environment=prod&intakeProfileId=direct&collectorId=east&instance=checkout-1&endpoint=%2Fcheckout'
    );
    const path = new URL(
      buildTraceInvestigationMetricsPath(query, traceSnapshot(identity('7', 'checkout', 'commerce', 'prod')))!,
      'https://hertzbeat.local'
    );
    expect(Object.fromEntries(path.searchParams)).toMatchObject({
      intakeProfileId: 'direct',
      collectorId: 'east',
      instance: 'checkout-1',
      endpoint: '/checkout',
      start: '1000',
      end: '2000'
    });
  });

  it.each([
    ['', '7'],
    ['7', '']
  ] as const)(
    'preserves same-service scope across entity enrichment or absent span identity (%s → %s)',
    (sourceId, selectedId) => {
      const query = traceQuery(
        'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC&serviceName=checkout&serviceNamespace=commerce&environment=prod&intakeProfileId=direct&instance=checkout-1&endpoint=%2Fcheckout' +
          (sourceId ? '&entityId=' + sourceId : '')
      );
      const path = new URL(
        buildTraceInvestigationMetricsPath(query, traceSnapshot(identity(selectedId, 'checkout', 'commerce', 'prod')))!,
        'https://hertzbeat.local'
      );
      expect(Object.fromEntries(path.searchParams)).toMatchObject({
        entityId: '7',
        intakeProfileId: 'direct',
        instance: 'checkout-1',
        endpoint: '/checkout'
      });
    }
  );

  it('clears dependent instance and intake scope when selected identity switches', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC&entityId=7&serviceName=checkout&serviceNamespace=commerce&environment=prod&intakeProfileId=direct&collectorId=east&instance=checkout-1&endpoint=%2Fcheckout'
    );
    const path = new URL(
      buildTraceInvestigationMetricsPath(query, traceSnapshot(identity('8', 'payments', 'commerce', 'prod')))!,
      'https://hertzbeat.local'
    );
    expect(Object.fromEntries(path.searchParams)).toMatchObject({
      entityId: '8',
      serviceName: 'payments',
      serviceNamespace: 'commerce',
      environment: 'prod',
      start: '1000',
      end: '2000'
    });
    for (const key of ['intakeProfileId', 'collectorId', 'instance', 'endpoint'])
      expect(path.searchParams.has(key)).toBe(false);
  });

  it('uses actual selected-child service identity when RED is unavailable and suppresses unnamed handoffs', () => {
    const query = traceQuery('signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC');
    const detail = traceDetail(identity('7', 'root-service', null, 'prod'));
    const child = {
      ...detail,
      ...identity('8', 'child-service', null, 'prod'),
      spanId: '1111111111111111',
      parentSpanId: detail.rootSpanId,
      spanName: 'child',
      startTimeUnixNano: '1000000000',
      highlighted: false,
      statusMessage: null,
      spanKind: null,
      traceState: null,
      scopeName: null,
      scopeVersion: null,
      spanAttributes: {},
      events: [],
      links: [],
      codeNavigationHint: null
    };
    const snapshot: TraceInvestigationSnapshot = {
      ...traceSnapshot(null),
      selectedSpanId: child.spanId,
      gantt: { state: 'ready', reason: 'observed', source: 'greptime_traces', detail: { ...detail, spans: [child] } }
    };
    const path = new URL(buildTraceInvestigationMetricsPath(query, snapshot)!, 'https://hertzbeat.local');
    expect(Object.fromEntries(path.searchParams)).toMatchObject({
      serviceName: 'child-service',
      entityId: '8',
      start: '1000',
      end: '2000'
    });
    snapshot.gantt.detail!.spans[0]!.serviceName = null;
    expect(buildTraceInvestigationMetricsPath(query, snapshot)).toBeUndefined();
    expect(buildTraceInvestigationTopologyPath(snapshot)).toBeUndefined();
  });

  it('uses the selected child service for span logs and restores the checkout trace selection', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&spanId=0123456789abcdef&start=1000&end=2000&timeZone=UTC&entityId=7&serviceName=checkout&serviceNamespace=commerce&environment=prod'
    );
    const detail = traceDetail(identity('7', 'checkout', 'commerce', 'prod'));
    const child = childSpan(detail, identity('8', 'inventory', 'shop', 'staging'), '1111111111111111');
    const snapshot = {
      ...traceSnapshot(null),
      traceId: query.traceId!,
      selectedSpanId: child.spanId,
      gantt: { state: 'ready', reason: 'observed', source: 'greptime_traces', detail: { ...detail, spans: [child] } }
    } as TraceInvestigationSnapshot;

    const logs = parseExploreQuery(
      new URL(buildTraceInvestigationSpanLogsPath(query, snapshot), 'https://hertzbeat.local').searchParams
    );
    expect(logs).toMatchObject({
      signal: 'logs',
      traceId: query.traceId,
      spanId: child.spanId,
      start: query.start,
      end: query.end,
      timeZone: 'UTC',
      entityId: '8',
      serviceName: 'inventory',
      serviceNamespace: 'shop',
      environment: 'staging'
    });

    const restored = parseExploreQuery(new URL(validatedTraceReturn(logs)!, 'https://hertzbeat.local').searchParams);
    expect(restored).toMatchObject({
      signal: 'traces',
      traceId: query.traceId,
      spanId: child.spanId,
      start: query.start,
      end: query.end,
      timeZone: 'UTC',
      entityId: '7',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod'
    });
  });

  it('falls back to the query scope when the selected child has no service label', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC&serviceName=checkout&serviceNamespace=commerce&environment=prod'
    );
    const detail = traceDetail(identity('7', 'checkout', 'commerce', 'prod'));
    const child = childSpan(detail, identity('8', '', 'shop', 'staging'), '1111111111111111');
    const snapshot = {
      ...traceSnapshot(null),
      traceId: query.traceId!,
      selectedSpanId: child.spanId,
      gantt: { state: 'ready', reason: 'observed', source: 'greptime_traces', detail: { ...detail, spans: [child] } }
    } as TraceInvestigationSnapshot;

    const logs = parseExploreQuery(
      new URL(buildTraceInvestigationSpanLogsPath(query, snapshot), 'https://hertzbeat.local').searchParams
    );
    expect(logs).toMatchObject({
      signal: 'logs',
      traceId: query.traceId,
      spanId: child.spanId,
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod'
    });
  });

  it('queries child span logs independently of the collector and route used to find the trace', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC' +
        '&serviceName=checkout&serviceNamespace=shop&environment=production&intakeProfileId=front' +
        '&collectorId=front-collector&instance=front-1&endpoint=%2Fcheckout'
    );
    const detail = traceDetail(identity('', 'checkout', 'shop', 'production'));
    const child = childSpan(detail, identity('', 'inventory', 'shop', 'production'), '1111111111111111');
    const snapshot: TraceInvestigationSnapshot = {
      ...traceSnapshot(null),
      traceId: query.traceId!,
      selectedSpanId: child.spanId,
      gantt: { state: 'ready', reason: 'observed', source: 'greptime_traces', detail: { ...detail, spans: [child] } }
    };
    const path = new URL(buildTraceInvestigationSpanLogsPath(query, snapshot), 'https://hertzbeat.local');
    const logs = parseExploreQuery(path.searchParams);
    const api = new URL(buildSignalApiPath(logs), path.origin);
    expect(api.searchParams.get('serviceName')).toBe('inventory');
    expect(api.searchParams.get('spanId')).toBe(child.spanId);
    for (const key of ['collectorId', 'intakeProfileId', 'instance', 'endpoint']) {
      expect(path.searchParams.has(key), key).toBe(false);
      expect(api.searchParams.has(key), key).toBe(false);
    }
    const restored = new URL(validatedTraceReturn(logs)!, path.origin);
    expect(restored.searchParams.get('collectorId')).toBe('front-collector');
    expect(restored.searchParams.get('endpoint')).toBe('/checkout');
    expect(restored.searchParams.get('spanId')).toBe(child.spanId);
  });

  it('replaces stale URL scope with authoritative Trace RED identity and preserves the exact window', () => {
    const query = traceQuery(
      'signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC&entityId=999&serviceName=stale'
    );
    const snapshot = traceSnapshot(identity('7', 'checkout', 'commerce', 'prod'));

    const metrics = new URL(buildTraceInvestigationMetricsPath(query, snapshot)!, 'https://hertzbeat.local');
    expect(Object.fromEntries(metrics.searchParams)).toMatchObject({
      signal: 'metrics',
      start: '1000',
      end: '2000',
      timeZone: 'UTC',
      entityId: '7',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod'
    });
    expect(metrics.searchParams.has('traceId')).toBe(false);
  });

  it('uses the selected Log identity instead of stale URL context', () => {
    const query = logQuery(
      'signal=logs&logRecordUid=event-1&start=1000&end=2000&timeZone=UTC&entityId=999&serviceName=stale'
    );
    const snapshot = logSnapshot(identity('8', 'payments', null, 'stage'));

    const metrics = new URL(buildLogInvestigationMetricsPath(query, snapshot)!, 'https://hertzbeat.local');
    expect(Object.fromEntries(metrics.searchParams)).toMatchObject({
      signal: 'metrics',
      entityId: '8',
      serviceName: 'payments',
      environment: 'stage',
      start: '1000',
      end: '2000',
      timeZone: 'UTC'
    });
    expect(metrics.searchParams.has('serviceNamespace')).toBe(false);
  });

  it('keeps log metrics on the emitting service when a different service started the trace', () => {
    const query = logQuery(
      'signal=logs&serviceName=caller&serviceNamespace=default&environment=prod&entityId=7&logRecordUid=event-1&start=1000&end=2000&timeZone=UTC'
    );
    const root = traceDetail(identity('7', 'load-generator', 'shop', 'demo'));
    const childId = '1111111111111111';
    const snapshot: LogInvestigationSnapshot = {
      ...logSnapshot(null),
      selectedLog: {
        state: 'ready',
        source: 'greptime_logs',
        reason: 'observed',
        log: {
          logRecordUid: 'event-1',
          timeUnixNano: '1500000000',
          observedTimeUnixNano: null,
          severityNumber: 9,
          severityText: 'INFO',
          body: 'Charge request received.',
          identity: null,
          traceId: 'a'.repeat(32),
          spanId: childId,
          attributes: {},
          resourceAttributes: {
            'service.name': 'payment',
            'service.namespace': 'shop',
            'deployment.environment.name': 'demo'
          }
        }
      },
      trace: {
        state: 'ready',
        source: 'greptime_traces',
        reason: 'observed',
        detail: {
          ...root,
          spans: [childSpan(root, identity('8', 'processor', 'shop', 'demo'), childId)]
        }
      }
    };
    const params = () =>
      new URL(buildLogInvestigationMetricsPath(query, snapshot)!, 'https://hertzbeat.local').searchParams;
    expect(Object.fromEntries(params())).toMatchObject({
      serviceName: 'payment',
      serviceNamespace: 'shop',
      environment: 'demo',
      start: '1000',
      end: '2000'
    });
    expect(params().has('entityId')).toBe(false);
    const record = snapshot.selectedLog.log!;
    record.truncatedFields = { resourceAttributes: ['service.namespace'] };
    expect(buildLogInvestigationMetricsPath(query, snapshot)).toBeUndefined();
    record.truncatedFields = { resourceAttributes: ['deployment.environment.name'] };
    expect(buildLogInvestigationMetricsPath(query, snapshot)).toBeUndefined();
    record.truncatedFields = { resourceAttributes: ['service.name'] };
    expect(params().get('serviceName')).toBe('processor');
    record.resourceAttributes = {};
    expect(params().get('serviceName')).toBe('processor');
    snapshot.selectedLog.log!.spanId = '2222222222222222';
    expect(buildLogInvestigationMetricsPath(query, snapshot)).toBeUndefined();
  });

  it('suppresses unscopeable handoffs and binds topology to a safe authoritative entity', () => {
    const query = traceQuery('signal=traces&traceId=0123456789abcdef0123456789abcdef&start=1000&end=2000&timeZone=UTC');
    expect(buildTraceInvestigationMetricsPath(query, traceSnapshot(null))).toBeUndefined();
    expect(
      buildTraceInvestigationTopologyPath(traceSnapshot(identity('unsafe-id', 'checkout', null, null)))
    ).toBeUndefined();

    const topology = new URL(
      buildTraceInvestigationTopologyPath(traceSnapshot(identity('7', 'checkout', null, 'prod')), 'Asia/Seoul')!,
      'https://hertzbeat.local'
    );
    expect(parseTopologyQuery(topology.searchParams)).toMatchObject({
      focusEntityId: 7,
      environment: 'prod',
      sourceKind: 'otel',
      timeZone: 'Asia/Seoul',
      depth: 1,
      window: { from: 1_000, to: 2_000 }
    });
  });

  it('opens Trace Topology from safe identity even when exact-trace dependencies are empty', () => {
    const snapshot = {
      ...traceSnapshot(identity('7', 'checkout', null, 'prod')),
      dependencies: {
        state: 'empty',
        reason: 'no_data',
        source: 'greptime_traces',
        truncated: false,
        edges: []
      }
    } as TraceInvestigationSnapshot;

    const topology = new URL(buildTraceInvestigationTopologyPath(snapshot)!, 'https://hertzbeat.local');
    expect(parseTopologyQuery(topology.searchParams)).toMatchObject({
      focusEntityId: 7,
      environment: 'prod',
      window: { from: 1_000, to: 2_000 }
    });
  });

  it('binds Log Topology only to selected-log identity and never to a correlated Trace fallback', () => {
    const selectedIdentity = identity('8', 'payments', null, 'stage');
    const topology = new URL(
      buildLogInvestigationTopologyPath(logSnapshot(selectedIdentity), 'Asia/Seoul')!,
      'https://hertzbeat.local'
    );
    expect(parseTopologyQuery(topology.searchParams)).toMatchObject({
      focusEntityId: 8,
      environment: 'stage',
      sourceKind: 'otel',
      timeZone: 'Asia/Seoul',
      window: { from: 1_000, to: 2_000 }
    });

    const fallbackOnly = {
      ...logSnapshot(null),
      trace: {
        state: 'ready',
        reason: 'observed',
        source: 'greptime_traces',
        detail: traceDetail(identity('9', 'trace-only', null, 'prod'))
      }
    } as LogInvestigationSnapshot;
    expect(buildLogInvestigationTopologyPath(fallbackOnly)).toBeUndefined();
    expect(
      buildLogInvestigationTopologyPath(logSnapshot(identity('unsafe-id', 'payments', null, 'stage')))
    ).toBeUndefined();
  });
});

function traceQuery(search: string) {
  const query = parseExploreQuery(new URLSearchParams(search));
  if (query.signal !== 'traces') throw new Error('Trace query expected');
  return query;
}

function logQuery(search: string) {
  const query = parseExploreQuery(new URLSearchParams(search));
  if (query.signal !== 'logs') throw new Error('Log query expected');
  return query;
}

function identity(entityId: string, serviceName: string, serviceNamespace: string | null, environment: string | null) {
  return {
    workspaceId: 'default',
    entityId,
    entityType: 'service',
    serviceName,
    serviceNamespace,
    deploymentEnvironment: environment
  };
}

function traceSnapshot(redIdentity: ReturnType<typeof identity> | null) {
  return {
    window: { start: 1_000, end: 2_000 },
    red: { state: redIdentity ? 'ready' : 'unavailable', identity: redIdentity },
    gantt: { state: 'empty', detail: null }
  } as TraceInvestigationSnapshot;
}

function logSnapshot(selectedIdentity: ReturnType<typeof identity> | null) {
  return {
    window: { start: 1_000, end: 2_000 },
    selectedLog: {
      state: selectedIdentity ? 'ready' : 'empty',
      log: selectedIdentity ? { identity: selectedIdentity } : null
    },
    trace: { state: 'empty', detail: null }
  } as LogInvestigationSnapshot;
}

function traceDetail(serviceIdentity: ReturnType<typeof identity>) {
  return {
    rootState: 'unique' as const,
    rootSpanCount: 1,
    missingParentCount: 0,
    observedStartTime: 1_000,
    observedEndTime: 1_000 + 1,
    representativeSpan: {
      spanId: '0123456789abcdef',
      spanName: 'POST /checkout',
      serviceName: serviceIdentity.serviceName,
      serviceNamespace: serviceIdentity.serviceNamespace,
      startTime: 1_000,
      durationNanos: 1_000_000
    },
    rootSpanId: '0123456789abcdef',
    serviceName: serviceIdentity.serviceName,
    serviceNamespace: serviceIdentity.serviceNamespace,
    deploymentEnvironment: serviceIdentity.deploymentEnvironment,
    entityId: serviceIdentity.entityId,
    entityType: serviceIdentity.entityType,
    rootSpanName: 'POST /checkout',
    durationNanos: '1000000',
    status: 'OK',
    startTime: 1_000,
    errorSpanCount: 0,
    resourceAttributes: {},
    spans: []
  };
}

function childSpan(detail: ReturnType<typeof traceDetail>, service: ReturnType<typeof identity>, spanId: string) {
  return {
    ...detail,
    ...service,
    spanId,
    parentSpanId: detail.rootSpanId,
    spanName: 'child',
    startTimeUnixNano: '1000000000',
    highlighted: false,
    statusMessage: null,
    spanKind: null,
    traceState: null,
    scopeName: null,
    scopeVersion: null,
    spanAttributes: {},
    events: [],
    links: [],
    codeNavigationHint: null
  };
}
