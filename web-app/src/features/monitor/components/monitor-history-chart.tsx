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

import { Alert } from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalStatePanel } from '@/shared/operational-page';

import type { MonitorHistoryChart, MonitorMetricWorkbenchController } from '../model/monitor-detail-model';
import type { MonitorHistoryChartRenderInput, MonitorHistoryChartRuntime } from './monitor-history-chart-runtime';
import styles from './monitor-history-results.module.css';

export function HistoryAvailabilityBoundary({
  availability,
  children
}: {
  availability: MonitorMetricWorkbenchController['state']['historyAvailability'];
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (availability.kind === 'loading')
    return <OperationalStatePanel presentation="embedded" kind="loading" title={t('monitorMetrics.loading')} />;
  if (availability.kind === 'unavailable')
    return <OperationalStatePanel presentation="embedded" kind="unavailable" title={t('common.unavailable')} />;
  if (availability.kind === 'unknown')
    return (
      <OperationalStatePanel presentation="embedded" kind="unavailable" title={t('monitorMetrics.storageUnknown')} />
    );
  if (availability.kind === 'error')
    return <OperationalStatePanel presentation="embedded" kind="error" title={t('common.routeError.description')} />;
  return (
    <div className={styles.historyResult}>
      {availability.kind === 'degraded' ? (
        <Alert type="warning" showIcon message={t('monitorMetrics.storageDegraded')} />
      ) : null}
      {children}
    </div>
  );
}

export type HistoryChartImage = { chart: MonitorHistoryChart; exportPng: () => string };
type HistoryChartProps = {
  chart: MonitorHistoryChart;
  title?: string;
  onImageReady?: ((image: HistoryChartImage | undefined) => void) | undefined;
};

export function HistoryChartEvidence({ chart, title = chart.metric.key, onImageReady }: HistoryChartProps) {
  const { t } = useTranslation();
  if (chart.result.kind === 'unavailable') return <ChartState kind="unavailable" title={t('common.unavailable')} />;
  if (chart.result.kind === 'error') return <ChartState kind="error" title={t('monitorMetrics.historyError')} />;
  if (chart.result.kind === 'empty') return <ChartState kind="empty" title={t('monitorMetrics.historyEmpty')} />;
  if (chart.result.kind === 'unsupported')
    return <ChartState kind="empty" title={t('monitorMetrics.historyUnsupported')} />;
  if (chart.result.kind === 'loading') return <ChartState kind="loading" title={t('monitorMetrics.loading')} />;
  return <HistoryChartCanvas chart={chart} title={title} onImageReady={onImageReady} />;
}

function HistoryChartCanvas({ chart, title, onImageReady }: HistoryChartProps & { title: string }) {
  const element = useRef<HTMLDivElement>(null);
  const runtime = useRef<MonitorHistoryChartRuntime | undefined>(undefined);
  const input = useMemo<MonitorHistoryChartRenderInput>(
    () => ({
      title,
      unit: chart.metric.unit,
      timeWindow: chart.source?.timeWindow,
      series: chart.result.rows
    }),
    [title, chart.metric.unit, chart.result.rows, chart.source?.timeWindow]
  );
  const latest = useRef({ input, chart, onImageReady });
  useLayoutEffect(() => {
    latest.current = { input, chart, onImageReady };
    if (runtime.current) {
      runtime.current.update(input);
      onImageReady?.({ chart, exportPng: runtime.current.exportPng });
    }
  }, [input, chart, onImageReady]);
  useEffect(() => {
    let cancelled = false;
    async function mountChart() {
      const module = await import('./monitor-history-chart-runtime');
      if (cancelled || !element.current) return;
      runtime.current = module.createMonitorHistoryChart(element.current, latest.current.input);
      latest.current.onImageReady?.({ chart: latest.current.chart, exportPng: runtime.current.exportPng });
    }
    void mountChart();
    return () => {
      cancelled = true;
      latest.current.onImageReady?.(undefined);
      runtime.current?.dispose();
      runtime.current = undefined;
    };
  }, [chart.metric.key]);
  return (
    <div ref={element} className={styles.historyChartCanvas} role="img" aria-label={title} title={chart.metric.key} />
  );
}

function ChartState({ kind, title }: { kind: 'loading' | 'empty' | 'unavailable' | 'error'; title: string }) {
  return (
    <div className={styles.historyChartState}>
      <OperationalStatePanel presentation="embedded" kind={kind} title={title} />
    </div>
  );
}
