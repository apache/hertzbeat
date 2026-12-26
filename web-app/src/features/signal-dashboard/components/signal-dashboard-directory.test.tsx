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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { vi, describe, it, expect, afterEach } from 'vitest';
import { SignalDashboardDirectory } from './signal-dashboard-directory';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: { count: number; total: number }) => (args ? `${key}: ${args.count}/${args.total}` : key),
    i18n: { language: 'en-US' }
  })
}));
afterEach(cleanup);
const records = Array.from({ length: 9 }, (_, i) => ({
  dashboardKey: `dashboard-${i}`,
  title: `Audit-${i}`,
  sharingScope: i === 7 ? 'workspace' : i === 8 ? 'installation' : undefined,
  description: i === 7 ? 'Capacity by zone' : undefined,
  updateTime: '2026-10-03T09:22:10.123456',
  version: 'hertzbeat-perses-v1'
}));
function setup(entries = records) {
  const open = vi.fn();
  render(
    <SignalDashboardDirectory
      state={
        {
          listState: 'ready',
          records: entries,
          timeZone: 'Asia/Shanghai',
          canWrite: false
        } as DashboardViewProps['state']
      }
      actions={{ open } as unknown as DashboardViewProps['actions']}
    />
  );
  return { open };
}
describe('dashboard directory discovery', () => {
  it('searches the complete loaded catalog, retains zero-match query and clears back to all records', () => {
    setup();
    const search = screen.getByRole('textbox', { name: 'signalDashboard.search' });
    fireEvent.change(search, { target: { value: 'audit-3' } });
    expect(screen.getByRole('status')).toHaveTextContent('1/9');
    expect(screen.getByText('Audit-3')).toBeVisible();
    expect(screen.queryByText('Audit-4')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'impossible' } });
    expect(search).toHaveValue('impossible');
    expect(screen.getByRole('status')).toHaveTextContent('0/9');
    expect(screen.getByText('signalDashboard.noMatches')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'signalDashboard.clearSearch' }));
    expect(search).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent('9/9');
    fireEvent.change(search, { target: { value: 'audit' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
  });
  it('opens the intended matching dashboard using the existing action', () => {
    const { open } = setup();
    fireEvent.change(screen.getByRole('textbox', { name: 'signalDashboard.search' }), { target: { value: 'Audit-7' } });
    fireEvent.click(screen.getByRole('button', { name: 'signalDashboard.open' }));
    expect(open).toHaveBeenCalledWith('dashboard-7');
  });
  it('opens a linked name through the dashboard action and preserves browser shortcuts', () => {
    const { open } = setup();
    const link = screen.getByRole('link', { name: 'Audit-7' });
    expect(link).toHaveAttribute('href', '/observability/dashboards?dashboard=dashboard-7');
    expect(link).not.toHaveAttribute('aria-current');
    const nativeClick = vi.fn((event: MouseEvent) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    for (const modifiers of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 }
    ]) {
      document.addEventListener('click', nativeClick, { once: true });
      fireEvent.click(link, modifiers);
    }
    expect(nativeClick).toHaveBeenCalledTimes(5);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledExactlyOnceWith('dashboard-7');
  });
  it('exposes the original export and reported sharing scope to read-only viewers', () => {
    setup();
    expect(screen.getByText('Capacity by zone')).toBeVisible();
    expect(screen.getByText('signalDashboard.sharing.workspace')).toBeVisible();
    expect(screen.getByText('signalDashboard.sharing.installation')).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'signalDashboard.exportOriginal' })).toHaveLength(9);
    expect(screen.queryByRole('button', { name: 'signalDashboard.appendPanel' })).not.toBeInTheDocument();
  });
  it('omits directory filters when no dashboards exist', () => {
    setup([]);
    expect(screen.getByText('signalDashboard.empty')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
  it('labels timezone-less backend dates and keeps exact source values accessible', () => {
    setup();
    expect(screen.getAllByText(/signalDashboard.timeZoneUnspecified/)).toHaveLength(9);
    expect(screen.getAllByText('2026-10-03T09:22:10.123456')).toHaveLength(9);
  });
});
