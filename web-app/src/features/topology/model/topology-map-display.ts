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

import { isRuntimeHealth } from '@/shared/service-catalog/runtime-health';
import type { TopologyNode } from './topology-contract';

export function mapHealthState(health: string) {
  const value = health.trim().toLowerCase();
  if (value === 'warning') return value;
  return isRuntimeHealth(value) ? value : 'unknown';
}

export type TopologyDisplayNode = TopologyNode & { displayLabel?: string };
export function topologyNodeLabel(node: TopologyDisplayNode) {
  return node.displayLabel ?? node.entityName;
}

// Qualify ambiguous labels without changing the service identity used by filters and links.
export function labelTopologyNodes(nodes: TopologyNode[]): TopologyDisplayNode[] {
  const names = new Map<string, number>();
  const qualified = new Map<string, number>();
  const key = (node: TopologyNode) => (node.namespace ? node.namespace + '/' + node.entityName : node.entityName);
  for (const node of nodes) {
    names.set(node.entityName, (names.get(node.entityName) ?? 0) + 1);
    const name = key(node);
    qualified.set(name, (qualified.get(name) ?? 0) + 1);
  }
  if (names.size === nodes.length) return nodes;
  return nodes.map(node => {
    if (names.get(node.entityName) === 1) return node;
    const name = key(node);
    const displayLabel = (qualified.get(name) ?? 0) > 1 && node.environment ? name + ' · ' + node.environment : name;
    return { ...node, displayLabel };
  });
}
