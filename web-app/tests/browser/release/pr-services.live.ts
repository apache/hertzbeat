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

import type { Frame, Page } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { purchase, range, scope, type Purchase } from './pr-orders';
import { recordCalls, inspectPages, type Calls } from './pr-topology-pages';

const observation = '/api/entities/services/observations';
const listPath = (batch: Purchase) =>
  '/entities?' + new URLSearchParams({ ...range(batch), type: 'service', search: batch.checkout }).toString();
const overview = (page: Page) => page.getByRole('region', { name: 'Service overview', exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
async function openDeployment(page: Page, batch: Purchase, environment = batch.primary) {
  await page.goto(listPath(batch));
  const selected = page
    .getByRole('region', { name: 'Observed services', exact: true })
    .getByRole('row')
    .filter({ has: link(page, batch.checkout) })
    .filter({ has: page.getByRole('cell', { name: batch.namespace, exact: true }) })
    .filter({ has: page.getByRole('cell', { name: environment, exact: true }) });
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText('Metrics · Logs · Traces');
  await selected.getByRole('link', { name: batch.checkout, exact: true }).click();
  await expect(overview(page)).toBeVisible();
  location(page, '/observability/services', { ...scope(batch), environment, observed: 'true' });
}

function location(page: Page, path: string, expected: Record<string, string>) {
  const current = new URL(page.url());
  expect(current.pathname).toBe(path);
  for (const [key, value] of Object.entries(expected)) expect(current.searchParams.getAll(key), key).toEqual([value]);
  return current.searchParams;
}

type Counts = { requestCount: number; errorCount: number; errorRate: number };
type Relation = {
  graph: {
    nodes: { id: string; entityName: string; namespace: string; environment: string }[];
    edges: {
      id: string;
      sourceNodeId: string;
      targetNodeId: string;
      relationSource: string;
      sampleTraceId: string;
      sampleSpanId: string;
      redMetrics: Counts;
    }[];
    partial: boolean;
  };
};
async function inspectMap(page: Page, batch: Purchase, secondary: boolean) {
  const environment = secondary ? batch.secondary : batch.primary;
  const counts = secondary
    ? { requestCount: 2, errorCount: 0, errorRate: 0 }
    : { requestCount: 5, errorCount: 1, errorRate: 0.2 };
  await openDeployment(page, batch, environment);
  const response = await exchange(page, 'GET', '/api/topology/relations', () => link(page, 'View service map').click());
  const { graph } = await responseData<Relation>(response);
  const context = {
    ...range(batch),
    environment,
    centerNamespace: batch.namespace,
    centerService: batch.checkout,
    sourceKind: 'otlp-trace-call'
  };
  const params = location(page, '/topology', context);
  expect(graph.partial).toBe(false);
  expect(graph.nodes.map(n => n.entityName).sort()).toEqual([batch.checkout, batch.storefront].sort());
  for (const node of graph.nodes) expect(node).toMatchObject({ environment, namespace: batch.namespace });
  const id = (name: string) => graph.nodes.find(n => n.entityName === name)!.id;
  expect(params.get('centerNodeId')).toBe(id(batch.checkout));
  expect(graph.edges).toHaveLength(1);
  const edge = graph.edges[0];
  expect(edge).toMatchObject({
    sourceNodeId: id(batch.storefront),
    targetNodeId: id(batch.checkout),
    relationSource: 'otlp-trace-call',
    redMetrics: counts
  });
  expect(batch.records.filter(x => x.environment === environment).map(x => x.traceId)).toContain(edge.sampleTraceId);
  evidence(batch.checkout + '-graph-' + environment, { graph, context });
  const toggle = button(page, 'Toggle evidence');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const edgeRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Edge', exact: true }) });
  await expect(edgeRow).toHaveCount(1);
  await expect(edgeRow).toContainText(batch.checkout);
  await expect(edgeRow).toContainText(secondary ? '0.00%' : '20.00%');
  await edgeRow.press('Enter');
  const open = button(page, 'Open sample span');
  await expect(open).toBeVisible();
  await capture(page, batch.checkout + '-graph-' + environment);
  const record = batch.records.find(item => item.traceId === edge.sampleTraceId)!;
  expect(record.environment).toBe(environment);
  expect(edge.sampleSpanId).toBe(record.spanId);
  if (!secondary) expect(record.traceId).toBe(batch.records[2].traceId);
  const { traceId, spanId } = record;
  await open.click();
  await expect(page.locator('[data-trace-selected-identity]')).toContainText(spanId);
  const trace = location(page, '/explore', { ...range(batch), signal: 'traces', traceId, spanId });
  expect(trace.get('returnTo')).toContain('/topology?');
  await button(page, 'Back to results').click();
  await expect(open).toBeVisible();
  await expect(button(page, 'Toggle evidence')).toBeVisible();
  expect(location(page, '/topology', context).get('edgeId')).toBe(edge.id);
}
test(
  'Service performance • endpoint errors and two scoped service maps',
  { tag: '@service-map' },
  async ({ page, tag }) => {
    test.setTimeout(270_000);
    let calls: Calls | undefined;
    const batch = await purchase(page, tag, undefined, async service => {
      calls = await recordCalls(service);
    });
    const { traceId, spanId, body } = batch.records[2];
    await test.step('Compare the error counts, rates and signal sources for the two environments', async () => {
      await openDeployment(page, batch, batch.secondary);
      const summary = overview(page);
      await expect(summary.getByRole('cell', { name: 'Observed requests : 2', exact: true })).toBeVisible();
      await expect(summary.getByRole('cell', { name: 'Error requests : 0', exact: true })).toBeVisible();
      await expect(summary.getByRole('cell', { name: 'Error rate : 0%', exact: true })).toBeVisible();
      await openDeployment(page, batch);
      await expect(summary.getByRole('cell', { name: 'Observed requests : 5', exact: true })).toBeVisible();
      await expect(summary.getByRole('cell', { name: 'Error requests : 1', exact: true })).toBeVisible();
      await expect(summary.getByRole('cell', { name: 'Error rate : 20%', exact: true })).toBeVisible();
      await capture(page, tag + '-performance');
    });
    await test.step('Inspect only failed calls, open the measured server span and return to that endpoint', async () => {
      await button(page, 'Error requests · POST /checkout · 1').click();
      const open = button(page, 'Open trace · ' + spanId);
      await expect(open).toBeVisible();
      await expect(button(page, /^Open trace · /)).toHaveCount(1);
      const endpoint = { ...scope(batch), endpointTraceId: traceId, endpointSpanId: spanId, endpointErrors: 'true' };
      location(page, '/observability/services', endpoint);
      await open.click();
      await expect(page.locator('[data-trace-selected-identity]')).toContainText(spanId);
      location(page, '/explore', { ...range(batch), signal: 'traces', traceId, spanId });
      await button(page, 'Back to results').click();
      await button(page, 'Back to services').click();
      await expect(open).toBeVisible();
      location(page, '/observability/services', endpoint);
      await button(page, 'Back to endpoints').click();
      await expect(open).toHaveCount(0);
    });
    await test.step('Open the logs for the selected service and keep its absolute time and deployment on return', async () => {
      const transitions: string[] = [];
      const track = (frame: Frame) => {
        if (frame !== page.mainFrame()) return;
        const { pathname } = new URL(frame.url());
        if (transitions.at(-1) !== pathname && (transitions.length || pathname === '/explore'))
          transitions.push(pathname);
      };
      page.on('framenavigated', track);
      await link(page, 'Open service logs').click();
      const rows = page.locator('[data-log-index]');
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(3)).toContainText(body);
      location(page, '/explore', { ...scope(batch), signal: 'logs' });
      const observed = new URL(page.url()).searchParams.get('servicesReturnTo');
      expect(observed).toContain('/observability/services?');
      const target = new URL(observed!, page.url());
      for (const [k, v] of Object.entries(scope(batch))) expect(target.searchParams.get(k)).toBe(v);
      await button(page, 'Back to services').click();
      try {
        await expect(overview(page)).toBeVisible();
      } finally {
        const current = new URL(page.url());
        page.off('framenavigated', track);
        evidence(tag + '-logs-return', { observed, landed: current.pathname + current.search, transitions });
        await capture(page, tag + '-logs-return');
      }
      expect(transitions).toEqual(['/explore', '/observability/services']);
      location(page, '/observability/services', scope(batch));
    });
    await test.step('Verify graph direction, workload IDs, failed edge and return link in the affected environment', () =>
      inspectMap(page, batch, false));
    await test.step('Check that the other deployment does not inherit a failed call', () =>
      inspectMap(page, batch, true));
    if (!calls) throw new Error('Missing caller observations');
    await inspectPages(page, calls);
  }
);

type Red = {
  state: string;
  window: { start: number; end: number };
  identity: Record<string, string>;
  summary: Counts;
  series: (Counts & { timestamp: number })[];
};

async function inspectRegisteredService(page: Page, batch: Purchase, entity: number) {
  const query = new URLSearchParams({
    ...range(batch),
    focusEntityId: String(entity),
    sourceKind: 'otlp-trace-call',
    depth: '2'
  });
  const panel = page.getByRole('complementary', { name: 'Selection details' });
  const count = (label: string) => panel.locator('dt').filter({ hasText: label }).locator('..').locator('dd');
  async function selectNode() {
    const response = await exchange(page, 'POST', observation + '/map/profiles', () =>
      page.goto('/topology?' + query.toString())
    );
    const profile = await responseData<{ services: Pick<Red, 'identity' | 'summary'>[] }>(response);
    const node = page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: 'Node', exact: true }) })
      .filter({ has: page.getByRole('cell', { name: batch.checkout, exact: true }) });
    await node.press('Enter');
    return profile.services.filter(row => row.identity.entityId === String(entity));
  }

  // Registration links a logical service. Both deployments reported the same service name and namespace.
  expect(await selectNode()).toHaveLength(0);
  await expect(count('Request count')).toHaveText('—');
  await expect(count('Error count')).toHaveText('—');
  await expect(count('Error rate')).toHaveText('—');
  await capture(page, batch.checkout + '-unassigned');

  await page.goto('/entities/' + entity);
  await button(page, 'Edit').click();
  await button(page, 'Deployment').click();
  const environment = page.getByRole('combobox', { name: 'Environment', exact: true });
  await expect(environment).toHaveValue('');
  await environment.fill(batch.primary);
  await environment.press('Tab');
  await capture(page, batch.checkout + '-deployment');
  const saved = await exchange(page, 'PUT', '/api/entities/' + entity + '/management', () =>
    button(page, 'Save').click()
  );
  await responseData(saved);
  await expect(button(page, 'Save')).toHaveCount(0);
  const rows = await selectNode();
  expect(rows).toHaveLength(1);
  const selected = rows[0];
  expect(selected?.identity).toMatchObject({
    serviceName: batch.checkout,
    serviceNamespace: batch.namespace,
    deploymentEnvironment: batch.primary
  });
  expect(selected?.summary).toMatchObject({ requestCount: 5, errorCount: 1 });
  await expect(panel.getByRole('cell', { name: 'Environment : ' + batch.primary, exact: true })).toBeVisible();
  for (const [label, value] of [
    ['Request count', '5'],
    ['Error count', '1'],
    ['Error rate', '20.00%']
  ] as const) {
    await expect(count(label)).toHaveText(value);
  }
  await capture(page, batch.checkout + '-focused');
  const destinations: string[] = [];
  for (const [signal, label] of [
    ['traces', 'Explore traces'],
    ['logs', 'Explore logs'],
    ['metrics', 'Query signals']
  ] as const) {
    await button(panel, label).click();
    await page.waitForURL('**/explore?**');
    const params = location(page, '/explore', { ...scope(batch), signal });
    destinations.push('/explore?' + params.toString());
    await page.goBack();
    await expect(count('Request count')).toHaveText('5');
    location(page, '/topology', { ...range(batch), focusEntityId: String(entity), nodeId: String(entity) });
  }
  evidence(batch.checkout + '-focused', { identity: selected?.identity, summary: selected?.summary, destinations });
}

