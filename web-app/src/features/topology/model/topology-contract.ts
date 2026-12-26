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

import type { ServiceProfile } from '@/shared/service-catalog/service-profile';

export type CallMeasurements = {
  senderP95Ms: number | null;
  senderSamples: number;
  receiverP95Ms: number | null;
  receiverSamples: number;
  deliveries: number;
  publishes: number;
};

export type TopologyRedMetrics = {
  requestRatePerSecond: number | null;
  requestCount: number | null;
  errorRate: number | null;
  errorCount: number | null;
  latencyP95Ms: number | null;
  latencyAvgMs: number | null;
  measurements?: CallMeasurements | null | undefined;
};

export type TopologyNode = {
  id: string;
  entityId: number | null;
  entityName: string;
  observation?: { name: string; namespace: string; environment: string; profile: ServiceProfile };
  entityType: string;
  namespace: string;
  environment: string;
  health: string;
  focus: boolean;
  evidenceBadges: string[];
  redMetrics: TopologyRedMetrics;
};

export type TopologyEdge = {
  id: string;
  relationId: number | null;
  sourceNodeId: string;
  targetNodeId: string | null;
  sourceEntityId: number | null;
  targetEntityId: number | null;
  targetRef: string | null;
  sampleTraceId: string | null;
  sampleSpanId: string | null;
  sampleTime?: number | undefined;
  firstSeen: string | null;
  lastSeen: string | null;
  relationType: string;
  relationSource: string;
  status: string;
  score: number | null;
  evidenceBadges: string[];
  redMetrics: TopologyRedMetrics;
};

export type TopologyTimelineEvent = {
  id: string;
  edgeId: string | null;
  entityId: number | null;
  sourceKind: string;
  eventType: string;
  title: string;
  detail: string;
  actor: string;
  occurredAt: string;
};

export type TopologyPartialReason = 'entity_seed_limit' | 'edge_page' | 'relation_batch' | 'service_profiles';

export type TopologyEdgePage = {
  pageIndex: number;
  pageSize: number;
  totalElements: number;
  hasNext: boolean;
};

export type TopologyGraph = {
  nextCursor?: string | undefined;
  continuationAnchor?: string | undefined;
  selectionPages?: ReadonlyMap<string, string> | undefined;
  apiBacked: true;
  focusEntityId: number | null;
  depth: number;
  partial: boolean;
  partialReasons: TopologyPartialReason[];
  edgePage: TopologyEdgePage;
  sourceKinds: string[];
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  impactTimeline: TopologyTimelineEvent[];
};

export function peerBasis(node: TopologyNode) {
  return node.evidenceBadges.includes('inferred-peer') ? node.evidenceBadges.at(-1) : undefined;
}

export function serviceTechnology(node: TopologyNode) {
  return peerBasis(node) ? node.entityType : node.observation?.profile.technology;
}
export function observedCountKey(metrics: TopologyRedMetrics) {
  if (metrics.requestCount && metrics.measurements?.deliveries === metrics.requestCount) return 'serviceMap.deliveries';
  if (metrics.requestCount && metrics.measurements?.publishes === metrics.requestCount) return 'serviceMap.publishes';
  return 'services.requests';
}
