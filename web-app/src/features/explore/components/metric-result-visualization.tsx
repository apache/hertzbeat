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

import { useMemo, useState, type ReactNode } from 'react';
import { metricSampleLabel, metricUnitLabel } from '../model/metric-sample-model';
import type { TFunction } from 'i18next';
import {
  NativeHistogramChart,
  MetricNumberResult,
  metricChartScaleValid,
  HertzBeatMetricTimeSeriesResult,
  type MetricSeries,
  type MetricView
} from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricExploreQuery } from '../model/explore-query';
import type { MetricConsole } from '../model/explore-signal-contract';
import { createExploreMetricPersesResult } from '../model/explore-perses-result-model';
import { MetricSplitResult } from './metric-split-result';
import { MetricSeriesSummary } from './metric-series-summary';
import { MetricSampleTable } from '@/platform/perses';
import { explorePersesMessages } from './explore-perses-messages';
import styles from './metric-ready-result.module.css';
type Props = {
  display: MetricView['mode'];
  allSeries: MetricSeries[];
  view: MetricView;
  result: ReturnType<typeof createExploreMetricPersesResult> | undefined;
  series: MetricSeries[];
  data: MetricConsole;
  query: MetricExploreQuery;
  timeWindow: ExactTimeWindow;
  revision: number;
  t: TFunction;
  onViewChange?: ((view: MetricView) => void) | undefined;
  onOpenLogs?: (() => void) | undefined;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
};

export function MetricResultVisualization(props: Props) {
  const { display, series, view, query, t, onViewChange, onOpenLogs } = props;
  const readings = useMemo(() => displayReadings(series, t), [series, t]);
  return (
    <>
      {display === 'number' ? (
        <MetricNumberResult
          series={readings}
          timeZone={query.timeZone}
          calculation={view.numberCalculation ?? 'latest'}
          t={t}
        />
      ) : (
        series.length > 0 &&
        (display === 'split' && onViewChange ? (
          <MetricSplitResult {...props} rankingSeries={props.allSeries} onViewChange={onViewChange} />
        ) : (
          <>
            {props.result && (
              <ChartLayer key={props.result.runtimeIdentity} inactive={display !== 'chart'}>
                <NativeHistogramChart
                  series={series}
                  mode={view.distribution}
                  onChange={onViewChange && (distribution => onViewChange({ ...view, distribution }))}
                >
                  <MetricChart
                    result={props.result}
                    series={series}
                    t={t}
                    view={view}
                    onTimeWindowChange={props.onTimeWindowChange}
                  />
                </NativeHistogramChart>
              </ChartLayer>
            )}
            {display !== 'chart' && (
              <MetricSampleTable timeZone={query.timeZone} series={readings} context="explore" t={t} />
            )}
          </>
        ))
      )}
      <MetricSeriesSummary
        series={display === 'chart' ? series : []}
        t={t}
        collapsible={Boolean(onViewChange)}
        onOpenLogs={onOpenLogs}
      />
    </>
  );
}

function ChartLayer({ inactive, children }: { inactive: boolean; children: ReactNode }) {
  // A table-only visit needs no chart. A different result identity resets this state.
  const [visited, setVisited] = useState(!inactive);
  if (!inactive && !visited) setVisited(true);
  if (!visited) return null;
  return (
    <div className={styles.chartLayer} aria-hidden={inactive || undefined} inert={inactive ? '' : undefined}>
      {children}
    </div>
  );
}

// Keep translated units and mixed-window labels out of series identity, exports and calculations.
function displayReadings(series: MetricSeries[], t: TFunction) {
  const mixed = series.some(item => item.sampleSemantics !== series[0]?.sampleSemantics);
  return series.map(item => {
    const meaning = mixed && metricSampleLabel(t, item.sampleSemantics);
    const unit = metricUnitLabel(t, item.unit);
    if (!meaning) return item.unit === unit ? item : { ...item, unit };
    const caption = [item.alias ?? item.name, meaning].join(' · ');
    return item.alias ? { ...item, unit, alias: caption } : { ...item, unit, name: caption };
  });
}

function MetricChart({
  result,
  series,
  t,
  onTimeWindowChange,
  view
}: {
  view: MetricView;
  result: ReturnType<typeof createExploreMetricPersesResult>;
  series: MetricSeries[];
  t: TFunction;
  onTimeWindowChange: Props['onTimeWindowChange'];
}) {
  return metricChartScaleValid(series, view.chart, view.chart?.display) ? (
    <HertzBeatMetricTimeSeriesResult
      className={styles.chart}
      variant="fill"
      title={t('explore.signals.metrics')}
      ariaLabel={t('exploreMetric.trend')}
      query={result.query}
      outcome={result.outcome}
      runtimeIdentity={result.runtimeIdentity}
      timeSeriesDisplay={view.chart?.display}
      timeSeriesAppearance="workbench"
      timeSeriesStyle={view.chart}
      timeSeriesLegend={view.chart?.legend}
      timeSeriesYDomain={view.chart && { min: view.chart.min, max: view.chart.max }}
      messages={explorePersesMessages(t)}
      onTimeWindowChange={onTimeWindowChange}
    />
  ) : (
    <p role="alert">{t('explore.metricChart.unsafeRange')}</p>
  );
}
