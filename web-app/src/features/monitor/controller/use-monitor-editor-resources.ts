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

import type { UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { catalogMonitorLabels, type CatalogMonitorContext } from '@/shared/navigation/catalog-monitor';
import { classifyMonitorDetailReadError, classifyMonitorReadError } from '../api/monitor-api';
import type { MonitorScrape } from '../model/monitor-contract';
import { MonitorParamDraftError, type MonitorEditorDraft } from '../model/monitor-editor-model';
import { createMonitorEditorCanonicalDraft } from './monitor-editor-resource-model';
import {
  useMonitorEditorResourceQueries,
  type MonitorEditorResourceInput as ResourceInput
} from './use-monitor-editor-resource-queries';

export type MonitorEditorEvidence =
  { kind: 'loading' } | { kind: 'missing' | 'invalid' | 'unavailable' | 'error' } | { kind: 'ready' };

export function useMonitorEditorResources(input: ResourceInput, catalog: CatalogMonitorContext | undefined) {
  const { app, appDefines, appGuidance, apps, collectors, defines, detail, labelSuggestions, scrape, sdDefines } =
    useMonitorEditorResourceQueries(input);
  const scope = catalog ? JSON.stringify(catalog) : `${input.mode}:${input.id ?? 'new'}`;
  const sourceFor = (next: MonitorScrape, targetApp = app) => `${scope}:${targetApp}:${next}`;
  const canonical = useMemo(
    () =>
      createMonitorEditorCanonicalDraft({
        mode: input.mode,
        id: input.id,
        initialLabels: catalogMonitorLabels(catalog?.identity),
        app,
        apps: apps.data,
        collectors: collectors.data,
        defines,
        detail: detail.data,
        mainDefines: appDefines.data,
        scrape,
        sdDefines: sdDefines.data
      }),
    [
      app,
      appDefines.data,
      apps.data,
      catalog,
      collectors.data,
      defines,
      detail.data,
      input.id,
      input.mode,
      scrape,
      sdDefines.data
    ]
  );
  const canonicalDraft = canonical instanceof MonitorParamDraftError ? undefined : canonical;
  const evidence = resolveEvidence(input, { apps, collectors, detail, appDefines, sdDefines }, app, scrape, canonical);

  const retry = () => refetchFailedResources(input, { apps, collectors, detail, appDefines, sdDefines }, app, scrape);

  return {
    app,
    appEvidence: apps.data,
    apps: apps.data ?? [],
    canonicalDraft,
    collectors: collectors.data ?? [],
    defines,
    detail: detail.data,
    evidence,
    helpUrl: appGuidance.data?.helpUrl ?? undefined,
    labelSuggestions: labelSuggestions.data,
    retry,
    scrape,
    source: sourceFor(scrape),
    sourceFor
  };
}

async function refetchFailedResources(
  input: ResourceInput,
  queries: ResourceQueries,
  app: string,
  scrape: MonitorScrape
) {
  const requests = [
    ...(queries.apps.error ? [queries.apps.refetch()] : []),
    ...(queries.collectors.error ? [queries.collectors.refetch()] : []),
    ...(queries.detail.error && input.mode === 'edit' && input.id !== undefined ? [queries.detail.refetch()] : []),
    ...(queries.appDefines.error && app ? [queries.appDefines.refetch()] : []),
    ...(queries.sdDefines.error && app && scrape !== 'static' ? [queries.sdDefines.refetch()] : [])
  ];
  await Promise.all(requests);
}

type ResourceQueries = {
  apps: UseQueryResult;
  collectors: UseQueryResult;
  detail: UseQueryResult;
  appDefines: UseQueryResult;
  sdDefines: UseQueryResult;
};

function resolveEvidence(
  input: ResourceInput,
  queries: ResourceQueries,
  app: string,
  scrape: MonitorScrape,
  canonical: MonitorEditorDraft | MonitorParamDraftError | undefined
): MonitorEditorEvidence {
  if (input.mode === 'edit' && (input.id === undefined || (queries.detail.data && !app))) return { kind: 'missing' };
  const readErrorKind = resolveReadErrorKind(queries);
  if (readErrorKind) return { kind: readErrorKind };
  if (canonical instanceof MonitorParamDraftError) return { kind: 'invalid' };
  if (isActiveResourcePending(input, queries, app, scrape)) return { kind: 'loading' };
  if (!canonical) return missingCanonicalEvidence(input, app);
  return { kind: 'ready' };
}

function resolveReadErrorKind(queries: ResourceQueries): MonitorEditorEvidence['kind'] | undefined {
  if (queries.detail.error) return classifyMonitorDetailReadError(queries.detail.error);
  const error = [queries.apps, queries.collectors, queries.appDefines, queries.sdDefines].find(
    query => query.error
  )?.error;
  return error ? classifyMonitorReadError(error) : undefined;
}

function isActiveResourcePending(input: ResourceInput, queries: ResourceQueries, app: string, scrape: MonitorScrape) {
  return [
    queries.apps.isPending,
    queries.collectors.isPending,
    input.mode === 'edit' && queries.detail.isPending,
    Boolean(app) && queries.appDefines.isPending,
    Boolean(app) && scrape !== 'static' && queries.sdDefines.isPending
  ].some(Boolean);
}

function missingCanonicalEvidence(input: ResourceInput, app: string): MonitorEditorEvidence {
  return input.mode === 'new' && !app ? { kind: 'ready' } : { kind: 'invalid' };
}
