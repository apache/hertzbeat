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

import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useStringQueryDraft } from '@/shared/query-context';

import { monitorStatusFilters } from '../model/monitor-contract';
import { classifyMonitorReadError, loadMonitorApps, loadMonitors } from '../api/monitor-api';
import {
  monitorAppOptions,
  monitorSelectionScope,
  readMonitorQuery,
  writeMonitorQuery,
  type MonitorQuery
} from '../model/monitor-model';
import type { MonitorAppsEvidence, MonitorListEvidence } from '../model/monitor-list-model';
import { buildMonitorAppPickerGroups } from '../model/monitor-app-picker-model';
import { useMonitorExport } from './use-monitor-export';
import { useMonitorCapabilities } from './use-monitor-capabilities';
import { useMonitorImport } from './use-monitor-import';
import { useMonitorListCommands, useMonitorRowCommands } from './use-monitor-list-commands';
import { useMonitorListNavigation } from './use-monitor-list-navigation';
import { useMonitorListResources } from './use-monitor-list-resources';
import { useMonitorListSnapshot } from './use-monitor-list-snapshot';
import { useMonitorPageCorrection } from './use-monitor-page-correction';
import { useMonitorSelection } from './use-monitor-selection';

export { monitorListAutoRefreshMs, monitorListQueryOptions } from './use-monitor-list-resources';

export function useMonitorListController() {
  const [createPicker, setCreatePicker] = useState({ open: false, search: '' });
  const capabilities = useMonitorCapabilities();
  const queryState = useMonitorListQueryState();
  const { query, source } = queryState;
  const { monitors, apps, readMode, reread } = useMonitorListResources(query);
  useMonitorPageCorrection(query, monitors.data, queryState.setParams);
  const displayPage = useMonitorListSnapshot(source, monitors.data, readMode, monitors.dataUpdatedAt);
  const records = displayPage?.content;
  const selection = useMonitorSelection(monitorSelectionScope(query), source, records);
  const commands = useMonitorListCommands(source, reread, selection, capabilities);
  const navigation = useMonitorListNavigation(query, capabilities);
  const rowCommands = useMonitorRowCommands(source, records, {
    run: commands.run,
    runBulk: commands.runBulk,
    open: navigation.open
  });
  const monitorExport = useMonitorExport(selection.selectedIds, capabilities);
  const monitorImport = useMonitorImport(reread, capabilities, () => selection.selectIds([]));
  const selectionActions = monitorSelectionActions(capabilities.canSelect, selection.selectIds);
  return {
    state: {
      query,
      draft: queryState.draft,
      operating: commands.operating || monitorExport.exporting || monitorImport.state.busy,
      selectedIds: selection.selectedIds,
      monitors: resolveMonitorEvidence(monitors.isPending, monitors.error, displayPage),
      apps: resolveAppsEvidence(apps.isPending, apps.error, apps.data),
      refreshing: monitors.isFetching,
      capabilities,
      canExport: monitorExport.canExport,
      monitorImport: monitorImport.state,
      createPicker
    },
    actions: {
      ...queryState.actions(commands.refresh),
      refresh: commands.refresh,
      openCreatePicker: () => {
        if (capabilities.canWrite) setCreatePicker({ open: true, search: '' });
      },
      cancelCreatePicker: () => setCreatePicker({ open: false, search: '' }),
      searchCreateApps: (search: string) => setCreatePicker(current => ({ ...current, search })),
      create: (app: string) => {
        setCreatePicker({ open: false, search: '' });
        navigation.create(app);
      },
      ...rowCommands,
      exportSelected: monitorExport.exportSelected,
      exportAll: monitorExport.exportAll,
      copyInstance: commands.copyInstance,
      openImport: monitorImport.actions.open,
      cancelImport: monitorImport.actions.cancel,
      selectImportFile: monitorImport.actions.selectFile,
      submitImport: monitorImport.actions.submit,
      selectIds: selectionActions.selectIds,
      clearSelection: selectionActions.clearSelection
    }
  };
}

function useMonitorListQueryState() {
  const [params, setParams] = useSearchParams();
  const query = readMonitorQuery(params);
  const source = writeMonitorQuery(query).toString();
  // Immediate filters change the result scope without committing text drafts.
  const searchDraft = useStringQueryDraft(query.search, query.search);
  const labelsDraft = useStringQueryDraft(query.labels, query.labels);
  const updateQuery = (patch: Partial<MonitorQuery>, refresh?: () => Promise<boolean>) => {
    const next = writeMonitorQuery({ ...query, ...patch });
    if (refresh && next.toString() === source) {
      void refresh();
      return;
    }
    setParams(next);
  };
  return {
    query,
    source,
    draft: { search: searchDraft.value, labels: labelsDraft.value },
    setParams,
    actions: (refresh: () => Promise<boolean>) => ({
      setSearch: searchDraft.setValue,
      setLabels: labelsDraft.setValue,
      clearFilter: (field: 'search' | 'labels') => {
        if (query[field]) updateQuery({ [field]: '', pageIndex: 0 });
      },
      clearFilters: () => {
        searchDraft.setValue('');
        labelsDraft.setValue('');
        updateQuery({ search: '', labels: '', app: '', status: monitorStatusFilters.all, pageIndex: 0 });
      },
      submitSearch: () => {
        const search = searchDraft.value.trim();
        searchDraft.setValue(search);
        updateQuery({ search, pageIndex: 0 }, refresh);
      },
      submitFilters: () => {
        const search = searchDraft.value.trim();
        const labels = labelsDraft.value.trim();
        searchDraft.setValue(search);
        labelsDraft.setValue(labels);
        updateQuery({ search, labels, pageIndex: 0 }, refresh);
      },
      changeApp: (app: string) => updateQuery({ app, pageIndex: 0 }),
      changeStatus: (status: string) => updateQuery({ status, pageIndex: 0 }),
      changeSort: (sort: MonitorQuery['sort'], order: MonitorQuery['order']) =>
        updateQuery({ sort, order, pageIndex: 0 }),
      changePage: (page: number, pageSize: number) => updateQuery({ pageIndex: page - 1, pageSize })
    })
  };
}

function monitorSelectionActions(canSelect: boolean, selectIds: (ids: number[]) => void) {
  return {
    selectIds: (ids: number[]) => {
      if (canSelect) selectIds(ids);
    },
    clearSelection: () => {
      if (canSelect) selectIds([]);
    }
  };
}

function resolveMonitorEvidence(
  pending: boolean,
  error: Error | null,
  page: Awaited<ReturnType<typeof loadMonitors>> | undefined
): MonitorListEvidence {
  if (pending) return { kind: 'loading' };
  if (error) return { kind: classifyMonitorReadError(error) };
  if (!page) return { kind: 'error' };
  if (page.content.length === 0 && page.totalElements === 0) return { kind: 'empty' };
  return { kind: 'ready', records: page.content, total: page.totalElements };
}

function resolveAppsEvidence(
  pending: boolean,
  error: Error | null,
  apps: Awaited<ReturnType<typeof loadMonitorApps>> | undefined
): MonitorAppsEvidence {
  if (pending) return { kind: 'loading' };
  if (error) return { kind: classifyMonitorReadError(error) };
  if (!apps) return { kind: 'error' };
  return { kind: 'ready', options: monitorAppOptions(apps), groups: buildMonitorAppPickerGroups(apps) };
}
