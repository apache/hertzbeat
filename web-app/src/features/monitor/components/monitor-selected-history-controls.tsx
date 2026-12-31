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

import { DownOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Dropdown, Select } from 'antd';
import { useTranslation } from 'react-i18next';

import {
  monitorMetricHistoryRanges,
  type MonitorHistoryChart,
  type MonitorMetricWorkbenchController
} from '../model/monitor-detail-model';
import styles from './monitor-history-results.module.css';
import type { HistoryChartImage } from './monitor-history-chart';
import { MonitorHistoryLegendButton } from './monitor-history-legend-button';
import { MonitorHistoryImageButton } from './monitor-history-image-button';
import { MonitorSegmentedSwitch } from './monitor-segmented-switch';

export function SelectedHistoryControls({
  chart,
  title,
  actions,
  investigationSignals,
  image
}: {
  chart: MonitorHistoryChart;
  title: string;
  actions: MonitorMetricWorkbenchController['actions'];
  investigationSignals: MonitorMetricWorkbenchController['state']['investigationSignals'];
  image?: HistoryChartImage | undefined;
}) {
  const { t } = useTranslation();
  const aggregated = chart.interval;
  const retry = chart.result.kind === 'error' || chart.result.kind === 'unavailable';
  return (
    <div className={styles.selectedHistoryControls}>
      <Select
        size="small"
        value={chart.history}
        aria-label={t('monitorMetrics.historyRange')}
        onChange={value => actions.setHistoryChartRange(chart.metric.key, value)}
        options={monitorMetricHistoryRanges.map(value => ({ value, label: value }))}
      />
      <MonitorSegmentedSwitch<'raw' | 'aggregated'>
        label={t('monitorMetrics.historyMode')}
        value={aggregated ? 'aggregated' : 'raw'}
        options={[
          { value: 'raw', label: t('monitorMetrics.rawValues') },
          { value: 'aggregated', label: t('monitorMetrics.aggregatedValues') }
        ]}
        size="small"
        onChange={value => actions.setHistoryChartMode(chart.metric.key, value === 'aggregated')}
      />
      <Button
        type="text"
        size="small"
        icon={<ReloadOutlined />}
        aria-label={t(retry ? 'common.retry' : 'monitorMetrics.refreshHistory')}
        onClick={() => actions.refreshHistoryChart(chart.metric.key)}
      >
        {retry ? t('common.retry') : null}
      </Button>
      {image?.chart === chart && <MonitorHistoryLegendButton chart={chart} title={title} />}
      <MonitorHistoryImageButton chart={chart} image={image} />
      <InvestigationMenu signals={investigationSignals} actions={actions} />
    </div>
  );
}

function InvestigationMenu({
  signals,
  actions
}: {
  signals: MonitorMetricWorkbenchController['state']['investigationSignals'];
  actions: MonitorMetricWorkbenchController['actions'];
}) {
  const { t } = useTranslation();
  if (signals.length === 0) return null;
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: signals.map(signal => ({ key: signal, label: t(`explore.signals.${signal}`) })),
        onClick: item => actions.openInvestigationSignal(item.key as (typeof signals)[number])
      }}
    >
      <Button
        size="small"
        icon={<DownOutlined />}
        iconPosition="end"
        aria-label={t('monitorMetrics.investigation.open')}
      >
        {t('monitorMetrics.investigation.open')}
      </Button>
    </Dropdown>
  );
}
