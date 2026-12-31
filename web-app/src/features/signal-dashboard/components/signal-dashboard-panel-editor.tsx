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

import { useState } from 'react';
import { Button, Input, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { PanelContextFields } from './dashboard-panel-context-fields';
import { supportsAdditionalPanelQuery } from '@/platform/perses';
import { DashboardPanelDefinition } from './dashboard-panel-definition';
import { DashboardMetricViewEditor } from './dashboard-metric-view-editor';
import { DashboardCompositionEditor } from './signal-dashboard-composition-editor';
import { DashboardLogAnalysisSummary } from './dashboard-log-analysis-summary';
import { DashboardPanelSettings } from './dashboard-panel-settings';
import { DashboardThresholdSettings } from './dashboard-threshold-settings';
import { ChartScale, MetricFields, QueryFields } from './signal-dashboard-query-fields';
import { DashboardMonitorFields } from './dashboard-monitor-fields';
import { PanelMetricSourceChoice } from './dashboard-metric-source';
import styles from './signal-dashboard.module.css';

import type { PanelEditorProps as Props } from '../model/signal-dashboard-view-model';

export function SignalDashboardPanelEditor(props: Props & { invalidText?: string | undefined }) {
  const { document, panelId } = props;
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const query = panel.spec.queries[0]?.spec.plugin.spec.query;
  return (
    <section className={styles.fields}>
      <h3>{t('signalDashboard.panelDefinition')}</h3>
      <DashboardPanelSettings {...props}>
        <div className={styles.fields}>
          <DashboardPanelDefinition {...props} />
          {query && <PanelQueryDefinition {...props} />}
          <ChartScale {...props} />
          {query?.queryKind !== 'analysis' && <DashboardThresholdSettings {...props} />}
        </div>
      </DashboardPanelSettings>
    </section>
  );
}
function PanelQueryDefinition(props: Props) {
  const { document, panelId, update, disabled } = props;
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  const panel = document.spec.panels[panelId]!;
  const count = panel.spec.queries.length;
  const queryIndex = Math.min(selected, Math.max(0, count - 1));
  const primary = panel.spec.queries[0]?.spec.plugin.spec.query;
  const multi = primary && supportsAdditionalPanelQuery(panel.spec.plugin.kind, primary);
  const changeCount = (add: boolean) => {
    const next = structuredClone(document);
    const spec = next.spec.panels[panelId]!.spec;
    if (add) {
      spec.queries.push(structuredClone(spec.queries[queryIndex]!));
      setSelected(count);
    } else {
      spec.queries.splice(queryIndex, 1);
      setSelected(Math.max(0, queryIndex - 1));
      if (spec.plugin.kind === 'TimeSeriesChart' && spec.plugin.spec.querySettings)
        spec.plugin.spec.querySettings = spec.plugin.spec.querySettings
          .filter(q => q.queryIndex !== queryIndex)
          .map(q => ({ ...q, queryIndex: q.queryIndex > queryIndex ? q.queryIndex - 1 : q.queryIndex }));
    }
    update(next);
  };
  return (
    <>
      {multi && (
        <Space wrap>
          {count > 1 && (
            <Select
              disabled={disabled}
              aria-label={t('signalDashboard.dataQuery')}
              value={queryIndex}
              style={{ minWidth: 64 }}
              options={panel.spec.queries.map((_, i) => ({ value: i, label: String.fromCharCode(65 + i) }))}
              onChange={setSelected}
            />
          )}
          <Button size="small" disabled={disabled || count >= 24} onClick={() => changeCount(true)}>
            {t('signalDashboard.addQuery')}
          </Button>
          {count > 1 && (
            <Button size="small" disabled={disabled} onClick={() => changeCount(false)}>
              {t('signalDashboard.removeQuery')}
            </Button>
          )}
        </Space>
      )}
      <QueryEditor key={`${panelId}:${queryIndex}:${count}`} {...props} queryIndex={queryIndex} />
    </>
  );
}

type QueryProps = Props & { queryIndex: number };
function QueryEditor(props: QueryProps) {
  const { document, panelId, update, queryIndex, disabled } = props;
  const query = document.spec.panels[panelId]!.spec.queries[queryIndex]!.spec.plugin.spec.query;
  const change = (patch: Record<string, unknown>, section?: 'metric' | 'context') => {
    const next = structuredClone(document);
    const definition = next.spec.panels[panelId]!.spec.queries[queryIndex]!.spec.plugin.spec;
    const object = definition.query as unknown as Record<string, unknown>;
    const target = section ? { ...(object[section] as Record<string, unknown> | undefined) } : object;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') delete target[key];
      else target[key] = value;
    }
    if (section) object[section] = target;
    update(next);
  };
  return (
    <>
      {query.signal === 'logs' && query.queryKind === 'analysis' ? (
        <DashboardLogAnalysisSummary analysis={query.analysis} />
      ) : query.signal === 'metrics' && query.queryKind === 'composition' ? (
        <CompositionFields {...props} change={change} />
      ) : query.signal === 'metrics' ? (
        <>
          <PanelMetricSourceChoice key={panelId} {...props} />
          {query.metric.monitor ? (
            <DashboardMonitorFields {...props} />
          ) : (
            <MetricFields metric={query.metric} change={patch => change(patch, 'metric')} disabled={disabled} />
          )}
        </>
      ) : (
        <QueryFields query={query} change={change} disabled={disabled} />
      )}
      {!(query.signal === 'metrics' && query.queryKind === 'time-series' && query.metric.monitor) && (
        <PanelContextFields query={query} change={change} />
      )}
    </>
  );
}

function CompositionFields({
  document,
  panelId,
  update,
  disabled,
  queryIndex,
  change
}: QueryProps & { change: (patch: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const query = panel.spec.queries[queryIndex]?.spec.plugin.spec.query;
  if (query?.signal !== 'metrics' || query.queryKind !== 'composition') return null;
  return (
    <>
      <DashboardCompositionEditor plan={query.plan} onChange={plan => change({ plan })} disabled={disabled} />
      <label>
        {t('signalDashboard.fields.operationName')}
        <Input
          disabled={disabled}
          aria-label={t('signalDashboard.fields.operationName')}
          value={query.operationName ?? ''}
          onChange={event => change({ operationName: event.target.value })}
        />
      </label>
      {panel.spec.plugin.kind === 'TimeSeriesChart' && panel.spec.queries.length === 1 && (
        <DashboardMetricViewEditor
          plan={query.plan}
          view={panel.spec.plugin.spec.metricView ?? { mode: 'chart', hidden: [] }}
          disabled={disabled}
          onChange={metricView => {
            const next = structuredClone(document);
            const plugin = next.spec.panels[panelId]!.spec.plugin;
            if (plugin.kind === 'TimeSeriesChart') plugin.spec.metricView = metricView;
            update(next);
          }}
        />
      )}
    </>
  );
}
