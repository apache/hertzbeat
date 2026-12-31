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

import { useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '@/core/auth/session-context';
import { useCatalogLocation } from '@/shared/navigation/use-catalog-location';
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';

import { flowVisitSchema, type EndpointFlowPosition, type EndpointFlowVisit } from '../model/endpoint-flow';

const empty: EndpointFlowPosition = { expanded: false, bounds: {}, target: null };

export function useEndpointFlowVisit(scope: string, query: ServicesQuery): EndpointFlowVisit {
  const location = useLocation();
  const catalog = useCatalogLocation().state;
  const navigate = useNavigate();
  const { session } = useSession();
  const identity = JSON.stringify([session?.workspaceId, session?.username, scope]);
  const stored = flowVisitSchema.safeParse((location.state as { endpointFlow?: unknown } | null)?.endpointFlow);
  const position = stored.success && stored.data.identity === identity ? stored.data : empty;
  function change(patch: Partial<EndpointFlowPosition>) {
    void navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      {
        replace: true,
        flushSync: true,
        preventScrollReset: true,
        state: { ...catalog, endpointFlow: { ...position, ...patch, identity } }
      }
    );
  }
  function openTrace(path: string) {
    const returnTo = buildServicesPath({ ...query, timeZone: query.timeZone ?? 'UTC' });
    void navigate(path, {
      state: { serviceMapReturn: { path: returnTo, catalog, endpointFlow: { ...position, identity } } }
    });
  }
  return { position, change, openTrace };
}
