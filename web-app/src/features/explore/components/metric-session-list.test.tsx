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

import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { MetricSessionEntry } from '../model/metric-session-entry';
import { MetricSessionList } from './metric-session-list';

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('groups real visits by age, ranks pins first and keeps undated history out of dated sections', () => {
  const now = new Date(2026, 11, 2, 12).getTime();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const old = new Date(2026, 8, 3, 12).getTime();
  const entry = (label: string, lastUsed?: number, pinned = false): MetricSessionEntry => ({
    id: label,
    path: label,
    sharePath: label,
    label,
    queryLabel: label,
    pinned,
    lastUsed
  });
  const fresh = entry('Fresh checkout', now);
  const oldMonth = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'long' }).format(old);
  const subject = (rows: MetricSessionEntry[]) => (
    <I18nextProvider i18n={i18n}>
      <MetricSessionList
        entries={rows}
        current={fresh.path}
        open={vi.fn()}
        duplicate={vi.fn()}
        remove={vi.fn()}
        togglePin={vi.fn()}
        rename={vi.fn()}
      />
    </I18nextProvider>
  );
  const view = render(
    subject([
      fresh,
      entry('Older search', now - 14 * 86_400_000),
      entry('September', old),
      entry('Pinned query', old, true),
      entry('Legacy')
    ])
  );
  expect(screen.getAllByRole('heading').map(el => el.textContent)).toEqual([
    i18n.t('explore.desk.pinned'),
    i18n.t('explore.desk.recent'),
    i18n.t('explore.desk.pastMonth'),
    oldMonth,
    i18n.t('explore.desk.undated')
  ]);
  expect(screen.getByRole('button', { name: fresh.label })).toHaveAttribute('aria-current', 'true');
  view.rerender(subject([fresh]));
  expect(screen.getAllByRole('heading')).toHaveLength(1);
});
