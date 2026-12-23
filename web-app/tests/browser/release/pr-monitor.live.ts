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
import { setMonitorState, withProbe } from './pr-probe';
import type { Page } from '@playwright/test';
import { api, button, capture, exchange, expect, evidence, input, responseData, test } from './browser';

type Dashboard = {
  dashboardKey: string;
  title: string;
  revision: number;
  document: {
    kind: string;
    spec: {
      panels: Record<
        string,
        {
          spec: {
            queries: {
              spec: { plugin: { spec: { query: { metric: { name: string; monitor: { ids: number[] } } } } } };
            }[];
          };
        }
      >;
    };
  };
};
const dashboards = '/api/signal/dashboard';

async function fromHistory(page: Page, id: number, tag: string, name: string, visits: number[]) {
  const panels = page.getByRole('region', { name: 'Dashboard panels' });
  const title = 'Review ' + tag;
  let key = '';
  let revision: number;
  await test.step('Select the three chartable metrics in history and verify draft ownership', async () => {
    await button(page, 'Add to dashboard').click();
    const dialog = page.getByRole('dialog', { name: 'Add to dashboard' });
    await expect(dialog.getByRole('checkbox', { name: 'Response Time' })).toBeChecked();
    await dialog.getByRole('checkbox', { name: 'Select all chartable metrics' }).check();
    await expect(dialog.getByRole('status')).toHaveText('3 of 3 selected');
    await button(dialog, 'Choose a dashboard').click();
    await expect(page.getByRole('heading', { name: 'Choose a dashboard for 3 panels' })).toBeVisible();

    await verifySamples(page, tag, id, name, visits);
    await expect(panels.getByRole('heading')).toHaveCount(3);
    for (const name of ['Response Time', 'Keyword', 'Status Code']) {
      await expect(panels.getByRole('heading', { name: 'Summary / ' + name })).toBeVisible();
    }
    expect(new URL(page.url()).searchParams.has('dashboard')).toBe(false);
    const definition = page.getByRole('group', { name: 'Dashboard definition' });
    const settings = definition.locator('summary').filter({ hasText: 'Dashboard settings' });
    await settings.click();
    await expect(input(definition, 'Description')).toBeVisible();
    await input(definition, 'Dashboard name').fill(title);
    await settings.press('Enter');
    await expect(input(definition, 'Description')).toBeHidden();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  });
  await test.step('Save the dashboard and verify panel queries by monitor ID after a hard refresh', async () => {
    const saved = await responseData<Dashboard>(
      await exchange(page, 'PUT', dashboards, () => button(page, 'Save').click())
    );
    key = saved.dashboardKey;
    revision = saved.revision;
    expect(key).toMatch(/^[a-f0-9-]{36}$/);
    expect(saved.title).toBe(title);
    await expect.poll(() => new URL(page.url()).searchParams.get('dashboard')).toBe(key);
    const target = page.url();
    await page.reload();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(panels.getByRole('heading')).toHaveCount(3);
    const records = await api<Dashboard[]>(page, dashboards);
    const record = records.find(r => r.dashboardKey === key);
    expect(record?.document).toEqual(saved.document);
    expect(record?.revision).toBe(saved.revision);
    const metrics = Object.values(saved.document.spec.panels).map(
      panel => panel.spec.queries[0].spec.plugin.spec.query.metric
    );
    expect(metrics.map(m => m.name).sort()).toEqual(['keyword', 'responseTime', 'statusCode']);
    for (const metric of metrics) expect(metric.monitor.ids).toEqual([id]);
    expect(page.url()).toBe(target);
    await capture(page, tag + '-panels');
    evidence(tag + '-panels', { key, title, id, metrics, revision: saved.revision });
  });
  await test.step('Export the saved document and delete only the selected dashboard revision', async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button(page.getByRole('main'), 'Export document').click()
    ]);
    const stream = await download.createReadStream();
    const parts: Buffer[] = [];
    for await (const part of stream) {
      if (!Buffer.isBuffer(part)) throw new Error('The dashboard export is not binary data');
      parts.push(part);
    }
    const document = JSON.parse(Buffer.concat(parts).toString()) as { metadata: { name: string } };
    expect(document.metadata.name).toBe(key);
    await button(page.getByRole('main'), 'Delete').click();
    await expect(page.getByText('Delete this shared dashboard?', { exact: true })).toBeVisible();
    const deletion = await exchange(page, 'DELETE', dashboards + '/' + key, () => button(page, 'OK').click());
    expect(new URL(deletion.url()).searchParams.getAll('revision')).toEqual([String(revision)]);
    await responseData(deletion);
    await page.reload();
    await expect(button(page, 'New dashboard')).toBeVisible();
    expect((await api<Dashboard[]>(page, dashboards)).some(r => r.dashboardKey === key)).toBe(false);
  });
}

