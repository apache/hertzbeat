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

import { matchPath } from 'react-router-dom';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  appRouteCatalog,
  applicationRootPath,
  getAppRoute,
  legacyRouteCatalog,
  routeRegistry,
  type AppResourceRouteId
} from './route-registry';

describe('route registry', () => {
  it('resolves literal release browser destinations to current pages', () => {
    const files = import.meta.glob<string>('../../tests/browser/release/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true
    });
    const pages = routeRegistry.filter(route => route.kind === 'page' && route.id !== 'not-found');
    // Paths built from live identifiers are checked on the installed server.
    const destinations = Object.entries(files).flatMap(([file, source]) =>
      Array.from(source.matchAll(/(?:\.goto|\bopen)\(\s*['"`](\/[\w/-]+)(?=[?#]|['"`]\s*[,)])/gu), match => ({
        file,
        path: match[1]!
      }))
    );
    expect(destinations.length).toBeGreaterThan(0);
    expect(destinations.filter(({ path }) => !pages.some(page => matchPath(page.path, path)))).toEqual([]);
  });

  it.each([
    ['log-archives', 'logArchives.title'],
    ['log-pipelines', 'logPipelines.title']
  ] as const)('restricts %s direct entry to administrators', (id, labelKey) => {
    expect(getAppRoute(id)).toMatchObject({
      path: '/settings/storage/' + id,
      resource: { labelKey, requiredRoles: ['ADMIN'] }
    });
  });

  it('keeps route ids and paths unique', () => {
    expect(applicationRootPath).toBe('/');
    expect(Object.entries(appRouteCatalog).every(([key, route]) => key === route.id)).toBe(true);
    expect(new Set(routeRegistry.map(route => route.id)).size).toBe(routeRegistry.length);
    expect(new Set(routeRegistry.map(route => route.path)).size).toBe(routeRegistry.length);
  });

  it('owns every legacy business mapping and fixed query in one catalog', () => {
    expect(
      legacyRouteCatalog.map(({ id, path, targetRouteId, fixedSearch }) => ({
        id,
        path,
        targetRouteId,
        fixedSearch
      }))
    ).toEqual([
      { id: 'legacy-overview', path: '/overview', targetRouteId: 'dashboard', fixedSearch: [] },
      {
        id: 'legacy-metrics-manage',
        path: '/metrics/manage',
        targetRouteId: 'explore',
        fixedSearch: [['signal', 'metrics']]
      },
      {
        id: 'legacy-trace-manage',
        path: '/trace/manage',
        targetRouteId: 'explore',
        fixedSearch: [['signal', 'traces']]
      },
      {
        id: 'legacy-log-manage',
        path: '/log/manage',
        targetRouteId: 'explore',
        fixedSearch: [['signal', 'logs']]
      },
      {
        id: 'legacy-ingestion-otlp-metrics',
        path: '/ingestion/otlp/metrics',
        targetRouteId: 'explore',
        fixedSearch: [['signal', 'metrics']]
      },
      { id: 'legacy-log', path: '/log', targetRouteId: 'instrumentation', fixedSearch: [] },
      {
        id: 'legacy-log-stream',
        path: '/log/stream',
        targetRouteId: 'explore',
        fixedSearch: [
          ['signal', 'logs'],
          ['mode', 'live']
        ]
      },
      {
        id: 'legacy-log-integration',
        path: '/log/integration/:source',
        targetRouteId: 'instrumentation',
        fixedSearch: []
      },
      {
        id: 'legacy-ingestion-otlp',
        path: '/ingestion/otlp',
        targetRouteId: 'instrumentation',
        fixedSearch: []
      },
      {
        id: 'legacy-ingestion-otlp-child',
        path: '/ingestion/otlp/*',
        targetRouteId: 'instrumentation',
        fixedSearch: []
      },
      { id: 'legacy-alert', path: '/alert', targetRouteId: 'alerts', fixedSearch: [] },
      { id: 'legacy-alert-center', path: '/alert/center', targetRouteId: 'alerts', fixedSearch: [] },
      {
        id: 'legacy-alert-setting',
        path: '/alert/setting',
        targetRouteId: 'alert-rules',
        fixedSearch: []
      },
      {
        id: 'legacy-alert-notice',
        path: '/alert/notice',
        targetRouteId: 'notice-receivers',
        fixedSearch: []
      },
      {
        id: 'legacy-alert-silence',
        path: '/alert/silence',
        targetRouteId: 'alert-silences',
        fixedSearch: []
      },
      {
        id: 'legacy-alert-group',
        path: '/alert/group',
        targetRouteId: 'alert-groups',
        fixedSearch: []
      },
      {
        id: 'legacy-alert-inhibit',
        path: '/alert/inhibit',
        targetRouteId: 'alert-inhibits',
        fixedSearch: []
      },
      {
        id: 'legacy-alert-integration',
        path: '/alert/integration/:source',
        targetRouteId: 'alert-integrations',
        fixedSearch: []
      },
      {
        id: 'legacy-notice-receivers',
        path: '/alerts/notifications/receivers',
        targetRouteId: 'notice-receivers',
        fixedSearch: []
      },
      {
        id: 'legacy-notice-templates',
        path: '/alerts/notifications/templates',
        targetRouteId: 'notice-templates',
        fixedSearch: []
      },
      {
        id: 'legacy-notice-rules',
        path: '/alerts/notifications/rules',
        targetRouteId: 'notice-rules',
        fixedSearch: []
      },
      {
        id: 'legacy-message-server',
        path: '/setting/settings/server',
        targetRouteId: 'message-server',
        fixedSearch: []
      },
      {
        id: 'legacy-system-settings',
        path: '/setting/settings/config',
        targetRouteId: 'system-settings',
        fixedSearch: []
      },
      { id: 'legacy-labels', path: '/setting/labels', targetRouteId: 'labels', fixedSearch: [] },
      {
        id: 'legacy-object-store',
        path: '/setting/settings/object-store',
        targetRouteId: 'object-store',
        fixedSearch: []
      },
      { id: 'legacy-plugins', path: '/setting/plugin', targetRouteId: 'plugins', fixedSearch: [] },
      {
        id: 'legacy-plugins-plural',
        path: '/setting/plugins',
        targetRouteId: 'plugins',
        fixedSearch: []
      },
      {
        id: 'legacy-settings',
        path: '/setting/settings',
        targetRouteId: 'system-settings',
        fixedSearch: []
      },
      {
        id: 'legacy-token',
        path: '/setting/settings/token',
        targetRouteId: 'tokens',
        fixedSearch: []
      },
      { id: 'legacy-collectors', path: '/setting/collector', targetRouteId: 'collectors', fixedSearch: [] },
      {
        id: 'legacy-monitor-definitions',
        path: '/setting/define',
        targetRouteId: 'monitor-definitions',
        fixedSearch: []
      },
      {
        id: 'legacy-status-management',
        path: '/setting/status',
        targetRouteId: 'status-management',
        fixedSearch: []
      }
    ]);
  });

  it('defines every monitor and alert-rule workflow page in the canonical catalog', () => {
    expect([
      getAppRoute('monitor-new'),
      getAppRoute('monitor-edit'),
      getAppRoute('monitor-detail'),
      getAppRoute('alert-investigation'),
      getAppRoute('alert-rule-new'),
      getAppRoute('alert-rule-edit')
    ]).toEqual([
      expect.objectContaining({ id: 'monitor-new', path: '/monitors/new', kind: 'page' }),
      expect.objectContaining({ id: 'monitor-edit', path: '/monitors/:monitorId/edit', kind: 'page' }),
      expect.objectContaining({ id: 'monitor-detail', path: '/monitors/:monitorId', kind: 'page' }),
      expect.objectContaining({
        id: 'alert-investigation',
        path: '/alerts/:alertId/investigate',
        kind: 'page'
      }),
      expect.objectContaining({ id: 'alert-rule-new', path: '/alerts/rules/new', kind: 'page' }),
      expect.objectContaining({ id: 'alert-rule-edit', path: '/alerts/rules/:ruleId/edit', kind: 'page' })
    ]);
  });

  it('registers resource discovery as a canonical resource workflow page', () => {
    expect(getAppRoute('entity-discovery')).toMatchObject({
      id: 'entity-discovery',
      path: '/entities/discovery',
      kind: 'page'
    });
  });

  it('registers resource definition import as a canonical resource workflow page', () => {
    expect(getAppRoute('entity-import')).toMatchObject({ id: 'entity-import', path: '/entities/import', kind: 'page' });
  });

  it('registers topology as a canonical workspace resource page', () => {
    expect(getAppRoute('topology')).toMatchObject({
      id: 'topology',
      path: '/topology',
      kind: 'page',
      resource: { labelKey: 'menu.topology' }
    });
    expectTypeOf<'topology'>().toMatchTypeOf<AppResourceRouteId>();
  });

  it('registers the Agent workspace as a canonical product-wide resource', () => {
    expect(getAppRoute('ai-workspace')).toMatchObject({
      id: 'ai-workspace',
      path: '/ai',
      kind: 'page',
      resource: { labelKey: 'menu.aiWorkspace', requiredRoles: ['ADMIN', 'USER'] }
    });
    expectTypeOf<'ai-workspace'>().toMatchTypeOf<AppResourceRouteId>();
  });

  it('keeps system Agent schedules inside the administrative AI workspace', () => {
    expect(getAppRoute('ai-schedules')).toMatchObject({
      id: 'ai-schedules',
      path: '/ai/schedules',
      kind: 'page',
      resource: { labelKey: 'aiSchedules.title', requiredRoles: ['ADMIN'] }
    });
  });

  it('registers existing resource definition editing centrally', () => {
    expect(getAppRoute('entity-definition')).toMatchObject({
      id: 'entity-definition',
      path: '/entities/:entityId/definition',
      kind: 'page'
    });
  });

  it('registers external-alert integrations with a concrete navigation target', () => {
    expect(getAppRoute('alert-integrations')).toMatchObject({
      id: 'alert-integrations',
      path: '/alerts/integrations/:source',
      kind: 'page',
      resource: {
        labelKey: 'alertIntegrations.menu',
        listPath: '/alerts/integrations/webhook'
      }
    });
  });

  it('keeps the wildcard route out of Refine shell resources', () => {
    expect(routeRegistry.find(route => route.path === '*')?.resource).toBeUndefined();
  });

  it('limits Refine resource ids to routes with resource metadata', () => {
    expectTypeOf<'dashboard'>().toMatchTypeOf<AppResourceRouteId>();
    expectTypeOf<'monitor-new'>().not.toMatchTypeOf<AppResourceRouteId>();
    expectTypeOf<'login'>().not.toMatchTypeOf<AppResourceRouteId>();
    expectTypeOf<'not-found'>().not.toMatchTypeOf<AppResourceRouteId>();
  });

  it('keeps notification configuration under one settings entry', () => {
    expect(routeRegistry.find(route => route.id === 'settings')?.resource).toBeDefined();
    expect(routeRegistry.find(route => route.id === 'instrumentation')).toMatchObject({
      layout: 'blank',
      resource: { labelKey: 'instrumentation.menu' }
    });
  });

  it('registers Collector management at its canonical settings route', () => {
    expect(getAppRoute('collectors')).toMatchObject({
      id: 'collectors',
      path: '/settings/collectors',
      kind: 'page',
      resource: { labelKey: 'settingsNavigation.collectors' }
    });
    expect(legacyRouteCatalog).toContainEqual(
      expect.objectContaining({
        id: 'legacy-collectors',
        path: '/setting/collector',
        targetRouteId: 'collectors'
      })
    );
  });

  it('registers versioned Monitor Definitions management and its legacy redirect', () => {
    expect(getAppRoute('monitor-definitions')).toMatchObject({
      id: 'monitor-definitions',
      path: '/settings/monitor-definitions',
      kind: 'page',
      resource: { labelKey: 'settingsNavigation.monitorDefinitions' }
    });
    expect(legacyRouteCatalog).toContainEqual(
      expect.objectContaining({
        id: 'legacy-monitor-definitions',
        path: '/setting/define',
        targetRouteId: 'monitor-definitions'
      })
    );
  });

  it('registers Plugin base management and its singular legacy redirect', () => {
    expect(getAppRoute('plugins')).toMatchObject({
      id: 'plugins',
      path: '/settings/plugins',
      kind: 'page',
      resource: { labelKey: 'settingsNavigation.plugins', requiredRoles: ['ADMIN'] }
    });
    expect(legacyRouteCatalog).toContainEqual(
      expect.objectContaining({ id: 'legacy-plugins', path: '/setting/plugin', targetRouteId: 'plugins' })
    );
  });

  it('owns backend read roles for restricted resource routes', () => {
    expect(getAppRoute('ai-workspace').resource).toMatchObject({ requiredRoles: ['ADMIN', 'USER'] });
    expect(getAppRoute('instrumentation').resource).toMatchObject({ requiredRoles: ['ADMIN', 'USER'] });
    expect(getAppRoute('tokens').resource).toMatchObject({ requiredRoles: ['ADMIN'] });
    expect(getAppRoute('plugins').resource).toMatchObject({ requiredRoles: ['ADMIN'] });
    expect(getAppRoute('deployment-settings').resource).toMatchObject({ requiredRoles: ['ADMIN'] });
    expect(getAppRoute('labels').resource).toMatchObject({ requiredRoles: ['ADMIN', 'USER', 'GUEST'] });
    expect(routeRegistry.flatMap(route => (route.resource?.requiredRoles ? [route.id] : []))).toEqual([
      'ai-workspace',
      'ai-schedules',
      'incidents',
      'instrumentation',
      'tokens',
      'plugins',
      'deployment-settings',
      'labels',
      'log-archives',
      'log-pipelines'
    ]);
  });

  it('registers the focused management database migration route beside deployment settings', () => {
    expect(getAppRoute('deployment-migration')).toEqual({
      id: 'deployment-migration',
      path: '/settings/deployment/migration',
      layout: 'basic',
      kind: 'page'
    });
  });

  it('registers the session lock as a canonical passport-layout page', () => {
    expect(getAppRoute('lock')).toEqual({ id: 'lock', path: '/passport/lock', layout: 'passport', kind: 'page' });
  });
});
