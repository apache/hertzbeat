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

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useSession } from '@/core/auth/session-context';
import { loadServiceDirectory, type ServiceDirectoryPage } from '@/features/services';
import { topologyQueryKeys } from '@/features/topology/queries';
import { entityRoutePaths } from '@/shared/navigation/app-paths';
import { servicesQueryRoot } from '@/shared/service-catalog/service-profile';
import { formatZonedTimeRange, hasExactTimeWindowFields, useSharedTimeOptional } from '@/shared/time';
import { classifyEntityReadError } from '../api/entity-api';
import {
  catalogObservationPlan,
  catalogObservationRow,
  type CatalogObservationView
} from '../model/entity-catalog-observations';
import type { EntityQuery } from '../model/entity-contract';
import { writeCatalogQuery } from '../model/entity-query';
import { entityQueryKeys } from './entity-query-keys';
import { useEntityRegistration } from './use-entity-registration';

function useDirectory(query: EntityQuery) {
  const [params, setParams] = useSearchParams();
  const { session } = useSession();
  const time = useSharedTimeOptional();
  const [now, setNow] = useState(Date.now);
  const plan = catalogObservationPlan(query, params, time?.window ?? { from: now - 30 * 60_000, to: now });
  const workspaceId = session?.workspaceId ?? '';
  const operator = JSON.stringify([workspaceId, session?.username]);
  const request = plan.kind === 'ready' ? plan : undefined;
  const pageIndex = request?.pageIndex ?? 0;
  const read = useQuery({
    queryKey: entityQueryKeys.observations(operator, request?.scope, pageIndex),
    enabled: Boolean(request && workspaceId),
    queryFn: ({ signal }) => loadServiceDirectory({ ...request!.scope, pageIndex }, workspaceId, signal),
    retry: false
  });
  const active = writeCatalogQuery(params, query);
  return {
    plan,
    workspaceId,
    read,
    pageIndex,
    admin: session?.roles.includes('ADMIN') === true,
    returnTo: entityRoutePaths.list + '?' + active.toString(),
    changePage: (page: number) => {
      const next = new URLSearchParams(active);
      if (page > 1) next.set('observedPage', String(page - 1));
      else next.delete('observedPage');
      setParams(writeCatalogQuery(next, query));
    },
    reset: () => setParams(writeCatalogQuery(new URLSearchParams(), query)),
    refresh: () => {
      if (!request || !workspaceId) return;
      if (!hasExactTimeWindowFields(params) && !time?.window) setNow(Date.now());
      else void read.refetch();
    }
  };
}

function observationState({
  plan,
  read,
  workspaceId
}: ReturnType<typeof useDirectory>): CatalogObservationView['kind'] {
  if (plan.kind !== 'ready') return 'invalid';
  if (!workspaceId) return 'permission';
  if (read.isError) return classifyEntityReadError(read.error);
  if (read.isPending) return 'loading';
  return read.data.state;
}

export function useEntityCatalogObservations(query: EntityQuery) {
  const client = useQueryClient();
  const directory = useDirectory(query);
  const { plan, read, workspaceId, admin, refresh } = directory;
  const kind = observationState(directory);
  const page: ServiceDirectoryPage | undefined = kind === 'ready' ? read.data : undefined;
  const request = plan.kind === 'ready' ? plan : undefined;
  const registration = useEntityRegistration({
    scope: request?.scope,
    workspaceId,
    timeZone: request?.timeZone ?? 'UTC',
    canWrite: admin && Boolean(page?.totalElements),
    onApplied: () => {
      void client.invalidateQueries({ queryKey: servicesQueryRoot });
      void client.invalidateQueries({ queryKey: topologyQueryKeys.all });
    }
  });
  const view = catalogView(directory, kind, registration, page);
  return { view, refresh, refreshing: read.isFetching };
}

function catalogView(
  directory: ReturnType<typeof useDirectory>,
  kind: CatalogObservationView['kind'],
  registration: CatalogObservationView['registration'],
  page: ServiceDirectoryPage | undefined
) {
  const { plan, returnTo, changePage, reset, pageIndex } = directory;
  const request = plan.kind === 'ready' ? plan : undefined;
  const view: CatalogObservationView | undefined =
    plan.kind === 'hidden'
      ? undefined
      : {
          kind,
          returnTo,
          changePage,
          reset,
          registration,
          pageIndex,
          timeLabel: request
            ? formatZonedTimeRange(request.scope.start, request.scope.end, { timeZone: request.timeZone })
            : '',
          rows: request && page ? page.content.map(row => catalogObservationRow(row, request, returnTo)) : [],
          total: page?.totalElements ?? 0
        };
  return view;
}
