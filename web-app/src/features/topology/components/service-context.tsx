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
import { MapNavigationLink } from './map-navigation-link';
import { applicationRoutePaths, buildMonitorDetailPath, buildEntityDetailPath } from '@/shared/navigation/app-paths';
import { useTranslation } from 'react-i18next';
import {
  hasConfiguredObjective,
  hasDeploymentEvidence,
  hasOpenIncident,
  type ServiceContext
} from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { ServiceDeploymentEvidence, ServiceObservedVersions } from './service-release-evidence';
import { ServiceAvailability } from './service-availability';
import { ServiceBurnRateEvidence } from './service-burn-rate-evidence';
import styles from './service-context.module.css';

type Props = { data: ServiceContext; scope: ServiceTrendScope; edit: () => void; compare?: (() => void) | undefined };
export function ServiceContextSection({ data, scope, edit, compare }: Props) {
  const { t, i18n } = useTranslation();
  const stamp = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: scope.zone
  });
  const mon = data.monitoring;
  const deploymentEvidence = hasDeploymentEvidence(data);
  const objectiveConfigured = hasConfiguredObjective(data);
  const openIncident = hasOpenIncident(data);
  return (
    <section className={styles.context} aria-label={t('serviceMap.context.title')}>
      <div className={styles.heading}>
        <strong>{t('serviceMap.context.title')}</strong>
        <Button size="small" type="link" onClick={edit}>
          {t('serviceMap.context.settings')}
        </Button>
      </div>
      {mon && (
        <p>
          {t('serviceMap.context.monitorCounts', {
            up: mon.monitorUpCount,
            down: mon.monitorDownCount,
            paused: mon.monitorPausedCount,
            alerts: mon.activeAlertCount
          })}
        </p>
      )}
      <BoundMonitors data={data} scope={scope} />
      {deploymentEvidence && <ServiceDeploymentEvidence data={data} scope={scope} stamp={stamp} />}
      {data.versions.length > 0 && <ServiceObservedVersions data={data} stamp={stamp} compare={compare} />}
      {objectiveConfigured && <ServiceAvailability key={scope.source.id} data={data} scope={scope} />}
      {data.settings.burnRate && data.burnRate && (
        <ServiceBurnRateEvidence configuration={data.settings.burnRate} evaluation={data.burnRate} scope={scope} />
      )}
      {openIncident && <ServiceIncidents data={data} stamp={stamp} />}
      <SupplementaryContext data={data} scope={scope} stamp={stamp} />
    </section>
  );
}
function SupplementaryContext({
  data,
  scope,
  stamp
}: {
  data: ServiceContext;
  scope: ServiceTrendScope;
  stamp: Intl.DateTimeFormat;
}) {
  const { t } = useTranslation();
  const deploymentEvidence = hasDeploymentEvidence(data);
  const objectiveConfigured = hasConfiguredObjective(data);
  const openIncident = hasOpenIncident(data);
  if (deploymentEvidence && data.versions.length > 0 && objectiveConfigured && openIncident) return null;
  return (
    <details className={styles.section}>
      <summary>{t('serviceMap.context.supplementary')}</summary>
      {!deploymentEvidence && <ServiceDeploymentEvidence data={data} scope={scope} stamp={stamp} />}
      {!data.versions.length && <ServiceObservedVersions data={data} stamp={stamp} />}
      {!objectiveConfigured && <ServiceAvailability key={scope.source.id} data={data} scope={scope} />}
      {!openIncident && <ServiceIncidents data={data} stamp={stamp} />}
    </details>
  );
}
function ServiceIncidents({ data, stamp }: { data: ServiceContext; stamp: Intl.DateTimeFormat }) {
  const { t } = useTranslation();
  const empty = data.settings.componentId ? 'common.unavailable' : 'serviceMap.context.noComponent';
  return (
    <details className={styles.section}>
      <summary>
        {t('serviceMap.context.incidents')}
        <span>{data.componentName ? data.incidents.length : '—'}</span>
      </summary>
      {data.componentName && (
        <p className={styles.monitorLinks}>
          {data.componentName}
          <MapNavigationLink to={applicationRoutePaths.status}>
            {t('statusManagement.openPublicPage')}
          </MapNavigationLink>
        </p>
      )}
      {data.incidents.map(e => (
        <div key={e.id} className={styles.version}>
          <strong>{e.name}</strong>
          <small>
            {t(
              e.state < 0
                ? 'services.unknown'
                : 'statusManagement.' + ['investigating', 'identified', 'monitoring', 'resolved'][e.state]
            )}{' '}
            · {stamp.format(e.startTime)}
          </small>
        </div>
      ))}
      {!data.incidents.length && <p>{t(data.componentName ? 'serviceMap.context.noIncidents' : empty)}</p>}
    </details>
  );
}
function BoundMonitors({ data, scope }: { data: ServiceContext; scope: ServiceTrendScope }) {
  const { t } = useTranslation();
  if (!data.monitors || data.monitors.length === 0) return null;
  return (
    <div className={styles.monitorLinks}>
      {data.monitors.map(monitor => (
        <MapNavigationLink key={monitor.id} to={buildMonitorDetailPath(monitor.id)}>
          {monitor.name}
        </MapNavigationLink>
      ))}
      {data.moreMonitors && scope.source.entityId != null && (
        <MapNavigationLink to={buildEntityDetailPath(scope.source.entityId)}>
          {t('serviceMap.allBoundMonitors')}
        </MapNavigationLink>
      )}
    </div>
  );
}
