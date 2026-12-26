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

import type { Page } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, input, responseData, test } from './browser';
import { assertSnapshot, handoffs, type Snapshot } from './pr-alert-links';
import { addTag, dialog, record } from './pr-crud';
import { chooseOption } from './choose-option';
import { purchase, type Purchase } from './pr-orders';
import { withProbe } from './pr-probe';

type Rule = { id: number; name: string; expr: string; labels: Record<string, string>; enable: boolean; times: number };
type Alert = {
  id: number;
  status: string;
  commonLabels: Record<string, string>;
  commonAnnotations: Record<string, string>;
  alerts: { id: number; status: string; activeAt: number | null; startAt: number }[];
};
const define = '/api/alert/define';
const all = '/api/alerts/group?pageIndex=0&pageSize=100';
function labels(batch: Purchase) {
  return {
    service_name: batch.checkout,
    service_namespace: batch.namespace,
    deployment_environment_name: batch.primary
  };
}
async function activeAlert(page: Page, tag: string) {
  const list = await api<{ content: Alert[] }>(page, all);
  return list.content.filter(a => a.commonLabels?.service_name === tag);
}
async function createRule(page: Page, batch: Purchase, id: number) {
  const tag = batch.checkout;
  const name = 'availability-' + tag;
  await page.goto('/alerts/rules');
  await button(page, 'New rule').click();
  await button(page, /^Realtime/).click();
  const form = dialog(page, 'New RealTime Threshold');
  await input(form, 'Rule Name').fill(name);
  const metric = form.getByRole('combobox', { name: 'Metric type' });
  await metric.click();
  await metric.fill('HTTP API');
  await page.getByText('HTTP API / Availability', { exact: true }).click();
  await button(form, 'Manage bindings').click();
  const bindings = dialog(page, 'Alert Threshold Associate Monitors');
  const checkbox = bindings.getByRole('checkbox', { name: new RegExp('^' + tag + ' ') });
  await checkbox.check();
  await button(bindings, 'Move selected monitors to associated').click();
  await expect(
    bindings
      .getByRole('region', { name: 'Associated', exact: true })
      .getByRole('checkbox', { name: new RegExp('^' + tag + ' ') })
  ).toBeVisible();
  await button(bindings, 'Confirm').click();
  await expect(bindings).toBeHidden();
  await expect(form.getByRole('status', { name: 'Final expression' })).toContainText(String(id));
  await chooseOption(page, form.getByRole('combobox', { name: 'Severity' }), 'CRITICAL');
  await form.getByRole('spinbutton', { name: 'Trigger count' }).fill('1');
  await input(form, 'Alarm Content').fill(name);
  let i = 0;
  for (const [key, value] of Object.entries(labels(batch))) {
    if (i > 0) await button(form, 'Add label').last().click();
    await addTag(form.getByRole('combobox', { name: 'Key', exact: true }).nth(i), key);
    await addTag(form.getByRole('combobox', { name: 'Value', exact: true }).nth(i), value);
    await input(form, 'Alarm Content').focus();
    i++;
  }
  const wire = await exchange(page, 'POST', define, () => button(form, 'OK').click());
  await responseData(wire);
  await expect(form).toBeHidden();
  const rule = await record<Rule>(page, define + 's', name);
  evidence(tag + '-rule', {
    id: rule.id,
    expr: rule.expr,
    labels: rule.labels,
    enable: rule.enable,
    times: rule.times
  });
  expect(rule).toMatchObject({
    name,
    expr: expect.stringContaining(String(id)),
    times: 1,
    enable: true,
    labels: { ...labels(batch), severity: 'critical' }
  });
  await capture(page, tag + '-rule');
  return rule;
}
async function investigate(page: Page, batch: Purchase, group: Alert, monitorId: number) {
  const tag = batch.checkout;
  await page.goto('/alerts');
  const row = page
    .getByRole('row')
    .filter({ has: button(page, 'Expand alert details') })
    .filter({ hasText: tag });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Firing');
  await button(row, 'Expand alert details').click();
  const message = button(page, new RegExp('collapsed .*' + tag));
  await message.click();
  const open = page.getByRole('link', { name: /^Investigate/ });
  await expect(open).toHaveCount(1);
  const [single] = group.alerts;
  await handoffs(page, batch, single.activeAt ?? single.startAt, async window => {
    const section = await exchange(page, 'GET', '/api/alerts/' + single.id + '/investigation', () => open.click());
    const params = new URL(section.url()).searchParams;
    for (const [key, value] of Object.entries(window)) expect(params.getAll(key)).toEqual([String(value)]);
    const snapshot = await responseData<Snapshot>(section);
    expect(snapshot.alertId).toBe(single.id);
    assertSnapshot(snapshot, batch, monitorId, window);
    evidence(tag + '-investigation', snapshot);
  });
  const root = page.locator('[data-alert-investigation]');
  await expect(root).toBeVisible();
  await capture(page, tag + '-investigation');
  await expect(root).toContainText(batch.records[2].body);
  await button(root, 'Back to alerts').click();
  await expect(row).toHaveCount(1);
  const action = button(page.getByRole('row').filter({ hasText: tag }), 'More alert actions');
  await action.click();
  await page.getByRole('menuitem', { name: 'Acknowledge' }).click();
  const accepted = await exchange(page, 'PUT', '/api/alerts/group/status/acknowledged', () =>
    button(page, 'Confirm acknowledge').click()
  );
  await responseData(accepted);
  const ids = new URL(accepted.url()).searchParams.getAll('ids');
  expect(ids).toEqual([String(group.id)]);
  await expect
    .poll(async () => (await activeAlert(page, tag))[0])
    .toMatchObject({ id: group.id, status: 'acknowledged' });
  await capture(page, tag + '-acknowledged');
  return Number(ids[0]);
}

