/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { button, capture, evidence, expect, input, test } from './browser';
import { chooseOption } from './choose-option';
import { openGuide } from './source-changes';
import { copyBlocks, type Session } from './wizard';

export type ApplicationSession = Session & { pythonPrefix?: string; entrypoint?: string };

const existingEntries: Record<string, string> = {
  java: 'warehouse.jar',
  nodejs: 'warehouse.cjs',
  php: 'warehouse.php',
  dotnet: 'out/Application.dll'
};

export async function existingApplication(s: Session): Promise<ApplicationSession> {
  return test.step('Use the installed application and a custom entry file with a new check', async () => {
    const { page, tag, token } = s;
    const entrypoint = existingEntries[s.selection.id];
    await button(page, 'Edit').click();
    const own = page.getByRole('radio', { name: 'Use my application', exact: true });
    await own.check();
    await expect(own).toBeChecked();
    const entry = input(page, 'Application entry file');
    await entry.fill(entrypoint);
    await expect(entry).toHaveValue(entrypoint);
    await expect(input(page, 'Service name')).toHaveValue(tag);
    await capture(page, tag + '-direct-parameters');
    await button(page, 'Next').click();
    const { guide, requested } = await openGuide(page, token);
    expect(requested.setup).toEqual({ transport: 'http_protobuf', entrypoint });
    expect(guide.service).toEqual(s.service);
    await expect(page.locator('[data-received],[data-guide-task="example"]')).toHaveCount(0);
    await expect(page.locator('details[data-optional="example"],[data-guide-block^="example_"]')).toHaveCount(0);
    expect(guide.blocks.some(block => block.id.startsWith('example_'))).toBe(false);
    for (const details of await page.locator('details[data-optional]').all()) {
      if (!(await details.evaluate(node => node.hasAttribute('open')))) await details.locator('summary').click();
    }
    const { blocks, hashes, phases, protectedIds } = await copyBlocks(page, guide, token);
    expect(protectedIds).toEqual(['configure_exporter']);
    expect(blocks.configure_exporter === s.blocks.configure_exporter).toBe(true);
    expect(Object.keys(blocks).some(key => key.startsWith('example_'))).toBe(false);
    expect(blocks.start_start_command).toContain(entrypoint);
    expect(phases.start_start_command).toBe('send');
    await page.locator('[data-guide-block="start_start_command"]').scrollIntoViewIfNeeded();
    await capture(page, tag + '-direct-guide');
    evidence(tag + '-direct-guide', { hashes, setup: requested.setup, service: guide.service, phases });
    s.reports.splice(0);
    return { ...s, blocks, entrypoint };
  });
}

export async function persistLaunch(s: Session): Promise<ApplicationSession> {
  return test.step('Switch to the custom launcher, save the actual exporter and start a fresh check', async () => {
    const { page, tag, token } = s;
    const target = 'bin/run-orders.sh';
    await button(page, 'Edit').click();
    const own = page.getByRole('radio', { name: 'Use my application', exact: true });
    if (await own.count()) {
      await own.check();
      await expect(own).toBeChecked();
    }
    await chooseOption(
      page,
      page.getByRole('combobox', { name: 'How do you start the app?' }),
      'Existing startup script'
    );
    const script = input(page, 'Startup script path');
    await expect(script).toHaveValue('start.sh');
    await script.fill('../start.sh');
    await expect(script).toHaveAttribute('aria-invalid', 'true');
    await expect(button(page, 'Next')).toBeDisabled();
    await script.fill(target);
    await expect(input(page, 'Application entry file')).toHaveCount(0);
    await expect(input(page, 'Service name')).toHaveValue(tag);
    await button(page, 'Next').click();
    const { guide, requested } = await openGuide(page, token);
    expect(requested.setup).toEqual({
      transport: 'http_protobuf',
      launch: { mode: 'script', target },
      ...(s.recipe === 'python_django_zero_code' ? { djangoSettingsModule: 'checkout.settings' } : {})
    });
    expect(guide.service).toEqual(s.service);
    await expect(page.locator('[data-received]')).toHaveCount(0);
    await expect(page.locator('[data-guide-note="saveEnv"]')).toBeVisible();
    await expect(page.locator('[data-guide-note="insert"]')).toContainText(target);
    await expect(page.locator('[data-guide-note="session"],[data-optional="script"]')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('application.jar');
    const { blocks, hashes, protectedIds } = await copyBlocks(page, guide, token);
    expect(protectedIds).toEqual(['configure_exporter']);
    expect(blocks.configure_exporter === s.blocks.configure_exporter).toBe(true);
    if (s.selection.startScript) expect(blocks.configure_launcher).toEqual(s.blocks.start_script_persistent);
    const python = s.selection.id === 'python';
    const preparation = await page.locator('[data-guide-preparation]').innerText();
    const pythonPrefix = preparation.match(/opentelemetry-instrument --logs_exporter otlp/)?.[0];
    if (python) expect(pythonPrefix).toBe('opentelemetry-instrument --logs_exporter otlp');
    expect(blocks.send_launch).toBe('./' + target);
    await expect(page.locator('[data-guide-block="start_start_command"]')).toHaveCount(0);
    await page.locator('[data-guide-block="configure_launcher"]').scrollIntoViewIfNeeded();
    await capture(page, tag + '-launcher');
    evidence(tag + '-launcher', { hashes, setup: requested.setup, service: guide.service, pythonPrefix });
    s.reports.splice(0);
    return { ...s, blocks, ...(pythonPrefix ? { pythonPrefix } : {}) };
  });
}
