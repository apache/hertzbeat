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

import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import {
  buildServicesPath,
  parseServicesQuery,
  servicesExactWindow,
  type ServicesQuery
} from '@/shared/navigation/services-path';

import {
  serviceCallSource,
  type TopologyQuery,
  type TopologyRouteSelection,
  parseTopologyQuery
} from '../model/topology-model';
import { safeTopologyContext } from '../model/topology-navigation-model';
import { serviceMapPath } from './service-map-handoff';

function sameScope(list: ServicesQuery, map: TopologyQuery) {
  return (
    list.search === map.search &&
    list.environmentFilter === map.environment &&
    list.start === map.window?.from &&
    list.end === map.window?.to &&
    (list.timeZone ?? 'UTC') === map.timeZone
  );
}

function previousMap(query: ServicesQuery, search: string | undefined) {
  if (!search) return;
  const path = safeTopologyContext(applicationRoutePaths.topology + search);
  if (!path) return;
  const map = parseTopologyQuery(new URLSearchParams(path.split('?')[1]));
  return map.sourceKind === serviceCallSource && !map.focusEntityId && sameScope(query, map) ? path : undefined;
}

export function mapFromDirectory(query: ServicesQuery, previous?: string) {
  const window = servicesExactWindow(query);
  if (!window || query.observed || query.entityId) return;
  try {
    const to =
      previousMap(query, previous) ??
      serviceMapPath({
        sourceKind: serviceCallSource,
        depth: 1,
        window,
        timeZone: query.timeZone ?? 'UTC',
        ...(query.environmentFilter && { environment: query.environmentFilter }),
        ...(query.search && { search: query.search })
      });
    if (!safeTopologyContext(to)) return;
    return { to, state: { serviceListSearch: buildServicesPath(query).slice(applicationRoutePaths.services.length) } };
  } catch {
    // A list search may exceed the map filter limit. Keep the original list usable.
    return;
  }
}

export function directoryFromMap(query: TopologyQuery, selected: TopologyRouteSelection, previous?: string) {
  if (query.sourceKind !== serviceCallSource || query.focusEntityId || !query.window) return;
  const { from: start, to: end } = query.window;
  const timeZone = query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!servicesExactWindow({ start, end, timeZone })) return;
  const list = parseServicesQuery(new URLSearchParams(previous));
  const current = { ...query, timeZone };
  const to = buildServicesPath({
    search: query.search,
    environmentFilter: query.environment,
    start,
    end,
    timeZone,
    view: list.view,
    sort: list.sort,
    order: list.order,
    pageIndex: sameScope(list, current) ? list.pageIndex : undefined
  });
  const map = serviceMapPath(current, selected);
  return { to, state: { serviceMapSearch: map.slice(applicationRoutePaths.topology.length) } };
}
