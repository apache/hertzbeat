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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { serviceRecordPath } from '../model/services-navigation';
import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import { buildServicesPath, servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { ServiceHealthStatus } from '@/shared/service-catalog/service-health-status';
import type { ServicePerformanceRow } from '../model/service-performance-model';

function monitorBindingsPath({ entity, identity, state }: ServicePerformanceRow, query: ServicesQuery) {
  const returnTo = buildServicesPath(query);
  const window = servicesExactWindow(query);
  const path =
    state === 'ready' && identity?.serviceNamespace && identity.deploymentEnvironment && window
      ? buildObservedRecordPath(
          entity.id,
          {
            serviceName: identity.serviceName,
            serviceNamespace: identity.serviceNamespace,
            environment: identity.deploymentEnvironment,
            start: window.from,
            end: window.to,
            timeZone: query.timeZone ?? 'UTC'
          },
          returnTo
        )
      : serviceRecordPath(entity.id, query);
  return path + '#entity-monitors';
}

function registeredHealth({ entity }: ServicePerformanceRow) {
  const status = entity.statusEvidence;
  if (!status) return;
  const healthSource = status.activeAlertCount ? ('alert' as const) : status.monitorTotal ? ('monitor' as const) : null;
  return { health: status.status, healthSource, evaluatedAt: status.evaluatedAt };
}

export function ServiceHealthCell({
  row,
  query,
  open
}: {
  row: ServicePerformanceRow;
  query: ServicesQuery;
  open: (path: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ServiceHealthStatus evidence={registeredHealth(row)} timeZone={query.timeZone}>
      <Button size="small" onClick={() => open(monitorBindingsPath(row, query))}>
        {t('entity.sections.monitors')}
      </Button>
    </ServiceHealthStatus>
  );
}
