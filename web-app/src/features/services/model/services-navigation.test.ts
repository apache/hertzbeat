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

import { describe, expect, it } from 'vitest';
import { serviceReturnState } from '@/shared/navigation/service-return-state';
import { appRouteCatalog } from '@/app/route-registry';
import { buildServicesPath, parseServicesQuery, canonicalServicesReturnPath } from '@/shared/navigation/services-path';
import {
  observedServiceOrigin,
  buildServiceLogPatternQuery,
  buildServiceRuntimeQuery,
  buildServiceSignalPath,
  buildResourceSamplePath,
  buildObservedDeploymentPath,
  buildDeploymentDirectoryPath
} from './services-navigation';
import { parseExploreQuery, buildExplorePath } from '../../explore/model/explore-url-model';
import { exploreHandoffState } from '../../explore/model/explore-query';
import { buildLogInvestigationPath } from '../../explore/model/explore-investigation-model';
import { createTraceNavigation } from '../../explore/model/explore-trace-navigation';
import { buildRuntimeSeriesQuery } from '../../explore/model/service-runtime-metric-query';
import { buildSignalApiPath } from '../../explore/api/explore-api';
import { traceEvidenceFixture } from '@/test/trace-evidence-fixtures';

const source = {
  view: 'performance',
  sort: 'latencyP95Ms',
  order: 'asc',
  entityId: '7',
  serviceName: 'checkout',
  serviceNamespace: 'commerce',
  environment: 'prod',
  search: 'check',
  environmentFilter: 'prod',
  operation: '/checkout',
  errorsOnly: true,
  pageIndex: 2,
  start: 1750000000000,
  end: 1750000060000,
  timeZone: 'UTC',
  instance: 'instance-1'
};
describe('service endpoint navigation', () => {
  it('uses the reported service identity and preserves the investigation for log patterns', () => {
    const investigation = { ...source, entityId: undefined, observed: true };
    const query = buildServiceLogPatternQuery(investigation, {
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      deploymentEnvironment: 'prod'
    });
    expect(query).toMatchObject({
      signal: 'logs',
      logAggregation: 'patterns',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'prod',
      start: source.start,
      end: source.end,
      timeZone: 'UTC'
    });
    const reopened = parseExploreQuery(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams);
    expect(reopened.servicesReturnTo).toBe(buildServicesPath(investigation));
    expect(reopened.entityId).toBeUndefined();
  });

  it('keeps an unreported namespace distinct from the same service in every other namespace', () => {
    const query = buildServiceLogPatternQuery(
      { ...source, entityId: undefined, observed: true },
      {
        serviceName: 'checkout',
        serviceNamespace: null,
        deploymentEnvironment: 'prod'
      }
    );
    expect(query.serviceNamespace).toBeUndefined();
    expect(query.searchSyntax).toBe('structured-v1');
    expect(query.query).toBe('(-resource.service.namespace:* OR resource.service.namespace:"")');
  });

  it('scopes missing dimensions to the selected observation in log search and pattern sampling', () => {
    const investigation = {
      ...source,
      entityId: undefined,
      observed: true,
      environment: undefined,
      serviceNamespace: undefined
    };
    const query = buildServiceLogPatternQuery(investigation, {
      serviceName: source.serviceName,
      serviceNamespace: null,
      deploymentEnvironment: null
    });
    const missing =
      '(-resource.service.namespace:* OR resource.service.namespace:"") AND ' +
      '(-resource.deployment.environment.name:* OR resource.deployment.environment.name:"")';
    const direct = parseExploreQuery(
      new URL(buildServiceSignalPath(investigation, 'logs'), 'https://hertzbeat.local').searchParams
    );
    for (const item of [query, direct]) {
      const api = new URL(buildSignalApiPath(item), 'https://hertzbeat.local');
      expect(Object.fromEntries(api.searchParams)).toMatchObject({
        serviceName: source.serviceName,
        searchSyntax: 'structured-v1',
        search: missing,
        start: String(source.start),
        end: String(source.end)
      });
    }
    const generic = buildServiceSignalPath({ ...investigation, observed: false }, 'logs');
    expect(new URL(generic, 'https://hertzbeat.local').searchParams.has('query')).toBe(false);
  });

  it('uses an exact runtime scope and reopens the selected metric after exploring it', () => {
    const investigation = {
      ...source,
      entityId: undefined,
      observed: true,
      serviceNamespace: undefined,
      timeZone: undefined
    };
    const scope = buildServiceRuntimeQuery(
      investigation,
      {
        serviceName: 'checkout',
        serviceNamespace: null,
        deploymentEnvironment: 'prod'
      },
      { from: source.start, to: source.end }
    );
    const metric = { metricName: 'jvm_memory_used_bytes', family: 'memory' };
    const query = buildRuntimeSeriesQuery(scope, investigation, metric);
    const reopened = parseExploreQuery(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams);
    const path = new URL(buildSignalApiPath(reopened), 'https://hertzbeat.local');
    expect(Object.fromEntries(path.searchParams)).toMatchObject({
      serviceName: 'checkout',
      environment: 'prod',
      instance: 'instance-1',
      filter: 'service_namespace=""',
      query: metric.metricName,
      start: String(source.start),
      end: String(source.end)
    });
    expect(path.searchParams.has('serviceNamespace')).toBe(false);
    expect(canonicalServicesReturnPath(reopened.servicesReturnTo)).toBe(
      buildServicesPath({ ...investigation, runtimeMetric: metric.metricName, timeZone: 'UTC' })
    );
  });

  it('keeps a runtime metric only on an observed service and rejects duplicate or malformed selectors', () => {
    const selection = { observed: true, serviceName: 'checkout', start: source.start, end: source.end };
    const read = (suffix: string) => parseServicesQuery(new URLSearchParams(suffix)).runtimeMetric;
    const path = buildServicesPath({ ...selection, runtimeMetric: 'jvm_threads_live' });
    expect(path).toContain('runtimeMetric=jvm_threads_live');
    expect(read(path.split('?')[1]!)).toBe('jvm_threads_live');
    expect(read('serviceName=checkout&runtimeMetric=jvm_threads_live')).toBeUndefined();
    expect(read('observed=true&serviceName=checkout&runtimeMetric=x&runtimeMetric=y')).toBeUndefined();
    expect(buildServicesPath({ ...selection, runtimeMetric: 'sum(foo)' })).toEqual(buildServicesPath(selection));
  });
  const sample = { traceId: '1'.repeat(32), spanId: 'a'.repeat(16), sampleTime: source.start + 1 };
  const observed = {
    observed: true,
    serviceName: source.serviceName,
    serviceNamespace: source.serviceNamespace,
    environment: source.environment,
    start: source.start,
    end: source.end,
    timeZone: source.timeZone
  };

  it.each(['serviceNamespace', 'environment'] as const)(
    'opens the deployment directory for a ranking across %s',
    key => {
      const aggregate = { ...source, [key]: undefined };
      expect(buildObservedDeploymentPath(aggregate)).toBeUndefined();
      const destination = new URL(buildDeploymentDirectoryPath(aggregate)!, 'https://hertzbeat.local');
      expect(destination.pathname).toBe('/entities');
      expect(Object.fromEntries(destination.searchParams)).toMatchObject({
        type: 'service',
        search: 'checkout',
        start: String(source.start),
        end: String(source.end),
        timeZone: 'UTC'
      });
      expect(destination.searchParams.get('environment')).toBe(aggregate.environment ?? null);
      expect(destination.searchParams.has('entityId')).toBe(false);
      expect(destination.searchParams.get('pageIndex')).toBe('0');
      expect(buildDeploymentDirectoryPath(source)).toBeUndefined();
    }
  );

  it('links only the selected exact deployment without leaking catalog filters', () => {
    expect(buildObservedDeploymentPath(source)).toBe(buildServicesPath(observed));
    expect(buildObservedDeploymentPath({ ...source, serviceName: undefined })).toBeUndefined();
    expect(buildObservedDeploymentPath({ ...source, end: source.start - 1 })).toBeUndefined();
  });

  it('restores map position only on the exact service return and excludes unrelated history state', () => {
    const path = buildServicesPath(observed);
    const endpointFlow = { expanded: true, identity: 'user-scope' };
    const state = {
      serviceMapReturn: { path, endpointFlow, catalog: { extra: 'ignore', serviceListSearch: '?page=1' } }
    };
    expect(serviceReturnState(path, state)).toEqual({ endpointFlow, serviceListSearch: '?page=1' });
    expect(serviceReturnState(buildServicesPath({ ...observed, serviceName: 'other' }), state)).toBeUndefined();
    const unsafe = 'https://external.invalid/' + path;
    expect(serviceReturnState(unsafe, { serviceMapReturn: { path: unsafe, endpointFlow } })).toBeUndefined();
  });

  it('round-trips the endpoint, request filter and page through the focused span', () => {
    const endpoint = {
      ...observed,
      resourcePage: 3,
      endpointSelection: {
        traceId: 'c'.repeat(32),
        spanId: 'f'.repeat(16),
        errorsOnly: true,
        page: 2,
        direction: 'upstream' as const
      }
    };
    const url = new URL(buildResourceSamplePath(endpoint, sample)!, 'https://hertzbeat.local');
    const query = parseExploreQuery(url.searchParams);
    expect(query).toMatchObject({ traceId: sample.traceId, spanId: sample.spanId, signal: 'traces' });
    expect(query.servicesReturnTo).toBe(buildServicesPath(endpoint));
    expect(new URL(buildExplorePath(query), url).searchParams.get('servicesReturnTo')).toBe(
      buildServicesPath(endpoint)
    );
    expect(buildResourceSamplePath(endpoint, { ...sample, sampleTime: source.end + 1 })).toBeUndefined();
  });
});

