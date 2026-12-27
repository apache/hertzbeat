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
import type { ReactNode } from 'react';
import { formatMetricSampleValue, type HertzBeatMetricQueryOutcome } from '@/platform/perses';
import { formatShortLocalTime, formatShortLocalTimeRange } from '@/shared/time';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import type { useDashboardPanelQuery } from './use-dashboard-panel-query';
import styles from './dashboard-monitor-samples.module.css';

type Result = NonNullable<ReturnType<typeof useDashboardPanelQuery>['result']['data']>;
type Row = Result['additional'][number];
type Plugin = DashboardPanelRuntimeProps['panel']['spec']['plugin'];
type Props = { result: Result; plugin: Plugin; timeZone?: string | undefined; children: ReactNode };

function singleReading(result: Result, plugin: Plugin) {
  if (result.kind !== 'metrics' || result.additional.length) return null;
  const source = result.query.metric.monitor;
  if (source?.mode !== 'fixed' || source.ids.length !== 1) return null;
  if (plugin.kind !== 'TimeSeriesChart') return null;
  const { yAxis, querySettings, metricView } = plugin.spec;
  if (yAxis?.format || querySettings?.length || metricView) return null;
  return latestSample(result.outcome);
}

function latestSample(outcome: HertzBeatMetricQueryOutcome) {
  if (outcome.state !== 'ready' || outcome.truncated || outcome.data.series.length !== 1) return null;
  const [line] = outcome.data.series;
  if (!line || !line.points.length) return null;
  const last = line.points.reduce((newest, point) => (point.timestamp >= newest.timestamp ? point : newest));
  if (last.value === null || !Number.isFinite(last.value) || last.timestamp < outcome.data.timeWindow.from) return null;
  const lag = outcome.data.timeWindow.to - last.timestamp;
  if (lag < 0) return null;
  const gap = line.collectionIntervalMs !== undefined && lag > line.collectionIntervalMs * 1.5;
  return { value: last.value, unit: line.unit, timestamp: last.timestamp, gap };
}

function monitorRanges(row: Row) {
  if (row.kind !== 'metrics' || row.outcome.state !== 'ready' || !row.query.metric.monitor) return [];
  const ranges = row.outcome.data.sampleRanges ?? [];
  return ranges.map(sample => {
    const duplicate = ranges.some(other => other.id !== sample.id && other.name === sample.name);
    return {
      ...sample,
      metric: row.query.metric.name,
      monitor: duplicate ? sample.name + ' (#' + sample.id + ')' : sample.name
    };
  });
}

export function DashboardMonitorSamples({ result, plugin, timeZone = 'UTC', children }: Props) {
  const { t, i18n } = useTranslation();
  if (result.kind !== 'metrics') return children;
  const rows = [result, ...result.additional];
  if (rows.some(row => row.outcome.state === 'error')) return children;
  const sample = singleReading(result, plugin);
  const ranges = rows.flatMap(monitorRanges);
  if (!sample && !ranges.length) return children;
  const locale = i18n.language;
  return (
    <div className={styles.panel}>
      <div className={styles.evidence}>
        {sample && (
          <div className={styles.reading}>
            <time dateTime={new Date(sample.timestamp).toISOString()}>
              {t('signalDashboard.lastSample')} · {formatShortLocalTime(sample.timestamp, { timeZone, date: true })}
            </time>
            {sample.gap ? (
              <span>{t('signalDashboard.sampleGap')}</span>
            ) : (
              <strong>{sampleValue(sample.value, sample.unit, locale)}</strong>
            )}
          </div>
        )}
        {ranges.map(({ id, monitor, metric, range, count }, index) => (
          <div key={index + '-' + id}>
            {rows.length > 1 && metric + ' · '}
            {(ranges.length > 1 || rows.length > 1) && monitor + ' · '}
            {range
              ? t('signalDashboard.returnedSamples', {
                  count,
                  range: formatShortLocalTimeRange(range.from, range.to, { date: true, locale, timeZone })
                })
              : t('dashboard.v2.noSamples')}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}

function sampleValue(value: number, unit: string | undefined, locale: string) {
  if (unit === '%' || unit === 'percent') {
    const display =
      Math.abs(value) < 0.01
        ? formatMetricSampleValue(value)
        : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
    return display + '%';
  }
  return [formatMetricSampleValue(value), unit].filter(Boolean).join(' ');
}