async function favorite(page: Page, id: number, tag: string, newName: string) {
  await test.step('Toggle a favorite, persist it and remove it from the same monitor', async () => {
    await button(page.getByRole('row').filter({ hasText: newName }), 'View').click();
    const summary = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Summary', exact: true }) });
    const favorite = '/api/metrics/favorite/' + id;
    await responseData(await exchange(page, 'POST', favorite + '/summary', () => button(summary, 'Favorite').click()));
    expect(await api<string[]>(page, favorite)).toContain('summary');
    await page.reload();
    // The action name changes with the saved state on this command button.
    await expect(button(summary, 'Remove favorite')).toBeEnabled();
    await expect(button(summary, 'Favorite')).toHaveCount(0);
    // Ant Segmented exposes a radio for assistive technology and paints its enclosing label.
    const saved = page.getByRole('radio', { name: 'Favorites 1', exact: true });
    const all = page.getByRole('radio', { name: /^All [1-9]\d*$/ });
    await page.locator('label').filter({ has: saved }).click();
    await expect(saved).toBeChecked();
    await expect(button(summary, 'Remove favorite')).toBeEnabled();
    await page.locator('label').filter({ has: all }).click();
    await expect(all).toBeChecked();
    await responseData(
      await exchange(page, 'DELETE', favorite + '/summary', () => button(summary, 'Remove favorite').click())
    );
    expect(await api<string[]>(page, favorite)).not.toContain('summary');
    await expect(button(summary, 'Favorite')).toBeEnabled();
    await expect(button(summary, 'Remove favorite')).toHaveCount(0);
    const empty = page.getByRole('radio', { name: 'Favorites 0', exact: true });
    await expect(page.locator('label').filter({ has: empty })).toBeVisible();
    await expect(saved).toHaveCount(0);
    await capture(page, tag + '-history');
  });
}

async function verifySamples(page: Page, tag: string, id: number, name: string, visits: number[]) {
  const fields = ['responseTime', 'keyword', 'statusCode'];
  type Actual = {
    monitor: { id: number; app: string; name: string };
    result: { points: { timestamp: number; value: number }[]; truncated: boolean };
  };
  const target = '/api/signal/dashboard-monitors/' + id + '/samples';
  const responses = fields.map(field =>
    page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.pathname === target && url.searchParams.get('field') === field;
    })
  );
  await button(page, 'Create dashboard from selection').click();
  const frames = await Promise.all(
    responses.map(async r => {
      const response = await r;
      const params = new URL(response.url()).searchParams;
      const payload = await responseData<Actual>(response);
      const field = params.get('field')!;
      const { points, truncated } = payload.result;
      return {
        field,
        monitor: payload.monitor,
        start: Number(params.get('start')),
        end: Number(params.get('end')),
        points,
        truncated
      };
    })
  );
  evidence(tag + '-samples', frames);
  for (const frame of frames) {
    expect(frame.monitor).toMatchObject({ id, app: 'api', name });
    expect(frame.truncated).toBe(false);
    expect(frame.end).toBeGreaterThan(frame.start);
    expect(frame.points.length).toBeGreaterThan(0);
    for (const { timestamp, value } of frame.points) {
      expect(timestamp).toBeGreaterThanOrEqual(frame.start);
      expect(timestamp).toBeLessThanOrEqual(frame.end);
      if (frame.field === 'statusCode') {
        expect(value).toBe(200);
        expect(visits.some(t => Math.abs(t - timestamp) < 10_000)).toBe(true);
      } else if (frame.field === 'keyword') expect(value).toBe(0);
      else expect(value).toBeGreaterThanOrEqual(0);
    }
  }
}

test(
  'Active monitoring • real requests, schedule, favorite and persisted dashboard',
  { tag: '@monitor-dashboard' },
  async ({ signedIn: page, tag }) => {
    test.setTimeout(210_000);
    const newName = tag + '-review';
    await withProbe(page, tag, 10, async ({ id, port, visits, current }) => {
      await test.step('Re-query the same HTTP monitor using Enter', async () => {
        const row = page.getByRole('row').filter({ hasText: tag });
        const search = input(page, 'Search name or endpoint');
        await search.fill(tag);
        const result = await exchange(page, 'GET', '/api/monitors', () => search.press('Enter'));
        expect((await responseData<{ content: { id: number }[] }>(result)).content.map(r => r.id)).toEqual([id]);
        await expect(row).toContainText('Available');
        await button(row, 'Copy endpoint 127.0.0.1:' + port).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('127.0.0.1:' + port);
        await capture(page, tag + '-monitor');
        expect(new URL(page.url()).searchParams.get('search')).toBe(tag);
        await search.fill('');
        await search.press('Enter');
        await expect.poll(() => new URL(page.url()).searchParams.has('search')).toBe(false);
        await expect(row).toHaveCount(1);
      });
      await test.step('Rename without changing identity, cancel a pause and then pause and re-enable', async () => {
        await button(page.getByRole('row').filter({ hasText: tag }), 'Edit').click();
        await expect(input(page, 'Task Name')).toHaveValue(tag);
        await input(page, 'Task Name').fill(newName);
        await responseData(await exchange(page, 'PUT', '/api/monitor', () => button(page, 'Save').click()));
        expect((await current()).name).toBe(newName);
        await setMonitorState(page, newName, 'Pause', true);
        expect((await current()).status).not.toBe(0);
        await setMonitorState(page, newName, 'Pause');
        expect((await current()).status).toBe(0);
        await expect(page.getByRole('row').filter({ hasText: newName })).toContainText('Paused');
        const before = visits.length;
        await setMonitorState(page, newName, 'Enable');
        await expect.poll(() => visits.length, { timeout: 45000 }).toBeGreaterThan(before);
        await expect.poll(async () => (await current()).status, { timeout: 25000 }).toBe(1);
        evidence(tag + '-probe', { id, visits, newName });
      });
      await favorite(page, id, tag, newName);
      await fromHistory(page, id, tag, newName, visits);
    });
  }
);
