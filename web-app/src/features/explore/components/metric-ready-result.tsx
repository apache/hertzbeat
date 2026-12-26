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

import { MetricGraphAlertDialog } from './metric-graph-alert-dialog';
import { graphAlertOutputs, type GraphAlertOutput } from '../model/metric-graph-alert';
import { MetricPlotActions } from './metric-plot-actions';
import { metricChartPresentation } from '@/platform/perses';
import { MetricResultVisualization } from './metric-result-visualization';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { visibleMetricSeries, metricPoints } from '@/platform/perses';
import { parseMetricView, useMetricViewChange, type MetricView } from '@/platform/perses';
import { MetricInvalidView } from './metric-composition-result';
import { metricUnitLabel, commonMetricSampleLabel } from '../model/metric-sample-model';

import type { ExactTimeWindow } from '@/shared/query-context';

import { createExploreMetricPersesResult } from '../model/explore-perses-result-model';
import type { MetricSeries } from '../model/explore-signal-model';
import { useMetricResultDisplay } from './metric-result-display';
import { MetricExecutedQuery, MetricResultActions, type MetricActionContext } from './metric-result-toolbar';
import { MetricOutputCanvas, BucketBoundaryHelp } from './metric-output-status';
import { SignalResultFrame } from './signal-result-frame';
import { MetricPlotPanel } from './metric-plot-panel';
import styles from './metric-ready-result.module.css';

type Props = MetricActionContext & {
  series: MetricSeries[];
  onOpenLogs?: (() => void) | undefined;
  alertReturnPath?: string | undefined;
  chartPath?: string | undefined;
  onLeaveGraph?: (() => void) | undefined;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
};

export function MetricReadyResult(input: Props) {
  const { view, series, received, presentation, result } = useMetricPlot(input);
  const { change, overLimit } = useMetricViewChange(view, input.onViewChange);
  const props = input.onViewChange ? { ...input, onViewChange: change } : input;
  const { data, series: allSeries, query, timeWindow, revision, t } = props;
  const { onTimeWindowChange, onOpenLogs, onViewChange } = props;
  const { preference, display, panelId, plot, tabId } = usePlotLayout(props, view, Boolean(result));
  const resultContext = { data, query, timeWindow, revision };
  const { alertGraph, openAlert, close } = useGraphAlert(props, view, Boolean(presentation));
  if (!view) return <MetricInvalidView onReset={() => onViewChange?.({ mode: 'chart', hidden: [] })} />;
  return (
    <div
      className={styles.result}
      data-metric-display={display}
      data-metric-expanded={plot.expanded || undefined}
      onKeyDown={plot.onKeyDown}
    >
      <SignalResultFrame
        title={t('explore.signals.metrics')}
        count={series.length}
        unit={t('exploreMetric.series')}
        actions={
          <MetricResultActions
            {...{ props, view, series, panelId, openAlert, preference, received }}
            plotActions={plot.actions}
          />
        }
      >
        {overLimit && <span role="alert">{t('explore.metricComposition.splitLabelLimit')}</span>}
        <MetricUnitNotice series={series} t={t} />
        <MetricOutputCanvas {...{ data, series, view, onViewChange, query, t }} />
        <MetricPlotPanel panelId={panelId} tabId={tabId}>
          {presentation ? (
            <MetricResultVisualization
              {...resultContext}
              {...{
                display,
                series: presentation.series,
                allSeries,
                view: { ...view, chart: presentation.chart },
                t,
                result
              }}
              {...{ onViewChange, onTimeWindowChange, onOpenLogs }}
            />
          ) : (
            <p role="status">{t('explore.metricChart.incompatibleUnit', { unit: view.chart?.displayUnit })}</p>
          )}
        </MetricPlotPanel>
        <BucketBoundaryHelp active={series.length > 0} query={query} t={t} />
        <MetricExecutedQuery query={data.query} t={t} sources={data.composition?.sources} />
      </SignalResultFrame>
      {alertGraph && <MetricGraphAlertDialog {...alertGraph} leaveGraph={props.onLeaveGraph} close={close} />}
    </div>
  );
}

