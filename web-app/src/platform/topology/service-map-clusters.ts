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

import type { MapNode, MapEdge } from './service-map-layout';

type Picked = { kind: 'node' | 'edge'; id: string };
export function overviewClusters(
  nodes: MapNode[],
  edges: MapEdge[],
  expanded: ReadonlySet<string>,
  selected: Picked | undefined,
  other: string,
  groupIcon: string
) {
  const visible = priorityNodes(nodes, edges, selected);
  const membership = new Map<string, string>();
  const groups = new Map<string, MapNode>();
  for (const n of nodes) {
    const label = n.group ?? n.owner ?? other,
      id = 'cluster/' + JSON.stringify(label);
    if (visible.has(n.id)) continue;
    let group = groups.get(id);
    if (!group) {
      group = { id, name: label, icon: groupIcon, status: 'unknown', members: 0 };
      groups.set(id, group);
    }
    group.members = (group.members ?? 0) + 1;
    if (!expanded.has(id)) membership.set(n.id, id);
  }
  const displayed = nodes.filter(n => !membership.has(n.id));
  const collapsed = [...groups.values()].filter(g => !expanded.has(g.id));
  const points: MapNode[] = [...displayed, ...collapsed];
  return { nodes: points, edges: clusterEdges(points, edges, membership, groups), groups };
}
function clusterEdges(
  points: MapNode[],
  edges: MapEdge[],
  membership: Map<string, string>,
  groups: Map<string, MapNode>
) {
  const names = new Map(points.map(n => [n.id, n.name]));
  const lines: MapEdge[] = [],
    bundles = new Map<string, MapEdge>();
  for (const edge of edges) {
    const source = membership.get(edge.source) ?? edge.source,
      target = membership.get(edge.target) ?? edge.target;
    if (source === edge.source && target === edge.target) {
      lines.push(edge);
      continue;
    }
    if (source === target) continue;
    const id = 'bundle/' + JSON.stringify([source, target]);
    let bundle = bundles.get(id);
    if (!bundle) {
      bundle = {
        id,
        source,
        target,
        name: names.get(source) + ' → ' + names.get(target),
        status: 'unknown',
        errors: 0,
        groups: [source, target].filter(key => groups.has(key))
      };
      bundles.set(id, bundle);
    }
    bundle.errors = (bundle.errors ?? 0) + (edge.errors ?? 0);
    if (edge.status === 'error') bundle.status = 'error';
  }
  return [...lines, ...bundles.values()];
}

function priorityNodes(nodes: MapNode[], edges: MapEdge[], selected: Picked | undefined) {
  const grouped = nodes.some(n => n.group);
  const visible = new Set<string>();
  const weight = new Map<string, number>();
  for (const edge of edges) {
    const score = 1 + Math.min(edge.errors ?? 0, 1000) * 8;
    for (const id of [edge.source, edge.target]) weight.set(id, (weight.get(id) ?? 0) + score);
    if (selected?.kind === 'edge' && selected.id === edge.id) {
      visible.add(edge.source);
      visible.add(edge.target);
    }
  }
  if (selected?.kind === 'node') visible.add(selected.id);
  // Keep a real, immediately inspectable neighborhood even before opening a large ownership group.
  const ranked = [...nodes].sort(
    (a, b) => (weight.get(b.id) ?? 0) - (weight.get(a.id) ?? 0) || a.id.localeCompare(b.id)
  );
  for (const n of ranked.slice(0, grouped ? 3 : 6)) visible.add(n.id);
  return visible;
}
