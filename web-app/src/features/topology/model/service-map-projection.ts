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

import type { ServiceMapDisplay } from '@/shared/navigation/service-map-panel';
import { serviceMapDisplayKeys } from './service-map-query';
import { serviceCallSource } from './topology-service-source';
import { projectServiceFacets } from './service-map-facets';
import type { TopologyNode, TopologyGraph } from './topology-contract';
import type { TopologyQuery } from './topology-model';
import type { TopologyPresentation } from './topology-view-model';

type Graph = TopologyPresentation['graph'];
type MapProjection = ServiceMapDisplay & Partial<Pick<TopologyQuery, 'depth'>>;

export function visibleServiceCalls(graph: TopologyGraph, query?: TopologyQuery) {
  if (
    query?.sourceKind !== serviceCallSource ||
    !(query.centerNodeId || serviceMapDisplayKeys.some(key => key !== 'groupBy' && query[key]))
  )
    return graph;
  const { nodes, edges } = projectServiceMap(graph, query as MapProjection, Boolean(query.search));
  const links = new Set(edges.map(edge => edge.id));
  const entities = new Set(nodes.flatMap(node => (node.entityId == null ? [] : [node.entityId])));
  const impactTimeline = graph.impactTimeline.filter(event =>
    event.edgeId ? links.has(event.edgeId) : event.entityId != null && entities.has(event.entityId)
  );
  return { ...graph, nodes, edges, impactTimeline };
}

export function focusedServicePreview(graph: TopologyGraph, query: TopologyQuery) {
  if (
    !query.centerNodeId ||
    !query.centerService ||
    graph.partial ||
    graph.nextCursor ||
    graph.edgePage.hasNext ||
    graph.edgePage.pageIndex ||
    graph.edgePage.totalElements !== graph.edges.length
  )
    return;
  const preview = visibleServiceCalls(graph, query);
  if (!preview.nodes.some(node => node.id === query.centerNodeId)) return;
  return { ...preview, depth: query.depth, edgePage: { ...preview.edgePage, totalElements: preview.edges.length } };
}

export function projectServiceMap(graph: Graph, display: MapProjection, expanded: boolean) {
  const name = (node: TopologyNode) => node.observation?.name ?? node.entityName;
  const { nodes, edges } = projectServiceFacets(graph, display);
  if (display.centerService) return serviceDependencies({ nodes, edges }, display);
  const search = display.search?.trim().toLocaleLowerCase();
  if (!search && nodes.length === graph.nodes.length) return { nodes, edges, center: undefined, hidden: 0 };
  const matches = new Set(
    nodes.filter(node => !search || name(node).toLocaleLowerCase().includes(search)).map(node => node.id)
  );
  const connectors =
    !search || matches.size === graph.nodes.length ? new Set<string>() : connectingNodes(graph.edges, matches);
  const visible = expanded ? new Set([...matches, ...connectors]) : matches;
  return {
    nodes: graph.nodes.filter(node => visible.has(node.id)),
    edges: graph.edges.filter(
      edge => visible.has(edge.sourceNodeId) && edge.targetNodeId !== null && visible.has(edge.targetNodeId)
    ),
    center: undefined,
    hidden: connectors.size
  };
}

function serviceDependencies(graph: Graph, display: MapProjection) {
  const center = resolveCenter(graph.nodes, display);
  const edges = center ? dependencyEdges(graph.edges, center.id, display) : [];
  const visible = new Set([center?.id, ...edges.flatMap(edge => [edge.sourceNodeId, edge.targetNodeId])]);
  // Overview and scoped reads may return the same neighbors in different storage orders.
  const nodes = graph.nodes.filter(node => visible.has(node.id)).sort((a, b) => a.id.localeCompare(b.id));
  return { nodes, edges, center, hidden: 0 };
}

function dependencyEdges(edges: Graph['edges'], center: string, display: MapProjection) {
  const outbound = new Set([center]);
  const inbound = new Set([center]);
  if (display.depth === 2) {
    for (const edge of edges) {
      if (edge.sourceNodeId === center && edge.targetNodeId) outbound.add(edge.targetNodeId);
      if (edge.targetNodeId === center) inbound.add(edge.sourceNodeId);
    }
  }
  return edges.filter(
    edge =>
      (display.direction !== 'upstream' && outbound.has(edge.sourceNodeId)) ||
      (display.direction !== 'downstream' && edge.targetNodeId !== null && inbound.has(edge.targetNodeId))
  );
}

function resolveCenter(nodes: Graph['nodes'], display: ServiceMapDisplay) {
  if (!display.centerService) return;
  const candidates = nodes.filter(
    node =>
      (node.observation?.name ?? node.entityName) === display.centerService &&
      (display.centerNamespace === undefined || (node.namespace ?? '') === display.centerNamespace)
  );
  if (display.centerNodeId) return candidates.find(node => node.id === display.centerNodeId);
  return candidates.length === 1 ? candidates[0] : undefined;
}

// Keep observed paths between matches. A hidden intermediate never becomes a direct call.
function connectingNodes(edges: Graph['edges'], matches: Set<string>) {
  const connectors = new Set<string>();
  if (matches.size < 2) return connectors;
  const neighbors = new Map<string, string[]>();
  for (const { sourceNodeId: from, targetNodeId: to } of edges) {
    if (!to) continue;
    for (const [a, b] of [
      [from, to],
      [to, from]
    ] as const) {
      const list = neighbors.get(a) ?? [];
      list.push(b);
      neighbors.set(a, list);
    }
  }
  for (const root of matches) collectPaths(root, neighbors, matches, connectors);
  return connectors;
}

function collectPaths(root: string, neighbors: Map<string, string[]>, matches: Set<string>, connectors: Set<string>) {
  const parent = new Map<string, string>([[root, root]]),
    queue = [root];
  for (let i = 0; i < queue.length; i++)
    for (const next of neighbors.get(queue[i]!) ?? []) {
      if (parent.has(next)) continue;
      parent.set(next, queue[i]!);
      if (matches.has(next)) {
        let id = queue[i]!;
        while (id !== root && !matches.has(id)) {
          connectors.add(id);
          id = parent.get(id)!;
        }
      } else queue.push(next);
    }
}
