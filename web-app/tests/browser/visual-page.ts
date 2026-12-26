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

import type { Page } from '@playwright/test';
import type { RuntimeTheme } from '../../src/core/runtime-preferences';
import { configureJavaService } from './production-operational-fixtures';
import { installVisualFixtures } from './visual-fixtures';
import { visualRoutes } from './visual-routes';

export async function prepareVisualPage(
  page: Page,
  id: string,
  locale: string,
  theme: RuntimeTheme = 'default',
  { preserveStorage = false, nativeDate = false } = {}
) {
  // Playwright's replacement Date cannot preserve date-fns TZDate during axis formatting.
  // Tests exercising named zones supply an absolute fixture window and keep the native constructor.
  if (!nativeDate) await page.clock.setFixedTime(new Date('2026-12-07T10:30:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    ({ lang, locked, mode, preserve }) => {
      if (window.top !== window || location.protocol !== 'http:') return;
      if (!preserve) localStorage.clear();
      localStorage.setItem('hertzbeat.locale', lang);
      localStorage.setItem('hertzbeat.theme', mode);
      if (locked)
        sessionStorage.setItem(
          'hertzbeat.session-lock',
          JSON.stringify({
            version: 1,
            username: 'operator',
            workspaceId: 'default',
            returnTo: '/dashboard'
          })
        );
    },
    { lang: locale, locked: id === 'lock', mode: theme, preserve: preserveStorage }
  );
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.fallback() : route.abort();
  });
  const missing = new Set<string>();
  await installVisualFixtures(page, id, path => missing.add(path));
  return missing;
}

const ruleField = '[role=dialog][aria-modal=true] input[aria-label][required]';
const renderedContent: Record<string, string> = {
  'alert-rule-new': ruleField,
  'alert-rule-edit': ruleField,
  'explore-logs': '[data-explore-region=results] [data-log-index]',
  'explore-metrics': '[data-metric-query-row] input[data-metric-plan-ref]',
  'explore-spans': '[data-trace-results] table tbody tr',
  'explore-traces': '[data-trace-results] [data-perses-primitive=trace-table] [role=gridcell]',
  'explore-patterns': '[data-explore-region=results] table tbody tr button',
  'explore-table': '[data-explore-region=results] tbody td[data-log-stat]',
  'explore-toplist': '[data-explore-region=results] tbody td[data-log-stat]',
  'explore-timeseries': '[data-explore-region=results] [data-perses-primitive=metric-time-series] canvas',
  'explore-groups': '#explore-panel-traces table tbody tr',
  instrumentation: '[data-source-id="java"]',
  monitors: 'tr[data-row-key="7"]',
  lock: 'input[type=password]'
};

export async function readyVisualPage(page: Page, id: string) {
  if (id === 'instrumentation-config') {
    await configureJavaService(page);
    await page
      .getByRole('textbox', { name: /服务名称|Service name/i })
      .first()
      .waitFor();
  }
  // A mounted toolbar or an ordinary trace list does not prove that the requested view loaded.
  if (id === 'explore-metrics') {
    await page.locator('[data-metric-catalog] button').first().waitFor({ state: 'attached' });
  }
  const result = renderedContent[id];
  if (result) await page.locator(result).first().waitFor({ state: 'visible' });
  await settleVisualPage(page, result);
}

export async function settleVisualPage(page: Page, result?: string) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root');
      return (
        root?.innerText.trim() &&
        !Array.from(root.querySelectorAll('[data-presentation][data-state=loading],.ant-spin-spinning')).some(
          el => el.getBoundingClientRect().height > 1 && getComputedStyle(el).visibility === 'visible'
        )
      );
    },
    undefined,
    { timeout: 8000 }
  );
  await page.evaluate(async resultSelector => {
    await document.fonts.ready;
    const root = document.getElementById('root')!;
    let previous = '';
    let stable = 0;
    // Ant form help can animate its height while the document size and all text stay unchanged.
    // Only wait for finite UI transitions. A rotating status icon must not stall the check.
    const boundaries = [
      '.ant-form-item-explain',
      '.ant-form-item-extra',
      '[data-signal-result-toolbar]',
      '[role=dialog]',
      resultSelector
    ]
      .filter(Boolean)
      .join(',');
    for (let frame = 0; frame < 120 && stable < 4; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const moving = document.getAnimations().some(animation => {
        const duration = animation.effect?.getComputedTiming().endTime;
        return (
          animation.playState === 'running' &&
          animation.playbackRate !== 0 &&
          typeof duration === 'number' &&
          // WebKit can leave the shell's 0.01 ms reduced-motion transitions running at time zero.
          // Sub-millisecond effects still have to pass the four stable layout samples below.
          duration >= 1 &&
          duration <= 1000
        );
      });
      const bounds = Array.from(document.querySelectorAll(boundaries), el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].join(',');
      });
      const current = [root.innerText, root.scrollWidth, root.scrollHeight, root.childElementCount, ...bounds].join(
        '|'
      );
      // WebKit can report a finished Ant transition while the modal is still
      // transparent to checkVisibility, which the control measurements use.
      const modal = Array.from(document.querySelectorAll('[aria-modal=true]')).findLast(
        el => el.getBoundingClientRect().height > 1 && getComputedStyle(el).visibility === 'visible'
      );
      const opaque = !modal || modal.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      stable = !moving && opaque && previous === current ? stable + 1 : 0;
      previous = current;
    }
    if (stable < 4) throw new Error('Page did not settle after rendering');
  }, result);
}

export async function openVisualPage(
  page: Page,
  id: string,
  locale: string,
  theme: RuntimeTheme = 'default',
  beforeNavigation?: () => Promise<unknown>
) {
  const route = (await visualRoutes()).find(candidate => candidate.id === id);
  if (!route) throw new Error('Unknown visual scenario ' + id);
  const missing = await prepareVisualPage(page, id, locale, theme);
  await beforeNavigation?.();
  await page.goto(route.path);
  await readyVisualPage(page, id);
  if (new URL(page.url()).pathname !== route.path.split('?')[0]) throw new Error('Unexpected redirect for ' + id);
  if (missing.size) throw new Error('Missing browser fixtures for ' + id + ' ' + [...missing].join(', '));
  return missing;
}
