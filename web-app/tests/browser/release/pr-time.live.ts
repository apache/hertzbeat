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
import { button, capture, evidence, exchange, expect, responseData, test } from './browser';

const zone = 'America/Los_Angeles';
const query = (serviceName: string, from: string, to: string) =>
  '/explore?' +
  new URLSearchParams({
    signal: 'logs',
    start: String(Date.parse(from)),
    end: String(Date.parse(to)),
    timeZone: zone,
    serviceName
  }).toString();

test(
  'Time window • edit both UTC offsets and reject a missing local hour',
  { tag: '@time-window' },
  async ({ signedIn: page, tag }) => {
    const control = button(page, 'Time range');
    const from = page.getByPlaceholder('Start date');
    const to = page.getByPlaceholder('End date');
    const dialog = page.getByRole('dialog', { name: 'Time range' });
    const read = () => new URL(page.url()).searchParams;
    const path = '/api/logs/list';
    const apply = button(page, 'Apply time');
    const fall = query(tag, '2026-11-01T08:24:04.789Z', '2026-11-01T09:25:04.789Z');
    const first = Date.parse('2026-11-01T08:24:07Z'),
      second = Date.parse('2026-11-01T09:25:09Z');
    const edited =
      await test.step('Preserve the two distinct offsets after a manual edit in the repeated hour', async () => {
        await responseData(await exchange(page, 'GET', path, () => page.goto(fall)));
        await expect(control).toContainText('01:24:04 PDT');
        await expect(control).toContainText('01:25:04 PST');
        await expect(control).toHaveAttribute('title', /01:24:04\.789 PDT.+01:25:04\.789 PST/);
        await control.click();
        await expect(dialog).toContainText('GMT-7 → GMT-8');
        await from.click();
        await from.fill('2026-11-01 01:24:07');
        await to.click();
        await to.fill('2026-11-01 01:25:09');
        const response = await exchange(page, 'GET', path, () => apply.click());
        await responseData(response);
        await expect(apply).toBeHidden();
        const requested = new URL(response.url()).searchParams;
        const scope = { start: String(first), end: String(second), serviceName: tag };
        for (const [k, v] of Object.entries(scope)) {
          expect(read().getAll(k)).toEqual([v]);
          expect(requested.getAll(k)).toEqual([v]);
        }
        expect(read().get('timeZone')).toBe(zone);
        await expect(control).toContainText('01:24:07 PDT');
        await expect(control).toContainText('01:25:09 PST');
        await capture(page, tag + '-repeated');
        const stored = page.url();
        await responseData(await exchange(page, 'GET', path, () => page.reload()));
        await expect(page).toHaveURL(stored);
        return { href: new URL(stored).search, request: requested.toString() };
      });
    const spring = query(tag, '2026-03-08T09:59:59.999Z', '2026-03-08T10:10:00Z');
    await test.step('Reject a nonexistent spring timestamp without moving the window or submitting a query', async () => {
      await responseData(await exchange(page, 'GET', path, () => page.goto(spring)));
      await expect(control).toHaveAttribute('title', /01:59:59\.999 PST.+03:10:00\.000 PDT/);
      const initial = page.url();
      const sent: string[] = [];
      page.on('request', r => {
        if (new URL(r.url()).pathname === path) sent.push(r.method());
      });
      await control.click();
      await expect(dialog).toContainText('GMT-8 → GMT-7');
      await from.click();
      await from.fill('2026-03-08 02:40:15');
      await to.click();
      await apply.click();
      await expect(page.getByRole('alert')).toContainText('Enter a valid time range');
      await expect(dialog).toBeVisible();
      await capture(page, tag + '-missing');
      await button(page, 'Cancel').click();
      await expect(apply).toBeHidden();
      await control.click();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(initial);
      expect(sent).toEqual([]);
      evidence(tag + '-time', { edited, before: new URL(initial).search, after: read().toString(), sent });
    });
  }
);
