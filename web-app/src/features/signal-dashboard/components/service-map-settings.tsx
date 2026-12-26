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

import { Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  serviceMapEvidenceOptions,
  serviceMapFacetKeys,
  serviceMapFacetLabel,
  type ServiceMapPanelScope
} from '@/shared/navigation/service-map-panel';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';

export function ServiceMapSettings({ document, panelId, disabled, update }: PanelEditorProps) {
  const { t } = useTranslation();
  const plugin = document.spec.panels[panelId]!.spec.plugin;
  if (plugin.kind !== 'HertzBeatServiceMap') return null;
  const change = (patch: ScopeChange) => updateMapSettings(document, panelId, update, patch);
  return (
    <>
      <ServiceFilters scope={plugin.spec} change={change} disabled={disabled} />
      {(['nodeOrigin', 'monitorHealth', 'deployment', 'incidentState'] as const).map(key => (
        <label key={key}>
          {t('serviceMap.' + key)}
          <Select
            allowClear
            disabled={disabled}
            value={plugin.spec[key] ?? null}
            placeholder={t('topology.toolbar.all')}
            popupMatchSelectWidth={false}
            options={serviceMapEvidenceOptions[key].map(value => ({
              value,
              label: t(serviceMapFacetLabel(key, value)!)
            }))}
            onChange={value => change({ [key]: value ?? undefined })}
          />
        </label>
      ))}
      <label>
        {t('serviceMap.groupBy')}
        <Select
          allowClear
          disabled={disabled}
          value={plugin.spec.groupBy ?? null}
          placeholder={t('serviceMap.ungrouped')}
          popupMatchSelectWidth={false}
          options={(['team', 'application'] as const).map(value => ({ value, label: t('serviceMap.' + value) }))}
          onChange={value => change({ groupBy: value ?? undefined })}
        />
      </label>
      <label>
        {t('serviceMap.direction')}
        <Select
          disabled={disabled || !plugin.spec.centerService}
          value={plugin.spec.direction ?? 'both'}
          popupMatchSelectWidth={false}
          options={(['both', 'upstream', 'downstream'] as const).map(value => ({
            value,
            label: t('serviceMap.' + value)
          }))}
          onChange={direction => change({ direction })}
        />
      </label>
    </>
  );
}

type ScopeChange = { [K in keyof ServiceMapPanelScope]?: ServiceMapPanelScope[K] | undefined };
function updateMapSettings(
  document: PanelEditorProps['document'],
  panelId: string,
  update: PanelEditorProps['update'],
  patch: ScopeChange
) {
  const next = structuredClone(document),
    target = next.spec.panels[panelId]!.spec.plugin;
  if (target.kind !== 'HertzBeatServiceMap') return;
  Object.assign(target.spec, patch);
  if ('centerService' in patch || 'centerNamespace' in patch || 'environment' in patch) delete target.spec.centerNodeId;
  if (patch.centerService) {
    delete target.spec.focusEntityId;
    delete target.spec.pageSize;
    delete target.spec.search;
  }
  if (patch.search) delete target.spec.centerService;
  for (const key of ['centerService', 'environment', 'search', 'groupBy', ...serviceMapFacetKeys] as const)
    if (!target.spec[key]) delete target.spec[key];
  if (!target.spec.centerService) {
    delete target.spec.centerNodeId;
    delete target.spec.centerNamespace;
    delete target.spec.direction;
  }
  update(next);
}

function ServiceFilters({
  scope,
  change,
  disabled
}: {
  scope: ServiceMapPanelScope;
  change: (patch: ScopeChange) => void;
  disabled: PanelEditorProps['disabled'];
}) {
  const { t } = useTranslation();
  return (
    <>
      {' '}
      {(
        [
          ['environment', 'services.environment'],
          ['search', 'explore.serviceName'],
          ['technology', 'serviceMap.technology'],
          ['team', 'serviceMap.team'],
          ['centerService', 'serviceMap.center'],
          ['centerNamespace', 'topology.detail.namespace']
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {t(label)}
          <Input
            disabled={disabled || (key === 'centerNamespace' && !scope.centerService)}
            allowClear
            maxLength={128}
            value={scope[key] ?? ''}
            onChange={e => change({ [key]: e.target.value })}
          />
        </label>
      ))}
    </>
  );
}
