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

import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MonitorHistoryChart, MonitorMetricWorkbenchController } from '../model/monitor-detail-model';
import { monitorHistoryLabel } from '../model/monitor-metric-labels';
import { HistoryAvailabilityBoundary, HistoryChartEvidence, type HistoryChartImage } from './monitor-history-chart';
import styles from './monitor-history-results.module.css';
import { formatMetricTime, historyStatistics, selectedCurrentValue } from './monitor-history-values';
import { MonitorDashboardAction } from './monitor-dashboard-action';
import { SelectedHistoryControls } from './monitor-selected-history-controls';

export function MonitorSelectedHistoryTray({
  state,
  actions
}: Pick<MonitorMetricWorkbenchController, 'state' | 'actions'>) {
  const { t } = useTranslation();
  const dock = state.layout.layout.historyDock;
  const resize = useHistoryDockResize(state, actions);
  const [image, setImage] = useState<HistoryChartImage>();
  const chart = state.selectedHistoryChart;
  if (!chart) return null;
  return (
    <section
      className={styles.selectedHistoryTray}
      data-monitor-history-tray=""
      data-history-metric={chart.metric.key}
      data-layout-editing={state.layout.editing}
      style={{ '--monitor-history-height': `${dock.height * 22}px` } as CSSProperties}
      aria-label={`${t('monitorMetrics.historyTrend')} ${monitorHistoryLabel(state.metricLabels, chart.metric)}`}
    >
      <SelectedHistoryHeader state={state} actions={actions} chart={chart} image={image} />
      <SelectedHistoryContent state={state} actions={actions} chart={chart} resize={resize} onImageReady={setImage} />
    </section>
  );
}

function SelectedHistoryContent({
  state,
  chart,
  resize,
  onImageReady
}: Pick<MonitorMetricWorkbenchController, 'state' | 'actions'> & {
  chart: MonitorHistoryChart;
  resize: ReturnType<typeof useHistoryDockResize>;
  onImageReady: (image: HistoryChartImage | undefined) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {state.layout.editing ? (
        <div
          className={styles.historyDockResizeHandle}
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t('monitorMetrics.layout.resizeHistory')}
          {...resize}
        />
      ) : null}
      <SelectedHistoryStatistics chart={chart} />
      <HistoryAvailabilityBoundary availability={state.historyAvailability}>
        <HistoryChartEvidence
          chart={chart}
          title={monitorHistoryLabel(state.metricLabels, chart.metric)}
          onImageReady={onImageReady}
        />
      </HistoryAvailabilityBoundary>
    </>
  );
}

function SelectedHistoryHeader({
  state,
  actions,
  chart,
  image
}: Pick<MonitorMetricWorkbenchController, 'state' | 'actions'> & {
  chart: MonitorHistoryChart;
  image: HistoryChartImage | undefined;
}) {
  const { t } = useTranslation();
  const current = selectedCurrentValue(state, chart.metric);
  return (
    <header className={styles.selectedHistoryHeader}>
      <div className={styles.selectedHistoryIdentity}>
        <strong>{t('monitorMetrics.historyTrend')}:</strong>
        <span title={chart.metric.key}>{monitorHistoryLabel(state.metricLabels, chart.metric)}</span>
        {current && (
          <span className={styles.currentMetricValue}>
            {t('monitorMetrics.currentValue')}: {current.value}
            {chart.metric.unit ? ` ${chart.metric.unit}` : ''}
          </span>
        )}
        {current && <time>{formatMetricTime(current.collectedAt ?? current.time)}</time>}
      </div>
      {state.dashboardMonitor && 'window' in state.investigation && chart.metric.historySupported !== false && (
        <MonitorDashboardAction
          monitor={state.dashboardMonitor}
          window={state.investigation.window}
          chart={chart}
          options={state.catalog.options}
          labels={state.metricLabels}
        />
      )}
      <SelectedHistoryControls
        chart={chart}
        title={monitorHistoryLabel(state.metricLabels, chart.metric)}
        actions={actions}
        investigationSignals={state.investigationSignals}
        image={image}
      />
    </header>
  );
}

function useHistoryDockResize(
  state: MonitorMetricWorkbenchController['state'],
  actions: MonitorMetricWorkbenchController['actions']
) {
  const drag = useRef<{ startY: number; height: number } | null>(null);
  const update = (height: number) =>
    actions.layout.changeHistoryDock({
      ...state.layout.layout.historyDock,
      collapsed: false,
      height: Math.min(20, Math.max(8, height))
    });
  return {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      drag.current = { startY: event.clientY, height: state.layout.layout.historyDock.height };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (drag.current) update(drag.current.height + Math.round((event.clientY - drag.current.startY) / 22));
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      drag.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      update(state.layout.layout.historyDock.height + (event.key === 'ArrowDown' ? 1 : -1));
    }
  };
}

function SelectedHistoryStatistics({ chart }: { chart: MonitorHistoryChart }) {
  const { t } = useTranslation();
  const statistics = historyStatistics(chart);
  if (!statistics) return null;
  const items = [
    [t('monitorMetrics.minimum'), statistics.minimum],
    [t('monitorMetrics.maximum'), statistics.maximum],
    [t('monitorMetrics.average'), statistics.average],
    [t('monitorMetrics.samples'), statistics.samples]
  ];
  return (
    <dl className={styles.historyStatistics}>
      {items.map(([label, value]) => (
        <div key={label} className={styles.historyStatistic}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
