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

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { initializeI18n, loadLocale, i18n } from '@/core/i18n/i18n';
import { ExploreSignalTimeToolbar } from './explore-signal-time-toolbar';
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
it('opens the existing exact time editor without changing or replacing its fixed window', async () => {
  const updateScope = vi.fn();
  render(
    <ExploreSignalTimeToolbar
      query={{ signal: 'metrics', timeRange: 'last-30m', start: 1791933830353, end: 1791935210542, timeZone: 'UTC' }}
      t={i18n.t}
      updateScope={updateScope}
      time={null}
      refresh={vi.fn().mockResolvedValue(undefined)}
    />
  );
  expect(screen.queryByRole('textbox', { name: i18n.t('explore.timeRange') })).not.toBeInTheDocument();
  const trigger = screen.getByRole('button', { name: i18n.t('explore.timeRange') });
  expect(trigger.title).toContain('23:23:50.353');
  expect(trigger.title).toContain('23:46:50.542');
  trigger.focus();
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole('dialog', { name: i18n.t('explore.timeRange') })).toHaveFocus());
  const fields = screen.getAllByRole('textbox', { name: i18n.t('explore.timeRange') });
  expect(fields).toHaveLength(2);
  expect(fields[0]).toHaveValue('2026-10-13 23:23:50.353');
  expect(fields[1]).toHaveValue('2026-10-13 23:46:50.542');
  expect(updateScope).not.toHaveBeenCalled();
  fields[0]?.focus();
  fireEvent.keyDown(fields[0]!, { key: 'Escape' });
  expect(screen.getByRole('button', { name: i18n.t('explore.timeRange') })).toHaveFocus();
  expect(updateScope).not.toHaveBeenCalled();
});

it('keeps previous, reset-to-preset and next actions inside the Logs compact time editor', () => {
  const start = 1_750_000_000_000;
  const end = start + 1_800_000;
  const updateScope = vi.fn();
  render(
    <ExploreSignalTimeToolbar
      query={{ signal: 'logs', timeRange: 'last-30m', start, end, timeZone: 'UTC' }}
      updateScope={updateScope}
      t={i18n.t}
      time={null}
      refresh={vi.fn().mockResolvedValue(undefined)}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: i18n.t('explore.timeRange') }));
  const dialog = screen.getByRole('dialog', { name: i18n.t('explore.timeRange') });
  fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('explore.timeControl.previousWindow') }));
  expect(updateScope).toHaveBeenLastCalledWith(
    expect.objectContaining({
      start: start - 1_800_000,
      end: start,
      timeZone: 'UTC'
    })
  );
  fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('explore.timeControl.play') }));
  expect(updateScope).toHaveBeenLastCalledWith(
    expect.objectContaining({
      start: undefined,
      end: undefined,
      timeRange: 'last-30m',
      autoRefreshMs: 30_000
    })
  );
  fireEvent.click(within(dialog).getByRole('button', { name: i18n.t('explore.timeControl.nextWindow') }));
  expect(updateScope).toHaveBeenLastCalledWith(
    expect.objectContaining({
      start: end,
      end: end + 1_800_000,
      timeZone: 'UTC'
    })
  );
});
