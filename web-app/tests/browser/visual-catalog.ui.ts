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

import { expect, test, type Page } from '@playwright/test';
import { configureJavaService, installInstrumentation } from './production-operational-fixtures';
import { openVisualPage, prepareVisualPage } from './visual-page';

test('catalog can start telemetry intake and return without a service identity', async ({ page }) => {
  await openVisualPage(page, 'entities', 'en-US');
  await installInstrumentation(page);
  await page.getByRole('main').getByRole('link', { name: 'Connect telemetry' }).press('Enter');
  await expect(page).toHaveURL(/\/observability\/integration\?from=catalog$/u);
  await page.getByRole('button', { name: 'Return to catalog' }).click();
  await expect(page).toHaveURL(/\/entities(\?|$)/u);
});

test('observed service intake prefills the real form and returns to its exact deployment', async ({ page }) => {
  await prepareVisualPage(page, 'entity-detail', 'en-US');
  await installInstrumentation(page);
  const deployment = new URLSearchParams({
    deployment: 'observed',
    serviceName: 'checkout-api',
    serviceNamespace: 'Store',
    environment: 'prod',
    start: '1796637600000',
    end: '1796639400000',
    timeZone: 'Asia/Seoul'
  });
  await page.goto('/entities/7?' + deployment.toString());
  const link = page.getByRole('main').getByRole('link', { name: 'Connect telemetry' });
  await link.click();
  await expect(page).toHaveURL(/from=catalog/u);
  const params = new URL(page.url()).searchParams;
  for (const [key, value] of deployment) expect(params.get(key)).toBe(value);
  await configureJavaService(page);
  await expect(page.getByRole('textbox', { name: 'Service name', exact: true }).first()).toHaveValue('checkout-api');
  await page.getByRole('button', { name: 'Return to catalog' }).click();
  await expect(page).toHaveURL(/\/entities\/7\?/u);
  const restored = new URL(page.url()).searchParams;
  for (const [key, value] of deployment) expect(restored.get(key)).toBe(value);
});

const catalogWindow = { start: 1796637600000, end: 1796639400000 };
const catalogScope = { ...catalogWindow, search: 'check', environment: 'prod' };
const catalogService = { serviceName: 'checkout', serviceNamespace: 'shop', environment: 'prod' };

async function installCatalog(page: Page) {
  const missing = await prepareVisualPage(page, 'entities', 'en-US');
  const calls: string[] = [];
  const { environment: deploymentEnvironment, ...service } = catalogService;
  const base = '**/api/entities/services/observations/';
  await page.route(base + 'directory?*', route => {
    const params = Object.fromEntries(new URL(route.request().url()).searchParams);
    expect(params).toMatchObject({
      search: catalogScope.search,
      environment: catalogScope.environment,
      pageIndex: '0',
      sort: 'name',
      order: 'asc'
    });
    calls.push('read');
    const registered = calls.includes('apply');
    const entity = registered
      ? {
          entity: { id: 7, type: 'service', name: 'checkout' },
          identityCount: 1,
          monitorCount: 0,
          relationCount: 0,
          activeAlertCount: 0
        }
      : null;
    return route.fulfill({
      json: {
        code: 0,
        data: {
          state: 'ready',
          candidateLimit: 500,
          pageIndex: 0,
          pageSize: 10,
          totalElements: 1,
          sort: 'name',
          order: 'asc',
          window: catalogWindow,
          population: 'observed_server_spans',
          source: 'greptime_native_otlp',
          resolutionSeconds: 0,
          content: [
            {
              entity,
              identity: {
                workspaceId: 'default',
                entityId: registered ? '7' : null,
                entityType: 'service',
                ...service,
                deploymentEnvironment
              },
              signals: ['metrics', 'logs'],
              state: 'empty',
              summary: null
            }
          ]
        }
      }
    });
  });
  await page.route(base + 'register/preview', route => {
    expect(route.request().postDataJSON()).toEqual(catalogScope);
    calls.push('preview');
    return route.fulfill({
      json: { code: 0, data: [{ service: catalogService, status: 'new', monitors: [], monitorConflicts: 0 }] }
    });
  });
  await page.route(base + 'register/apply', route => {
    expect(route.request().postDataJSON()).toEqual({
      ...catalogWindow,
      selections: [{ service: catalogService, monitorIds: [] }]
    });
    calls.push('apply');
    return route.fulfill({ json: { code: 0, data: [{ service: catalogService, status: 'created', entityId: 7 }] } });
  });
  return { missing, calls };
}

