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
import { useTranslation } from 'react-i18next';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';
import { useDashboardMetricCatalog } from '../runtime/use-native-dashboard-monitors';
import { DashboardMonitorPicker } from './dashboard-monitor-picker';

function monitorFieldTitle(group: string, field: string) {
  const title = group + ' / ' + field;
  return !group || field.toLowerCase().startsWith(group.toLowerCase()) || title.length > 255 ? field : title;
}

type Props = PanelEditorProps & { queryIndex?: number };
function useMonitorFields({ document, panelId, disabled, update, queryIndex = 0 }: Props) {
  const { t, i18n } = useTranslation();
  const query = document.spec.panels[panelId]!.spec.queries[queryIndex]?.spec.plugin.spec.query;
  if (query?.signal !== 'metrics' || query.queryKind !== 'time-series' || !query.metric.monitor)
    throw new Error('Native monitor panel required');
  const source = query.metric.monitor;
  const selector = document.spec.monitorSelector;
  const id = source.mode === 'fixed' ? source.ids[0] : selector?.defaultId;
  const catalog = useDashboardMetricCatalog(id);
  const groups = catalog.data ?? [];
  const group = groups.find(item => item.key === source.group);
  const title = (item: { key: string; names: Record<string, string> }) =>
    item.names[i18n.language] ?? item.names['en-US'] ?? item.key;
  const change = (monitor: typeof source, name: string, defaultMonitor?: number) => {
    const next = structuredClone(document);
    const panel = next.spec.panels[panelId]!;
    panel.spec.queries[queryIndex]!.spec.plugin.spec.query = {
      signal: 'metrics',
      queryKind: 'time-series',
      metric: { name, monitor }
    };
    if (defaultMonitor) next.spec.monitorSelector = { app: monitor.app, defaultId: defaultMonitor };
    if (group) {
      const previous = group.fields.find(f => f.key === query.metric.name);
      const field = group.fields.find(f => f.key === name);
      const placeholder = t('signalDashboard.newPanel');
      const generated = previous && monitorFieldTitle(title(group), title(previous));
      if (panel.spec.display.name === placeholder || panel.spec.display.name === generated)
        panel.spec.display.name = field ? monitorFieldTitle(title(group), title(field)) : placeholder;
    }
    update(next);
  };
  return { source, selector, id, catalog, groups, group, title, change, field: query.metric.name, disabled, t };
}
type Model = ReturnType<typeof useMonitorFields>;

export function DashboardMonitorFields(props: Props) {
  const model = useMonitorFields(props);
  const { catalog, groups, source, id, change, field, t } = model;
  return (
    <>
      <Binding model={model} />
      <FixedMonitor model={model} />
      <MetricSelection model={model} />
      {source.mode === 'fixed' && id !== undefined && (
        <DashboardMonitorPicker
          compareTo={id}
          app={source.app}
          ids={source.ids.slice(1)}
          disabled={model.disabled}
          label={t('signalDashboard.native.compare')}
          onChange={targets => change({ ...source, ids: [id, ...targets.map(target => target.id)] }, field)}
        />
      )}
      {catalog.isError && <span role="alert">{t('signalDashboard.native.loadFailed')}</span>}
      {catalog.isSuccess && !groups.length && <span role="status">{t('signalDashboard.native.noFields')}</span>}
    </>
  );
}
function Binding({ model }: { model: Model }) {
  const { source, selector, id, change, field, disabled, t } = model;
  const mode = t('signalDashboard.native.binding');
  return (
    <label>
      {mode}
      <Select
        aria-label={mode}
        disabled={disabled}
        value={source.mode}
        options={[
          { value: 'fixed', label: t('signalDashboard.native.fixed') },
          {
            value: 'follow',
            label: t('signalDashboard.native.follow'),
            disabled: selector ? !!id && selector.app !== source.app : !id
          }
        ]}
        onChange={value => {
          const common = {
            app: value === 'follow' && selector ? selector.app : source.app,
            group: source.group,
            ...(source.dimension ? { dimension: source.dimension } : {})
          };
          if (value === 'fixed') change({ ...common, mode: 'fixed', ids: id ? [id] : [] }, field);
          else change({ ...common, mode: 'follow' }, field, selector ? undefined : id);
        }}
      />
    </label>
  );
}
function FixedMonitor({ model }: { model: Model }) {
  const { source, id, change, field, disabled, t } = model;
  if (source.mode !== 'fixed') return null;
  return (
    <DashboardMonitorPicker
      ids={id ? [id] : []}
      disabled={disabled}
      label={t('signalDashboard.native.monitor')}
      onChange={([target]) => {
        if (target)
          change(
            {
              mode: 'fixed',
              app: target.app,
              group: target.app === source.app ? source.group : '',
              ids: [target.id],
              ...(target.app === source.app && source.dimension ? { dimension: source.dimension } : {})
            },
            target.app === source.app ? field : ''
          );
      }}
    />
  );
}
function MetricSelection({ model }: { model: Model }) {
  const { source, id, catalog, groups, group, title, change, field, disabled, t } = model;
  return (
    <>
      <label>
        {t('signalDashboard.native.group')}
        <Select
          aria-label={t('signalDashboard.native.group')}
          value={source.group || undefined}
          placeholder={id ? undefined : t('signalDashboard.native.chooseMonitorFirst')}
          disabled={disabled || !groups.length}
          loading={catalog.isFetching}
          options={groups.map(g => ({ value: g.key, label: title(g) }))}
          onChange={key => {
            const next = { ...source, group: key ?? '' };
            delete next.dimension;
            change(next, '');
          }}
        />
      </label>
      <label>
        {t('signalDashboard.native.field')}
        <Select
          aria-label={t('signalDashboard.native.field')}
          value={field || undefined}
          placeholder={group ? undefined : t('signalDashboard.native.chooseGroupFirst')}
          disabled={disabled || !group}
          options={(group?.fields ?? []).map(f => ({
            value: f.key,
            label: title(f) + (f.unit ? ' (' + f.unit + ')' : '')
          }))}
          onChange={key => change(source, key ?? '')}
        />
      </label>
      {!!group?.dimensions.length && (
        <label>
          {t('signalDashboard.native.dimension')}
          <Select
            allowClear
            aria-label={t('signalDashboard.native.dimension')}
            disabled={disabled}
            value={source.dimension}
            options={group.dimensions.map(f => ({ value: f.key, label: title(f) }))}
            onChange={dimension => {
              const next = { ...source };
              if (dimension) next.dimension = dimension;
              else delete next.dimension;
              change(next, field);
            }}
          />
        </label>
      )}
    </>
  );
}
