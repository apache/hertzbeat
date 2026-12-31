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

import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Checkbox, Flex, Modal, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import { monitorDashboardBatchHandoff, monitorDashboardPanelLimit } from '@/features/signal-dashboard';
import { signalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';
import type { InvestigationTimeWindow } from '@/shared/query-context';
import type { MonitorMetricOption } from '../model/monitor-contract';
import type { MonitorHistoryChart } from '../model/monitor-detail-model';
import { monitorInvestigationWindow } from '../model/monitor-investigation-model';
import {
  monitorGroupLabel,
  monitorFieldLabel,
  monitorHistoryLabel,
  type MonitorMetricLabels
} from '../model/monitor-metric-labels';

type Props = {
  monitor: { id: number; app: string };
  window: InvestigationTimeWindow;
  chart?: MonitorHistoryChart;
  options: MonitorMetricOption[];
  labels: MonitorMetricLabels | undefined;
};

export function MonitorDashboardAction({ monitor, window, chart, options, labels }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const longRange = (chart?.history.endsWith('W') ?? false) || window.to - window.from > 86_400_000;
  const metrics = [
    ...new Map(
      [...options, ...(chart ? [chart.metric] : [])]
        .filter(field => field.historySupported !== false)
        .map(field => [field.key, field])
    ).values()
  ];
  const add = (selected: MonitorMetricOption[]) => {
    const chartWindow = chart?.source
      ? { ...chart.source.timeWindow, timeZone: window.timeZone }
      : chart
        ? monitorInvestigationWindow(chart.history, window.to, window.timeZone)
        : window;
    const named = selected.map(metric => ({ ...metric, title: monitorHistoryLabel(labels, metric) }));
    const title = named.length === 1 ? named[0]!.title : t('signalDashboard.native.bulkTitle');
    void navigate(signalDashboardPath, {
      state: { dashboardPanelHandoff: monitorDashboardBatchHandoff(monitor, named, title, chartWindow) }
    });
  };
  return (
    <>
      <Button
        ref={trigger}
        size={chart ? 'small' : 'middle'}
        disabled={longRange || !metrics.length}
        title={longRange ? t('signalDashboard.native.windowLimit') : undefined}
        onClick={() => setOpen(true)}
      >
        {t('signalDashboard.addFromExplore')}
      </Button>
      {open && (
        <MetricSelection
          key={monitor.id}
          metrics={metrics}
          labels={labels}
          current={chart?.metric.key}
          onCancel={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
          onAdd={add}
        />
      )}
    </>
  );
}

function MetricSelection({
  metrics,
  labels,
  current,
  onCancel,
  onAdd
}: {
  metrics: MonitorMetricOption[];
  labels: MonitorMetricLabels | undefined;
  current?: string | undefined;
  onCancel: () => void;
  onAdd: (metrics: MonitorMetricOption[]) => void;
}) {
  const { t } = useTranslation();
  const [checked, setChecked] = useState(() => new Set(current ? [current] : []));
  const selected = metrics.filter(metric => checked.has(metric.key));
  const over = selected.length > monitorDashboardPanelLimit;
  const toggle = (rows: MonitorMetricOption[], enabled: boolean) =>
    setChecked(value => {
      const next = new Set(value);
      for (const { key } of rows) {
        if (enabled) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  return (
    <Modal
      open
      title={t('signalDashboard.addFromExplore')}
      okText={t('signalDashboard.native.bulkContinue')}
      cancelText={t('common.cancel')}
      okButtonProps={{ disabled: !selected.length || over }}
      onCancel={onCancel}
      onOk={() => onAdd(selected)}
      styles={{ body: { maxHeight: '55vh', overflowY: 'auto' } }}
    >
      <Flex vertical gap="small">
        <MetricGroupToggle
          label={t('signalDashboard.native.bulkAll')}
          rows={metrics}
          checked={checked}
          toggle={toggle}
        />
        <Typography.Text role={over ? 'alert' : 'status'} type={over ? 'danger' : 'secondary'}>
          {t(over ? 'signalDashboard.native.bulkLimit' : 'signalDashboard.native.bulkCount', {
            count: selected.length,
            total: metrics.length,
            limit: monitorDashboardPanelLimit
          })}
        </Typography.Text>
        <MetricGroupList metrics={metrics} labels={labels} checked={checked} toggle={toggle} />
      </Flex>
    </Modal>
  );
}

function MetricGroupList({
  metrics,
  labels,
  checked,
  toggle
}: {
  metrics: MonitorMetricOption[];
  labels: MonitorMetricLabels | undefined;
  checked: Set<string>;
  toggle: (rows: MonitorMetricOption[], enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const groups = new Map<string, MonitorMetricOption[]>();
  for (const metric of metrics) {
    const group = groups.get(metric.group) ?? [];
    group.push(metric);
    groups.set(metric.group, group);
  }
  return (
    <>
      {[...groups].map(([group, rows]) => (
        <Flex key={group} vertical gap="small" role="group" aria-label={monitorGroupLabel(labels, group)}>
          <MetricGroupToggle
            label={t('signalDashboard.native.bulkGroup', { name: monitorGroupLabel(labels, group) })}
            rows={rows}
            checked={checked}
            toggle={toggle}
          />
          <Flex wrap gap="small">
            {rows.map(metric => (
              <Checkbox
                key={metric.key}
                checked={checked.has(metric.key)}
                onChange={event => toggle([metric], event.target.checked)}
              >
                {monitorFieldLabel(labels, group, metric.field)}
              </Checkbox>
            ))}
          </Flex>
        </Flex>
      ))}
    </>
  );
}

function MetricGroupToggle({
  rows,
  label,
  checked,
  toggle
}: {
  rows: MonitorMetricOption[];
  label: string;
  checked: Set<string>;
  toggle: (rows: MonitorMetricOption[], enabled: boolean) => void;
}) {
  const count = rows.filter(row => checked.has(row.key)).length;
  return (
    <Checkbox
      checked={rows.length > 0 && count === rows.length}
      indeterminate={count > 0 && count < rows.length}
      onChange={event => toggle(rows, event.target.checked)}
    >
      {label}
    </Checkbox>
  );
}
