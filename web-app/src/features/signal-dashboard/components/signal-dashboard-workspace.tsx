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

import { DownOutlined } from '@ant-design/icons';
import { Button, Dropdown, Tabs, Typography, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';
import { addEmptyDashboardPanel, type DashboardMetricPreset } from '../model/signal-dashboard-panels';
import { SignalDashboardDefinition } from './signal-dashboard-definition';
import { SignalDashboardGrid } from './signal-dashboard-grid';
import { DashboardMonitorPicker } from './dashboard-monitor-picker';
import { useSourceScopedValue } from '@/shared/query-context';
import { dashboardGrids } from '@/platform/perses';
import { dashboardVariableScopes } from '../model/dashboard-variable-values';
import { addDashboardGroup, duplicateDashboardPanel } from '../model/signal-dashboard-authoring';
import { useDashboardPanelRemoval } from './use-dashboard-panel-removal';

import { useDashboardLayoutSelection } from './use-dashboard-layout-selection';
import styles from './signal-dashboard.module.css';

type Tools = ReturnType<typeof useDashboardLayoutSelection> &
  Pick<ReturnType<typeof useDashboardPanelRemoval>, 'restoreFocus'>;
export function SignalDashboardWorkspace({ state, actions: source }: DashboardViewProps) {
  const { t } = useTranslation();
  const document = state.document!;
  const selector = document.spec.monitorSelector;
  const override = useSourceScopedValue<number | undefined>(
    JSON.stringify([state.runtimeIdentity, document.metadata.name, selector]),
    undefined
  );
  const monitorId = override.value ?? selector?.defaultId;
  const selection = useDashboardLayoutSelection(document, source.update);
  const actions = { ...source, update: selection.update };
  const removal = useDashboardPanelRemoval({ state, actions });
  const tools = { ...selection, restoreFocus: removal.restoreFocus };
  const panelId = tools.panelId;
  const ids = Object.keys(document.spec.panels);
  return (
    <div className={state.editor ? styles.editorWorkspace : styles.workspace}>
      {state.editor && (
        <aside className={styles.definition}>
          <SignalDashboardDefinition state={state} actions={actions} panelId={panelId} remove={removal.remove} />
          <PanelTools state={state} actions={actions} tools={tools} undo={removal.undo} />
          {state.validationError && (
            <Typography.Paragraph role="alert" type="danger">
              {t('signalDashboard.invalidDocument')}
              {Object.keys(state.editor.invalidPanelJson ?? {}).map(id => (
                <Button type="link" key={id} onClick={() => tools.select(id)}>
                  {document.spec.panels[id]?.spec.display.name || id}
                </Button>
              ))}
            </Typography.Paragraph>
          )}
        </aside>
      )}
      <section data-dashboard-layouts className={styles.gridHost} aria-label={t('signalDashboard.panels')}>
        {selector && monitorId && (
          <div className={styles.controls}>
            <DashboardMonitorPicker
              ids={[monitorId]}
              app={selector.app}
              disabled={state.busy}
              label={t('signalDashboard.native.boardMonitor')}
              onChange={([target]) => {
                if (target) override.setValue(target.id);
              }}
            />
          </div>
        )}
        <DashboardLayouts state={{ ...state, monitorId }} actions={actions} tools={tools} />
        {!ids.length && <Typography.Paragraph>{t('signalDashboard.noPanels')}</Typography.Paragraph>}
      </section>
    </div>
  );
}
function PanelTools({
  state,
  actions,
  tools,
  undo
}: DashboardViewProps & { tools: Tools; undo: (() => void) | undefined }) {
  const { t } = useTranslation();
  const doc = state.document!;
  const { panelId, tabs } = tools;
  const disabled = state.busy;
  const full = Object.keys(doc.spec.panels).length >= 24;
  const add = (source?: string, preset?: DashboardMetricPreset) => {
    const id = crypto.randomUUID();
    const next = source
      ? duplicateDashboardPanel(
          doc,
          source,
          id,
          t('signalDashboard.copyName', { name: doc.spec.panels[source]!.spec.display.name })
        )
      : addEmptyDashboardPanel(doc, id, t('signalDashboard.newPanel'), tabs.group, preset);
    actions.update(next);
  };
  const groups = dashboardGrids(doc.spec.layouts).length;
  return (
    <Space wrap size="small">
      <DashboardAddPanel disabled={disabled || full} add={preset => add(undefined, preset)} />
      <Button disabled={disabled || full || !panelId} onClick={() => add(panelId)}>
        {t('signalDashboard.duplicatePanel')}
      </Button>
      <Button
        disabled={disabled || groups >= 24}
        onClick={() => {
          actions.update(addDashboardGroup(doc, t('signalDashboard.groupName', { count: groups + 1 })));
          tabs.select(doc.spec.layouts.length, 0);
        }}
      >
        {t('signalDashboard.addGroup')}
      </Button>
      {undo && <Button onClick={undo}>{t('signalDashboard.undoRemovePanel')}</Button>}
    </Space>
  );
}
function DashboardLayouts({ state, actions, tools }: DashboardViewProps & { tools: Tools }) {
  const { panelId, select } = tools;
  const doc = state.document!;
  const sections = dashboardGrids(doc.spec.layouts);
  return (
    <>
      {doc.spec.layouts.map((layout, index) => {
        const renderGroup = (group: number) => {
          const repeat = sections[group]?.repeatVariable;
          const scopes =
            repeat && !state.editor
              ? dashboardVariableScopes(doc, state.variables, new Set([repeat]))
              : [{ values: state.variables, labels: [] }];
          return scopes.map(scope => (
            <div key={JSON.stringify([group, scope.labels])}>
              {scope.labels.length > 0 && <h3>{scope.labels.join(' · ')}</h3>}
              <SignalDashboardGrid
                group={group}
                state={scope.labels.length ? { ...state, variables: scope.values } : state}
                actions={actions}
                select={select}
                restoreFocus={tools.restoreFocus}
                selected={panelId}
              />
            </div>
          ));
        };
        const group = sections.findIndex(section => section.layoutIndex === index);
        if (layout.kind === 'Grid') return <div key={index}>{renderGroup(group)}</div>;
        return (
          <Tabs
            key={doc.metadata.name + index}
            destroyOnHidden
            activeKey={String(tools.tabs.tabFor(index))}
            onChange={key => tools.tabs.select(index, Number(key))}
            items={layout.spec.tabs.map((tab, i) => ({
              key: String(i),
              label: tab.name,
              children: renderGroup(group + i)
            }))}
          />
        );
      })}
    </>
  );
}

const metricPresets: DashboardMetricPreset[] = [
  { kind: 'StatChart', source: 'monitor' },
  { kind: 'GaugeChart', source: 'monitor' },
  { kind: 'TimeSeriesChart', source: 'monitor' },
  { kind: 'TimeSeriesChart', source: 'telemetry' }
];

function DashboardAddPanel({ disabled, add }: { disabled: boolean; add: (preset?: DashboardMetricPreset) => void }) {
  const { t } = useTranslation();
  const items = metricPresets.map(preset => ({
    key: preset.source + preset.kind,
    label:
      t(preset.source === 'monitor' ? 'signalDashboard.monitorField' : 'signalDashboard.telemetryMetric') +
      ' · ' +
      t('signalDashboard.kinds.' + preset.kind),
    onClick: () => add(preset)
  }));
  return (
    <Space.Compact>
      <Button disabled={disabled} onClick={() => add()}>
        {t('signalDashboard.addPanel')}
      </Button>
      <Dropdown disabled={disabled} menu={{ items }} trigger={['click']}>
        <Button
          disabled={disabled}
          icon={<DownOutlined />}
          aria-haspopup="menu"
          aria-label={t('signalDashboard.addMetricPanel')}
        />
      </Dropdown>
    </Space.Compact>
  );
}
