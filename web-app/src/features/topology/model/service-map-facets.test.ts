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

import type { ServiceProfile } from '@/shared/service-catalog/service-profile';
import type { TopologyNode } from './topology-contract';
import { projectServiceFacets } from './service-map-facets';

const metrics = {
  requestRatePerSecond: null,
  requestCount: null,
  errorRate: null,
  errorCount: null,
  latencyP95Ms: null,
  latencyAvgMs: null
};

function node(profile: ServiceProfile | null, id = 'service:checkout'): TopologyNode {
  return {
    id,
    entityId: 1,
    entityName: 'checkout',
    ...(profile ? { observation: { name: 'checkout', namespace: 'shop', environment: 'prod', profile } } : {}),
    entityType: 'service',
    namespace: 'shop',
    environment: 'prod',
    health: profile?.health ?? 'unknown',
    focus: false,
    evidenceBadges: ['otlp-trace-call'],
    redMetrics: metrics
  };
}

function profile(patch: Partial<ServiceProfile>): ServiceProfile {
  return {
    technology: null,
    team: null,
    application: null,
    health: null,
    monitorHealth: null,
    owner: null,
    healthSource: null,
    evaluatedAt: null,
    lastTraceAt: null,
    lastDeploymentAt: null,
    incidentState: null,
    ...patch
  };
}

describe('service map health facets', () => {
  it('keeps inferred, missing and incident-only evidence unknown to the monitor filter', () => {
    const nodes = [
      node(null, 'peer'),
      node(profile({ health: 'unknown' }), 'missing'),
      node(profile({ health: 'critical', healthSource: 'incident' }), 'incident')
    ];
    expect(projectServiceFacets({ nodes, edges: [] }, { monitorHealth: 'unknown' }).nodes).toEqual(nodes);
    expect(projectServiceFacets({ nodes, edges: [] }, { monitorHealth: 'critical' }).nodes).toHaveLength(0);
  });
  it('keeps the retained monitor health distinct from incident severity', () => {
    const nodes = [node(profile({ health: 'critical', healthSource: 'incident', monitorHealth: 'healthy' }))];
    expect(projectServiceFacets({ nodes, edges: [] }, { monitorHealth: 'healthy' }).nodes).toEqual(nodes);
    expect(projectServiceFacets({ nodes, edges: [] }, { monitorHealth: 'critical' }).nodes).toHaveLength(0);
  });
});
