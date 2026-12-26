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

import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { anonymousSession, uiSessionSchema } from '@/core/auth/session-contract';
import { ApiMessageError } from '@/core/http/api-message';
import type { MetricQueryRow } from '@/platform/perses';
import { importReferenceTable, referenceTable, referenceTablePage } from '../api/metric-reference-tables';
import { MetricReferenceDialog } from '../pages/metric-reference-dialog';
import { MetricReferenceControl } from './metric-reference-control';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../api/metric-reference-tables', () => ({
  referenceTablePage: vi.fn(),
  referenceTable: vi.fn(),
  importReferenceTable: vi.fn()
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const station = {
  name: 'stations',
  primaryKey: 'id',
  columns: ['id', 'city'],
  rowCount: 1,
  revision: 'c5a65c18-2575-49dd-ae64-9224f7a6a7c4'
};
const row = { refId: 'b', metric: 'water_level', groupBy: 'station' };
const join = { table: station.name, type: 'left' as const, field: 'station', column: 'id', columns: ['city'] };
const key = (suffix: string) => 'explore.referenceTables.' + suffix;
// Compile the lazy editor outside the DOM assertion timeout. The component still opens it on demand.
beforeAll(async () => {
  await import('../pages/metric-reference-editor');
});

const button = (suffix: string) => screen.getByRole('button', { name: key(suffix) });

function mount(role: string, source: MetricQueryRow = row) {
  const client = new QueryClient();
  const update = vi.fn();
  const as = (roles: string[], workspaceId: string) => {
    const session = uiSessionSchema.parse({
      ...anonymousSession,
      authenticated: true,
      username: 'operator',
      workspaceId,
      roles
    });
    return (
      <ConfigProvider theme={{ token: { motion: false } }}>
        <SessionContext.Provider value={{ session, loading: false, retry: vi.fn() }}>
          <QueryClientProvider client={client}>
            <MetricReferenceControl row={source} update={update} dialog={MetricReferenceDialog} />
          </QueryClientProvider>
        </SessionContext.Provider>
      </ConfigProvider>
    );
  };
  const view = render(as([role], 'science'));
  return { update, changeOwner: (role: string, workspace: string) => view.rerender(as([role], workspace)) };
}

function selectFile(text: () => Promise<string>, size = 20) {
  const file = new File(['id,city'], 'stations.csv', { type: 'text/csv' });
  Object.defineProperties(file, { text: { value: text }, size: { value: size } });
  fireEvent.change(screen.getByLabelText(key('file')), { target: { files: [file] } });
}

async function openReplacement() {
  vi.mocked(referenceTablePage).mockResolvedValue({ items: [], next: null });
  vi.mocked(referenceTable).mockResolvedValue(station);
  const view = mount('admin', { ...row, referenceJoin: join });
  fireEvent.click(button('join'));
  fireEvent.click(await screen.findByRole('button', { name: key('replace') }));
  return view;
}

it.each([
  ['admin', true],
  ['user', false]
] as const)(
  'uses the admitted session for the reported %s role and waits for the dialog to fetch',
  async (role, canImport) => {
    vi.mocked(referenceTablePage).mockResolvedValue({ items: [], next: null });
    mount(role);
    expect(referenceTablePage).not.toHaveBeenCalled();
    fireEvent.click(button('join'));
    const dialog = within(await screen.findByRole('dialog'));
    if (canImport)
      await waitFor(() => expect(referenceTablePage).toHaveBeenCalledExactlyOnceWith('', expect.any(AbortSignal)));
    else expect(referenceTablePage).not.toHaveBeenCalled();
    expect(referenceTable).not.toHaveBeenCalled();
    expect(Boolean(dialog.queryByRole('button', { name: key('importCsv') }))).toBe(canImport);
  }
);

it('hides the row action without grouping but lets an invalid existing join be removed', async () => {
  mount('admin', { ...row, groupBy: '' });
  expect(screen.queryByRole('button', { name: key('join') })).toBeNull();
  cleanup();
  vi.mocked(referenceTablePage).mockResolvedValue({ items: [], next: null });
  vi.mocked(referenceTable).mockResolvedValue(station);
  const { update } = mount('admin', { ...row, groupBy: '', referenceJoin: join });
  fireEvent.click(button('join'));
  await screen.findByRole('button', { name: key('replace') });
  expect(button('apply')).toBeDisabled();
  fireEvent.click(button('remove'));
  expect(update).toHaveBeenCalledExactlyOnceWith({ referenceJoin: undefined });
});

