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
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { api, button, exchange, expect, input, label, responseData, test } from './browser';

type Monitor = { id: number; name: string; app: string; status: number; instance: string };
export async function setMonitorState(page: Page, name: string, action: 'Pause' | 'Enable' | 'Delete', cancel = false) {
  const row = page.getByRole('row').filter({ hasText: name });
  await button(row, 'More').click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: name });
  await expect(dialog).toBeVisible();
  if (cancel) {
    await button(dialog, 'Cancel').click();
    await expect(dialog).toBeHidden();
    return;
  }
  const target = action === 'Delete' ? '/api/monitors' : '/api/monitors/manage';
  const response = await exchange(page, action === 'Enable' ? 'POST' : 'DELETE', target, () =>
    button(dialog, action).click()
  );
  await responseData(response);
  await expect(dialog).toBeHidden();
}

async function enterDetails(
  page: Page,
  tag: string,
  port: string,
  visits: number[],
  list: () => Promise<Monitor[]>,
  intervalSeconds: number
) {
  await test.step('Search monitor types by keyboard, validate required fields and test a real HTTP request', async () => {
    await button(page, 'New monitor').click();
    await page.getByRole('searchbox', { name: 'Search monitor types' }).fill('HTTP API');
    await button(page, 'HTTP API').press('Enter');
    await input(page, 'Target Host').fill('127.0.0.1');
    await input(page, 'Task Name').fill(tag);
    await page.getByRole('spinbutton', { name: 'Port' }).fill(port);
    await input(page, 'URI').fill('/' + tag);
    await page.getByRole('spinbutton', { name: 'Interval (seconds)' }).fill(String(intervalSeconds));
    await button(page, 'Test connection').click();
    await expect(label(page, 'Review this field.').first()).toBeVisible();
    expect(visits).toHaveLength(0);
    await label(page, 'GET').click();
    const result = await exchange(page, 'POST', '/api/monitor/detect', () => button(page, 'Test connection').click());
    await responseData(result);
    await expect(label(page, 'Connection test passed.').first()).toBeVisible();
    expect(visits).toHaveLength(1);
    expect((await list()).some(m => m.name === tag)).toBe(false);
  });
}

type Probe = {
  id: number;
  port: string;
  visits: number[];
  current: () => Promise<Monitor>;
  respond: (code: 200 | 503) => void;
};
export async function withProbe(
  page: Page,
  tag: string,
  intervalSeconds: number,
  run: (probe: Probe) => Promise<void>
) {
  const visits: number[] = [];
  let status = 200;
  const endpoint = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/' + tag) {
      res.writeHead(404).end();
      return;
    }
    visits.push(Date.now());
    res.writeHead(status, { 'Content-Type': 'application/json', 'X-Order-Id': tag });
    res.end(JSON.stringify({ order: tag }));
  });
  endpoint.listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  const address = endpoint.address();
  if (!address || typeof address === 'string') throw new Error('Local endpoint unavailable');
  const port = String(address.port);
  let id = 0;
  const list = async () => (await api<{ content: Monitor[] }>(page, '/api/monitors?page=0&size=100')).content;
  const current = async () => (await api<{ monitor: Monitor }>(page, '/api/monitor/' + id)).monitor;
  try {
    await enterDetails(page, tag, port, visits, list, intervalSeconds);
    await test.step('Save and verify a new scheduled HTTP request against the live monitor', async () => {
      await responseData(await exchange(page, 'POST', '/api/monitor', () => button(page, 'Save').click()));
      const row = page.getByRole('row').filter({ hasText: tag });
      await expect(row).toBeVisible();
      const records = (await list()).filter(m => m.name === tag);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ app: 'api', instance: '127.0.0.1:' + port });
      id = records[0].id;
      await expect.poll(() => visits.length, { timeout: intervalSeconds * 1000 + 35_000 }).toBeGreaterThan(1);
      await expect.poll(async () => (await current()).status, { timeout: 25000 }).toBe(1);
    });
    let succeeded = false;
    try {
      await run({
        id,
        port,
        visits,
        current,
        respond: code => {
          status = code;
        }
      });
      succeeded = true;
    } finally {
      status = 200;
      if (succeeded) {
        const newName = (await current()).name;
        await test.step('Remove the test monitor and verify it stays absent after reload', async () => {
          await page.goto('/monitors');
          await setMonitorState(page, newName, 'Delete');
          await page.reload();
          await expect(button(page, 'New monitor')).toBeVisible();
          expect((await list()).some(m => m.id === id)).toBe(false);
          await expect(page.getByRole('row').filter({ hasText: newName })).toHaveCount(0);
        });
      }
    }
  } finally {
    endpoint.closeAllConnections();
    endpoint.close();
  }
}
