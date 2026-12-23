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

import { configurationBodies } from './visual-configuration-fixtures';
import { signalBody } from './visual-signal-fixtures';
import type { Page } from '@playwright/test';
import { installBackendContract } from './production-browser-support';
import { installInstrumentation, installMonitorHistory } from './production-operational-fixtures';
import { installExploreResults, installPatternResults } from './production-workbench-layout-fixtures';

const rule = {
  id: 7,
  name: 'checkout-latency',
  type: 'realtime_metric',
  datasource: null,
  expr: 'responseTime > 100',
  period: 60,
  times: 1,
  labels: {},
  annotations: {},
  template: null,
  enable: false
};
const collections = new Set([
  '/api/manager/import-tasks',
  '/api/account/token',
  '/api/notice/receivers/all',
  '/api/notice/templates/all',
  '/api/status/page/component',
  '/api/status/page/public/component',
  '/api/signal/dashboard',
  '/api/signal/saved-view/metrics',
  '/api/signal/saved-view/logs',
  '/api/signal/saved-view/traces'
]);
const springPages = new Set([
  '/api/agent/schedules',
  '/api/label',
  '/api/collector',
  '/api/alert/groups',
  '/api/alert/silences',
  '/api/alert/inhibits',
  '/api/notice/receivers',
  '/api/notice/rules',
  '/api/notice/templates',
  '/api/bulletin',
  '/api/status/page/incident',
  '/api/status/page/public/incident',
  '/api/plugin',
  '/api/alert/defines',
  '/api/entities/7/monitors'
]);

function visualFixture({ pathname, searchParams }: URL, id: string) {
  const configuration = configurationBodies[pathname] ?? signalBody(pathname, searchParams, id);
  if (configuration !== undefined) return configuration;
  if (collections.has(pathname)) return [];
  const pageIndex = Number(searchParams.get('pageIndex') ?? 0);
  const pageSize = Number(searchParams.get('pageSize') ?? 10);
  if (pathname === '/api/monitors' && ['0', '2'].includes(searchParams.get('status') ?? '')) {
    return { content: [], totalElements: 0, pageIndex, pageSize };
  }
  if (springPages.has(pathname)) {
    const content = pathname === '/api/alert/defines' ? [rule] : [];
    const sort = { sorted: false, unsorted: true, empty: true };
    return {
      content,
      totalElements: content.length,
      totalPages: content.length,
      number: pageIndex,
      size: pageSize,
      sort,
      numberOfElements: content.length,
      empty: content.length === 0,
      first: pageIndex === 0,
      last: true,
      pageable: { pageNumber: pageIndex, pageSize, sort, paged: true, unpaged: false, offset: pageIndex * pageSize }
    };
  }
  return monitorOrEntity(pathname, searchParams, pageIndex, pageSize);
}

function monitorOrEntity(pathname: string, searchParams: URLSearchParams, pageIndex: number, pageSize: number) {
  switch (pathname) {
    case '/api/entities/7/definition':
      return 'kind: service\n';
    case '/api/entities/services/observations/directory':
    case '/api/entities/services/red':
      return {
        state: 'ready',
        candidateLimit: pathname.endsWith('/directory') ? null : 500,
        totalElements: 0,
        pageIndex,
        pageSize,
        sort: searchParams.get('sort'),
        order: searchParams.get('order'),
        window: { start: Number(searchParams.get('start')), end: Number(searchParams.get('end')) },
        population: 'observed_server_spans',
        source: pathname.endsWith('/directory') ? 'greptime_native_otlp' : 'greptime_flow',
        resolutionSeconds: pathname.endsWith('/directory') ? 0 : 60,
        content: []
      };
    // No saved card layout is a supported state on a new installation.
    case '/api/metrics/layout/website':
      return null;
    case '/api/monitor/7/investigation':
      return {
        monitorId: 7,
        window: { start: Number(searchParams.get('start')), end: Number(searchParams.get('end')) },
        collection: { state: 'empty', source: 'greptime_collection_events', event: null },
        alerts: { state: 'empty', source: 'current_alerts', scope: 'current', activeCount: 0, previews: [] },
        binding: { state: 'empty', identity: null }
      };
    case '/api/entities':
    case '/api/alerts/group':
      return { content: [], totalElements: 0, pageIndex, pageSize };
    case '/api/entities/discovery':
      return { schemaVersion: 1, content: [], totalElements: 0, totalPages: 0, pageIndex, pageSize };
    default:
      return configurationFixture(pathname);
  }
}

function configurationFixture(pathname: string) {
  switch (pathname) {
    case '/api/entities/catalog-suggestions':
      return {
        owners: [],
        namespaces: [],
        environments: [],
        systems: [],
        lifecycles: [],
        tiers: [],
        inheritFromRefs: [],
        entityRefs: [],
        languages: [],
        linkProviders: []
      };
    case '/api/alert/define/7':
      return rule;
    case '/api/alert/define/datasource/status':
      return {
        hasPromqlExecutor: false,
        hasSqlExecutor: false,
        availableExecutors: [],
        promqlExecutors: [],
        metricWindowProviders: []
      };
    case '/api/incidents':
      return { items: [], hasNext: false };
    case '/api/logs/pipelines':
      return { workspace: 'default', revision: 0, pipelines: [] };
    case '/api/monitor-definitions/v1/catalog':
      return { schemaVersion: 1, items: [] };
    case '/api/status/page/public/org':
      return { id: 7, name: 'Checkout', description: 'Service status', home: '/', state: 0 };
  }
}

export async function installVisualFixtures(page: Page, id: string, onMissingFixture?: (path: string) => void) {
  await installBackendContract(page, {
    setupComplete: id !== 'setup',
    setupPhase: id === 'setup' ? 'administrator_required' : 'complete',
    authenticated: !['login', 'setup'].includes(id),
    monitorRows: true,
    idleNotifications: true,
    onMissingFixture
  });
  if (id.startsWith('explore-')) await installExploreResults(page);
  if (id === 'explore-patterns') await installPatternResults(page);
  if (id.startsWith('instrumentation')) await installInstrumentation(page);
  if (id === 'monitor-detail' || id === 'monitor-edit') await installMonitorHistory(page);
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const data = visualFixture(url, id);
    if (data === undefined) return route.fallback();
    const json = url.pathname === '/api/config/deployment' ? data : { code: 0, data, msg: null };
    await route.fulfill({ json });
  });
}
