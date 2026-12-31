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

import { Select } from 'antd';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';

import { emptyDashboardMetricQuery, type DashboardMetricSource } from '../model/signal-dashboard-panels';

function MetricSourceChoice({
  source,
  disabled,
  onChange
}: {
  source: DashboardMetricSource;
  disabled: boolean;
  onChange: (source: DashboardMetricSource) => void;
}) {
  const { t } = useTranslation();
  return (
    <label>
      {t('signalDashboard.metricSource')}
      <Select<DashboardMetricSource>
        aria-label={t('signalDashboard.metricSource')}
        value={source}
        disabled={disabled}
        onChange={onChange}
        options={[
          { value: 'telemetry', label: t('signalDashboard.telemetryMetric') },
          { value: 'monitor', label: t('signalDashboard.monitorField') }
        ]}
      />
    </label>
  );
}

export function PanelMetricSourceChoice({
  document,
  panelId,
  update,
  disabled,
  queryIndex = 0
}: PanelEditorProps & { queryIndex?: number }) {
  const panel = document.spec.panels[panelId]!.spec;
  const query = panel.queries[queryIndex]?.spec.plugin.spec.query;
  const drafts = useRef<Partial<Record<DashboardMetricSource, typeof query>>>({});
  if (query?.signal !== 'metrics' || query.queryKind !== 'time-series') return null;
  const source = query.metric.monitor ? 'monitor' : 'telemetry';
  const choose = (target: DashboardMetricSource) => {
    const next = structuredClone(document);
    const definition = next.spec.panels[panelId]!.spec.queries[queryIndex]!.spec.plugin.spec;
    definition.query = drafts.current[target] ?? emptyDashboardMetricQuery(document, target);
    drafts.current[source] = query;
    update(next);
  };
  return <MetricSourceChoice source={source} disabled={disabled} onChange={choose} />;
}
