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

import type { Locator, Page } from '@playwright/test';
import { button, capture, evidence, exchange, expect, input, responseData, test } from './browser';
import { addTag, dialog, leaveDisabled, namedRow, readItem, record, removeRow, reviseName, submit } from './pr-crud';
import { chooseOption } from './choose-option';

type Policy = {
  type: 'inhibit' | 'silence' | 'group';
  create: string;
  field: string;
  expected: Record<string, unknown>;
  configure: (form: Locator) => Promise<void>;
};
const policies: Policy[] = [
  {
    type: 'group',
    create: 'New grouping policy',
    field: 'Policy name',
    expected: { groupLabels: ['service'], groupWait: 30, groupInterval: 300, repeatInterval: 14400 },
    configure: async form => {
      await addTag(form.getByRole('combobox', { name: 'Group labels' }), 'service');
    }
  },
  {
    type: 'silence',
    create: 'New silence',
    field: 'Silence Strategy Name',
    expected: { matchAll: true, type: 0 },
    configure: async form => {
      await expect(form.getByRole('radio', { name: 'One Time Silence' })).toBeChecked();
    }
  },
  {
    type: 'inhibit',
    create: 'New Inhibit Rule',
    field: 'Inhibit Rule Name',
    expected: {
      sourceLabels: { severity: 'critical' },
      targetLabels: { severity: 'warning' },
      equalLabels: ['instance']
    },
    configure: async form => {
      for (const [i, v] of ['severity', 'critical', 'severity', 'warning', 'instance'].entries())
        await addTag(form.getByRole('combobox').nth(i), v);
    }
  }
];
type Item = { name: string; id: number; enable: boolean; periodStart?: string; periodEnd?: string };
for (const { type, create, field, expected, configure } of policies) {
  test('Alerting • ' + type + ' policy lifecycle', { tag: '@policy-' + type }, async ({ signedIn: page, tag }) => {
    const path = '/api/alert/' + type;
    const list = path + 's';
    const revised = tag + '-v2';
    let id = 0;
    const created = await test.step('Save the disabled policy and read its exact persisted parameters', async () => {
      await page.goto('/alerts/' + type + 's');
      await button(page, create).click();
      const form = dialog(page);
      await input(form, field).fill(tag);
      await configure(form);
      await input(form, field).click();
      await leaveDisabled(form);
      await submit(page, 'POST', path);
      await expect(namedRow(page, tag)).toBeVisible();
      const item = await record<Item>(page, list, tag);
      expect(item).toMatchObject({ ...expected, enable: false });
      if (type === 'silence') expect(Date.parse(item.periodEnd!) - Date.parse(item.periodStart!)).toBe(6 * 3600_000);
      id = item.id;
      return item;
    });
    await test.step('Cancel the first change, then commit it and reload with the same ID', async () => {
      await button(await reviseName(page, tag, field, revised), 'Cancel').click();
      await expect(dialog(page)).toBeHidden();
      expect(await record(page, list, tag)).toMatchObject({ id, enable: false });
      const edit = await reviseName(page, tag, field, revised);
      expect(await edit.getByRole('switch', { name: 'Enable', exact: true }).isChecked()).toBe(false);
      if (type === 'group') await edit.getByRole('spinbutton', { name: 'Wait Time' }).fill('45');
      await submit(page, 'PUT', path);
      await expect(namedRow(page, revised)).toBeVisible();
      await page.reload();
      const row = namedRow(page, revised);
      await expect(row.getByRole('switch')).not.toBeChecked();
      const after = await record<Item>(page, list, revised);
      expect(after).toMatchObject({ ...expected, ...(type === 'group' ? { groupWait: 45 } : {}), id, enable: false });
      if (type === 'silence')
        expect([after.periodStart, after.periodEnd]).toEqual([created.periodStart, created.periodEnd]);
      evidence(tag + '-policy', { type, id, was: created.name, now: after.name, enable: after.enable, expected });
      await capture(page, tag + '-policy');
    });
    await test.step('Confirm deletion, require the stale row to disappear and verify after reload', async () => {
      const ids = await removeRow(page, revised, list);
      expect(ids.getAll('ids')).toEqual([String(id)]);
      expect(await readItem(page, list, revised)).toEqual([]);
      await page.reload();
      await expect(button(page, create)).toBeVisible();
      await expect(namedRow(page, revised)).toHaveCount(0);
    });
  });
}

const notice = '/settings/notifications/';
async function receiver(page: Page, tag: string) {
  const path = '/api/notice/receiver',
    email = tag + '@example.invalid';
  await page.goto(notice + 'receivers');
  await button(page, 'New receiver').click();
  const form = dialog(page);
  await input(form, 'Receiver name').fill(tag);
  const field = input(form, 'Email');
  await field.fill('invalid');
  await button(form, 'Confirm').click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(await readItem(page, path + 's', tag)).toEqual([]);
  await field.fill(email);
  await submit(page, 'POST', path);
  const first = await record(page, path + 's', tag);
  expect(first).toMatchObject({ typeKey: 'email', options: { email }, configuredSecrets: [] });
  const name = tag + '-revised';
  await reviseName(page, tag, 'Receiver name', name);
  await submit(page, 'PUT', path);
  const updated = await record(page, path + 's', name);
  expect(updated).toMatchObject({ id: first.id, options: { email } });
  return updated;
}

