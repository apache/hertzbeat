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

import { useEffect, useRef, useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button, Flex, Select, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import { OperationalCommandBar } from '@/shared/operational-page';
import { formatShortLocalTimeRange } from '@/shared/time';
import {
  monitorMetricHistoryRanges,
  type MonitorHistoryChart,
  type MonitorHistoryOverview,
  type MonitorMetricWorkbenchController
} from '../model/monitor-detail-model';
import { monitorHistoryDuration } from '../model/monitor-history-model';
import { monitorHistoryLabel } from '../model/monitor-metric-labels';
import { MonitorHistoryLegendButton } from './monitor-history-legend-button';
import { HistoryAvailabilityBoundary, HistoryChartEvidence } from './monitor-history-chart';
import { MonitorDashboardAction } from './monitor-dashboard-action';
import styles from './monitor-history-overview.module.css';

export function MonitorHistoryOverviewPanel({
  overview,
  state
}: {
  overview: MonitorHistoryOverview;
  state: MonitorMetricWorkbenchController['state'];
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('monitorMetrics.historyOverview')} className={styles.overview}>
      <OverviewControls overview={overview} state={state} />
      <HistoryAvailabilityBoundary availability={state.historyAvailability}>
        {overview.charts.length ? (
          <div className={styles.grid}>
            {overview.charts.map(chart => (
              <OverviewCard
                key={chart.metric.key}
                chart={chart}
                title={monitorHistoryLabel(state.metricLabels, chart.metric)}
                epoch={overview.window.to}
                activate={overview.activate}
              />
            ))}
          </div>
        ) : (
          <Typography.Paragraph role="status">{t('monitorMetrics.historyUnsupported')}</Typography.Paragraph>
        )}
      </HistoryAvailabilityBoundary>
    </section>
  );
}

function OverviewControls({
  overview,
  state
}: {
  overview: MonitorHistoryOverview;
  state: MonitorMetricWorkbenchController['state'];
}) {
  const { t } = useTranslation();
  const timeZone =
    'window' in state.investigation && state.investigation.window ? state.investigation.window.timeZone : 'UTC';
  const ranges = monitorMetricHistoryRanges.filter(
    range => monitorHistoryDuration[range] <= monitorHistoryDuration['24h']
  );
  return (
    <OperationalCommandBar
      wrap
      alignControls
      ariaLabel={t('monitorMetrics.historyOverview')}
      primary={
        <Flex align="center" wrap gap="small">
          <Typography.Text type="secondary">
            {t('monitorMetrics.historyOverviewCount', { count: overview.charts.length })}
          </Typography.Text>
          <Typography.Text type="secondary">
            {formatShortLocalTimeRange(overview.window.from, overview.window.to, { timeZone })}
          </Typography.Text>
        </Flex>
      }
      secondary={
        <Flex align="center" gap="small" wrap>
          <Select
            aria-label={t('monitorMetrics.historyRange')}
            value={overview.history}
            options={ranges.map(value => ({ value, label: value }))}
            onChange={overview.setHistory}
          />
          <Button icon={<ReloadOutlined aria-hidden />} onClick={overview.refresh}>
            {t('common.refresh')}
          </Button>
          {state.dashboardMonitor && overview.window.to > 0 && (
            <MonitorDashboardAction
              monitor={state.dashboardMonitor}
              window={{ ...overview.window, timeZone }}
              options={overview.charts.map(chart => chart.metric)}
              labels={state.metricLabels}
            />
          )}
        </Flex>
      }
    />
  );
}

function OverviewCard({
  chart,
  title,
  epoch,
  activate
}: {
  chart: MonitorHistoryChart;
  title: string;
  epoch: number;
  activate: (key: string, visible: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const automatic = typeof IntersectionObserver !== 'undefined';
  const active = visible || (automatic && focused);
  const key = chart.metric.key;
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => setVisible(Boolean(entries.at(-1)?.isIntersecting)), {
      rootMargin: '160px'
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (epoch && active) activate(key, true);
    return () => activate(key, false);
  }, [key, epoch, active, activate]);
  return (
    <article
      ref={ref}
      className={styles.card}
      data-history-overview-card={key}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className={styles.cardHeading}>
        <h3 title={title}>
          {automatic ? (
            title
          ) : (
            <Button type="link" aria-expanded={visible} onClick={() => setVisible(open => !open)}>
              {title}
            </Button>
          )}
        </h3>
        {active && <MonitorHistoryLegendButton chart={chart} title={title} />}
      </div>
      {(automatic || visible) && (
        <div className={styles.plotSlot}>{active && <HistoryChartEvidence chart={chart} title={title} />}</div>
      )}
    </article>
  );
}
