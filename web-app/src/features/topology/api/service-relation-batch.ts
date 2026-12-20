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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import { parseTopologyGraph } from './topology-schema';
import type { TopologyGraph } from '../model/topology-contract';

const response = z.object({
  graph: z.unknown(),
  nextCursor: z.string().min(1).max(110).nullable(),
  sampleTimes: z.record(z.string(), z.number().int().nonnegative())
});
export async function loadRelationBatch(
  params: URLSearchParams,
  signal?: AbortSignal,
  view: 'page' | 'map' = 'page'
): Promise<TopologyGraph> {
  const query = new URLSearchParams(params);
  for (const field of ['sourceKind', 'pageIndex', 'pageSize', 'timeZone']) query.delete(field);
  const result = response.parse(
    await apiMessageGet('/api/topology/relations?' + query.toString(), signal ? { signal } : undefined)
  );
  const graph = parseTopologyGraph(result.graph);
  if (view === 'map') return fullMapBatch(graph, result);
  return relationPage(graph, result, params);
}

function relationPage(graph: TopologyGraph, result: z.infer<typeof response>, params: URLSearchParams): TopologyGraph {
  const pageSize = Number(params.get('pageSize') ?? 25);
  const pageIndex = Number(params.get('pageIndex') ?? 0);
  const totalElements = graph.edges.length;
  const hasNext = (pageIndex + 1) * pageSize < totalElements;
  const edges = graph.edges
    .slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
    .map(edge => ({ ...edge, sampleTime: result.sampleTimes[edge.id] }));
  const ids = new Set(edges.flatMap(edge => [edge.sourceNodeId, edge.targetNodeId]));
  return {
    ...graph,
    nextCursor: result.nextCursor ?? undefined,
    edges,
    nodes: graph.nodes.filter(node => ids.has(node.id)),
    partial: pageIndex > 0 || hasNext || result.nextCursor !== null,
    partialReasons: pageIndex > 0 || hasNext || result.nextCursor !== null ? ['edge_page'] : [],
    edgePage: { pageIndex, pageSize, totalElements, hasNext }
  };
}

function fullMapBatch(graph: TopologyGraph, result: z.infer<typeof response>): TopologyGraph {
  const nextCursor = result.nextCursor ?? undefined;
  return {
    ...graph,
    nextCursor,
    edges: graph.edges.map(edge => ({ ...edge, sampleTime: result.sampleTimes[edge.id] })),
    partial: graph.partial || Boolean(nextCursor),
    partialReasons: nextCursor
      ? [...new Set([...graph.partialReasons, 'relation_batch' as const])]
      : graph.partialReasons
  };
}