test(
  'Alert center • monitor-bound HTTP failure, service evidence, acknowledge and recover',
  { tag: '@alert-scope' },
  async ({ page, tag }) => {
    test.setTimeout(300_000);
    const batch = await purchase(page, tag);
    await page.goto('/monitors');
    // Give slower runners time to open the four links before another scheduled failure.
    const intervalSeconds = 30;
    await withProbe(page, tag, intervalSeconds, async ({ id, visits, respond, current }) => {
      const rule = await test.step('Bind the rule to exactly the new monitor and its service labels', () =>
        createRule(page, batch, id));
      const group =
        await test.step('Return a real 503 from the scheduled endpoint and wait for a firing critical group', async () => {
          expect(await activeAlert(page, tag)).toEqual([]);
          const before = visits.length;
          respond(503);
          await expect.poll(() => visits.length, { timeout: 65_000 }).toBeGreaterThan(before);
          await expect
            .poll(async () => (await activeAlert(page, tag)).length, { timeout: 70_000, intervals: [500, 1500, 2500] })
            .toBe(1);
          const [alarm] = await activeAlert(page, tag);
          expect(alarm.status).toBe('firing');
          expect(alarm.commonLabels).toMatchObject({ ...labels(batch), severity: 'critical' });
          expect(alarm.alerts).toHaveLength(1);
          const [single] = alarm.alerts;
          expect(single.status).toBe('firing');
          evidence(tag + '-fired', {
            id: alarm.id,
            singleId: single.id,
            status: alarm.status,
            activeAt: single.activeAt ?? single.startAt,
            labels: alarm.commonLabels
          });
          return alarm;
        });
      const acknowledged =
        await test.step('Open the alert investigation, verify order evidence and acknowledge only its group', () =>
          investigate(page, batch, group, id));
      await test.step('Recover the endpoint and read the same group in the resolved filter', async () => {
        const before = visits.length;
        respond(200);
        await expect.poll(() => visits.length, { timeout: 65_000 }).toBeGreaterThan(before);
        await expect.poll(async () => (await current()).status, { timeout: 65_000 }).toBe(1);
        const resolved = async () =>
          (await api<{ content: Alert[] }>(page, all + '&status=resolved')).content.find(a => a.id === group.id);
        await expect
          .poll(resolved, { timeout: 75_000, intervals: [700, 1500, 2500] })
          .toMatchObject({ status: 'resolved', commonLabels: labels(batch) });
        const recovered = await resolved();
        expect(recovered?.status).toBe('resolved');
        evidence(tag + '-outcome', { acknowledged, resolved: recovered?.id });
        await page.goto('/alerts?status=resolved');
        const row = page.getByRole('row').filter({ hasText: tag });
        await expect(row).toContainText('Resolved');
        await capture(page, tag + '-resolved');
        await page.goto('/alerts/rules');
        const target = page.getByRole('row').filter({ hasText: rule.name });
        await button(target, 'Delete').click();
        await responseData(await exchange(page, 'DELETE', define + 's', () => button(page, 'OK').last().click()));
        await expect(target).toHaveCount(0);
      });
    });
  }
);
