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

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { useSession } from '@/core/auth/session-context';
import { buildServicesPath, servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { formatShortLocalTimeRange } from '@/shared/time';
import { loadServiceResources } from '../api/services-api';
import { serviceRead, type EndpointViewProps } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';
export function useObservedEndpoints(query: ServicesQuery) {
  const navigate = useNavigate();
  const catalog = useCatalogLocation().state;
  const { session } = useSession();
  const workspace = session?.workspaceId ?? '';
  const [revision, setRevision] = useState(0);
  const window = servicesExactWindow(query);
  const enabled = Boolean(workspace && window && query.observed && query.serviceName);
  const result = useQuery({
    queryKey: servicesQueryKeys.resources(workspace, query, revision),
    queryFn: ({ signal }) => loadServiceResources(query, signal),
    enabled,
    retry: false
  });
  const state: EndpointViewProps['state'] = {
    query,
    timeLabel: window ? formatShortLocalTimeRange(window.from, window.to, { timeZone: query.timeZone ?? 'UTC' }) : '',
    canExportCharts: session?.roles.some(role => role === 'ADMIN' || role === 'USER') ?? false,
    validWindow: !!window,
    resources: serviceRead(result, enabled)
  };
  const actions: EndpointViewProps['actions'] = {
    open: path =>
      void navigate(path, { state: path.startsWith(applicationRoutePaths.services + '?') ? catalog : undefined }),
    page: resourcePage =>
      void navigate(buildServicesPath({ ...query, resourcePage, endpointSelection: undefined }), { state: catalog }),
    selectEndpoint: endpointSelection =>
      void navigate(buildServicesPath({ ...query, endpointSelection }), { state: catalog })
  };
  return { state, actions, revision, refresh: () => setRevision(value => value + 1) };
}
