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

import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { prepareVisualPage, readyVisualPage } from './visual-page';
import { inspectGeometry } from './visual-geometry';
import { visualRoutes } from './visual-routes';

type Measurement = { id: string; path: string; actual: string; errors: string[] } & Partial<
  Awaited<ReturnType<typeof inspectGeometry>>
>;

async function checkPage(
  page: Page,
  id: string,
  report: Awaited<ReturnType<typeof inspectGeometry>>,
  errors: string[]
) {
  if (id.startsWith('explore-') && id !== 'explore-metrics' && report.checks.results !== 1)
    errors.push('missing or duplicate result controls');
  if (['error', 'permission', 'unsupported', 'unavailable', 'loading'].includes(report.state))
    errors.push('unexpected page state ' + report.state);
  const retry = page.getByRole('button', { name: /^(Retry|Try again|重\s*试)$/iu });
  if (await retry.count()) errors.push('visible retry action after loading');
  // Only the static 404 page can be checked from its heading alone.
  const measured = id === 'not-found' ? await page.getByRole('heading').count() : report.checks.controls;
  if (!measured) errors.push('missing expected page content for measurement');
  if (id.startsWith('explore-') || id === 'instrumentation-config') {
    const expected = id === 'explore-metrics' ? 'empty' : 'rendered';
    if (report.state !== expected) errors.push('expected ' + expected + ', got ' + report.state);
  }
}

async function measure(page: Page, id: string, path: string, locale: string): Promise<Measurement> {
  const errors: string[] = [];
  const measurement: Measurement = { id, path, actual: '', errors };
  page.on('pageerror', error => errors.push(error.name || error.message.slice(0, 120) || 'uncaught page error'));
  try {
    const missing = await prepareVisualPage(page, id, locale);
    await page.goto(path, { waitUntil: 'load' });
    await readyVisualPage(page, id);
    const actual = new URL(page.url()).pathname;
    measurement.actual = actual;
    if (actual !== path.split('?')[0]) errors.push('redirect to ' + actual);
    const report = await inspectGeometry(page);
    Object.assign(measurement, report);
    await checkPage(page, id, report, errors);
    for (const resource of missing) errors.push('missing browser fixture ' + resource);
  } catch (error) {
    errors.push(String(error).split('\n')[0]);
  }
  return measurement;
}

test.describe.configure({ mode: 'parallel' });
for (const locale of ['zh-CN', 'en-US']) {
  for (const width of [1331, 900, 390]) {
    test.describe(locale + ' ' + String(width), () => {
      test.use({ locale, viewport: { width, height: width === 390 ? 844 : 901 } });
      test('registered pages and signal states', async ({ context, browserName }, testInfo) => {
        // Keep in-flight shell polling isolated even if the page closes mid-request.
        await context.route('**/api/**', route => route.abort());
        const routes = await visualRoutes();
        const results: Measurement[] = [];
        const failures: string[] = [];
        for (const { id, path } of routes) {
          await test.step(id, async () => {
            const page = await context.newPage();
            try {
              const report = await measure(page, id, path, locale);
              results.push(report);
              if (report.errors.length || report.issues?.length) {
                failures.push(id + ' ' + JSON.stringify([...report.errors, ...(report.issues ?? [])]));
                const image = testInfo.outputPath(id + '.png');
                await page.screenshot({
                  path: image,
                  animations: 'disabled',
                  caret: 'hide',
                  mask: [page.locator('input[type=password]')]
                });
                await testInfo.attach(id + '.png', { path: image, contentType: 'image/png' });
              }
            } finally {
              await page.goto('about:blank');
              await page.close();
            }
          });
        }
        const file = testInfo.outputPath('measurements.json');
        await writeFile(file, JSON.stringify({ browserName, locale, width, results }, null, 2));
        await testInfo.attach('measurements.json', { path: file, contentType: 'application/json' });
        expect(results.length).toBe(routes.length);
        expect(failures, 'Layout issues, in CSS px').toEqual([]);
      });
    });
  }
}
