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

import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Locator, type Page, type Response } from '@playwright/test';
import { environment, evidenceRoot, localPort, requireSandbox } from './sandbox';

export type Browser = Page | Locator;
export const button = (root: Browser, name: string | RegExp) =>
  root.getByRole('button', { name, exact: typeof name === 'string' });
export const label = (root: Browser, name: string) => root.getByText(name, { exact: true });
export const input = (root: Browser, name: string) => root.getByRole('textbox', { name, exact: true });
export const origin = () => 'http://127.0.0.1:' + localPort('HTTP');
export const pathOf = (response: Response) => new URL(response.url()).pathname;

export async function responseData<T>(response: Response) {
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { code: number; data: T };
  expect(body.code).toBe(0);
  return body.data;
}

export async function exchange(page: Page, method: string, path: string | RegExp, interact: () => Promise<unknown>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      r => r.request().method() === method && (typeof path === 'string' ? pathOf(r) === path : path.test(pathOf(r)))
    ),
    interact()
  ]);
  return response;
}

export async function request(page: Page, path: string, method = 'GET', data?: unknown, expected = 200) {
  if (!path.startsWith('/api/')) throw new Error('Invalid API path');
  const cookies = await page.context().cookies(origin() + '/api/');
  const csrf = cookies.find(c => c.name === 'hb_ui_csrf')?.value;
  const response = await page.request.fetch(origin() + path, {
    method,
    data,
    maxRedirects: 0,
    headers: { Origin: origin(), 'X-HertzBeat-CSRF': decodeURIComponent(csrf ?? ''), Accept: 'application/json' }
  });
  expect(response.status(), method + ' ' + path.split('?')[0]).toBe(expected);
  return response;
}

export async function api<T>(page: Page, path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await request(page, path, method, data);
  const body = (await response.json()) as { code: number; data: T };
  expect(body.code, method + ' ' + path.split('?')[0]).toBe(0);
  return body.data;
}

export async function login(page: Page, path: string) {
  await page.goto(path);
  const username = page.locator('input[autocomplete=username]');
  await expect(username).toBeVisible();
  expect(new URL(page.url()).origin).toBe(origin());
  await username.fill(environment('USER'));
  await page.locator('input[autocomplete=current-password]').fill(environment('PASSWORD'));
  const r = await exchange(page, 'POST', '/api/ui/session', () => page.locator('button[type=submit]').click());
  expect((await responseData<{ authenticated: boolean }>(r)).authenticated).toBe(true);
  await expect(username).toBeHidden();
  await expect.poll(() => new URL(page.url()).pathname).toBe(new URL(path, origin()).pathname);
}

export function evidence(name: string, data: unknown) {
  if (!/^[a-z0-9_-]+$/.test(name)) throw new Error('Invalid evidence key');
  const dir = join(evidenceRoot(), 'facts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
}

export async function capture(page: Page, name: string, extra: Locator[] = []) {
  if (!/^[a-z0-9_-]+$/.test(name)) throw new Error('Invalid screenshot name');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: join(evidenceRoot(), 'screens', name + '.png'),
    animations: 'disabled',
    maskColor: 'rgb(214, 218, 225)',
    mask: [page.locator('input[type=password], input[autocomplete=current-password], [data-release-private]'), ...extra]
  });
}

export const test = base.extend<{ tag: string; signedIn: Page; isolation: void }>({
  isolation: [
    async ({ context }, run) => {
      requireSandbox();
      const otherOrigins = new Set<string>();
      const errors: string[] = [];
      context.on('page', page => page.on('pageerror', error => errors.push(error.name)));
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (!['http:', 'https:'].includes(url.protocol) || url.origin === origin()) return route.continue();
        otherOrigins.add(url.origin);
        return route.abort();
      });
      await run();
      expect(otherOrigins.size).toBe(0);
      expect(errors).toEqual([]);
    },
    { auto: true }
  ],
  tag: async ({ browserName }, run, info) => {
    const tag = 'hb-' + randomUUID().slice(0, 12);
    evidence(tag, {
      title: info.title,
      caseId: info.tags[0]?.slice(1),
      round: info.repeatEachIndex + 1,
      tag,
      browser: browserName
    });
    await run(tag);
  },
  signedIn: async ({ page }, run) => {
    await login(page, '/monitors');
    await run(page);
  }
});

export { expect };
