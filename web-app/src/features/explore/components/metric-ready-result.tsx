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
import { MetricChartActions } from './metric-chart-actions';
import { metricChartPresentation } from '../model/metric-chart-presentation';
import { MetricResultVisualization } from './metric-result-visualization';
import { useId, useMemo, useState } from 'react';
import { visibleMetricSeries, metricPoints, metricAxisDataExtent } from '@/platform/perses';
import { parseMetricView, type MetricView } from '@/platform/perses';
import { MetricViewSelector, MetricInvalidView } from './metric-composition-result';
import type { TFunction } from 'i18next';

import type { ExactTimeWindow } from '@/shared/query-context';

import { createExploreMetricPersesResult } from '../model/explore-perses-result-model';
import type { MetricExploreQuery } from '../model/explore-query';
import type { MetricConsole } from '../model/explore-signal-contract';
import type { MetricSeries } from '../model/explore-signal-model';
import { buildMetricSampleSnapshot } from '../model/metric-sample-model';
import { useMetricResultDisplay } from './metric-result-display';
import { MetricExecutedQuery, MetricResultToolbar } from './metric-result-toolbar';
import { MetricResultExport } from './metric-result-export';
import { MetricOutputCanvas, BucketBoundaryHelp } from './metric-output-status';
import { SignalResultFrame } from './signal-result-frame';
import { MetricPlotPanel } from './metric-plot-panel';
import styles from './metric-ready-result.module.css';

type Props = {
  onViewChange?: ((view: MetricView) => void) | undefined;
  data: MetricConsole;
  series: MetricSeries[];
  query: MetricExploreQuery;
  timeWindow: ExactTimeWindow;
  revision: number;
  t: TFunction;
  onOpenLogs?: (() => void) | undefined;
  alertReturnPath?: string | undefined;
  onLeaveGraph?: (() => void) | undefined;
  openIncident?: (() => void) | undefined;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
};

export function MetricReadyResult(props: Props) {
  const { data, series: allSeries, query, timeWindow, revision, t } = props;
  const { onTimeWindowChange, onOpenLogs, onViewChange } = props;
  const preference = useMetricResultDisplay();
  const { view, series, snapshot, presentation, result } = useMetricPlot(props);
  const display = onViewChange && view ? view.mode : preference[0];
  const panelId = useId();
  const tabId = onViewChange ? panelId + '-' + display : undefined;
  const resultContext = { data, query, timeWindow, revision };
  const { alertGraph, openAlert, close } = useGraphAlert(props, view, Boolean(presentation));
  if (!view) return <MetricInvalidView onReset={() => onViewChange?.({ mode: 'chart', hidden: [] })} />;
  return (
    <div className={styles.result} data-metric-display={display}>
      <SignalResultFrame
        title={t('explore.signals.metrics')}
        count={series.length}
        unit={t('exploreMetric.series')}
        actions={
          <MetricResultActions
            {...{ props, view, series, panelId, openAlert, preference }}
            received={snapshot.received}
          />
        }
      >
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
                result,
                snapshot
              }}
              {...{ onViewChange, onTimeWindowChange, onOpenLogs }}
            />
          ) : (
            <p role="status">{t('explore.metricChart.incompatibleUnit', { unit: view.chart?.displayUnit })}</p>
          )}
        </MetricPlotPanel>
        <MetricResultDetails {...{ query, data, t }} hasSeries={series.length > 0} />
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
function MetricUnitNotice({ series, t }: Pick<Props, 'series' | 't'>) {
  const units = [...new Set(series.flatMap(item => (item.unit ? [item.unit] : [])))];
  const unknown = series.some(item => !item.unit);
  if (units.length <= 1 && !unknown) return null;
  return (
    <details className={styles.unitNotice}>
      <summary>
        {units.length > 1 && t('explore.metricComposition.mixedUnitsShort', { units: units.join(', ') })}
        {units.length > 1 && unknown && ' · '}
        {unknown && t('explore.metricComposition.unknownUnitsShort')}
      </summary>
      {units.length > 1 && <p role="note">{t('explore.metricComposition.mixedUnits', { units: units.join(', ') })}</p>}
      {unknown && <p role="note">{t('explore.metricComposition.unknownUnits')}</p>}
    </details>
  );
}

function metricSeriesExtent(series: MetricSeries[]) {
  return metricAxisDataExtent(series.flatMap(item => metricPoints(item).map(point => point.value)));
}

function MetricResultDetails({
  query,
  data,
  t,
  hasSeries
}: Pick<Props, 'query' | 'data' | 't'> & { hasSeries: boolean }) {
  return (
    <>
      <BucketBoundaryHelp active={hasSeries} query={query} t={t} />
      <MetricExecutedQuery query={data.query} t={t} />
    </>
  );
}

function useMetricPlot({ data, series: allSeries, query, revision, timeWindow }: Props) {
  const view = useMemo(() => readMetricView(query.metricView), [query.metricView]);
  const series = useMemo(() => (view ? visibleMetricSeries(allSeries, view) : allSeries), [allSeries, view]);
  const snapshot = useMemo(() => buildMetricSampleSnapshot(series), [series]);
  const presentation = useMemo(() => metricChartPresentation(series, view), [series, view]);
  const plotted = presentation?.series;
  const result = useMemo(
    () => (plotted?.length ? createExploreMetricPersesResult(query, data, timeWindow, revision, plotted) : undefined),
    [query, data, timeWindow, revision, plotted]
  );
  return { view, series, snapshot, presentation, result };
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

function MetricResultActions({
  props,
  view,
  series,
  panelId,
  openAlert,
  preference,
  received
}: {
  props: Props;
  view: MetricView;
  series: MetricSeries[];
  panelId: string;
  openAlert: (() => void) | undefined;
  preference: ReturnType<typeof useMetricResultDisplay>;
  received: number;
}) {
  const { onViewChange, openIncident, revision, query, timeWindow, t, data } = props;
  const [legacyDisplay, setDisplay] = preference;
  return (
    <>
      {onViewChange ? (
        <MetricViewSelector
          panelId={panelId}
          view={view}
          onChange={onViewChange}
          units={series.map(item => item.unit)}
          dataExtent={metricSeriesExtent(series)}
        />
      ) : (
        <MetricResultToolbar received={received} display={legacyDisplay} onDisplayChange={setDisplay} t={t} />
      )}
      {(openAlert || openIncident) && <MetricChartActions onDeclare={openIncident} onAlert={openAlert} />}
      <MetricResultExport
        key={`${revision}:${query.metricView ?? ''}`}
        {...{ series, timeWindow, t }}
        received={received}
        executedQuery={data.query}
      />
    </>
  );
}
