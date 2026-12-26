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

import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceObservationRow } from '../model/service-observation';
import { EntityRegistration } from '@/features/entity/catalog';
import { useEntityRegistration } from '@/features/entity/queries';
import { topologyQueryKeys } from '@/features/topology/queries';
import { servicesQueryKeys } from '../controller/services-query-keys';
import { useAssignmentOwner, type AssignmentScope } from '../controller/use-service-assignment';

type Props = { scope: AssignmentScope; timeZone: string; workspaceId: string };

export function ServiceCatalogAction({
  scope,
  workspaceId,
  row,
  query
}: Omit<Props, 'timeZone'> & { row: ServiceObservationRow; query: ServicesQuery }) {
  const { t } = useTranslation();
  const owner = useAssignmentOwner(scope);
  const timeZone = query.timeZone ?? 'UTC';
  if (row.entity) {
    const target = buildObservedRecordPath(
      row.entity.id,
      { ...scope, timeZone },
      buildServicesPath({ ...query, timeZone })
    );
    return <Link to={target}>{t('services.entity')}</Link>;
  }
  if (!owner || row.registrationConflict || row.registrationDetached) return null;
  return <DeploymentRegistration key={owner} scope={scope} workspaceId={workspaceId} timeZone={timeZone} />;
}

function DeploymentRegistration({ scope, workspaceId, timeZone }: Props) {
  const client = useQueryClient();
  const registration = useEntityRegistration({
    scope: {
      ...scope,
      serviceNamespace: scope.serviceNamespace ?? undefined,
      environment: scope.environment ?? undefined,
      serviceSelection: 'deployment'
    },
    timeZone,
    workspaceId,
    canWrite: true,
    onApplied: () => {
      void client.invalidateQueries({ queryKey: servicesQueryKeys.all });
      void client.invalidateQueries({ queryKey: topologyQueryKeys.all });
    }
  });
  return <EntityRegistration registration={registration} />;
}
