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

import { Button, Tooltip } from 'antd';
import { useId, useMemo, useState } from 'react';
import { RightOutlined } from '@ant-design/icons';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import type { TFunction } from 'i18next';
import { SignalResultTable, reduceMetricNumber } from '@/platform/perses';
import type { MetricSeries } from '../model/explore-signal-model';
import {
  metricUnitLabel,
  metricSampleLabel,
  formatMetricSampleValue,
  formatMetricSeriesLabels,
  summarizeMetricSeries
} from '../model/metric-sample-model';
import { groupMetricSeriesSummary } from '../model/metric-series-summary-model';
import styles from './metric-series-summary.module.css';

export function MetricSeriesSummary({
  series,
  t,
  onOpenLogs,
  collapsible = false
}: {
  series: MetricSeries[];
  t: TFunction;
  collapsible?: boolean;
  onOpenLogs?: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const tableId = useId();
  const groups = useMemo(() => groupMetricSeriesSummary(series), [series]);
  const title = t('exploreMetric.summary.title');
  if (!groups.length) return null;
  return (
    <section className={styles.summary} aria-label={title}>
      <div className={styles.heading}>
        {collapsible ? (
          <Button
            type="text"
            size="small"
            aria-expanded={expanded}
            aria-controls={tableId}
            icon={<RightOutlined data-hb-disclosure-chevron aria-hidden="true" />}
            onClick={() => setExpanded(value => !value)}
          >
            {title} {series.length.toLocaleString()}
          </Button>
        ) : (
          <span>{title}</span>
        )}
        {onOpenLogs && (
          <Button type="link" onClick={onOpenLogs}>
            {t('exploreInvestigation.actions.openLogs')}
          </Button>
        )}
      </div>
      <DisclosureContent id={tableId} open={!collapsible || expanded}>
        <div className={styles.viewport} tabIndex={0}>
          <SignalResultTable tableView={{ id: 'metrics.summary', label: title }} columns={summaryColumns(t)}>
            {groups.map(({ identity, rows, common }) => {
              const groupLabel = summaryLabel(rows[0]!.item, common, t);
              return (
                <tbody key={identity} aria-label={groupLabel}>
                  {rows.map(({ item, number }, i) => (
                    <SummaryRow key={item.key} series={item} number={number} common={common} first={i === 0} t={t} />
                  ))}
                </tbody>
              );
            })}
          </SignalResultTable>
        </div>
      </DisclosureContent>
    </section>
  );
}

function summaryLabel(first: MetricSeries, common: Record<string, string>, t: TFunction) {
  return [first.alias, first.name, metricUnitLabel(t, first.unit), formatMetricSeriesLabels(common)]
    .filter(Boolean)
    .join(' · ');
}

function summaryColumns(t: TFunction) {
  return [
    { id: 'series', label: t('exploreMetric.series'), width: '36%', minWidth: 168 },
    ...(['min', 'max', 'latest'] as const).map(id => ({
      id,
      label: t(`exploreMetric.summary.${id}`),
      numeric: true,
      minWidth: 96
    })),
    {
      id: 'mean',
      label: t('explore.metricNumber.avg'),
      title: t('explore.metricNumber.sampleSemantics'),
      numeric: true,
      minWidth: 96
    },
    { id: 'count', label: t('exploreMetric.summary.count'), numeric: true, minWidth: 90 }
  ];
}

type SummaryRowProps = {
  series: MetricSeries;
  number: number;
  common: Record<string, string>;
  first: boolean;
  t: TFunction;
};

function SummaryRow({ series, number, common, first, t }: SummaryRowProps) {
  const countId = useId();
  const summary = useMemo(() => summarizeMetricSeries(series), [series]);
  const mean = useMemo(() => reduceMetricNumber(series, 'avg'), [series]);
  const ref = series.refId?.toUpperCase();
  const labels = formatMetricSeriesLabels(series.labels);
  const identity = ['#' + number, ref, series.alias, series.name, labels].filter(Boolean).join(' ');
  const varying = Object.fromEntries(Object.entries(series.labels).filter(([key]) => !Object.hasOwn(common, key)));
  const count = t('explore.metricNumber.sampleCount', { count: summary.count });
  const unit = metricUnitLabel(t, series.unit);
  const reading = [identity, unit, metricSampleLabel(t, series.sampleSemantics), count].filter(Boolean).join(' · ');
  return (
    <SignalResultTable.Row>
      <th scope="row" aria-label={identity} aria-describedby={countId}>
        {first && (
          <div className={styles.group}>
            {series.alias && <strong>{series.alias} · </strong>}
            <span>{series.name}</span>
            {unit && <span> ({unit})</span>}
            <span className={styles.labels}>{formatMetricSeriesLabels(common)}</span>
          </div>
        )}
        <Tooltip trigger={['hover', 'focus']} title={reading}>
          <span tabIndex={0} aria-label={identity} aria-describedby={countId} className={styles.reference}>
            #{number} {ref && <b>{ref}</b>}
          </span>
        </Tooltip>
        <span className={styles.labels}>{formatMetricSeriesLabels(varying)}</span>
        <span hidden id={countId}>
          {count}
        </span>
      </th>
      {[summary.min, summary.max, summary.latest, mean.value].map((value, index) => (
        <td key={index} title={value === undefined ? undefined : String(value)}>
          {value === undefined ? '—' : formatMetricSampleValue(value)}
        </td>
      ))}
      <td>{summary.count}</td>
    </SignalResultTable.Row>
  );
}
