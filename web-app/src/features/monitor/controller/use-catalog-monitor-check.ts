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

import { skipToken, useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import {
  entityQueryKeys,
  loadEntityDetail,
  registeredMonitorService,
  type EntityDetail
} from '@/features/entity/queries';
import { loadServiceObservation } from '@/features/services';
import type { CatalogMonitorContext } from '@/shared/navigation/catalog-monitor';

export function useCatalogMonitorCheck(context: CatalogMonitorContext | undefined) {
  const workspace = useSession().session?.workspaceId;
  const query = useQuery({
    queryKey: entityQueryKeys.monitorCreation(workspace, context),
    queryFn:
      context?.identity && workspace ? ({ signal }) => matchesCatalogRecord(context, workspace, signal) : skipToken,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false
  });
  const status = (): 'loading' | 'ready' | 'unverified' => {
    if (!context) return 'ready';
    if (!context.identity || query.isError) return 'unverified';
    if (!query.isFetchedAfterMount) return 'loading';
    return query.data === true ? 'ready' : 'unverified';
  };
  return {
    status: status(),
    recheck: async () => {
      const result = await query.refetch();
      return result.isSuccess && result.data === true;
    }
  };
}

async function matchesCatalogRecord(context: CatalogMonitorContext, workspace: string, signal: AbortSignal) {
  const { deployment, entityId } = context;
  if (deployment) {
    // The observed directory resolves both automatic matches and explicit catalog assignments.
    const row = await loadServiceObservation(
      {
        ...deployment,
        observed: true,
        serviceNamespace: deployment.serviceNamespace ?? undefined,
        environment: deployment.environment ?? undefined
      },
      workspace,
      signal
    );
    return row?.entity?.id === entityId && !row.registrationConflict && !row.registrationDetached;
  }
  const detail = await loadEntityDetail(entityId, signal);
  return matchesRegisteredService(detail, context);
}

function matchesRegisteredService(detail: EntityDetail, { entityId, identity }: CatalogMonitorContext) {
  if (detail.entity.id !== entityId || detail.entity.type !== 'service' || !identity) return false;
  const current = registeredMonitorService(detail.entity, detail.identities);
  return (
    current?.serviceName === identity.serviceName &&
    current.serviceNamespace === identity.serviceNamespace &&
    current.environment === identity.environment
  );
}
