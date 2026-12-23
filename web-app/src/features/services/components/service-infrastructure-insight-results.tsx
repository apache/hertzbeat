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
import { Link } from 'react-router-dom';
import { formatShortLocalTime } from '@/shared/time/format-local-time';
import type { ServiceInfrastructureInsights } from '../model/service-infrastructure-insights';
import styles from './service-insight-panel.module.css';

type Finding = ServiceInfrastructureInsights['findings'][number];

type Props = {
  data: ServiceInfrastructureInsights;
  samplePath: (row: Finding) => string;
  timeZone: string;
};

export function ServiceInfrastructureInsightResults({ data, samplePath, timeZone }: Props) {
  const { t } = useTranslation();
  return (
    <>
      <dl className={styles.populations}>
        <div>
          <dt>{t('services.infrastructureInsights.observedContainers')}</dt>
          <dd>{data.observedContainers}</dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.observations')}</dt>
          <dd>{data.observations}</dd>
        </div>
      </dl>
      {data.status === 'NO_DATA' && <p>{t('services.infrastructureInsights.noData')}</p>}
      {data.status === 'INSUFFICIENT_DATA' && <p>{t('services.infrastructureInsights.insufficient')}</p>}
      {data.status === 'READY' && !data.totalFindings && <p>{t('services.infrastructureInsights.running')}</p>}
      {data.findings.length > 0 && (
        <ul className={styles.results}>
          {data.findings.map(row => (
            <ContainerFinding
              key={JSON.stringify([row.namespace, row.pod, row.uid, row.container])}
              row={row}
              sampleHref={samplePath(row)}
              timeZone={timeZone}
            />
          ))}
        </ul>
      )}
      {data.totalFindings > data.findings.length && (
        <p>{t('services.insights.shown', { shown: data.findings.length, total: data.totalFindings })}</p>
      )}
    </>
  );
}

function ContainerFinding({ row, sampleHref, timeZone }: { row: Finding; sampleHref: string; timeZone: string }) {
  const { t } = useTranslation();
  return (
    <li>
      <div className={styles.heading}>
        <strong>{row.reason}</strong>
      </div>
      <dl className={styles.populations}>
        <div>
          <dt>{t('services.namespace')}</dt>
          <dd>{row.namespace}</dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.pod')}</dt>
          <dd>{row.pod}</dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.container')}</dt>
          <dd>{row.container}</dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.uid')}</dt>
          <dd>{row.uid}</dd>
        </div>
      </dl>
      <dl className={styles.populations}>
        <div>
          <dt>{t('services.infrastructureInsights.samples')}</dt>
          <dd>{row.samples}</dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.firstSeen')}</dt>
          <dd>
            <SampleTime value={row.firstSeenAt} timeZone={timeZone} />
          </dd>
        </div>
        <div>
          <dt>{t('services.infrastructureInsights.lastSeen')}</dt>
          <dd>
            <SampleTime value={row.seenAt} timeZone={timeZone} />
          </dd>
        </div>
      </dl>
      <Link to={sampleHref}>
        {t('services.infrastructureInsights.openSample', {
          namespace: row.namespace,
          pod: row.pod,
          container: row.container
        })}
      </Link>
    </li>
  );
}

function SampleTime({ value, timeZone }: { value: number; timeZone: string }) {
  return (
    <time dateTime={new Date(value).toISOString()}>
      {formatShortLocalTime(value, { date: true, year: true, milliseconds: true, timeZone })}
    </time>
  );
}
