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

import { serviceMapFacetKeys, type ServiceMapPanelScope } from '@/shared/navigation/service-map-panel';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';

import {
  hasControlCharacter,
  parseTopologyQuery,
  parseTopologySelection,
  writeTopologyQuery,
  writeTopologySelection,
  type TopologyQuery,
  type TopologyRouteSelection
} from '../model/topology-model';

export function serviceMapPath(query: TopologyQuery, selected: TopologyRouteSelection = { kind: 'none' }) {
  return applicationRoutePaths.topology + '?' + writeTopologySelection(writeTopologyQuery(query), selected).toString();
}

export function readServiceMapHandoffPath(path: string) {
  const route = readServiceMapRoute(path);
  if (!route || !matchesServiceMapQuery(route)) return;
  const { query } = route;
  if (!query.window || !query.timeZone || query.window.to - query.window.from > serviceMapHistoryMs) return;
  return { scope: mapScope(query), window: query.window, timeZone: query.timeZone };
}

function matchesServiceMapQuery({
  params,
  query,
  selection
}: {
  params: URLSearchParams;
  query: TopologyQuery;
  selection: TopologyRouteSelection;
}) {
  const serialized = writeTopologySelection(writeTopologyQuery(query), selection);
  return params.size === serialized.size && [...serialized].every(([key, value]) => params.get(key) === value);
}

function readServiceMapRoute(path: string) {
  if (!path.startsWith(applicationRoutePaths.topology + '?') || path.length > 8192 || /[#\\\r\n]/u.test(path)) return;
  const params = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  if ([...params.values()].some(hasControlCharacter)) return;
  try {
    const query = parseTopologyQuery(params);
    const selection = parseTopologySelection(params);
    if (query.sourceKind === 'otlp-trace-call') return { query, selection, params };
  } catch {
    return;
  }
}

function mapScope(query: TopologyQuery): ServiceMapPanelScope {
  const keys = [
    'environment',
    'focusEntityId',
    'relationType',
    'hideInternal',
    'search',
    'groupBy',
    'centerService',
    'centerNamespace',
    'centerNodeId',
    'direction',
    ...serviceMapFacetKeys
  ] as const;
  return {
    version: 1,
    sourceKind: 'otlp-trace-call',
    depth: query.depth,
    ...(query.focusEntityId && query.pageSize ? { pageSize: query.pageSize } : {}),
    ...Object.fromEntries(keys.filter(key => query[key] !== undefined).map(key => [key, query[key]]))
  };
}
