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

import { buildTopologyFocusPath, buildTopologyInvestigationPath } from '@/features/topology/navigation';
import type { TopologyNode } from './topology-contract';
import {
  serviceDeploymentLink,
  buildTopologyEntityPath,
  buildTopologySignalPath,
  safeTopologyReturnTo
} from './topology-navigation-model';

describe('topology inspector navigation', () => {
  it('uses the central entity route builder with the complete safe topology return query', () => {
    const source =
      '/topology?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&start=1000&end=2000' +
      '&relationType=calls&hideInternal=false&pageIndex=3&pageSize=50&edgeId=calls%3Aorders' +
      '&token=private&unknown=value';
    const path = buildTopologyEntityPath(42, source);

    expect(path).toContain('/entities/42?returnTo=');
    expect(new URL(path, 'https://hertzbeat.local').searchParams.get('returnTo')).toBe(
      '/topology?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&start=1000&end=2000' +
        '&relationType=calls&hideInternal=false&pageIndex=3&pageSize=50&edgeId=calls%3Aorders'
    );
    expect(path).not.toContain('private');
    expect(path).not.toContain('unknown');
  });

  it('accepts only a valid topology path and public query evidence', () => {
    expect(safeTopologyReturnTo('/topology?depth=2&token=private')).toBe('/topology?depth=2');
    expect(safeTopologyReturnTo('/topology?start=1000')).toBe('/topology');
    expect(safeTopologyReturnTo('/topology-evil?depth=2')).toBe('/topology');
    expect(safeTopologyReturnTo('https://evil.example/topology?depth=2')).toBe('/topology');
    expect(safeTopologyReturnTo('//')).toBe('/topology');
    expect(safeTopologyReturnTo('//[::1')).toBe('/topology');
    expect(safeTopologyReturnTo('//evil.example/topology?depth=2')).toBe('/topology');
    expect(buildTopologyFocusPath({ entityId: 42, returnTo: '//' })).toBe(
      '/topology?focusEntityId=42&depth=2&sourceKind=entity-relation'
    );
  });

  it('builds the canonical entity-relation focus without invented pagination', () => {
    expect(buildTopologyFocusPath({ entityId: 42, environment: ' prod ' })).toBe(
      '/topology?focusEntityId=42&depth=2&environment=prod&sourceKind=entity-relation'
    );
    expect(buildTopologyFocusPath({ entityId: 42 })).toBe(
      '/topology?focusEntityId=42&depth=2&sourceKind=entity-relation'
    );
  });

  it('builds an OTLP investigation focus with the exact evidence window', () => {
    expect(
      buildTopologyInvestigationPath({
        entityId: 7,
        environment: 'prod',
        window: { from: 1_000, to: 2_000 }
      })
    ).toBe('/topology?focusEntityId=7&depth=1&environment=prod&sourceKind=otel&start=1000&end=2000');
  });

  it('reuses a complete safe topology return context and falls back when it is invalid', () => {
    const returnTo =
      '/topology?focusEntityId=7&depth=1&environment=prod&sourceKind=otel&start=1000&end=2000' +
      '&relationType=calls&hideInternal=true&pageIndex=3&pageSize=50&token=private&unknown=value';
    expect(buildTopologyFocusPath({ entityId: 42, environment: 'stage', returnTo })).toBe(
      '/topology?focusEntityId=7&depth=1&environment=prod&sourceKind=otel&start=1000&end=2000' +
        '&relationType=calls&hideInternal=true&pageIndex=3&pageSize=50'
    );
    expect(buildTopologyFocusPath({ entityId: 42, environment: 'stage', returnTo: '/topology?start=1000' })).toBe(
      '/topology?focusEntityId=42&depth=2&environment=stage&sourceKind=entity-relation'
    );
    expect(buildTopologyFocusPath({ entityId: 42, returnTo: '/topology' })).toBe(
      '/topology?focusEntityId=42&depth=2&sourceKind=entity-relation'
    );
    expect(buildTopologyFocusPath({ entityId: 42, returnTo: '/topology?token=private' })).toBe(
      '/topology?focusEntityId=42&depth=2&sourceKind=entity-relation'
    );
  });

  it('keeps an exact selected call map when visiting a service and refuses unrelated graph nodes', () => {
    const query = {
      sourceKind: 'otlp-trace-call',
      depth: 1 as const,
      timeZone: 'Asia/Seoul',
      window: { from: 1000, to: 61000 },
      pageIndex: 2,
      pageSize: 50
    };
    const link = serviceDeploymentLink(serviceNode(), query)!;
    expect(Object.fromEntries(new URL(link.path, 'https://example.test').searchParams)).toMatchObject({
      serviceName: 'checkout',
      serviceNamespace: 'store',
      environment: 'prod',
      observed: 'true',
      start: '1000',
      end: '61000',
      timeZone: 'Asia/Seoul'
    });
    expect(Object.fromEntries(new URLSearchParams(link.state.serviceMapSearch))).toMatchObject({
      sourceKind: 'otlp-trace-call',
      nodeId: 'checkout',
      timeZone: 'Asia/Seoul',
      pageIndex: '2',
      start: '1000',
      end: '61000'
    });
    expect(serviceDeploymentLink({ ...serviceNode(), entityType: 'database' }, query)).toBeUndefined();
    expect(serviceDeploymentLink(serviceNode(), { ...query, sourceKind: 'entity-relation' })).toBeUndefined();
    expect(serviceDeploymentLink(serviceNode(), { ...query, window: { from: 1000, to: 90000000 } })).toBeUndefined();
  });

  it('uses the central exact-window signal handoff for service nodes', () => {
    const path = buildTopologySignalPath(serviceNode(), { from: 1_000, to: 2_000 });

    expect(path).toContain('/explore?');
    expect(path).toContain('signal=metrics');
    expect(path).toContain('serviceName=checkout');
    expect(path).toContain('serviceNamespace=store');
    for (const signal of ['metrics', 'logs', 'traces'] as const) {
      const scoped = buildTopologySignalPath(serviceNode(), { from: 1000, to: 2000 }, 'Asia/Seoul', signal);
      const params = new URL(scoped!, 'https://test.invalid').searchParams;
      expect(Object.fromEntries(params)).toMatchObject({
        signal,
        serviceName: 'checkout',
        serviceNamespace: 'store',
        start: '1000',
        end: '2000',
        timeZone: 'Asia/Seoul'
      });
    }
    expect(path).toContain('environment=prod');
    expect(path).toContain('start=1000');
    expect(path).toContain('end=2000');
  });

  it('does not fabricate signal context for non-service nodes or an absent exact window', () => {
    expect(buildTopologySignalPath({ ...serviceNode(), entityType: 'database' }, { from: 1_000, to: 2_000 })).toBe(
      undefined
    );
    expect(buildTopologySignalPath(serviceNode(), undefined)).toBe(undefined);
  });
});

function serviceNode(): TopologyNode {
  return {
    id: 'checkout',
    entityId: 42,
    entityName: 'checkout',
    entityType: 'service',
    namespace: 'store',
    environment: 'prod',
    health: 'unknown',
    focus: true,
    evidenceBadges: [],
    redMetrics: {
      requestRatePerSecond: null,
      requestCount: null,
      errorRate: null,
      errorCount: null,
      latencyP95Ms: null,
      latencyAvgMs: null
    }
  };
}
