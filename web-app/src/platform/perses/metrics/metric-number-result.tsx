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

import { Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { formatShortLocalTime } from '@/shared/time';
import { formatMetricSampleValue, formatMetricSeriesLabels } from './metric-sample-model';
import type { MetricSeries } from './metric-series';
import type { MetricView } from './metric-view';
import { reduceMetricNumber, type MetricNumberCalculation } from './metric-number-model';
import styles from './metric-number-result.module.css';
const COPY = 'explore.metricNumber.';
export function MetricNumberSettings({
  view,
  onChange,
  disabled
}: {
  view: MetricView;
  onChange: (view: MetricView) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (view.mode !== 'number') return null;
  return (
    <Select
      disabled={disabled ?? false}
      aria-label={t(COPY + 'calculation')}
      value={view.numberCalculation ?? 'latest'}
      options={(['latest', 'min', 'max', 'avg', 'sum', 'count'] as const).map(value => ({
        value,
        label: t(COPY + value)
      }))}
      onChange={numberCalculation => onChange({ ...view, numberCalculation })}
    />
  );
}
export function MetricNumberResult({
  series,
  calculation,
  timeZone,
  t
}: {
  timeZone?: string | undefined;
  series: MetricSeries[];
  calculation: MetricNumberCalculation;
  t: TFunction;
}) {
  const rows = series.map(item => ({
    key: item.key,
    metric: [item.refId, item.alias ?? item.name].filter(Boolean).join(' · '),
    labels: formatMetricSeriesLabels(item.labels),
    result: reduceMetricNumber(item, calculation)
  }));
  const first = rows[0];
  const sameMetric = first && rows.length > 1 && rows.every(row => row.metric === first.metric && row.labels);
  const sameCount = first && rows.length > 1 && rows.every(row => row.result.count === first.result.count);
  return (
    <section aria-label={t(COPY + 'title')} className={styles.numbers}>
      <div className={styles.context}>
        <strong>{t(COPY + calculation)}</strong>
        {sameMetric && <span title={first.metric}>{first.metric}</span>}
        {sameCount && <small>{t(COPY + 'pointsPerSeries', { count: first.result.count })}</small>}
      </div>
      <div className={styles.grid}>
        {rows.map(({ key, metric, labels, result }) => {
          const description = [metric, labels].filter(Boolean).join(' · ');
          return (
            <article key={key} className={styles.number} data-metric-number={key} aria-label={description}>
              <h4 title={description}>{sameMetric ? labels : metric}</h4>
              {!sameMetric && labels && (
                <div className={styles.labels} title={labels}>
                  {labels}
                </div>
              )}
              <MetricNumberValue result={result} calculation={calculation} t={t} />
              <LatestSampleTime timestamp={result.timestamp} timeZone={timeZone} />
              {!sameCount && <small>{t(COPY + 'sampleCount', { count: result.count })}</small>}
            </article>
          );
        })}
      </div>
      <details className={styles.help}>
        <summary>{t(COPY + 'scope')}</summary>
        <p>{t(COPY + 'sampleSemantics')}</p>
      </details>
    </section>
  );
}
function LatestSampleTime({ timestamp, timeZone }: { timestamp?: number | undefined; timeZone?: string | undefined }) {
  if (timestamp === undefined) return null;
  const iso = new Date(timestamp).toJSON();
  if (!iso) return null;
  return (
    <small className={styles.timestamp}>
      <time dateTime={iso} title={iso}>
        {formatShortLocalTime(timestamp, { date: true, year: true, milliseconds: timestamp % 1000 !== 0, timeZone })}
      </time>
    </small>
  );
}
function MetricNumberValue({
  result,
  calculation,
  t
}: {
  result: ReturnType<typeof reduceMetricNumber>;
  calculation: MetricNumberCalculation;
  t: TFunction;
}) {
  return (
    <div className={styles.value}>
      {result.kind === 'ready' ? (
        <strong title={String(result.value)} aria-label={String(result.value)}>
          {formatMetricSampleValue(result.value)}
        </strong>
      ) : (
        <span role="status">{t(COPY + (result.kind === 'empty' ? 'noData' : 'unavailable'))}</span>
      )}
      {result.kind === 'ready' &&
        (calculation === 'count' ? <span>{t(COPY + 'points')}</span> : result.unit && <span>{result.unit}</span>)}
    </div>
  );
}
