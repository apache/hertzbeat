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
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceInsight, ServiceInsights } from '../model/service-insights';
import type { ServiceLogInsights } from '../model/service-log-insights';
import {
  buildResourceSamplePath,
  buildServiceDeploymentPath,
  buildServiceLogRecordPath
} from '../model/services-navigation';
import styles from './service-insight-panel.module.css';

type Data = ServiceInsights | ServiceLogInsights;
type Row = Data['findings'][number];

function emptyReason(data: Data) {
  if ('status' in data) {
    if (data.status === 'NO_DATA') return 'services.insights.noLogs';
    if (data.totalFindings > 0) return 'services.insights.missingLogSample';
    return data.status === 'INSUFFICIENT_DATA'
      ? 'services.insights.insufficientLogs'
      : 'services.insights.noLogOutlier';
  }
  if (!data.requests) return 'services.requestTime.empty';
  return data.comparableGroups ? 'services.insights.none' : 'services.insights.insufficient';
}

export function ServiceInsightResults({ data, query }: { data: Data; query: ServicesQuery }) {
  const { t } = useTranslation();
  if (!data.findings.length) return <p>{t(emptyReason(data))}</p>;
  return (
    <>
      <ul className={styles.results}>
        {data.findings.map(row => (
          <li key={JSON.stringify([row.kind, row.dimension, row.value])}>
            <InsightEvidence row={row} query={query} />
          </li>
        ))}
      </ul>
      {data.totalFindings > data.findings.length && (
        <p>{t('services.insights.shown', { shown: data.findings.length, total: data.totalFindings })}</p>
      )}
      {'status' in data && data.status === 'INSUFFICIENT_DATA' && <p>{t('services.insights.missingLogSample')}</p>}
    </>
  );
}

function InsightEvidence({ row, query }: { row: Row; query: ServicesQuery }) {
  const { t, i18n } = useTranslation();
  const isLog = 'logRecordUid' in row;
  const sample = isLog
    ? buildServiceLogRecordPath(query, row.logRecordUid, { from: row.seenAt, to: row.seenAt + 1 })
    : buildResourceSamplePath(query, { traceId: row.traceId, spanId: row.spanId, sampleTime: row.seenAt });
  const event = !isLog && row.deployment && buildServiceDeploymentPath(query, row.deployment);
  return (
    <>
      <div className={styles.heading}>
        <strong>{t(row.kind === 'ERROR_RATE' ? 'services.errorRate' : 'services.insights.latency')}</strong>
        <span>
          {row.dimension} = {row.value}
        </span>
      </div>
      <dl className={styles.populations}>
        {(['cohort', 'comparison'] as const).map(key => {
          const group = row[key];
          const logs = 'logs' in group;
          return (
            <div key={key}>
              <dt>{t(logs ? 'services.insights.logGroups.' + key : 'services.insights.' + key)}</dt>
              <dd>
                {formatMeasure(row.kind, group, i18n.language)} ·{' '}
                {logs
                  ? t('services.insights.logCount', { count: group.logs })
                  : t('services.insights.requests', { count: group.requests })}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className={styles.links}>
        {sample && <Link to={sample}>{t(isLog ? 'signalDashboard.openLog' : 'exploreLog.openTrace')}</Link>}
        {event && <Link to={event}>{t('services.insights.deployment')}</Link>}
      </div>
    </>
  );
}

function formatMeasure(kind: ServiceInsight['kind'], group: Row['cohort'], locale: string) {
  if (kind === 'ERROR_RATE' || 'logs' in group) {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
      group.errors / ('logs' in group ? group.logs : group.requests)
    );
  }
  if (group.meanLatencyMs === null) return '—';
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'millisecond', maximumFractionDigits: 2 }).format(
    group.meanLatencyMs
  );
}
