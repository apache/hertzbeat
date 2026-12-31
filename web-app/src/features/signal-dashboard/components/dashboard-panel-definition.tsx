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

import { Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { dashboardPanelQueryPairs, type HertzBeatDashboardDocument } from '@/platform/perses';
import { ServiceMapSettings } from './service-map-settings';
import { changeDashboardPanelKind, dashboardPanelKinds } from '../model/signal-dashboard-panels';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';

export function DashboardPanelDefinition(props: PanelEditorProps) {
  const { document, panelId, update, disabled } = props;
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const { plugin } = panel.spec;
  return (
    <>
      <label>
        {t('signalDashboard.panelTitle')}
        <Input
          aria-label={t('signalDashboard.panelTitle')}
          value={panel.spec.display.name}
          maxLength={255}
          disabled={disabled}
          onChange={event => {
            const next = structuredClone(document);
            next.spec.panels[panelId]!.spec.display.name = event.target.value;
            update(next);
          }}
        />
      </label>

      {plugin.kind === 'HertzBeatEndpointChart' ? (
        <>
          <strong>{t('signalDashboard.kinds.HertzBeatEndpointChart')}</strong>
          <span>
            {[
              plugin.spec.serviceName,
              plugin.spec.serviceNamespace,
              plugin.spec.environment,
              plugin.spec.resource || t('services.unnamedOperation')
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </>
      ) : (
        <>
          <PanelType {...props} />
          <ServiceMapSettings {...props} />
          {plugin.kind === 'Markdown' && (
            <Input.TextArea
              aria-label={t('signalDashboard.kinds.Markdown')}
              rows={6}
              value={plugin.spec.text}
              disabled={disabled}
              onChange={event => {
                const next = structuredClone(document);
                const target = next.spec.panels[panelId]!.spec.plugin;
                if (target.kind === 'Markdown') target.spec.text = event.target.value;
                update(next);
              }}
            />
          )}
        </>
      )}
    </>
  );
}

function PanelType({ document, panelId, disabled, update }: PanelEditorProps) {
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const { plugin } = panel.spec;
  if (plugin.kind === 'HertzBeatEndpointChart') return null;
  const query = panel.spec.queries[0]?.spec.plugin.spec.query;
  return (
    <label>
      {t('signalDashboard.panelType')}
      <Select
        virtual={false}
        aria-label={t('signalDashboard.panelType')}
        disabled={disabled || query?.queryKind === 'analysis'}
        value={plugin.kind}
        options={panelTypeOptions(panel, t)}
        onChange={kind => {
          const next = structuredClone(document);
          next.spec.panels[panelId] = changeDashboardPanelKind(next.spec.panels[panelId]!, kind);
          update(next);
        }}
      />
    </label>
  );
}

function panelTypeOptions(panel: HertzBeatDashboardDocument['spec']['panels'][string], t: TFunction) {
  const query = panel.spec.queries[0]?.spec.plugin.spec.query;
  return query?.queryKind === 'analysis'
    ? [{ value: panel.spec.plugin.kind, label: t('explore.logAnalysis.' + query.analysis.representation) }]
    : dashboardPanelKinds.map(value => ({
        value,
        label: t('signalDashboard.kinds.' + value),
        disabled:
          panel.spec.queries.length > 1 &&
          (value === 'HeatMapChart' ||
            value === 'Markdown' ||
            value === 'HertzBeatServiceMap' ||
            dashboardPanelQueryPairs[value][2] !== query?.signal ||
            value === 'TracingGanttChart')
      }));
}
