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
import { api, button, exchange, expect, input, label, responseData } from './browser';

export function dialog(page: Page, name?: string) {
  return page.getByRole('dialog', { name, exact: true }).last();
}

export async function addTag(field: Locator, value: string) {
  await field.click();
  await field.fill(value);
  await field.press('Enter');
}

export async function leaveDisabled(root: Locator, name = 'Enable') {
  const toggle = root.getByRole('switch', { name, exact: true });
  if (await toggle.isChecked()) await toggle.click();
  await expect(toggle).not.toBeChecked();
}

export async function submit(page: Page, method: string, url: string | RegExp, save = 'Confirm') {
  const form = dialog(page);
  const response = await exchange(page, method, url, () => button(form, save).click());
  const value = await responseData<unknown>(response);
  await expect(form).toBeHidden();
  return value;
}

type Saved = { id: number; name: string; enable?: boolean };
export async function readItem<T extends Saved = Saved>(page: Page, path: string, name: string, extra = '') {
  const data = await api<{ content: T[] }>(page, path + '?pageIndex=0&pageSize=100' + extra);
  return data.content.filter(r => r.name === name);
}
export async function record<T extends Saved = Saved>(page: Page, path: string, name: string, extra = '') {
  const items = await readItem<T>(page, path, name, extra);
  expect(items).toHaveLength(1);
  expect(Number.isSafeInteger(items[0].id)).toBe(true);
  expect(items[0].id).toBeGreaterThan(0);
  return items[0];
}

export function namedRow(page: Page, name: string) {
  return page.getByRole('row').filter({ has: label(page, name) });
}

export async function reviseName(page: Page, oldName: string, labelName: string, newName: string) {
  await button(namedRow(page, oldName), 'Edit').click();
  const form = dialog(page);
  await expect(input(form, labelName)).toHaveValue(oldName);
  await input(form, labelName).fill(newName);
  return form;
}

export async function removeRow(page: Page, name: string, endpoint: string) {
  const row = namedRow(page, name);
  await button(row, 'Delete').click();
  const response = await exchange(page, 'DELETE', endpoint, () => button(page, 'OK').last().click());
  await responseData(response);
  await expect(row).toHaveCount(0);
  return new URL(response.url()).searchParams;
}
