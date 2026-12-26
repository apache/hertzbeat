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
import { api, expect } from './browser';

export function dialog(page: Page, name?: string) {
  return page.getByRole('dialog', { name, exact: true }).last();
}

export async function addTag(field: Locator, value: string) {
  await field.click();
  await field.fill(value);
  await field.press('Enter');
}

type Saved = { id: number; name: string; enable?: boolean };
async function readItem<T extends Saved = Saved>(page: Page, path: string, name: string, extra = '') {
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
