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

import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { apiMessageDelete, apiMessageGet } from '@/core/http/api-message';
import { usePersonalLogFindings } from '../controller/use-log-findings';
import { LogFindingPanel } from './log-finding-panel';

vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn(),
  apiMessageDelete: vi.fn()
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));

const query = {
  signal: 'logs',
  searchSyntax: 'structured-v1',
  timeRange: 'last-30m',
  source: 'self',
  serviceName: 'cart',
  start: 1000,
  end: 2000,
  timeZone: 'UTC'
};
const first = {
  key: '668d71dc-a759-4c86-ab23-5a2d23a73333',
  revision: 3,
  cell: { kind: 'log', title: 'Cart errors', query }
};
const healthy = {
  key: '8cf1fdf2-6d6a-4d0f-95ca-cbb916ab01e5',
  revision: 2,
  cell: { kind: 'log', title: 'Other cart orders', query }
};
const legacy = { ...first, revision: 4, cell: { ...first.cell, query: { ...query, logView: '{"version":99}' } } };
const later = {
  ...healthy,
  key: '52e8c298-62ce-4cde-8905-024f90f9a2e6',
  cell: { ...healthy.cell, title: 'Next page orders' }
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount(rows: (typeof first)[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const ask = vi.fn();
  const pages = [rows, [later]];
  vi.mocked(apiMessageGet).mockImplementation(url => {
    const params = new URL(url, 'http://example.test').searchParams;
    if (params.has('key')) {
      const item = pages.flat().find(row => row.key === params.get('key'));
      if (!item || item.revision !== Number(params.get('revision')))
        return Promise.reject(new Error('Stale selection'));
      return Promise.resolve({ key: item.key, revision: item.revision, snapshot: JSON.stringify(item.cell) });
    }
    const page = Number(params.get('page'));
    return Promise.resolve({ items: pages[page], hasNext: page === 0 });
  });
  vi.mocked(apiMessageDelete).mockImplementation(url => {
    if (url === '/api/log-findings/' + legacy.key + '?revision=' + legacy.revision)
      pages[0] = pages[0]!.filter(item => item.key !== legacy.key);
    return Promise.resolve(null);
  });
  function Drawer() {
    const [page, setPage] = useState(0);
    const store = usePersonalLogFindings('default', 'operator', page, true);
    return <LogFindingPanel {...{ store, page, setPage, ask }} close={vi.fn()} capturePage={undefined} />;
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Drawer />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return {
    ask,
    refresh: async (updated: (typeof first)[]) => {
      pages[0] = updated;
      await act(() => client.invalidateQueries());
    }
  };
}
const button = (name: string) => screen.getByRole('button', { name });

it('shows the short time zone once and exposes the full zone for the saved query', async () => {
  mount([healthy]);
  const entry = (await screen.findByRole('checkbox', { name: healthy.cell.title })).closest('li')!;
  expect(within(entry).getByTitle('UTC').textContent?.match(/UTC/g)).toHaveLength(1);
});

it('shows recovery on the individual unsupported row and removes only its key at its listed revision', async () => {
  const { ask } = mount([legacy, healthy]);
  const unavailable = (await screen.findByText('exploreFinding.unavailable')).closest('li')!;
  expect(within(unavailable).getByText(legacy.cell.title)).toBeVisible();
  expect(within(unavailable).queryByRole('checkbox')).toBeNull();
  expect(within(unavailable).queryByRole('link')).toBeNull();
  expect(within(unavailable).getAllByRole('button')).toHaveLength(1);
  expect(button('exploreFinding.askAi')).toBeDisabled();
  expect(apiMessageDelete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: healthy.cell.title }));
  fireEvent.click(button('exploreFinding.askAi'));
  const snapshot = JSON.stringify(healthy.cell);
  await waitFor(() => expect(ask).toHaveBeenCalledWith([expect.objectContaining({ snapshot })]));
  fireEvent.click(within(unavailable).getByRole('button', { name: 'common.delete' }));
  await waitFor(() => expect(screen.queryByText('exploreFinding.unavailable')).toBeNull());
  expect(apiMessageDelete).toHaveBeenCalledExactlyOnceWith('/api/log-findings/' + legacy.key + '?revision=4');
  expect(screen.getByRole('checkbox', { name: healthy.cell.title })).toBeChecked();
});

it('forgets a selection observed to be unsupported, including on the next page, and keeps current healthy selections', async () => {
  const { ask, refresh } = mount([first, healthy]);
  fireEvent.click(await screen.findByRole('checkbox', { name: first.cell.title }));
  fireEvent.click(screen.getByRole('checkbox', { name: healthy.cell.title }));
  const updated = { ...healthy, revision: 3, cell: { ...healthy.cell, title: 'Current cart orders' } };
  await refresh([legacy, updated]);
  await screen.findByText('exploreFinding.unavailable');
  fireEvent.click(button('exploreFinding.askAi'));
  const selection = [expect.objectContaining({ snapshot: JSON.stringify(updated.cell) })];
  await waitFor(() => expect(ask).toHaveBeenLastCalledWith(selection));
  fireEvent.click(button('common.nextPage'));
  await screen.findByRole('checkbox', { name: later.cell.title });
  fireEvent.click(button('exploreFinding.askAi'));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  expect(ask).toHaveBeenLastCalledWith(selection);
  fireEvent.click(button('common.previousPage'));
  expect(await screen.findByRole('checkbox', { name: updated.cell.title })).toBeChecked();
  expect(screen.queryByRole('checkbox', { name: legacy.cell.title })).toBeNull();
});

it('keeps a failed selected revision out of the AI handoff', async () => {
  const { ask } = mount([first, healthy]);
  fireEvent.click(await screen.findByRole('checkbox', { name: first.cell.title }));
  fireEvent.click(screen.getByRole('checkbox', { name: healthy.cell.title }));
  const pageRead = vi.mocked(apiMessageGet).getMockImplementation()!;
  vi.mocked(apiMessageGet).mockImplementation((url, opts) =>
    url.includes(first.key)
      ? Promise.resolve({ key: first.key, revision: 4, snapshot: JSON.stringify(first.cell) })
      : pageRead(url, opts)
  );
  fireEvent.click(button('exploreFinding.askAi'));
  await screen.findByRole('alert');
  expect(vi.mocked(apiMessageGet).mock.calls.filter(([url]) => url.includes(first.key))).toHaveLength(1);
  expect(ask).not.toHaveBeenCalled();
});

it('does not deliver a private source after its drawer has closed', async () => {
  const { ask } = mount([healthy]);
  fireEvent.click(await screen.findByRole('checkbox', { name: healthy.cell.title }));
  let resolveSource!: (value: unknown) => void;
  const pending = new Promise(resolve => {
    resolveSource = resolve;
  });
  vi.mocked(apiMessageGet).mockReturnValue(pending);
  fireEvent.click(button('exploreFinding.askAi'));
  await waitFor(() =>
    expect(apiMessageGet).toHaveBeenCalledWith('/api/log-findings?key=' + healthy.key + '&revision=2')
  );
  cleanup();
  await act(async () => {
    resolveSource({ key: healthy.key, revision: healthy.revision, snapshot: JSON.stringify(healthy.cell) });
    await pending;
  });
  expect(ask).not.toHaveBeenCalled();
});
