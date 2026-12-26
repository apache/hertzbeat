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

import { useTranslation } from 'react-i18next';
import { Button } from 'antd';
import { buildExplorePath } from '@/features/explore';
import type { ServiceContext } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { sampleWindow } from '../navigation/sample-window';
import { MapNavigationLink } from './map-navigation-link';
import styles from './service-context.module.css';

type DeploymentProps = { data: ServiceContext; scope: ServiceTrendScope; stamp: Intl.DateTimeFormat };

/** Deployment events reported inside the selected window. */
export function ServiceDeploymentEvidence({ data, scope, stamp }: DeploymentProps) {
  const { t } = useTranslation();
  return (
    <details className={styles.section}>
      <summary>
        {t('serviceMap.context.deployments')}
        <span>{data.deployments[0] ? stamp.format(data.deployments[0].time) : '—'}</span>
      </summary>
      {data.deployments.map((event, i) => (
        <div className={styles.item} key={event.logUid ?? i}>
          <div>
            <strong>{event.version ?? t('serviceMap.context.deployed')}</strong>
            <small>{stamp.format(event.time)}</small>
          </div>
          {event.logUid && (
            <MapNavigationLink to={logPath(scope, event.time, event.logUid)}>
              {t('serviceMap.context.viewEvent')}
            </MapNavigationLink>
          )}
        </div>
      ))}
      {!data.deployments.length && <p>{t('serviceMap.context.noDeployments')}</p>}
    </details>
  );
}

type VersionProps = {
  data: ServiceContext;
  stamp: Intl.DateTimeFormat;
  compare?: (() => void) | undefined;
};

/** Versions observed on spans, independent of whether a deployment event was reported. */
export function ServiceObservedVersions({ data, stamp, compare }: VersionProps) {
  const { t } = useTranslation();
  return (
    <details className={styles.section}>
      <summary>
        {t('serviceMap.context.versions')}
        <span>{data.versions[0]?.version ?? '—'}</span>
      </summary>
      {data.versions.map(v => (
        <div key={v.version} className={styles.version}>
          <strong>{v.version}</strong>
          <small>
            {stamp.format(v.firstSeen)} – {stamp.format(v.lastSeen)}
          </small>
        </div>
      ))}
      {!data.versions.length && <p>{t('serviceMap.context.noVersions')}</p>}
      {compare && (
        <Button type="link" size="small" onClick={compare}>
          {t('serviceMap.context.compareVersions')}
        </Button>
      )}
    </details>
  );
}
function logPath({ window, source, zone }: ServiceTrendScope, time: number, uid: string) {
  const selected = sampleWindow(window, time);
  return buildExplorePath({
    signal: 'logs',
    timeRange: 'last-30m',
    start: selected.from,
    end: selected.to,
    logRecordUid: uid,
    serviceName: source.observation?.name ?? source.entityName,
    ...(source.namespace && { serviceNamespace: source.namespace }),
    ...(source.environment && { environment: source.environment }),
    ...(zone && { timeZone: zone })
  });
}