function readMetricView(value: string | undefined): MetricView | undefined {
  try {
    return parseMetricView(value);
  } catch {
    return undefined;
  }
}
function usePlotLayout({ onViewChange, chartPath }: Props, view: MetricView | undefined, hasChart: boolean) {
  const preference = useMetricResultDisplay();
  const display = onViewChange && view ? view.mode : preference[0];
  const panelId = useId();
  const available = display === 'chart' && Boolean(onViewChange) && hasChart;
  const [expanded, setExpanded] = useState(false);
  if (!available && expanded) setExpanded(false);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!expanded || event.key !== 'Escape' || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.stopPropagation();
    setExpanded(false);
    event.currentTarget.querySelector<HTMLButtonElement>('[data-metric-expand]')?.focus();
  };
  const actions = available && (
    <MetricPlotActions
      expanded={expanded}
      panelId={panelId}
      chartPath={chartPath}
      toggle={() => setExpanded(value => !value)}
    />
  );
  const plot = { actions, expanded, onKeyDown };
  const tabId = onViewChange ? panelId + '-' + display : undefined;
  return { preference, display, panelId, plot, tabId };
}

function MetricUnitNotice({ series, t }: Pick<Props, 'series' | 't'>) {
  const units = [...new Set(series.map(item => metricUnitLabel(t, item.unit)).filter(Boolean))];
  const meaning = commonMetricSampleLabel(t, series);
  const unknown = series.some(item => !item.unit);
  if (units.length <= 1 && !unknown) {
    return meaning ? <span className={styles.count}>{[meaning, units[0]].filter(Boolean).join(' · ')}</span> : null;
  }
  return (
    <details className={styles.unitNotice}>
      <summary>
        {meaning && meaning + ' · '}
        {units.length > 1 && t('explore.metricComposition.mixedUnitsShort', { units: units.join(', ') })}
        {units.length > 1 && unknown && ' · '}
        {unknown && t('explore.metricComposition.unknownUnitsShort')}
      </summary>
      {units.length > 1 && <p role="note">{t('explore.metricComposition.mixedUnits', { units: units.join(', ') })}</p>}
      {unknown && <p role="note">{t('explore.metricComposition.unknownUnits')}</p>}
    </details>
  );
}

function useMetricPlot({ data, series: allSeries, query, revision, timeWindow, t }: Props) {
  const view = useMemo(() => readMetricView(query.metricView), [query.metricView]);
  const series = useMemo(() => (view ? visibleMetricSeries(allSeries, view) : allSeries), [allSeries, view]);
  const received = useMemo(() => series.reduce((count, item) => count + metricPoints(item).length, 0), [series]);
  const presentation = useMemo(() => metricChartPresentation(series, view), [series, view]);
  const plotted = presentation?.series;
  const result = useMemo(
    () =>
      plotted?.length ? createExploreMetricPersesResult(query, data, timeWindow, revision, plotted, t) : undefined,
    [query, data, timeWindow, revision, plotted, t]
  );
  return { view, series, received, presentation, result };
}

function useGraphAlert(
  { data, series, query, revision, timeWindow, alertReturnPath }: Props,
  view: MetricView | undefined,
  compatible: boolean
) {
  const [draft, setDraft] = useState<{ outputs: GraphAlertOutput[]; returnTo: string; revision: number }>();
  const openAlert =
    alertReturnPath && compatible && view
      ? () =>
          setDraft({
            outputs: graphAlertOutputs(query, data, series, view, timeWindow),
            returnTo: alertReturnPath,
            revision
          })
      : undefined;
  const alertGraph =
    openAlert && draft?.returnTo === alertReturnPath && draft?.revision === revision ? draft : undefined;
  return { alertGraph, openAlert, close: () => setDraft(undefined) };
}
