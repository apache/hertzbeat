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

import type { ServiceIdentity } from './service-observation';
import { isLogRecordUid } from '@/shared/query-context/log-record-uid';
import { safeEntityListPath } from '@/features/entity/navigation';
import { applicationRoutePaths, buildEntityDetailPath, entityRoutePaths } from '@/shared/navigation/app-paths';
import { safeTopologyContext, sampleWindow } from '@/features/topology/navigation';
import type { ServiceResourcePage } from '@/shared/service-catalog/service-resource-api';
import {
  buildServicesPath,
  canonicalServicesReturnPath,
  parseServicesQuery,
  servicesExactWindow,
  type ServicesQuery
} from '@/shared/navigation/services-path';
import {
  buildInvestigationSignalHandoffPath,
  parseQueryContext,
  type ExactTimeWindow,
  type SignalKind
} from '@/shared/query-context';

export function buildServiceSignalPath(source: ServicesQuery, signal: SignalKind) {
  const window = servicesExactWindow(source);
  if (!window) throw new Error('Service investigation requires a bounded exact window');
  const context = parseQueryContext(new URL(buildServicesPath(source), 'https://hertzbeat.local').searchParams);
  const url = new URL(
    buildInvestigationSignalHandoffPath(signal, context, { ...window, timeZone: source.timeZone ?? 'UTC' }),
    'https://hertzbeat.local'
  );
  url.searchParams.set('servicesReturnTo', buildServicesPath(source));
  if (signal === 'logs' && source.observed && source.serviceName && !source.entityId) {
    const missing = missingLogDimensions(source.serviceNamespace, source.environment);
    if (missing) {
      url.searchParams.set('searchSyntax', 'structured-v1');
      url.searchParams.set('query', missing);
    }
  }
  if (signal === 'traces') {
    url.searchParams.set('spanScope', 'root');
    if (source.operation) url.searchParams.set('query', source.operation);
    if (source.errorsOnly) url.searchParams.set('errorOnly', 'true');
  }
  return `${url.pathname}?${url.searchParams}`;
}

// An omitted registered dimension aggregates every value. In observed URLs omission selects only missing values.
export function buildDeploymentDirectoryPath(query: ServicesQuery) {
  const window = servicesExactWindow(query);
  if (!query.entityId || !query.serviceName?.trim() || !window || (query.serviceNamespace && query.environment)) return;
  const params = new URLSearchParams({
    type: 'service',
    search: query.serviceName,
    start: String(window.from),
    end: String(window.to),
    timeZone: query.timeZone ?? 'UTC'
  });
  if (query.environment) params.set('environment', query.environment);
  return safeEntityListPath(entityRoutePaths.list + '?' + params.toString());
}

export function serviceRecordPath(id: number, query: ServicesQuery) {
  const timeZone = query.timeZone ?? 'UTC';
  const record = buildEntityDetailPath(id, buildServicesPath({ ...query, timeZone }));
  const window = servicesExactWindow(query);
  if (!window) return record;
  const scope = new URLSearchParams({ start: String(window.from), end: String(window.to), timeZone });
  return record + '&' + scope.toString();
}

export function buildObservedDeploymentPath(query: ServicesQuery) {
  if (query.entityId && (!query.serviceNamespace || !query.environment)) return;
  const window = servicesExactWindow(query);
  if (!query.serviceName?.trim() || !window) return;
  return buildServicesPath({
    observed: true,
    serviceName: query.serviceName,
    serviceNamespace: query.serviceNamespace,
    environment: query.environment,
    start: window.from,
    end: window.to,
    timeZone: query.timeZone ?? 'UTC'
  });
}

// Omitting an observed dimension from the API request would match every deployment.
function missingLogDimensions(namespace: string | null | undefined, environment: string | null | undefined) {
  const missing = [
    !namespace && '(-resource.service.namespace:* OR resource.service.namespace:"")',
    !environment && '(-resource.deployment.environment.name:* OR resource.deployment.environment.name:"")'
  ];
  return missing.filter(Boolean).join(' AND ');
}

