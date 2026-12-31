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

import type { TFunction } from 'i18next';
import type { ComponentType } from 'react';
import type { ServiceEndpointSelection } from '@/shared/navigation/services-path';
import type { ServiceResourcePage } from '@/shared/service-catalog/service-resource-api';
import {
  classifyEntityReadError,
  type EntityDetail,
  type EntityPage,
  type EntityRedSignal
} from '@/features/entity/queries';
import type { OptionalRemoteValueState, RemoteFailureKind } from '@/shared/remote-state';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServicePerformancePage } from '../model/service-performance-model';
import { normalizeInvestigationTimeZone } from '@/shared/query-context';
import { createGlobalTimeState, globalTimeWindow, updateGlobalRange, type GlobalTimeRange } from '@/shared/time';
export type ServiceOperation = {
  value: string;
  traceCount: number;
  errorTraceCount: number;
  latencyAvgMs: number | null;
  latencyP95Ms: number | null;
};

export type ServiceRead<Data> = OptionalRemoteValueState<Data, RemoteFailureKind>;
export type ServicesViewModel = {
  query: ServicesQuery;
  returnRowId?: string | undefined;
  draft: { search: string; environment: string; range?: GlobalTimeRange | undefined };
  list: ServiceRead<EntityPage>;
  performance?: ServiceRead<ServicePerformancePage> | undefined;
  detail: ServiceRead<EntityDetail>;
  identity?: EntityRedSignal['identity'] | undefined;
  red: ServiceRead<EntityRedSignal>;
  operations: ServiceRead<ServiceOperation[]>;
  freshness: ServiceRead<number | null>;
  validWindow: boolean;
  timeLabel: string;
  paths: {
    traces: string;
    logs: string;
    metrics: string;
    map?: { to: string; state: { serviceListSearch: string } } | undefined;
    endpoints?: string | undefined;
    deployments?: string | undefined;
    entity?: string | undefined;
  };
};
export function registeredEnvironment(
  t: TFunction,
  identity: { deploymentEnvironment?: string | null | undefined } | null | undefined,
  fallback?: string | null
) {
  if (identity) return identity.deploymentEnvironment ?? t('services.allEnvironments');
  return fallback ?? t('services.unknown');
}

export type ServicesViewProps = { state: ServicesViewModel; actions: ServicesActions };
export type ServicesActions = {
  manageNormalization?: () => void;
  updateDraft: (draft: ServicesViewModel['draft']) => void;
  query: () => void;
  select: (id: number, identity?: ServicesViewModel['identity']) => void;
  directoryQuery: (patch: Pick<ServicesQuery, 'view' | 'sort' | 'order' | 'search' | 'environmentFilter'>) => void;
  directory: () => void;
  page: (index: number) => void;
  operation: (name: string, errorsOnly: boolean) => void;
  open: (path: string) => void;
  refresh: () => void;
};

export function serviceRead<Data>(
  result: { data: Data | undefined; isPending: boolean; isFetching: boolean; error: unknown },
  enabled = true
): ServiceRead<Data> {
  if (!enabled) return { kind: 'idle' };
  if (result.error) return { kind: classifyEntityReadError(result.error) };
  if (result.isPending || result.isFetching) return { kind: 'loading' };
  return result.data === undefined ? { kind: 'error' } : { kind: 'ready', data: result.data };
}

export function committedServiceQuery(
  source: ServicesQuery,
  draft: ServicesViewModel['draft'],
  now: number
): ServicesQuery {
  const search = draft.search.trim();
  const environmentFilter = draft.environment.trim();
  const changed = (source.search ?? '') !== search || (source.environmentFilter ?? '') !== environmentFilter;
  const query = changed
    ? {
        view: source.view,
        sort: source.sort,
        order: source.order,
        search: search || undefined,
        environmentFilter: environmentFilter || undefined,
        start: source.start,
        end: source.end,
        timeZone: source.timeZone,
        entityId: undefined,
        operation: undefined
      }
    : source;
  if (!draft.range) return query;
  const window = globalTimeWindow(updateGlobalRange(createGlobalTimeState(now), draft.range, now));
  return {
    ...query,
    start: window.from,
    end: window.to,
    timeZone: normalizeInvestigationTimeZone(source.timeZone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  };
}

export type EndpointViewProps = {
  state: Pick<ServicesViewModel, 'query' | 'timeLabel' | 'validWindow'> & {
    canExportCharts?: boolean;
    resources: ServiceRead<ServiceResourcePage>;
  };
  actions: Pick<ServicesActions, 'open' | 'page'> & {
    selectEndpoint: (selection: ServiceEndpointSelection | undefined) => void;
  };
  EndpointLatency?: ComponentType<EndpointLatencyProps> | undefined;
};
export type EndpointLatencyProps = {
  state: EndpointViewProps['state'];
  sample: Pick<ServiceResourcePage['rows'][number], 'traceId' | 'spanId'>;
  revision: number;
};

export type EndpointRequestsProps = {
  state: EndpointViewProps['state'];
  actions: EndpointViewProps['actions'];
  selection: ServiceEndpointSelection;
  revision: number;
};
