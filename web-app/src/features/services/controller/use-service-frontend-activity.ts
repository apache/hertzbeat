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

import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import type { ServiceFrontendActivity } from '@/shared/navigation/service-frontend-activity';
import { buildServicesPath } from '@/shared/navigation/services-path';
import { loadServiceFrontendImpact } from '../api/service-frontend-impact';
import { serviceProviderScope } from '../model/service-provider-scope';
import { serviceRead, type ServicesViewModel } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';

export function useServiceFrontendActivity(state: Pick<ServicesViewModel, 'query'>, workspaceId: string) {
  const scope = serviceProviderScope(state);
  const selection = state.query.frontendActivity;
  const navigate = useNavigate();
  const location = useCatalogLocation();
  const params = new URLSearchParams(scope?.params);
  for (const [key, value] of Object.entries(selection ?? {})) {
    if (value) params.set(key, value);
  }
  const enabled = Boolean(scope && selection);
  const read = useQuery({
    queryKey: servicesQueryKeys.frontendActivity(params.toString(), workspaceId),
    enabled,
    queryFn: ({ signal }) => loadServiceFrontendImpact(params.toString(), scope!.window, signal),
    retry: false
  });
  function select(frontendActivity: ServiceFrontendActivity | undefined) {
    void navigate(buildServicesPath({ ...state.query, frontendActivity }), {
      replace: true,
      state: location.state,
      preventScrollReset: true
    });
  }
  return { available: Boolean(scope), selection, select, result: serviceRead(read, enabled) };
}