it('reads further pages and the selected table independently of its list page', async () => {
  vi.mocked(referenceTablePage)
    .mockResolvedValueOnce({ items: [], next: 'page_two' })
    .mockResolvedValueOnce({ items: [station], next: null });
  vi.mocked(referenceTable).mockResolvedValue(station);
  const { update } = mount('admin', { ...row, referenceJoin: join });
  fireEvent.click(button('join'));
  fireEvent.click(await screen.findByRole('button', { name: key('more') }));
  await waitFor(() => expect(referenceTablePage).toHaveBeenCalledWith('page_two', expect.any(AbortSignal)));
  expect(referenceTable).toHaveBeenCalledWith(station.name, expect.any(AbortSignal));
  fireEvent.click(button('apply'));
  expect(update).toHaveBeenCalledExactlyOnceWith({ referenceJoin: join });
});

it('requires the selected table detail even when its summary is already listed', async () => {
  vi.mocked(referenceTablePage).mockResolvedValue({ items: [station], next: null });
  vi.mocked(referenceTable).mockRejectedValue(new Error('detail unavailable'));
  const { update } = mount('admin', { ...row, referenceJoin: join });
  fireEvent.click(button('join'));
  expect(await screen.findByRole('alert')).toHaveTextContent(key('unavailable'));
  expect(button('apply')).toBeDisabled();
  expect(screen.queryByRole('button', { name: key('replace') })).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it.each([
  [400, 'invalidImport'],
  [409, 'conflict'],
  [503, 'unavailable']
] as const)('preserves the replacement revision on %i and reloads on cancel', async (status, error) => {
  vi.mocked(importReferenceTable).mockRejectedValue(new ApiMessageError('import failed', { status }));
  await openReplacement();
  const csv = 'id,city\n1,Oakland';
  selectFile(() => Promise.resolve(csv));
  fireEvent.click(button('importCsv'));
  expect(await screen.findByRole('alert')).toHaveTextContent(key(error));
  expect(vi.mocked(importReferenceTable).mock.calls[0]?.[0]).toEqual({
    name: station.name,
    primaryKey: station.primaryKey,
    revision: station.revision,
    csv
  });
  fireEvent.click(within(screen.getByRole('region')).getByRole('button', { name: 'common.cancel' }));
  await waitFor(() => expect(referenceTable).toHaveBeenCalledTimes(2));
});

it('shows only the import actions and focuses the editable key when replacing a table', async () => {
  await openReplacement();
  expect(screen.queryByRole('button', { name: key('apply') })).toBeNull();
  expect(screen.getByLabelText(key('primaryKey'))).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  await waitFor(() => expect(button('apply')).toBeVisible());
});

it('rejects an oversized CSV before reading it', async () => {
  await openReplacement();
  const text = vi.fn();
  selectFile(text, 8 * 1024 * 1024 + 1);
  fireEvent.click(button('importCsv'));
  expect(await screen.findByRole('alert')).toHaveTextContent(key('tooLarge'));
  expect(text).not.toHaveBeenCalled();
  expect(importReferenceTable).not.toHaveBeenCalled();
});

it.each([
  ['admin', 'harbor'],
  ['user', 'science']
])('retires a pending CSV read on a switch to %s in %s', async (role, workspace) => {
  const { changeOwner } = await openReplacement();
  let complete!: (text: string) => void;
  const reading = new Promise<string>(resolve => {
    complete = resolve;
  });
  const text = vi.fn(() => reading);
  selectFile(text);
  fireEvent.click(button('importCsv'));
  await waitFor(() => expect(text).toHaveBeenCalledOnce());
  expect(within(screen.getByRole('region')).getByRole('button', { name: 'common.cancel' })).toBeDisabled();
  changeOwner(role, workspace);
  await act(async () => {
    complete('id,city\n1,Oakland');
    await reading;
  });
  expect(screen.queryByRole('region', { name: key('importCsv') })).toBeNull();
  expect(importReferenceTable).not.toHaveBeenCalled();
});
