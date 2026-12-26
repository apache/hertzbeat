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

import { readFileSync } from 'node:fs';
import { machine } from 'node:os';
import { expect, type Page } from '@playwright/test';

export function senderArchitecture() {
  const cpu = readFileSync('/proc/cpuinfo', 'utf8');
  const target =
    process.arch === 'arm64' && machine() === 'aarch64' && /^CPU implementer\s*:/m.test(cpu)
      ? 'arm64'
      : process.arch === 'x64' && machine() === 'x86_64' && /^vendor_id\s*:/m.test(cpu)
        ? 'amd64'
        : undefined;
  if (process.platform !== 'linux' || !target) throw new Error('A native Linux sender is required');
  return target;
}

export async function chooseSenderPlatform(page: Page) {
  const target = senderArchitecture();
  const label = 'Linux ' + target.toUpperCase();
  const hint = page.locator('[data-sender-architecture]');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('uname -m');
  await expect(hint).toContainText(machine());
  const field = page.locator('.ant-form-item').filter({ has: hint });
  const picker = field.getByRole('radiogroup');
  await expect(picker).toHaveAttribute('aria-required', 'true');
  await expect(picker).toHaveAccessibleDescription(/uname -m/);
  await expect(picker.getByRole('radio', { checked: true })).toHaveCount(0);
  const choice = picker.getByRole('radio', { name: label, exact: true });
  await choice.check();
  await expect(choice).toBeChecked();
  return 'linux_' + target;
}
