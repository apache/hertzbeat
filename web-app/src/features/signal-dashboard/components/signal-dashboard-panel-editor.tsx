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

import { Input, InputNumber } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import { DashboardPanelDefinition } from './dashboard-panel-definition';
import { DashboardMetricViewEditor } from './dashboard-metric-view-editor';
import { DashboardCompositionEditor } from './signal-dashboard-composition-editor';
import { DashboardLogAnalysisSummary } from './dashboard-log-analysis-summary';
import { GaugeMaximum, MetricFields, QueryFields } from './signal-dashboard-query-fields';
import { DashboardMonitorFields } from './dashboard-monitor-fields';
import { PanelMetricSourceChoice } from './dashboard-metric-source';
import styles from './signal-dashboard.module.css';

import type { PanelEditorProps as Props } from '../model/signal-dashboard-view-model';
export function SignalDashboardPanelEditor(props: Props) {
  const { document, panelId, update, disabled } = props;
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const query = panel.spec.queries[0]?.spec.plugin.spec.query;
  if (!query)
    return (
      <section className={styles.fields}>
        <DashboardPanelDefinition {...props} />
      </section>
    );
  const change = (patch: Record<string, unknown>, section?: 'metric' | 'context') => {
    const next = structuredClone(document);
    const definition = next.spec.panels[panelId]!.spec.queries[0]!.spec.plugin.spec;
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
    <section className={styles.fields}>
      <h3>{t('signalDashboard.panelDefinition')}</h3>
      <DashboardPanelDefinition {...props} />
      {query.signal === 'logs' && query.queryKind === 'analysis' ? (
        <DashboardLogAnalysisSummary analysis={query.analysis} />
      ) : query.signal === 'metrics' && query.queryKind === 'composition' ? (
        <CompositionFields document={document} panelId={panelId} update={update} disabled={disabled} change={change} />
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
      <GaugeMaximum {...props} />
      {!(query.signal === 'metrics' && query.queryKind === 'time-series' && query.metric.monitor) && (
        <PanelContextFields query={query} change={change} />
      )}
    </section>
  );
}

function PanelContextFields({
  query,
  change
}: {
  query: HertzBeatDashboardDocument['spec']['panels'][string]['spec']['queries'][0]['spec']['plugin']['spec']['query'];
  change: (patch: Record<string, unknown>, section?: 'metric' | 'context') => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {' '}
      {query.queryKind !== 'gantt' && (
        <>
          {query.queryKind !== 'analysis' && (
            <label>
              {t('signalDashboard.fields.limit')}
              <InputNumber
                aria-label={t('signalDashboard.fields.limit')}
                value={query.limit ?? null}
                min={1}
                max={query.signal === 'metrics' ? 32 : 1000}
                onChange={value => change({ limit: value ?? undefined })}
              />
            </label>
          )}
          <details>
            <summary>{t('signalDashboard.queryContext')}</summary>
            <div className={styles.fields}>
              {(
                [
                  'serviceName',
                  'serviceNamespace',
                  'environment',
                  'entityId',
                  'entityType',
                  'collectorId',
                  'instance',
                  'endpoint'
                ] as const
              ).map(field => (
                <label key={field}>
                  {t('signalDashboard.fields.' + field)}
                  <Input
                    aria-label={t('signalDashboard.queryContextField', { field: t('signalDashboard.fields.' + field) })}
                    value={query.context?.[field] ?? ''}
                    onChange={event => change({ [field]: event.target.value }, 'context')}
                  />
                </label>
              ))}
            </div>
          </details>
        </>
      )}
    </>
  );
}

function CompositionFields({
  document,
  panelId,
  update,
  disabled,
  change
}: Props & { change: (patch: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const query = panel.spec.queries[0]?.spec.plugin.spec.query;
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
      {panel.spec.plugin.kind === 'TimeSeriesChart' && (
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