export function buildServiceLogPatternQuery(
  source: ServicesQuery,
  identity: Pick<ServiceIdentity, 'serviceName' | 'serviceNamespace' | 'deploymentEnvironment'>
) {
  const window = servicesExactWindow(source);
  if (!window) throw new Error('Service patterns require a bounded exact window');
  const { serviceName, serviceNamespace, deploymentEnvironment } = identity;
  const missing = missingLogDimensions(serviceNamespace, deploymentEnvironment);
  return {
    signal: 'logs' as const,
    timeRange: 'last-30m' as const,
    logAggregation: 'patterns' as const,
    serviceName,
    serviceNamespace: serviceNamespace || undefined,
    environment: deploymentEnvironment || undefined,
    instance: source.instance,
    start: window.from,
    end: window.to,
    timeZone: source.timeZone ?? 'UTC',
    servicesReturnTo: buildServicesPath(source),
    ...(missing ? { searchSyntax: 'structured-v1' as const, query: missing } : {})
  };
}

export function buildServiceRuntimeQuery(
  source: ServicesQuery,
  identity: {
    serviceName: string;
    serviceNamespace?: string | null | undefined;
    deploymentEnvironment?: string | null | undefined;
  },
  window: ExactTimeWindow
) {
  const missing = [
    !identity.serviceNamespace && 'service_namespace=""',
    !identity.deploymentEnvironment && 'deployment_environment_name=""'
  ].filter(Boolean);
  return {
    signal: 'metrics' as const,
    timeRange: 'last-30m' as const,
    serviceName: identity.serviceName,
    serviceNamespace: identity.serviceNamespace || undefined,
    environment: identity.deploymentEnvironment || undefined,
    instance: source.instance,
    start: window.from,
    end: window.to,
    timeZone: source.timeZone ?? 'UTC',
    metricFilter: missing.length ? missing.join(', ') : undefined
  };
}

export function buildResourceSamplePath(
  source: ServicesQuery,
  row: Pick<ServiceResourcePage['rows'][number], 'traceId' | 'spanId' | 'sampleTime'>,
  scope: 'endpoint' | 'related' = 'endpoint'
) {
  const window = servicesExactWindow(source);
  if (!window || (scope === 'endpoint' && (row.sampleTime < window.from || row.sampleTime > window.to))) return;
  const traceWindow = { ...sampleWindow(window, row.sampleTime), timeZone: source.timeZone ?? 'UTC' };
  const target = new URL(buildInvestigationSignalHandoffPath('traces', {}, traceWindow), 'https://hertzbeat.local');
  target.searchParams.set('traceId', row.traceId);
  target.searchParams.set('spanId', row.spanId);
  target.searchParams.set('servicesReturnTo', buildServicesPath({ ...source, timeZone: traceWindow.timeZone }));
  return target.pathname + target.search;
}

export function buildServiceDeploymentPath(source: ServicesQuery, event: { time: number; logUid: string | null }) {
  const window = servicesExactWindow(source);
  if (!window || !isLogRecordUid(event.logUid)) return;
  return buildServiceLogRecordPath(source, event.logUid, sampleWindow(window, event.time));
}

export function buildServiceLogRecordPath(source: ServicesQuery, uid: string, selected: ExactTimeWindow) {
  const target = new URL(buildServiceSignalPath(source, 'logs'), 'https://hertzbeat.local');
  target.searchParams.set('start', String(selected.from));
  target.searchParams.set('end', String(selected.to));
  target.searchParams.set('logRecordUid', uid);
  return target.pathname + target.search;
}

type ServiceOrigin = {
  catalogReturn?: string | undefined;
  serviceListSearch?: string | undefined;
  serviceMapSearch?: string | undefined;
};

export function observedServiceOrigin(query: ServicesQuery, origin?: ServiceOrigin) {
  if (origin?.catalogReturn) return { path: safeEntityListPath(origin.catalogReturn), label: 'catalogIntake.back' };
  if (origin?.serviceListSearch) {
    const path = canonicalServicesReturnPath(applicationRoutePaths.services + origin.serviceListSearch);
    const parent = parseServicesQuery(new URLSearchParams(origin.serviceListSearch));
    if (path && !parent.observed && sameWindow(parent, query)) return { path, label: 'common.back' };
  }
  if (origin?.serviceMapSearch) return mapOrigin(origin.serviceMapSearch, query);
}

function mapOrigin(search: string, query: ServicesQuery) {
  const path = safeTopologyContext(applicationRoutePaths.topology + search);
  const params = new URLSearchParams(search);
  if (path && params.get('sourceKind') === 'otlp-trace-call' && sameWindow(parseServicesQuery(params), query))
    return { path, label: 'signalDashboard.kinds.HertzBeatServiceMap' };
}

function sameWindow(parent: ServicesQuery, query: ServicesQuery) {
  return (
    parent.start === query.start && parent.end === query.end && (parent.timeZone ?? 'UTC') === (query.timeZone ?? 'UTC')
  );
}
