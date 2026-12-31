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

import type { TopologyGraph } from './topology-contract';
import { serviceCallSource, topologyPageSizes, type TopologyQuery } from './topology-model';
import type { TopologyPresentation } from './topology-view-model';

export function usesRelationBatch(query: TopologyQuery) {
  return query.sourceKind === serviceCallSource && query.focusEntityId === undefined && query.window !== undefined;
}

// Only services with no visible calls in the whole batch belong on page one as isolated nodes.
export function topologyEvidencePage(view: TopologyPresentation, query?: TopologyQuery) {
  if (!query || !usesRelationBatch(query) || view.summary.edgePage.pageSize) {
    return { rows: view.metricRows, edgePage: view.summary.edgePage };
  }
  const { pageIndex = 0, pageSize = topologyPageSizes[0] } = query;
  const { edges } = view.graph;
  const start = pageIndex * pageSize;
  const hasNext = start + pageSize < edges.length;
  const edgePage = { pageIndex, pageSize, totalElements: edges.length, hasNext };
  if (!pageIndex && !hasNext) return { rows: view.metricRows, edgePage };

  const page = edges.slice(start, start + pageSize);
  const calls = new Set(page.map(edge => edge.id));
  const endpoints = new Set(page.flatMap(edge => [edge.sourceNodeId, edge.targetNodeId]));
  const linked = pageIndex === 0 ? new Set(edges.flatMap(edge => [edge.sourceNodeId, edge.targetNodeId])) : undefined;
  const rows = view.metricRows.filter(row => {
    if (row.kind === 'edge') return calls.has(row.edgeId);
    return endpoints.has(row.nodeId) || (linked && !linked.has(row.nodeId));
  });
  return { rows, edgePage };
}

export type RelationPage = { index: number; after?: string };
export function nextMapPage(graph: TopologyGraph, loaded: RelationPage[]): RelationPage | undefined {
  if (graph.focusEntityId != null) {
    const index = graph.edgePage.pageIndex + 1;
    if (graph.edgePage.hasNext && !loaded.some(page => page.index === index)) return { index };
    return;
  }
  const after = graph.nextCursor;
  if (after && !loaded.some(page => page.after === after)) return { index: 0, after };
}

/** Continuation pages repeat both ends of an edge. Keep the first canonical identity. */
export function combinedTopologyPages(pages: TopologyGraph[]) {
  const first = pages[0]!;
  if (pages.length === 1) return first;
  const last = pages.at(-1)!;
  const nodes = new Map(first.nodes.map(node => [node.id, node]));
  const edges = new Map(first.edges.map(edge => [edge.id, edge]));
  for (const { nodes: batch, edges: links } of pages.slice(1)) {
    for (const node of batch) if (!nodes.has(node.id)) nodes.set(node.id, node);
    for (const edge of links) if (!edges.has(edge.id)) edges.set(edge.id, edge);
  }
  const partialReasons = [...new Set(pages.flatMap(page => page.partialReasons))].filter(reason => {
    if (reason === 'relation_batch') return Boolean(last.nextCursor);
    if (reason === 'edge_page') return last.edgePage.hasNext;
    return true;
  });
  return {
    ...first,
    nextCursor: last.nextCursor,
    edgePage: last.edgePage,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    partial: partialReasons.length > 0 || pages.some(page => page.partial && !page.partialReasons.length),
    partialReasons
  };
}
