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

import {
  serviceMapFacetKeys,
  type ServiceMapDisplay,
  type ServiceMapFacet
} from '@/shared/navigation/service-map-panel';
import { isRuntimeHealth } from '@/shared/service-catalog/runtime-health';
import { peerBasis, serviceTechnology, type TopologyNode } from './topology-contract';
import type { TopologyPresentation } from './topology-view-model';

function facetValue(node: TopologyNode, key: ServiceMapFacet) {
  if (key === 'nodeOrigin') return peerBasis(node) ? 'inferred' : 'reported';
  if (key === 'technology') return serviceTechnology(node);
  const profile = node.observation?.profile;
  if (!profile) return key === 'monitorHealth' ? 'unknown' : undefined;
  switch (key) {
    case 'monitorHealth':
      return monitored(profile);
    case 'deployment':
      return profile.lastDeploymentAt != null ? 'deployedInWindow' : undefined;
    case 'incidentState':
      return profile.incidentState;
    case 'team':
      return profile.team;
  }
}

function monitored(profile: import('@/shared/service-catalog/service-profile').ServiceProfile) {
  const value =
    profile.monitorHealth ??
    (profile.healthSource === 'alert' || profile.healthSource === 'monitor' ? profile.health : undefined);
  const normalized = value?.trim().toLowerCase();
  return normalized && isRuntimeHealth(normalized) ? normalized : 'unknown';
}

function matches(node: TopologyNode, display: ServiceMapDisplay, skip?: ServiceMapFacet) {
  return serviceMapFacetKeys.every(key => key === skip || !display[key] || display[key] === facetValue(node, key));
}

export function projectServiceFacets(graph: TopologyPresentation['graph'], display: ServiceMapDisplay) {
  if (!serviceMapFacetKeys.some(key => display[key])) return graph;
  const nodes = graph.nodes.filter(node => matches(node, display));
  const visible = new Set(nodes.map(n => n.id));
  return {
    nodes,
    edges: graph.edges.filter(
      e => visible.has(e.sourceNodeId) && e.targetNodeId !== null && visible.has(e.targetNodeId)
    )
  };
}
