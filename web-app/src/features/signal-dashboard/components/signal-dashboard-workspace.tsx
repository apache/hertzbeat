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
import { Button, Tabs, Typography, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';
import { addEmptyDashboardPanel } from '../model/signal-dashboard-panels';
import { SignalDashboardDefinition } from './signal-dashboard-definition';
import { SignalDashboardGrid } from './signal-dashboard-grid';
import styles from './signal-dashboard.module.css';

import { dashboardGrids, type HertzBeatDashboardDocument } from '@/platform/perses';
import { useSourceScopedValue } from '@/shared/query-context';
import { dashboardVariableScopes } from '../model/dashboard-variable-values';
import { addDashboardGroup, duplicateDashboardPanel } from '../model/signal-dashboard-authoring';
import { useDashboardPanelRemoval } from './use-dashboard-panel-removal';

type Tools = { tabs: ReturnType<typeof useDashboardTabs>; panelId: string | undefined; select: (id: string) => void };
export function SignalDashboardWorkspace({ state, actions }: DashboardViewProps) {
  const { t } = useTranslation();
  const document = state.document!;
  const tabs = useDashboardTabs(document);
  const removal = useDashboardPanelRemoval({ state, actions });
  const [selected, select] = useState<string>();
  const ids = Object.keys(document.spec.panels);
  const panelId = selected && ids.includes(selected) ? selected : ids[0];
  const tools = { tabs, panelId, select };
  return (
    <div className={state.editor ? styles.editorWorkspace : styles.workspace}>
      {state.editor && (
        <aside className={styles.definition}>
          <SignalDashboardDefinition state={state} actions={actions} panelId={panelId} remove={removal.remove} />
          <PanelTools state={state} actions={actions} tools={tools} undo={removal.undo} />
          {state.validationError && (
            <Typography.Paragraph role="alert" type="danger">
              {t('signalDashboard.invalidDocument')}
            </Typography.Paragraph>
          )}
        </aside>
      )}
      <section data-dashboard-layouts className={styles.gridHost} aria-label={t('signalDashboard.panels')}>
        <DashboardLayouts state={state} actions={actions} tools={tools} />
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
  const { panelId, select, tabs } = tools;
  const disabled = state.busy || state.editor?.mode === 'upgrade';
  const full = Object.keys(doc.spec.panels).length >= 24;
  const add = (source?: string) => {
    const id = crypto.randomUUID();
    const next = source
      ? duplicateDashboardPanel(
          doc,
          source,
          id,
          t('signalDashboard.copyName', { name: doc.spec.panels[source]!.spec.display.name })
        )
      : addEmptyDashboardPanel(doc, id, t('signalDashboard.newPanel'), tabs.group);
    actions.update(next);
    select(id);
  };
  const groups = dashboardGrids(doc.spec.layouts).length;
  return (
    <Space wrap size="small">
      <Button disabled={disabled || full} onClick={() => add()}>
        {t('signalDashboard.addPanel')}
      </Button>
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
function useDashboardTabs(doc: HertzBeatDashboardDocument) {
  const state = useSourceScopedValue<{ active: Record<number, number>; layout: number }>(doc.metadata.name, {
    active: {},
    layout: 0
  });
  const { active, layout } = state.value;
  const tabFor = (index: number) => {
    const section = doc.spec.layouts[index];
    if (section?.kind !== 'Tabs') return undefined;
    const tab = active[index] ?? section.spec.defaultTab ?? 0;
    return Math.min(tab, section.spec.tabs.length - 1);
  };
  const group = dashboardGrids(doc.spec.layouts).findIndex(
    section => section.layoutIndex === layout && section.tabIndex === tabFor(layout)
  );
  return {
    tabFor,
    group: Math.max(0, group),
    select: (index: number, tab: number) => state.setValue({ layout: index, active: { ...active, [index]: tab } })
  };
}
