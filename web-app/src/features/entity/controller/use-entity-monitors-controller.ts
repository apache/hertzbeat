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

import { skipToken, useQuery } from '@tanstack/react-query';
import { createPath, useLocation, useNavigate, type Location } from 'react-router-dom';

import { useSession } from '@/core/auth/session-context';
import { monitorCapabilities, useCatalogMonitorCheck } from '@/features/monitor';
import { buildCatalogMonitorCreatePath, catalogMonitorOrigin } from '@/shared/navigation/catalog-monitor';

import { classifyEntityReadError, loadEntityMonitors } from '../api/entity-api';
import { registeredMonitorService } from '../model/catalog-service-identity';
import type { EntityDetail, EntityMonitorQuery } from '../model/entity-contract';
import {
  normalizeEntityMonitorQuery,
  readEntityMonitorQuery,
  writeEntityMonitorQuery
} from '../model/entity-monitor-query';
import type { EntityMonitorEvidence } from '../model/entity-view-model';
import { entityQueryKeys } from './entity-query-keys';

export function useEntityMonitorsController(entityId: number | undefined, detail: EntityDetail | undefined) {
  const location: Location<unknown> = useLocation();
  const navigate = useNavigate();
  const query = readEntityMonitorQuery(new URLSearchParams(location.search));
  const setQuery = (next: EntityMonitorQuery) =>
    void navigate(
      { pathname: location.pathname, search: writeEntityMonitorQuery(location.search, next), hash: location.hash },
      { replace: true, state: location.state, preventScrollReset: true }
    );
  const result = useQuery({
    queryKey: entityQueryKeys.monitors(entityId, query),
    queryFn: entityId === undefined ? skipToken : ({ signal }) => loadEntityMonitors(entityId, query, signal),
    retry: false
  });
  const evidence = resolveMonitors(result.isPending, result.error, result.data);
  const createPath = useServiceMonitorPath(detail, location, evidence);
  return {
    state: {
      query,
      evidence,
      createPath,
      refreshing: result.isFetching && !result.isPending
    },
    actions: {
      changeMonitorPage: (pageIndex: number) => setQuery(normalizeEntityMonitorQuery({ ...query, pageIndex })),
      changeMonitorFilters: (filters: Pick<EntityMonitorQuery, 'status' | 'app'>) =>
        setQuery(normalizeEntityMonitorQuery(filters)),
      refreshMonitors: () => {
        void result.refetch();
      }
    }
  };
}

function useServiceMonitorPath(
  detail: EntityDetail | undefined,
  location: Location<unknown>,
  evidence: EntityMonitorEvidence
) {
  const { canWrite } = monitorCapabilities(useSession().session?.roles ?? []);
  const showCreate =
    canWrite && detail?.entity.type === 'service' && (evidence.kind === 'ready' || evidence.kind === 'empty');
  const origin = showCreate
    ? catalogMonitorOrigin(
        createPath({ ...location, hash: '#entity-monitors' }),
        registeredMonitorService(detail.entity, detail.identities)
      )
    : undefined;
  const check = useCatalogMonitorCheck(origin?.deployment ? origin : undefined);
  return origin && check.status === 'ready' ? buildCatalogMonitorCreatePath(origin) : undefined;
}

function resolveMonitors(
  pending: boolean,
  error: Error | null,
  page: Awaited<ReturnType<typeof loadEntityMonitors>> | undefined
): EntityMonitorEvidence {
  if (pending) return { kind: 'loading' };
  if (error) return { kind: classifyEntityReadError(error) };
  if (!page) return { kind: 'error' };
  if (page.totalElements === 0) return { kind: 'empty' };
  return { kind: 'ready', records: page.content, total: page.totalElements };
}
