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
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import { ServiceMapSettings } from './service-map-settings';
import { dashboardPanelKinds, newDashboardPanel } from '../model/signal-dashboard-panels';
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

      {plugin.kind === 'HertzBeatServiceMap' ? (
        <ServiceMapSettings {...props} />
      ) : plugin.kind === 'HertzBeatEndpointChart' ? (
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
        <PanelType {...props} />
      )}
    </>
  );
}

function PanelType({ document, panelId, disabled, update }: PanelEditorProps) {
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const { plugin } = panel.spec;
  const entry = panel.spec.queries[0];
  if (!entry || plugin.kind === 'HertzBeatServiceMap' || plugin.kind === 'HertzBeatEndpointChart') return null;
  const query = entry.spec.plugin.spec.query;
  return (
    <label>
      {t('signalDashboard.panelType')}
      <Select
        disabled={disabled || query.queryKind === 'analysis'}
        value={plugin.kind}
        options={panelTypeOptions(panel, t)}
        onChange={kind => {
          const next = structuredClone(document);
          const replacement = newDashboardPanel(kind, panel.spec.display.name, query.context);
          if (query.signal === 'metrics' && ['TimeSeriesChart', 'StatChart', 'GaugeChart', 'Table'].includes(kind)) {
            replacement.spec.queries[0] = structuredClone(entry);
          }
          next.spec.panels[panelId] = replacement;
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
    : dashboardPanelKinds.map(value => ({ value, label: t('signalDashboard.kinds.' + value) }));
}
