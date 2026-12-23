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

import isEqual from 'lodash/isEqual';
import { buildDashboardPanelExploreLink, resolveDashboardPanelQuery } from './dashboard-panel-query';
import type { TFunction } from 'i18next';
import type { DashboardViewProps } from './signal-dashboard-view-model';
import { followsDashboardMonitor } from './signal-dashboard-authoring';

type Document = NonNullable<DashboardViewProps['state']['document']>;
type Panel = Document['spec']['panels'][string];

function monitorGroup(panel: Panel) {
  const [first, second] = panel.spec.queries;
  const query = first?.spec.plugin.spec.query;
  if (!second && query?.signal === 'metrics' && query.queryKind === 'time-series') return query.metric.monitor?.group;
}

export function dashboardPanelTitle(document: Document, panelId: string) {
  const panel = document.spec.panels[panelId]!;
  const name = panel.spec.display.name;
  const group = monitorGroup(panel);
  if (!group) return name;
  const duplicate = Object.values(document.spec.panels).some(other => {
    if (other.spec.display.name !== name) return false;
    const peer = monitorGroup(other);
    return peer && peer !== group;
  });
  return duplicate ? group + ' / ' + name : name;
}

export function needsMonitorField(panel: Panel) {
  return panel.spec.queries.some(entry => {
    const query = entry.spec.plugin.spec.query;
    return (
      query.signal === 'metrics' &&
      query.queryKind === 'time-series' &&
      !!query.metric.monitor &&
      !query.metric.name.trim()
    );
  });
}

export function appliedPanelInput(state: DashboardViewProps['state'], panelId: string) {
  const { preview, document, timeWindow } = state;
  if (!preview || !document || !timeWindow) return;
  const panel = document.spec.panels[panelId]!;
  const applied = preview.spec.panels[panelId];
  if (
    !applied ||
    !isEqual(applied.spec.queries, panel.spec.queries) ||
    !isEqual(applied.spec.plugin, panel.spec.plugin) ||
    !isEqual(preview.spec.variables, document.spec.variables)
  )
    return;
  const follows = followsDashboardMonitor(panel);
  if (follows && !isEqual(preview.spec.monitorSelector, document.spec.monitorSelector)) return;
  return {
    panel: applied,
    monitorId: follows ? state.monitorId : undefined,
    variables: preview.spec.variables,
    variableValues: state.variables,
    timeWindow
  };
}

export function panelExplorePaths(state: DashboardViewProps['state'], input: ReturnType<typeof appliedPanelInput>) {
  return input
    ? input.panel.spec.queries.map((_, queryIndex) => {
        const resolution = resolveDashboardPanelQuery({ ...input, queryIndex });
        if (resolution.state !== 'ready') return undefined;
        const link = buildDashboardPanelExploreLink(
          resolution.query,
          state.timeZone,
          state.returnPath,
          input.panel.spec.plugin
        );
        return link.state === 'ready' ? link.path : undefined;
      })
    : [];
}

export function panelMessages(t: TFunction, cancelled: boolean, native: boolean) {
  return {
    loading: t('signalDashboard.loadingPanel'),
    empty: native ? t('signalDashboard.native.empty') : t('signalDashboard.emptyPanel'),
    truncated: t('signalDashboard.truncated'),
    truncationUnknown: t('signalDashboard.unknownCoverage'),
    bounded: (rowLimit: number | null) =>
      t('signalDashboard.bounded', { limit: rowLimit ?? t('signalDashboard.unknownValue') }),
    runtimeError: t('signalDashboard.runtimeError'),
    inactive: t(cancelled ? 'signalDashboard.cancelled' : 'signalDashboard.applyFirst'),
    failures: {
      'perses.query.invalid': native ? t('signalDashboard.native.invalid') : t('signalDashboard.queryFailures.invalid'),
      'perses.query.permission': t('signalDashboard.queryFailures.permission'),
      'perses.query.overloaded': t('signalDashboard.queryFailures.overloaded'),
      'perses.query.unavailable': t('signalDashboard.queryFailures.unavailable'),
      'perses.query.contract': t('signalDashboard.queryFailures.contract')
    }
  };
}
