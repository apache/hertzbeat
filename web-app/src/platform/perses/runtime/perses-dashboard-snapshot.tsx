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

import { Panel, PanelPluginLoader } from '@perses-dev/dashboards';
import {
  ErrorAlert,
  ErrorBoundary,
  SelectionProvider,
  ItemActionsProvider,
  useSelection
} from '@perses-dev/components';
import useResizeObserver from 'use-resize-observer';
import { forwardRef, type AnchorHTMLAttributes, type ReactNode, type ComponentProps } from 'react';
import { RouterProvider } from '@perses-dev/plugin-system';
import { useTranslation } from 'react-i18next';
import { useRuntimeTheme } from '@/core/runtime-theme-context';
import { monitorSnapshotOptions, type MonitorSnapshot } from './dashboard-monitor-options';
import { validDashboardLink } from '../model/hertzbeat-dashboard-text';
import { DashboardTableDisplay, type DashboardTableProjection } from './dashboard-table-display';
import { DataQueriesContext, type DataQueriesContextType } from '@perses-dev/plugin-system';
import type { PanelDefinition } from '@perses-dev/spec';
import type { ExactTimeWindow } from '@/shared/query-context';
import { hertzBeatPersesMultiSignalPluginLoader } from '../plugins/perses-multi-signal-plugin-loader';
import { PersesRuntimeProviders } from './perses-runtime-providers';
import styles from './perses-time-series.module.css';

type DashboardSnapshotProps = {
  definition: PanelDefinition;
  samples: unknown[];
  monitor?: MonitorSnapshot | undefined;
  consistentSeries?: import('@perses-dev/spec').TimeSeriesData['series'] | undefined;
  table?: DashboardTableProjection | undefined;
  rowTools?: ((rows: unknown[]) => ReactNode) | undefined;
  timeWindow: ExactTimeWindow;
};

/** All queries have completed through the authenticated HertzBeat clients before this render. */
export default function PersesDashboardSnapshot({
  definition,
  samples,
  monitor,
  consistentSeries,
  timeWindow,
  rowTools,
  table
}: DashboardSnapshotProps) {
  const definitions = definition.spec.queries ?? [];
  const results = definitions.map((entry, i) => ({
    definition: entry,
    data: samples[i],
    isLoading: false,
    isFetching: false,
    error: undefined
  }));
  const value = {
    queryDefinitions: definitions,
    queryResults: results,
    isLoading: false,
    isFetching: false,
    errors: [],
    refetchAll: () => undefined
  };
  const { theme } = useRuntimeTheme();
  const { t } = useTranslation();
  const { kind, spec } = definition.spec.plugin;
  const options = { ...spec };
  delete options.actions;
  const display = monitor ? monitorSnapshotOptions(kind, options, { ...monitor, theme, t }) : options;
  const safeDefinition = {
    ...definition,
    spec: { ...definition.spec, plugin: { kind, spec: display } }
  };
  return (
    <div className={styles.frame} data-perses-runtime-state="ready" data-dashboard-plugin={definition.spec.plugin.kind}>
      <PersesRuntimeProviders
        timeWindow={timeWindow}
        pluginLoader={hertzBeatPersesMultiSignalPluginLoader}
        consistentSeries={consistentSeries}
        contentSurface
      >
        <RouterProvider RouterComponent={DashboardAnchor} navigate={navigateToLink}>
          <DataQueriesContext.Provider value={value as unknown as DataQueriesContextType}>
            {rowTools || table ? (
              <SelectionProvider>
                <ItemActionsProvider>
                  <SelectableTable definition={safeDefinition} results={results} tools={rowTools} table={table} />
                </ItemActionsProvider>
              </SelectionProvider>
            ) : (
              <Panel panelOptions={{ hideHeader: true }} definition={safeDefinition} />
            )}
          </DataQueriesContext.Provider>
        </RouterProvider>
      </PersesRuntimeProviders>
    </div>
  );
}

function SelectableTable({
  definition,
  results,
  tools,
  table
}: {
  definition: PanelDefinition;
  results: { definition: NonNullable<PanelDefinition['spec']['queries']>[number]; data: unknown }[];
  tools?: ((rows: unknown[]) => ReactNode) | undefined;
  table?: DashboardTableProjection | undefined;
}) {
  const { selectionMap } = useSelection<unknown>();
  const { ref, width, height } = useResizeObserver<HTMLDivElement>();
  const rows = Array.from(selectionMap.values());
  const options = definition.spec.plugin.spec;
  const spec = tools ? { ...options, selection: { enabled: true } } : options;
  return (
    <div className={styles.selectable}>
      {tools?.(rows)}
      <div className={styles.tableBody} ref={ref}>
        <ErrorBoundary FallbackComponent={ErrorAlert} resetKeys={[definition, results]}>
          {width && height ? (
            <DashboardTableDisplay
              table={table}
              spec={spec}
              title={definition.spec.display?.name ?? definition.spec.plugin.kind}
              results={results}
            >
              <PanelPluginLoader
                kind={definition.spec.plugin.kind}
                spec={spec}
                definition={definition}
                contentDimensions={{ width, height }}
                queryResults={results as ComponentProps<typeof PanelPluginLoader>['queryResults']}
              />
            </DashboardTableDisplay>
          ) : null}
        </ErrorBoundary>
      </div>
    </div>
  );
}

const DashboardAnchor = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }>(
  ({ to, ...props }, ref) => (
    <a {...props} ref={ref} href={validDashboardLink(to) ? to : undefined} rel="noopener noreferrer" />
  )
);
function navigateToLink(to: string) {
  if (validDashboardLink(to)) window.location.assign(to);
}
