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

import { useEffect } from 'react';
import { registeredMonitorService } from '@/features/entity/queries';
import { mapFromDirectory } from '@/features/topology/navigation';
import { NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useOwnedSearchParams } from '@/shared/navigation/use-owned-search-params';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import {
  buildServicesPath,
  parseServicesQuery,
  servicesExactWindow,
  type ServicesQuery
} from '@/shared/navigation/services-path';
import { useQueryDraft } from '@/shared/query-context';
import { formatShortLocalTimeRange, useSharedTime } from '@/shared/time';
import {
  buildObservedDeploymentPath,
  buildServiceSignalPath,
  buildDeploymentDirectoryPath,
  serviceRecordPath
} from '../model/services-navigation';
import {
  serviceRead,
  committedServiceQuery,
  type ServicesActions,
  type ServicesViewModel
} from '../model/services-model';
import { useServiceQueries } from './use-service-queries';

export function useServicesController(): { state: ServicesViewModel; actions: ServicesActions } {
  const { params, query, time, update, open, navigate, map, returnRowId } = useDirectoryRoute();
  const window = servicesExactWindow(query);
  const draft = useQueryDraft<ServicesViewModel['draft']>(params.toString(), {
    search: query.search ?? '',
    environment: query.environmentFilter ?? ''
  });
  const { list, performance, detail, red, operations, freshness, enabled, validId, refresh } = useServiceQueries(
    query,
    time.refreshRevision
  );
  const signalSource = registeredSignalSource(query, { enabled, red, detail });
  const paths = { ...servicePaths(query, signalSource, enabled), map };
  return {
    state: {
      query,
      returnRowId,
      draft: draft.value,
      list: serviceRead(list),
      performance: serviceRead(performance),
      detail: serviceRead(detail, validId),
      identity: enabled && !red.error ? red.data?.identity : undefined,
      red: serviceRead(red, enabled),
      operations: serviceRead(operations, enabled),
      freshness: serviceRead(freshness, enabled),
      validWindow: Boolean(window),
      timeLabel: window ? formatShortLocalTimeRange(window.from, window.to, { timeZone: query.timeZone ?? 'UTC' }) : '',
      paths
    },
    actions: {
      updateDraft: draft.setValue,
      query: () => {
        if (!window && !draft.value.range) return;
        const next = committedServiceQuery(query, draft.value, Date.now());
        draft.setValue({ search: next.search ?? '', environment: next.environmentFilter ?? '' });
        update(next);
      },
      select: (id, identity) => update(withSignalIdentity(selectedServiceQuery(query, id), identity)),
      directoryQuery: patch => update({ ...selectedServiceQuery(query), ...patch, pageIndex: undefined }),
      directory: () => update(selectedServiceQuery(query), query.entityId),
      page: pageIndex => update({ ...query, pageIndex }),
      operation: (operation, errorsOnly) => {
        if (!signalSource || !paths.traces) return;
        const next = { ...signalSource, operation, errorsOnly };
        void navigate(buildServiceSignalPath(next, 'traces'));
      },
      open: path => open(path, paths.endpoints),
      refresh
    }
  };
}

