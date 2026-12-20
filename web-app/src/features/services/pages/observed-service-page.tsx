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

import { Alert, Button, Descriptions } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import { buildServicesPath, servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { OperationalPage, OperationalPageHeader, OperationalStatePanel } from '@/shared/operational-page';
import { formatShortLocalTimeRange } from '@/shared/time';
import { ServiceRuntimeSection, type ServiceRuntimeSlot } from '../components/service-runtime-section';
import { buildServiceRuntimeQuery } from '../model/services-navigation';
import { ServiceInsightsSection } from './service-insights-section';
import { ServiceProfilingSection } from './service-profiling-section';
import { ServiceFrontendActivitySection } from './service-frontend-activity';
import { ServiceCostSection } from './service-cost-section';
import { ObservedEndpoints } from './observed-endpoints';
import { ServiceAssignmentAction } from './service-assignment';
import { useObservedService } from '../controller/use-observed-service';
import type { ServiceObservationRow } from '../model/service-observation';
import styles from '../components/services-view.module.css';
import observed from '../components/observed-service.module.css';

export function ObservedServicePage({ query, RuntimeMetrics }: { query: ServicesQuery } & ServiceRuntimeSlot) {
  const { t } = useTranslation();
  const { read, workspaceId, window } = useObservedService(query);
  const directory = buildServicesPath({
    environmentFilter: query.environment,
    ...(window ? { start: window.from, end: window.to, timeZone: query.timeZone } : {})
  });
  return (
    <div className={styles.pageInset}>
      <OperationalPage mode="workspace" inset="compact">
        <OperationalPageHeader
          title={query.serviceName}
          description={window && formatShortLocalTimeRange(window.from, window.to)}
          actions={<Link to={directory}>{t('services.directory')}</Link>}
        />
        {!window ? (
          <OperationalStatePanel kind="error" title={t('services.invalidWindow')} />
        ) : !workspaceId || read.isError ? (
          <OperationalStatePanel
            kind="unavailable"
            title={t('services.performanceUnavailable')}
            action={workspaceId && <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>}
          />
        ) : read.isPending ? (
          <OperationalStatePanel kind="loading" title={t('common.loading')} />
        ) : read.data ? (
          <Observation RuntimeMetrics={RuntimeMetrics} row={read.data} query={query} workspaceId={workspaceId} />
        ) : (
          <OperationalStatePanel kind="empty" title={t('services.pageEmpty')} />
        )}
      </OperationalPage>
    </div>
  );
}

function Observation({
  row,
  query,
  workspaceId,
  RuntimeMetrics
}: ServiceRuntimeSlot & {
  row: ServiceObservationRow;
  query: ServicesQuery;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { identity, entity, registrationConflict, registrationDetached } = row;
  const window = servicesExactWindow(query);
  if (!identity || !window) return null;
  const scope = {
    serviceName: identity.serviceName,
    serviceNamespace: identity.serviceNamespace,
    environment: identity.deploymentEnvironment,
    start: window.from,
    end: window.to
  };
  const evidence = { state: { query }, workspaceId };
  return (
    <div className={observed.observedBody}>
      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
        <Descriptions.Item label={t('services.service')}>{identity.serviceName}</Descriptions.Item>
        <Descriptions.Item label={t('services.namespace')}>{identity.serviceNamespace ?? '—'}</Descriptions.Item>
        <Descriptions.Item label={t('services.environment')}>{identity.deploymentEnvironment ?? '—'}</Descriptions.Item>
      </Descriptions>
      {registrationConflict && <Alert type="warning" showIcon message={t('entityRegistration.conflictHint')} />}
      {registrationDetached && <Alert type="info" showIcon message={t('entityRegistration.detached')} />}
      <ObservedEndpoints query={query}>
        <ServiceAssignmentAction
          scope={scope}
          current={entity?.displayName || entity?.name}
          conflict={registrationConflict}
        />
        {entity && (
          <Link to={buildObservedRecordPath(entity.id, { ...scope, timeZone: query.timeZone ?? 'UTC' })}>
            {t('services.entity')}
          </Link>
        )}
      </ObservedEndpoints>
      <ServiceRuntimeSection
        key={buildServicesPath(query)}
        RuntimeMetrics={RuntimeMetrics}
        source={query}
        query={buildServiceRuntimeQuery(query, identity, window)}
      />
      <ServiceInsightsSection {...evidence} />
      <ServiceProfilingSection {...evidence} />
      <ServiceFrontendActivitySection {...evidence} />
      <ServiceCostSection {...evidence} />
    </div>
  );
}