const catalogPath =
  '/entities?start=1796637600000&end=1796639400000&search=check&environment=prod&timeZone=Asia%2FSeoul';

for (const width of [1331, 390]) {
  test('catalog reviews a deployment and refreshes both directories at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const { missing, calls } = await installCatalog(page);
    const resources: string[] = [];
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/api/entities') resources.push(req.method());
    });
    let visits = 0;
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && new URL(frame.url()).pathname === '/entities') visits++;
    });
    await page.goto(catalogPath);
    const directory = page.getByRole('region', { name: 'Observed services', exact: true });
    const action = directory.getByRole('button', { name: 'Register observed services' });
    await expect(action).toBeVisible();
    await expect(directory).toContainText('Pending registration');
    await expect(directory).toContainText('Asia/Seoul');
    await expect(directory.getByRole('link', { name: 'checkout' })).toHaveAttribute('href', /observed=true/u);
    await expect(page.getByRole('button', { name: 'Import definitions' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await action.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Pending registration');
    expect(calls).toEqual(['read', 'preview']);
    await expect(dialog).not.toHaveClass(/ant-zoom-/u);
    await dialog.getByRole('button', { name: 'Register selection (1)' }).click();
    await expect(dialog).toContainText('Registration complete for all selected deployments');
    await expect(dialog.getByRole('button', { name: 'Close', exact: true }).last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Clear environment filter' })).toBeVisible();
    const link = directory.getByRole('link', { name: 'checkout' });
    await expect(link).toHaveAttribute('href', /\/entities\/7\?/u);
    const params = new URL((await link.getAttribute('href'))!, page.url()).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ ...catalogService, timeZone: 'Asia/Seoul' });
    expect(params.get('returnTo')).toContain('search=check');
    expect(calls).toEqual(['read', 'preview', 'apply', 'read']);
    expect(resources).toEqual(['GET', 'GET']);
    expect(visits).toBeLessThanOrEqual(4);
    expect([...missing]).toEqual([]);
  });
}

test('invalid windows never widen catalog reads and rejected refreshes remove registration', async ({ page }) => {
  const { calls } = await installCatalog(page);
  await page.goto(catalogPath + '&start=42');
  await expect(page.getByText('Choose a valid investigation window of at most 24 hours.')).toBeVisible();
  expect(calls).toEqual([]);
  await page.goto(catalogPath);
  const link = page.getByRole('link', { name: 'checkout' });
  await expect(link).toBeVisible();
  await page.route('**/api/entities/services/observations/directory?*', route =>
    route.fulfill({ status: 403, json: { code: 1, data: null } })
  );
  await page.getByRole('button', { name: 'Refresh', exact: true }).last().click();
  await expect(link).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Register observed services' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Registered resources' })).toBeVisible();
});

test('directly observed service returns to the scoped catalog even when its detail read fails', async ({ page }) => {
  await installCatalog(page);
  await page.goto(catalogPath);
  const link = page.getByRole('link', { name: 'checkout', exact: true });
  await expect(link).toBeVisible();
  await page.route('**/api/entities/services/observations/directory?*', async route => {
    if (!new URL(route.request().url()).searchParams.has('serviceName')) return route.fallback();
    return route.fulfill({ status: 503, json: { code: 1, data: null } });
  });
  await link.press('Enter');
  await expect(page).toHaveURL(/\/observability\/services\?/u);
  const params = new URL(page.url()).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ ...catalogService, observed: 'true', timeZone: 'Asia/Seoul' });
  await expect(page.getByRole('main')).toContainText('19:00:00');
  await page.getByRole('link', { name: 'Return to catalog' }).press('Enter');
  await expect(link).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    search: 'check',
    environment: 'prod',
    timeZone: 'Asia/Seoul'
  });
});