function useDirectoryRoute() {
  const [params, setParams] = useOwnedSearchParams();
  const time = useSharedTime();
  const navigate = useNavigate();
  const { state } = useCatalogLocation();
  // A quick Back from Explore can remount the directory after the detail has already closed.
  // Keep the focus target on this push only, outside the shareable URL and forwarded catalog state.
  const row = (useLocation().state as { serviceReturnRow?: unknown } | null)?.serviceReturnRow;
  const returnRowId =
    useNavigationType() === NavigationType.Push && typeof row === 'string' && /^[1-9]\d{0,19}$/.test(row)
      ? row
      : undefined;
  const query = withInitialWindow(parseServicesQuery(params), time.window);
  const canonical = buildServicesPath(query);
  useEffect(() => {
    if (!params.has('start') && !params.has('end') && time.window) {
      setParams(canonical.split('?')[1] ?? '', { replace: true, state });
    }
  }, [canonical, params, setParams, state, time.window]);

  const update = (next: ServicesQuery, focusRowId?: string) => {
    const changed =
      next.search !== query.search ||
      next.environmentFilter !== query.environmentFilter ||
      !Object.is(next.start, query.start) ||
      !Object.is(next.end, query.end);
    const origin = changed ? undefined : state;
    setParams(buildServicesPath(next).split('?')[1] ?? '', {
      state: focusRowId ? { ...origin, serviceReturnRow: focusRowId } : origin
    });
  };
  const open = (path: string, endpoints?: string) => {
    const origin =
      path === endpoints
        ? { ...state, serviceListSearch: new URL(canonical, 'https://hertzbeat.local').search }
        : undefined;
    void navigate(path, { state: origin });
  };
  return {
    params,
    query,
    time,
    update,
    open,
    navigate,
    returnRowId,
    map: mapFromDirectory(query, state?.serviceMapSearch)
  };
}

function withInitialWindow(source: ServicesQuery, window: { from: number; to: number } | undefined): ServicesQuery {
  if (source.start != null || source.end != null || !window) return source;
  return {
    ...source,
    start: window.from,
    end: window.to,
    timeZone: source.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  };
}
const serviceDimensions = ['serviceName', 'serviceNamespace', 'environment'] as const;

function registeredSignalSource(
  query: ServicesQuery,
  { enabled, red, detail }: Pick<ReturnType<typeof useServiceQueries>, 'enabled' | 'red' | 'detail'>
) {
  if (!query.entityId) return query;
  if (!enabled || !detail.data) return;
  if (red.data && !red.error) return withSignalIdentity(query, red.data.identity);
  if (serviceDimensions.every(key => query[key])) return query;
  // A partial catalog identity can widen a request across deployments. Let RED resolve conflicts.
  const identity = registeredMonitorService(detail.data.entity, detail.data.identities);
  if (identity && serviceDimensions.every(key => identity[key] && (!query[key] || query[key] === identity[key]))) {
    return { ...query, ...identity };
  }
  // An entity-scoped investigation is still available if the RED read independently failed.
  return red.isPending ? undefined : query;
}

function servicePaths(source: ServicesQuery, query: ServicesQuery | undefined, selected: boolean) {
  if (!query)
    return {
      traces: '',
      logs: '',
      metrics: '',
      ...(selected && { entity: serviceRecordPath(Number(source.entityId), source) })
    };
  const valid = servicesExactWindow(query);
  return {
    traces: valid ? buildServiceSignalPath(query, 'traces') : '/explore?signal=traces',
    logs: valid ? buildServiceSignalPath(query, 'logs') : '/explore?signal=logs',
    metrics: valid ? buildServiceSignalPath(query, 'metrics') : '/explore?signal=metrics',
    ...(selected
      ? {
          entity: serviceRecordPath(Number(query.entityId), query),
          endpoints: buildObservedDeploymentPath(query),
          deployments: buildDeploymentDirectoryPath(query)
        }
      : {})
  };
}

function selectedServiceQuery(query: ServicesQuery, id?: number): ServicesQuery {
  return {
    view: query.view,
    sort: query.sort,
    order: query.order,
    search: query.search,
    environmentFilter: query.environmentFilter,
    pageIndex: query.pageIndex,
    start: query.start,
    end: query.end,
    timeZone: query.timeZone,
    entityId: id === undefined ? undefined : String(id)
  };
}

function withSignalIdentity(query: ServicesQuery, identity: ServicesViewModel['identity']) {
  return identity
    ? {
        ...query,
        serviceName: identity.serviceName,
        serviceNamespace: identity.serviceNamespace ?? undefined,
        environment: identity.deploymentEnvironment ?? undefined
      }
    : query;
}