describe('services investigation navigation', () => {
  it('registers the application observability services page', () => {
    expect(appRouteCatalog).toHaveProperty('services', expect.objectContaining({ path: '/observability/services' }));
  });
  it.each(['logs', 'traces'] as const)('keeps a queryable %s handoff and canonical service context', signal => {
    const path = buildServiceSignalPath(source, signal);
    const query = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(query)).toBe('scoped');
    const api = new URL(buildSignalApiPath(query), 'https://hertzbeat.local');
    if (signal === 'traces')
      expect(Object.fromEntries(api.searchParams)).toMatchObject({
        operationName: '/checkout',
        errorOnly: 'true',
        spanScope: 'root'
      });
    else expect(api.searchParams.has('operationName')).toBe(false);
    expect(query).toMatchObject({
      entityId: '7',
      serviceName: 'checkout',
      environment: 'prod',
      instance: 'instance-1',
      start: source.start,
      end: source.end
    });
    expect(canonicalServicesReturnPath(query.servicesReturnTo)).toBe(buildServicesPath(source));
    expect(parseServicesQuery(new URL(query.servicesReturnTo!, 'https://hertzbeat.local').searchParams)).toEqual(
      source
    );
    expect(new URL(buildExplorePath(query), 'https://hertzbeat.local').searchParams.get('servicesReturnTo')).toBe(
      buildServicesPath(source)
    );
  });
  it('keeps details → trace results → service overview as separate return levels', () => {
    const path = buildServiceSignalPath(source, 'traces');
    const query = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    const row = traceEvidenceFixture({ observedStartTime: source.start, observedEndTime: source.end });
    if (query.signal !== 'traces') throw new Error('Expected traces');
    const result = createTraceNavigation([row], query, { from: source.start, to: source.end }, 'UTC', 'Unavailable');
    const detail = parseExploreQuery(new URL(result.links[row.traceId]!, 'https://hertzbeat.local').searchParams);
    expect(detail.returnTo).toMatch(/^\/explore\?/);
    const back = parseExploreQuery(new URL(detail.returnTo!, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(back)).toBe('scoped');
    expect(back.servicesReturnTo).toBe(buildServicesPath(source));
    expect(back).toMatchObject({ query: '/checkout', errorOnly: true, start: source.start, end: source.end });
  });
  it('returns selected logs to their queryable log list before the service overview', () => {
    const query = parseExploreQuery(
      new URL(buildServiceSignalPath(source, 'logs'), 'https://hertzbeat.local').searchParams
    );
    const path = buildLogInvestigationPath(
      query,
      { logRecordUid: 'local-log-1', timeUnixNano: String(BigInt(source.start) * 1000000n) },
      { from: source.start, to: source.end },
      'UTC'
    );
    const focused = parseExploreQuery(new URL(path, 'https://hertzbeat.local').searchParams);
    expect(exploreHandoffState(focused)).toBe('scoped');
    const back = parseExploreQuery(new URL(focused.returnTo!, 'https://hertzbeat.local').searchParams);
    expect(back.signal).toBe('logs');
    expect(exploreHandoffState(back)).toBe('scoped');
    expect(back.servicesReturnTo).toBe(buildServicesPath(source));
  });
  it('allows unresolved scoped telemetry without requiring a catalog entity', () => {
    const query = parseExploreQuery(
      new URL(buildServiceSignalPath({ ...source, entityId: undefined }, 'traces'), 'https://hertzbeat.local')
        .searchParams
    );
    expect(exploreHandoffState(query)).not.toBe('invalid');
    expect(query.entityId).toBeUndefined();
    expect(query.serviceName).toBe('checkout');
  });
  it.each([
    'https://external.test',
    '//external.test',
    '/entities?entityId=7',
    '/observability/services?returnTo=/explore',
    '/observability/services?token=secret',
    '/observability/services?entityId=host'
  ])('rejects unsafe/noncanonical return %s', path => {
    expect(canonicalServicesReturnPath(path)).toBeUndefined();
  });
});

it('returns from observed endpoint tabs to the filtered catalog, originating ranking, or canonical map', () => {
  const catalogReturn = '/entities?search=checkout&pageIndex=2&environment=prod&token=leak';
  const catalog = observedServiceOrigin(source, { catalogReturn });
  expect(catalog?.path).toContain('search=checkout');
  expect(catalog?.path).toContain('pageIndex=2');
  expect(catalog?.path).not.toContain('leak');
  const selected = buildServicesPath(source);
  const serviceListSearch = new URL(selected, 'https://example.test').search;
  expect(observedServiceOrigin(source, { serviceListSearch })?.path).toEqual(selected);
  expect(observedServiceOrigin({ ...source, start: source.start - 1000 }, { serviceListSearch })).toBeUndefined();
  expect(observedServiceOrigin(source, { serviceListSearch: serviceListSearch + '&token=leak' })).toBeUndefined();
  const serviceMapSearch =
    '?depth=1&sourceKind=otlp-trace-call&nodeId=checkout&start=' +
    source.start +
    '&end=' +
    source.end +
    '&timeZone=UTC';
  expect(observedServiceOrigin(source, { serviceMapSearch })?.path).toContain('sourceKind=otlp-trace-call');
});