async function registerDeployment(directory: Page, first: Purchase) {
  const tag = first.checkout;
  await openDeployment(directory, first);
  const preview = await exchange(directory, 'POST', observation + '/register/preview', () =>
    button(directory, 'Register observed services').click()
  );
  const selected = {
    serviceName: first.checkout,
    serviceNamespace: first.namespace,
    environment: first.primary
  };
  const rows = await responseData<unknown[]>(preview);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ service: selected, status: 'new' });
  const confirm = directory.getByRole('dialog');
  const raw = await exchange(directory, 'POST', observation + '/register/apply', () =>
    button(confirm, 'Register selection (1)').click()
  );
  const applied = await responseData<{ entityId: number }[]>(raw);
  expect(applied).toHaveLength(1);
  expect(applied[0]).toMatchObject({ service: selected, status: 'created' });
  const id = applied[0].entityId;
  expect(Number.isSafeInteger(id)).toBe(true);
  expect(id).toBeGreaterThan(0);
  await expect(confirm).toContainText('Registration complete for all selected deployments');
  await directory.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(link(directory, 'Open resource details')).toBeVisible();
  const saved = await api<{ entity: { entity: Record<string, unknown> } }>(
    directory,
    '/api/entities/' + id + '/detail'
  );
  expect(saved.entity.entity).toMatchObject({
    id,
    type: 'service',
    displayName: tag,
    namespace: first.namespace
  });
  await capture(directory, tag + '-registered');
  return id;
}

