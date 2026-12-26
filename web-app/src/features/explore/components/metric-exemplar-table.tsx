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

import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatShortLocalTime } from '@/shared/time';
import type { MetricExemplar } from '../model/metric-exemplars';
import { formatMetricSeriesLabels } from '../model/metric-sample-model';
import styles from './metric-ready-result.module.css';

export function MetricExemplarTable({
  rows,
  truncated,
  timeZone,
  tracePath
}: {
  rows: MetricExemplar[];
  truncated: boolean;
  timeZone: string;
  tracePath: (sample: MetricExemplar) => string | undefined;
}) {
  const { t } = useTranslation();
  if (!rows.length) return <p role="status">{t('explore.metricExemplars.empty')}</p>;
  return (
    <>
      {truncated && <p role="status">{t('explore.metricExemplars.truncated', { count: rows.length })}</p>}
      <div className={styles.tableViewport}>
        <table className={styles.table} aria-label={t('explore.metricExemplars.title')}>
          <thead>
            <tr>
              <th>{t('explore.metricExemplars.pointTime')}</th>
              <th>{t('explore.metricExemplars.observedTime')}</th>
              <th>{t('exploreMetric.value')}</th>
              <th>{t('exploreMetric.seriesLabels')}</th>
              <th>{t('explore.metricExemplars.trace')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <ExemplarRow
                key={[row.sampleTimeUnixNano, row.timeUnixNano, index].join('/')}
                row={row}
                timeZone={timeZone}
                path={tracePath(row)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ExemplarRow({ row, timeZone, path }: { row: MetricExemplar; timeZone: string; path: string | undefined }) {
  const { t } = useTranslation();
  return (
    <tr>
      <td>
        <SampleTime nanos={row.sampleTimeUnixNano} timeZone={timeZone} />
      </td>
      <td>
        <SampleTime nanos={row.timeUnixNano} timeZone={timeZone} />
      </td>
      <td>
        {row.value} {row.unit}
      </td>
      <td>{row.labelsTruncated ? t('explore.metricExemplars.longLabels') : formatMetricSeriesLabels(row.labels)}</td>
      <td>
        {path ? (
          <Link
            to={path}
            aria-label={
              row.spanId
                ? t('explore.metricExemplars.open', { trace: row.traceId, span: row.spanId })
                : t('explore.metricExemplars.traceOnly', { trace: row.traceId })
            }
          >
            {row.spanId
              ? row.traceId?.slice(0, 12) + '…'
              : t('explore.metricExemplars.traceOnly', { trace: row.traceId?.slice(0, 12) + '…' })}
          </Link>
        ) : row.traceId || row.spanId ? (
          t('explore.metricExemplars.incomplete')
        ) : (
          t('explore.metricExemplars.missing')
        )}
      </td>
    </tr>
  );
}

function SampleTime({ nanos, timeZone }: { nanos: string; timeZone: string }) {
  const millis = Number(BigInt(nanos) / 1_000_000n);
  const exact = new Date(millis).toISOString().replace(/Z$/u, nanos.padStart(6, '0').slice(-6) + 'Z');
  return (
    <time dateTime={exact} title={exact}>
      {formatShortLocalTime(millis, { milliseconds: true, timeZone })}
    </time>
  );
}