async function template(page: Page, tag: string) {
  const path = '/api/notice/template';
  await page.goto(notice + 'templates');
  await expect(button(page, 'View').first()).toBeVisible();
  await expect(button(page, 'Delete')).toHaveCount(0);
  await button(page, 'View').first().click();
  await expect(dialog(page)).toBeVisible();
  await expect(button(dialog(page), 'Save')).toHaveCount(0);
  await button(dialog(page), 'Close').first().click();
  const name = 'mail-' + tag;
  await button(page, 'New template').click();
  const form = dialog(page);
  await input(form, 'Template').fill(name);
  await form.getByRole('textbox', { name: /^Template content/ }).fill('Notification ' + tag);
  await submit(page, 'POST', path, 'Save');
  const item = await record(page, path + 's', name, '&preset=false');
  expect(item).toMatchObject({ type: 1, preset: false, content: 'Notification ' + tag });
  const source = page.getByRole('combobox', { name: 'Source', exact: true });
  await chooseOption(page, source, 'Custom');
  await input(page, 'Search templates').fill(name);
  await button(page, 'Query').click();
  await expect(namedRow(page, name)).toBeVisible();
  expect(new URL(page.url()).searchParams.get('preset')).toBe('false');
  await button(namedRow(page, name), 'Edit').click();
  const content = dialog(page).getByRole('textbox', { name: /^Template content/ });
  await expect(content).toHaveValue('Notification ' + tag);
  await content.fill('Revised ' + tag);
  await submit(page, 'PUT', path, 'Save');
  expect(await record(page, path + 's', name, '&preset=false')).toMatchObject({
    id: item.id,
    content: 'Revised ' + tag
  });
  return item;
}

test(
  'Notifications • email receiver, custom template and disabled delivery rule',
  { tag: '@notice-flow' },
  async ({ signedIn: page, tag }) => {
    const attempts: string[] = [];
    page.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/api/notice/') && r.method() !== 'GET') attempts.push(r.method() + ' ' + path);
    });
    const recipient = await test.step('Reject an invalid address then create and rename a reserved test receiver', () =>
      receiver(page, tag));
    const format =
      await test.step('Inspect a built-in template, create a custom one, filter by source and persist a revision', () =>
        template(page, tag));
    const name = 'route-' + tag;
    const saved =
      await test.step('Bind the exact receiver and template and keep the delivery route disabled', async () => {
        await page.goto(notice + 'rules');
        await button(page, 'New delivery rule').click();
        const form = dialog(page);
        await input(form, 'Rule').fill(name);
        await chooseOption(page, form.getByRole('combobox', { name: 'Receivers', exact: true }), recipient.name);
        await input(form, 'Rule').click();
        await chooseOption(page, form.getByRole('combobox', { name: /^Message template/ }), format.name);
        await leaveDisabled(form, 'Enabled');
        const raw = await exchange(page, 'POST', '/api/notice/rule', () => button(form, 'Save').click());
        expect(raw.request().postDataJSON() as unknown).toMatchObject({
          enable: false,
          receiverId: [recipient.id],
          templateId: format.id
        });
        await responseData(raw);
        await expect(form).toBeHidden();
        await page.reload();
        await expect(namedRow(page, name)).toBeVisible();
        const item = await record(page, '/api/notice/rules', name);
        expect(item).toMatchObject({
          enable: false,
          receiverId: [recipient.id],
          receiverName: [recipient.name],
          templateId: format.id,
          templateName: format.name
        });
        await capture(page, tag + '-disabled');
        return item;
      });
    await test.step('Delete the route before its dependencies and verify no notification test was sent', async () => {
      const records = [
        ['rule', saved],
        ['template', format],
        ['receiver', recipient]
      ] as const;
      for (const [kind, item] of records) {
        const params = kind === 'template' ? '?preset=false' : '';
        await page.goto(notice + kind + 's' + params);
        await removeRow(page, item.name, '/api/notice/' + kind + '/' + item.id);
        expect(await readItem(page, '/api/notice/' + kind + 's', item.name, params ? '&preset=false' : '')).toEqual([]);
      }
      expect(attempts).toEqual([
        'POST /api/notice/receiver',
        'PUT /api/notice/receiver',
        'POST /api/notice/template',
        'PUT /api/notice/template',
        'POST /api/notice/rule',
        ...records.map(([kind, v]) => 'DELETE /api/notice/' + kind + '/' + v.id)
      ]);
      evidence(tag + '-notices', { attempts, receiver: recipient.id, template: format.id, rule: saved.id });
      await page.goto(notice + 'channels');
      await expect(page.getByRole('heading', { name: 'Channel services' })).toBeVisible();
    });
  }
);
