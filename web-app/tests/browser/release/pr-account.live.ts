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
import { api, button, capture, evidence, exchange, expect, input, login, responseData, test } from './browser';
import { chooseOption } from './choose-option';
import { environment } from './sandbox';

const system = '/settings/system';
const config = '/api/config/system';
const access = '/api/config/public-access';
const session = '/api/ui/session';
type Config = { locale: string; timeZoneId: string; theme: string };

test(
  'Account • lock, reload, unlock and sign out of a protected URL',
  { tag: '@session-roundtrip' },
  async ({ page, tag }) => {
    const path = system + '?from=' + tag;
    const account = button(page, 'User actions');
    const entry = page.locator('input[autocomplete=current-password]');
    const locked = page.getByRole('region', { name: 'Session locked' });
    const here = () => new URL(page.url()).pathname;
    await test.step('Load a protected return path, then keep the lock through reload', async () => {
      await login(page, path);
      await expect(page.getByRole('heading', { name: 'System settings' })).toBeVisible();
      await account.click();
      await page.getByRole('menuitem', { name: 'Lock session' }).click();
      await expect(locked).toBeVisible();
      await page.reload();
      await expect(button(locked, 'Unlock')).toBeDisabled();
      expect(here()).toBe('/passport/lock');
      await expect(account).toHaveCount(0);
    });
    await test.step('Reject the wrong passphrase and return to the exact original URL after authentication', async () => {
      await entry.fill(randomUUID());
      const rejected = await exchange(page, 'POST', session, () => button(locked, 'Unlock').click());
      if (rejected.status() !== 401) {
        expect(rejected.status()).toBe(200);
        const denial = (await rejected.json()) as { code: number };
        expect(denial.code).toEqual(expect.any(Number));
        expect(denial.code).not.toBe(0);
      }
      await expect(locked).toBeVisible();
      await expect(locked).toContainText('The password is incorrect.');
      await expect(entry).toHaveAttribute('type', 'password');
      await entry.fill(environment('PASSWORD'));
      const accepted = await exchange(page, 'POST', session, () => button(locked, 'Unlock').click());
      expect((await responseData<{ authenticated: boolean }>(accepted)).authenticated).toBe(true);
      await expect(account).toBeVisible();
      expect(here() + new URL(page.url()).search).toBe(path);
      await capture(page, tag + '-unlocked');
    });
    await test.step('Sign out, then require the server and browser to deny the protected page', async () => {
      await account.click();
      const logout = await exchange(page, 'DELETE', session, () =>
        page.getByRole('menuitem', { name: 'Sign out' }).click()
      );
      await responseData(logout);
      await expect(page.locator('input[autocomplete=username]')).toBeVisible();
      expect((await api<{ authenticated: boolean }>(page, session)).authenticated).toBe(false);
      const denied = await page.request.get(config, { maxRedirects: 0 });
      expect([401, 403]).toContain(denied.status());
      await page.goto(path);
      await expect(account).toHaveCount(0);
      await expect(page.locator('input[autocomplete=username]')).toBeVisible();
      evidence(tag + '-session', { returnPath: path, authenticated: false, denied: denied.status(), path: here() });
    });
  }
);

test(
  'System • discard an invalid public URL, switch language and restore the isolated server',
  { tag: '@system-locale' },
  async ({ signedIn: page, tag }) => {
    const read = () => api<Config>(page, config);
    const urls = () => api<Record<string, string>>(page, access);
    await page.goto(system);
    const first = await read();
    const endpoints = await urls();
    expect(first).toMatchObject({ locale: 'en_US', timeZoneId: 'UTC' });
    await test.step('Block invalid public access without overwriting either server OTLP endpoint', async () => {
      const field = input(page, 'Public base URL');
      await expect(field).toBeVisible();
      const initial = await field.inputValue();
      await field.fill('invalid#path');
      await field.blur();
      await expect(button(page, 'Save')).toBeDisabled();
      await button(page, 'Discard changes').click();
      await expect(field).toHaveValue(initial);
      expect(await urls()).toEqual(endpoints);
    });
    const change = async (field: string, option: string, save: string | RegExp) => {
      await chooseOption(page, page.getByRole('combobox', { name: field }), option);
      const saved = await exchange(page, 'POST', config, () => button(page, save).click());
      expect(saved.status()).toBe(200);
    };
    try {
      await test.step('Persist Chinese, reload the same language and keep the time zone', async () => {
        await change('Language', 'Simplified Chinese', 'Save');
        await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
        await expect(page.getByRole('heading', { name: '系统设置' })).toBeVisible();
        await page.reload();
        await expect(page.getByRole('combobox', { name: '语言' })).toBeVisible();
        expect(await read()).toEqual({ ...first, locale: 'zh_CN' });
        await capture(page, tag + '-chinese');
      });
      await test.step('Restore English through the UI and compare every persisted field', async () => {
        await change('语言', 'English', /^保\s*存$/u);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
        await expect(page.getByRole('heading', { name: 'System settings' })).toBeVisible();
        const last = await read();
        expect(last).toEqual(first);
        expect(await urls()).toEqual(endpoints);
        evidence(tag + '-system', { first, changed: 'zh_CN', last });
      });
    } finally {
      if ((await read()).locale !== first.locale) await api(page, config, 'POST', first);
    }
  }
);
