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

import { resolve } from 'node:path';
import { runnerImport } from 'vite';

type Registry = { routeRegistry: { id: string; path: string; kind: 'page' | 'redirect' }[] };
type VisualRoute = { id: string; path: string };

const identities: Record<string, string> = {
  monitorId: '7',
  entityId: '7',
  ruleId: '7',
  alertId: '7',
  source: 'webhook'
};

function fixturePath(path: string) {
  if (path === '*') return '/unknown-visual-route';
  return path.replace(/:(\w+)/gu, (_, parameter: string) => {
    if (!identities[parameter]) throw new Error('Missing visual route fixture for ' + parameter);
    return identities[parameter];
  });
}

const range = { timeRange: 'last-30m', start: '1796637600000', end: '1796639400000' };
function explore(id: string, signal: string, extra: Record<string, string> = {}): VisualRoute {
  const params = new URLSearchParams({
    signal,
    ...range,
    ...(signal === 'logs' ? { searchSyntax: 'structured-v1' } : {}),
    ...extra
  });
  return { id: 'explore-' + id, path: '/explore?' + params.toString() };
}

function exploreStates(): VisualRoute[] {
  const traceView = {
    version: 1,
    columns: ['traceName', 'service', 'duration', 'startTime'],
    density: 'compact',
    mode: 'list',
    population: 'matched_spans',
    groupBy: 'serviceName'
  };
  return [
    explore('metrics', 'metrics'),
    explore('logs', 'logs'),
    explore('traces', 'traces'),
    explore('spans', 'traces', { traceView: JSON.stringify(traceView) }),
    explore('groups', 'traces', {
      traceView: JSON.stringify({ ...traceView, mode: 'groups', population: 'matched_traces' })
    }),
    ...['timeseries', 'table', 'toplist'].map(representation =>
      explore(representation, 'logs', {
        logAnalysis: JSON.stringify({ version: 1, representation, limit: 20, order: 'count-desc', minCount: 1 })
      })
    ),
    explore('patterns', 'logs', { logAggregation: 'patterns' })
  ];
}

let registry: Promise<VisualRoute[]> | undefined;
export function visualRoutes() {
  registry ??= readRegistry();
  return registry;
}
async function readRegistry() {
  const { module } = await runnerImport<Registry>('./src/app/route-registry.ts', {
    configFile: false,
    resolve: { alias: { '@': resolve('src') } }
  });
  const pages = module.routeRegistry.filter(route => route.kind === 'page');
  return pages.flatMap(({ id, path }) => {
    if (id === 'explore') return exploreStates();
    const route = { id, path: fixturePath(path) };
    if (id === 'alert-rule-new') route.path += '?kind=realtime';
    if (id === 'alert-investigation') {
      route.path +=
        '?' +
        new URLSearchParams({ start: range.start, end: range.end, timeZone: 'UTC', returnTo: '/alerts' }).toString();
    }
    return id === 'instrumentation' ? [route, { ...route, id: 'instrumentation-config' }] : [route];
  });
}
