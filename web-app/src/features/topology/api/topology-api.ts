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

import { serviceMapDisplayKeys } from '../model/service-map-query';
import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';
import { completeMapProfiles, loadMapProfiles } from './service-map-observations';
import { ApiMessageError, apiMessageGet } from '@/core/http/api-message';

import {
  serviceCallSource,
  TopologyContractError,
  writeTopologyQuery,
  type TopologyFailure,
  type TopologyQuery
} from '../model/topology-model';
import { loadRelationBatch } from './service-relation-batch';
import { usesRelationBatch } from '../model/service-relation-pages';
import { parseTopologyGraph } from './topology-schema';

const topologyPath = '/api/topology';

export async function loadTopologyGraph(query: TopologyQuery, signal?: AbortSignal) {
  const graph = readGraph(query, signal);
  if (
    query.sourceKind !== serviceCallSource ||
    !query.window ||
    query.window.to - query.window.from > serviceMapHistoryMs
  )
    return graph;
  const [result, profiles] = await Promise.all([
    graph,
    query.focusEntityId || query.after ? { services: [], partial: false } : loadMapProfiles(query, signal)
  ]);
  return completeMapProfiles(result, profiles, query, signal);
}

async function readGraph(query: TopologyQuery, signal?: AbortSignal) {
  const params = writeTopologyQuery(query);
  params.delete('centerNodeId');
  for (const key of serviceMapDisplayKeys) params.delete(key);
  if (usesRelationBatch(query)) return loadRelationBatch(params, signal);
  const value = await apiMessageGet(`${topologyPath}?${params.toString()}`, signal ? { signal } : undefined);
  return parseTopologyGraph(value);
}

export function classifyTopologyError(error: unknown): TopologyFailure {
  if (error instanceof TopologyContractError) return { kind: 'contract' };
  if (error instanceof ApiMessageError) {
    if (error.status === 401 || error.status === 403) return { kind: 'permission' };
    if (error.code === 15) return { kind: 'unavailable' };
    if (error.cause !== undefined || [0, 502, 503, 504].includes(error.status ?? 0)) return { kind: 'unavailable' };
  }
  return { kind: 'error' };
}
