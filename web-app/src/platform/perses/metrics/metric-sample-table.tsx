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

import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { formatShortLocalTime } from '@/shared/time';
import { SignalResultTable } from '../runtime/signal-result-table';
import {
  buildMetricSampleSnapshot,
  formatMetricSampleValue,
  formatMetricSeriesLabels,
  METRIC_SAMPLE_PAGE_SIZE,
  type MetricSampleRow
} from './metric-sample-model';
import type { MetricSeries } from './metric-series';
import styles from './metric-sample-table.module.css';

type Props = {
  series: MetricSeries[];
  timeZone?: string | undefined;
  context: 'explore' | 'dashboard';
  t: TFunction;
};

function sampleReferences(series: MetricSeries[]) {
  return series.map((item, index) => {
    const label = [item.refId, item.alias, item.name].filter(Boolean);
    const name = [...new Set(label)].join(' · ');
    const labels = formatMetricSeriesLabels(item.labels);
    const id = '#' + (index + 1);
    return { id, name, labels, full: [id, name, labels].filter(Boolean).join(' ') };
  });
}

export function MetricSampleTable({ series, timeZone, context, t }: Props) {
  const samples = useMemo(() => buildMetricSampleSnapshot(series, Infinity).rows, [series]);
  const [requested, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(samples.length / METRIC_SAMPLE_PAGE_SIZE) - 1);
  const page = Math.min(requested, last);
  if (requested !== page) setPage(page);
  const start = page * METRIC_SAMPLE_PAGE_SIZE;
  const end = Math.min(start + METRIC_SAMPLE_PAGE_SIZE, samples.length);
  const origins = series.some(item => item.sampleOrigins);
  const dashboard = context === 'dashboard';
  const references = useMemo(() => sampleReferences(series), [series]);
  const title = t('explore.samples');
  return (
    <div className={styles.samples}>
      {!dashboard && (
        <section className={styles.seriesLabels} tabIndex={0} aria-label={t('exploreMetric.seriesLabels')}>
          {references.map(({ id, name, labels }) => (
            <div key={id}>
              <strong>
                {id} {name}
              </strong>
              <span>{labels}</span>
            </div>
          ))}
        </section>
      )}
      {last > 0 && (
        <nav aria-label={title} className={styles.pager}>
          <Button size="small" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('explore.perses.previousPage')}
          </Button>
          <span aria-live="polite" aria-atomic="true">
            {start + 1}–{end} / {samples.length}
          </span>
          <Button size="small" disabled={page === last} onClick={() => setPage(page + 1)}>
            {t('explore.perses.nextPage')}
          </Button>
        </nav>
      )}
      <SampleGrid rows={samples.slice(start, end)} {...{ references, timeZone, t, dashboard, origins }} />
    </div>
  );
}
type GridProps = Pick<Props, 'timeZone' | 't'> & {
  references: ReturnType<typeof sampleReferences>;
  rows: MetricSampleRow[];
  dashboard: boolean;
  origins: boolean;
};
function SampleGrid({ rows, references, timeZone, t, dashboard, origins }: GridProps) {
  const title = t('explore.samples');
  return (
    <div className={styles.viewport} tabIndex={0} role="region" aria-label={title}>
      <SignalResultTable
        tableView={{ id: dashboard ? 'dashboard.metrics.samples' : 'metrics.samples', label: title }}
        className={styles.table}
        columns={[
          { id: 'time', label: t('explore.time'), width: 'min(242px, 40cqi)' },
          {
            id: 'series',
            label: t('exploreMetric.seriesReference'),
            width: dashboard ? undefined : 'min(120px, 26cqi)'
          },
          {
            id: 'value',
            label: t('exploreMetric.value'),
            numeric: true,
            width: dashboard ? 'min(156px, 26cqi)' : undefined
          },
          ...(origins
            ? [{ id: 'origin', label: t('explore.metricComposition.origin.title'), width: 'min(148px, 22cqi)' }]
            : [])
        ]}
      >
        <tbody>
          {rows.map(row => {
            const reference = references[row.seriesNumber - 1]!;
            return (
              <SignalResultTable.Row key={row.key}>
                <td>
                  <SampleTime row={row} timeZone={timeZone} milliseconds={!dashboard || row.timestamp % 1000 !== 0} />
                </td>
                <td title={reference.full} aria-label={reference.full}>
                  {dashboard ? reference.full : reference.id}
                </td>
                <td className={styles.value}>
                  <span data-value={row.value} title={String(row.value)} aria-label={String(row.value)}>
                    {formatMetricSampleValue(row.value)}
                  </span>
                  {row.unit && <span> {row.unit}</span>}
                </td>
                {origins && <td>{row.origin && t(`explore.metricComposition.origin.${row.origin}`)}</td>}
              </SignalResultTable.Row>
            );
          })}
        </tbody>
      </SignalResultTable>
    </div>
  );
}

function SampleTime({
  row,
  timeZone,
  milliseconds
}: {
  row: MetricSampleRow;
  timeZone?: string | undefined;
  milliseconds: boolean;
}) {
  const iso = new Date(row.timestamp).toJSON();
  if (!iso) return <>{row.timestamp}</>;
  return (
    <time dateTime={iso} title={iso} aria-label={iso}>
      {formatShortLocalTime(row.timestamp, { date: true, year: true, milliseconds, timeZone })}
    </time>
  );
}