test(
  'Service catalog • register after discovery, then verify entity-bound traffic',
  { tag: '@resource-scope' },
  async ({ page, tag }) => {
    test.setTimeout(290_000);
    let entity = 0;
    const batch = await purchase(page, tag, async first =>
      test.step('Register the observed service and read back its entity ID before the second workload', async () => {
        const directory = await page.context().newPage();
        try {
          const id = await registerDeployment(directory, first);
          entity = id;
          return id;
        } finally {
          await directory.close();
        }
      })
    );
    const context = { ...scope(batch), observed: 'true' };
    await test.step('Follow the exact deployment to resource details and compare its five raw traces', async () => {
      await page.goto('/observability/services?' + new URLSearchParams(context).toString());
      await expect(link(page, 'Open resource details')).toBeVisible();
      location(page, '/observability/services', context);
      const response = await exchange(page, 'GET', '/api/traces/list', () =>
        link(page, 'Open resource details').click()
      );
      const result = await responseData<{ totalElements: number; content: { traceId: string }[] }>(response);
      expect(result.totalElements).toBe(5);
      expect(result.content.map(v => v.traceId).sort()).toEqual(
        batch.records
          .filter(x => x.environment === batch.primary)
          .map(x => x.traceId)
          .sort()
      );
      location(page, '/entities/' + entity, { ...scope(batch), deployment: 'observed' });
      await button(page.getByRole('navigation', { name: 'Resource details' }), 'Operational evidence').click();
      const traces = page.getByRole('region', { name: 'Trace evidence visualization' });
      await expect(traces.getByRole('row').filter({ hasText: batch.storefront })).toHaveCount(5);
      await capture(page, tag + '-resources');
      await button(page, 'Back').click();
      await expect(link(page, 'Open resource details')).toBeVisible();
      location(page, '/observability/services', context);
    });
    await test.step('Evaluate the full minute buckets for the second workload and compare with the registered resource', async () => {
      const from = Math.floor(batch.start / 60_000) * 60_000;
      const until = (Math.floor(batch.end / 60_000) + 1) * 60_000;
      const query = new URLSearchParams({ ...scope(batch), start: String(from), end: String(until) });
      const path = '/api/entities/' + entity + '/signals/red?' + query.toString();
      const expected = { requestCount: 5, errorCount: 1, errorRate: 0.2 };
      await expect
        .poll(async () => (await api<Red>(page, path)).summary, { timeout: 100_000, intervals: [700, 1400, 3000] })
        .toMatchObject(expected);
      const data = await api<Red>(page, path);
      expect(data).toMatchObject({
        state: 'ready',
        source: 'greptime_flow',
        resolutionSeconds: 60,
        window: { start: from, end: until },
        identity: {
          entityId: String(entity),
          serviceName: batch.checkout,
          serviceNamespace: batch.namespace,
          deploymentEnvironment: batch.primary
        },
        summary: expected
      });
      expect(data.series.reduce((sum, v) => sum + v.requestCount, 0)).toBe(5);
      expect(data.series.reduce((sum, v) => sum + v.errorCount, 0)).toBe(1);
      for (const sample of data.series) {
        expect(sample.timestamp % 60000).toBe(0);
        expect(sample.timestamp).toBeGreaterThanOrEqual(from);
        expect(sample.timestamp).toBeLessThan(until);
      }
      evidence(tag + '-rollups', data);
      await page.goto('/entities/' + entity + '?deployment=observed&' + query.toString());
      await expect(page.getByRole('complementary', { name: 'Evidence' })).toContainText('Greptime Flow · 60s');
      await expect(
        page.getByRole('region', { name: 'Metrics', exact: true }).getByText('20%', { exact: true })
      ).toBeVisible();
      await capture(page, tag + '-rollups');
    });
    await test.step('Inspect the registered node and open its scoped signals', () =>
      inspectRegisteredService(page, batch, entity));
  }
);
